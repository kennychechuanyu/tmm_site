import { z } from 'zod'
import { action, check, id, missing, required, requireStaff, short } from './core.mjs'
import { openReceipt, storeReceipt } from './receipts.mjs'

const date = z.iso.date().refine((value) => value >= '2000-01-01')
const amount = z.number().int().min(1).max(999999999)
const pdf = z.string().min(1).max(4000000)
function decode(data) {
  const bytes = Buffer.from(data, 'base64')
  check(bytes.toString('base64') === data, 'Check the PDF and try again.', 400)
  return bytes
}
const evidence = {
  pdf: pdf.optional(),
  document: short(180).refine((name) => !/[\\/]/.test(name)),
  fingerprint: z.string().regex(/^(?:[0-9a-f]{64})?$/),
}
const common = {
  id,
  booked: date,
  cents: amount,
  reference: required(100),
  note: short(500),
  ...evidence,
}
const active = "NOT EXISTS (SELECT 1 FROM finance_entry v WHERE v.kind='void' AND v.related=e.id)"

async function authorize(c, write = false) {
  requireStaff(c)
  check((c.strong || c.owner) && !c.recovery)
  if (write) {
    check(c.ownerReady, 'Sign in again to record a transaction.')
    // Serialize the duplicate, remaining-balance and correction checks across tabs.
    await c.one('SELECT pg_advisory_xact_lock(930058)')
  }
  const { today } = await c.one("SELECT (now() AT TIME ZONE 'Europe/Brussels')::date::text AS today")
  return today
}

async function insert(c, d) {
  check(!!d.document === !!d.fingerprint, 'Select the original supporting document.', 400)
  if (d.kind !== 'void') {
    const duplicate = await c.one(
      `SELECT e.id FROM finance_entry e LEFT JOIN finance_receipt r ON r.entry=e.id
      WHERE ${active} AND e.kind<>'void'
      AND ((lower(e.reference)=lower($1) AND lower(e.party)=lower($2))
           OR ($3<>'' AND (e.fingerprint=$3 OR r.fingerprint=$3))) LIMIT 1`,
      d.reference,
      d.party,
      d.fingerprint,
    )
    check(!duplicate, 'This reference or document is already recorded. Check the existing entry.', 409)
  }
  await c.one(
    `INSERT INTO finance_entry
    (id,kind,booked,currency,cents,vat,description,party,payer,reference,note,document,fingerprint,related,actor)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
    d.id,
    d.kind,
    d.booked,
    d.currency,
    d.cents,
    d.vat,
    d.description,
    d.party,
    d.payer,
    d.reference,
    d.note,
    d.document,
    d.fingerprint,
    d.related ?? null,
    c.me.id,
  )
  await c.audit('finance.' + d.kind, d.id)
  if (d.pdf) {
    check(d.fingerprint, 'Select the original supporting document.', 400)
    await storeReceipt(c, { ...d, id: d.id.toLowerCase() }, d.document, decode(d.pdf))
  }
  return { note: 'Entry recorded.' }
}

async function related(c, entry) {
  const row = await c.one(
    `SELECT e.*,e.booked::text AS day,
    coalesce((SELECT sum(r.cents) FROM finance_entry r WHERE r.related=e.id AND r.kind='reimbursement'
      AND NOT EXISTS (SELECT 1 FROM finance_entry v WHERE v.kind='void' AND v.related=r.id)),0)::int AS repaid
    FROM finance_entry e WHERE e.id=$1 AND e.kind<>'void' AND ${active}`,
    entry,
  )
  check(row, 'This entry is unavailable. Reload the ledger.', 409)
  return row
}

export const financeActions = {
  finance: action({}, async (c) => {
    const today = await authorize(c)
    const entries = await c.all(`SELECT e.id,e.kind,e.booked::text AS booked,e.currency,e.cents,e.vat,
      e.description,e.party,e.payer,e.reference,e.note,e.related,e.recorded_at,
      coalesce(r.document,e.document) AS document, coalesce(r.fingerprint,e.fingerprint) AS fingerprint,
      r.entry IS NOT NULL AS attached, p.name AS recorded_by FROM finance_entry e JOIN person p ON e.actor=p.id
      LEFT JOIN finance_receipt r ON r.entry=e.id
      ORDER BY e.booked DESC,e.recorded_at DESC,e.id`)
    return { today, entries, canWrite: !!c.ownerReady }
  }),
  attachReceipt: action({ entry: id, document: required(180), pdf }, async (c, d) => {
    await authorize(c, true)
    const e = await related(c, d.entry)
    await storeReceipt(c, e, d.document, decode(d.pdf))
    return { note: 'PDF attached. The coordinating team can view and download it.' }
  }),
  financeReceipt: action({ entry: id }, async (c, { entry }) => {
    await authorize(c)
    const row = missing(await c.one('SELECT * FROM finance_receipt WHERE entry=$1', entry))
    const bytes = openReceipt(c.secret, row)
    await c.audit('finance.read-receipt', entry)
    return { pdf: bytes.toString('base64') }
  }),
  recordFinance: action(
    {
      ...common,
      kind: z.enum(['income', 'expense', 'advance', 'gift']),
      currency: z.enum(['EUR', 'GBP', 'USD', 'CAD', 'AUD']),
      vat: amount.or(z.literal(0)),
      description: required(160),
      party: required(100),
      payer: short(100),
    },
    async (c, d) => {
      const today = await authorize(c, true)
      check(
        d.booked <= today && d.vat <= d.cents && (d.kind !== 'income' || d.vat === 0),
        'Check the date and VAT amount.',
        400,
      )
      check(
        ['advance', 'gift'].includes(d.kind) === !!d.payer,
        'Enter a payer only for a personal expense.',
        400,
      )
      return insert(c, d)
    },
  ),
  reimburse: action({ ...common, related: id }, async (c, d) => {
    const today = await authorize(c, true)
    const e = await related(c, d.related)
    check(
      e.kind === 'advance' && d.booked >= e.day && d.booked <= today,
      'Check the advance and payment date.',
      400,
    )
    check(d.cents <= e.cents - e.repaid, 'Payment exceeds the outstanding amount. Reload the ledger.', 409)
    return insert(c, {
      ...d,
      kind: 'reimbursement',
      payer: '',
      party: e.payer,
      currency: e.currency,
      vat: 0,
      description: e.description,
    })
  }),
  voidFinance: action({ id, related: id, reason: required(250) }, async (c, d) => {
    const today = await authorize(c, true)
    const e = await related(c, d.related)
    check(!e.repaid, 'Void the linked reimbursement entries first.', 409)
    return insert(c, {
      id: d.id,
      related: d.related,
      kind: 'void',
      booked: today,
      cents: 0,
      vat: 0,
      party: e.party,
      payer: '',
      reference: e.reference,
      currency: e.currency,
      description: e.description,
      note: d.reason,
      document: '',
      fingerprint: '',
    })
  }),
}
