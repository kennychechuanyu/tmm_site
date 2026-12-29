import { checkContent, emailHtml, formatting, savedSignature } from './mail-content.mjs'
import { messageText } from './message-format.mjs'
import { validatePdf } from './receipts.mjs'
import { dailyMailLimit, optionalMailLimit } from './mail-budget.mjs'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  action,
  address,
  check,
  MemberError,
  digest,
  id,
  limit,
  required,
  short,
  requireStaff,
  requireVerifiedSession,
  token,
  transaction,
} from './core.mjs'
import { certificateOrigin } from './domains.mjs'

const modes = z.enum(['on', 'each', 'digest', 'off'])
const code = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const signature = z.string().regex(/^[a-f0-9]{64}$/)
const link = (c) => certificateOrigin(c.origin) + '/my-tmm/#mailing/'
const stopKey = (c, row) => digest(c.secret, 'unsubscribe', row.id + ':' + row.revision)
const revisionError = 'This preference changed. Refresh the page or request a new email link.'
const changed = (a, b) => check(a === b, revisionError, 409)
const lookup = (c, email) => c.one('SELECT id,mode,revision FROM subscriber WHERE email=$1 FOR UPDATE', email)
async function update(c, email, mode, revision, source) {
  const row = await lookup(c, email)
  changed(row?.revision ?? null, revision)
  if (mode === 'on') mode = row?.mode === 'digest' ? 'digest' : 'each'
  if (mode === row?.mode && mode !== 'off') {
    await c.one('DELETE FROM list_confirmation WHERE email=$1', email)
    return { note: 'No change needed.' }
  }
  const item = row
    ? await c.one(
        `UPDATE subscriber SET mode=$2,source=$3,changed_at=now(),revision=gen_random_uuid() WHERE id=$1 RETURNING id`,
        row.id,
        mode,
        source,
      )
    : await c.one(
        `INSERT INTO subscriber(email,mode,source) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id`,
        email,
        mode,
        source,
      )
  check(item, revisionError, 409)
  await c.one('DELETE FROM list_confirmation WHERE email=$1', email)
  await c.one(
    "UPDATE bulletin_delivery SET status='skipped' WHERE subscriber=$1 AND status='queued'",
    item.id,
  )
  await c.one(
    'INSERT INTO audit(actor,action,target) VALUES($1,$2,$3)',
    source === 'confirmed' ? null : c.me?.id,
    'list.' + source + '.' + mode,
    item.id,
  )
  return {
    note: mode === 'off' ? 'Unsubscribed from TMM announcements.' : 'Your mailing list preference is saved.',
  }
}
// A later preference, especially an opt-out, always takes precedence over an application.
export async function subscribeOnApproval(c, email, person, revision) {
  const item =
    revision === null
      ? await c.one(
          `INSERT INTO subscriber(email,mode,source) VALUES($1,'each','account')
        ON CONFLICT DO NOTHING RETURNING id`,
          email,
        )
      : await c.one(
          `UPDATE subscriber SET mode='each',source='account',revision=gen_random_uuid(),changed_at=now()
        WHERE email=$1 AND revision=$2 AND mode='off' RETURNING id`,
          email,
          revision,
        )
  if (!item) return
  await c.one('DELETE FROM list_confirmation WHERE email=$1', email)
  await c.one(
    "INSERT INTO audit(actor,action,target) VALUES($1,'list.application.optin',$2)",
    person,
    item.id,
  )
}

// The same audience drives the directory, preview, schedule and final delivery.
// Prefer the original subscription for a mapped member who signs in at another address.
export const recipients = `
 SELECT DISTINCT ON (coalesce(m.person,p.id,s.id)) s.id,s.email,s.mode,s.revision,
   coalesce(m.person,p.id) AS person
 FROM subscriber s
 LEFT JOIN member_delivery d ON d.subscriber=s.id
 LEFT JOIN membership m ON m.id=d.term AND m.ended IS NULL
 LEFT JOIN "user" u ON u.email=s.email AND u."emailVerified"
 LEFT JOIN person p ON p.account=u.id
 WHERE s.mode<>'off'
 ORDER BY coalesce(m.person,p.id,s.id),m.person NULLS LAST,s.id`

async function accountList(c) {
  const match =
    c.me && (await c.one(`SELECT id,email,mode,revision FROM (${recipients}) a WHERE person=$1`, c.me.id))
  return match || (await lookup(c, c.user.email))
}

const draftRef = z.strictObject({ id, revision: id })
const staleDraft = 'This draft changed or was removed. Reopen it before continuing.'
async function removeDraft(c, ref) {
  check(
    await c.one(
      'DELETE FROM mail_draft WHERE author=$1 AND id=$2 AND revision=$3 AND account=$4 RETURNING id',
      c.me.id,
      ref.id,
      ref.revision,
      c.user.id,
    ),
    staleDraft,
    409,
  )
}
function files(attachments) {
  let total = 0
  const names = new Set()
  return attachments.map(({ name, data }) => {
    const content = Buffer.from(data, 'base64')
    total += content.length
    check(total <= 2700000, 'Attachments must total 2.7 MB or less.', 413)
    check(
      content.toString('base64') === data && !names.has(name.toLowerCase()),
      'Check the file and use distinct filenames.',
      400,
    )
    names.add(name.toLowerCase())
    validatePdf(name, content)
    return { filename: name, content, contentType: 'application/pdf' }
  })
}
async function schedule(c, d) {
  if (d.timing !== 'scheduled') return null
  const invalid = 'Choose a future date and an unambiguous local time in the selected time zone.'
  check(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(d.when), invalid, 400)
  const date = new Date(d.when + ':00Z')
  check(
    Number.isFinite(+date) && date.toISOString().slice(0, 16) === d.when && date.getUTCFullYear() >= 2000,
    invalid,
    400,
  )
  check(d.zone === 'UTC' || Intl.supportedValuesOf('timeZone').includes(d.zone), invalid, 400)
  const result = await c.one(
    `WITH target AS (SELECT $1::timestamp AT TIME ZONE $2 AS instant)
    SELECT instant FROM target WHERE instant>clock_timestamp() AND
      instant AT TIME ZONE $2=$1::timestamp AND NOT EXISTS (
        SELECT FROM unnest(ARRAY[-120,-60,-30,30,60,120]) AS x(minutes)
        WHERE (instant+x.minutes*interval '1 minute') AT TIME ZONE $2=$1::timestamp)`,
    d.when,
    d.zone,
  )
  check(result, invalid, 400)
  return result.instant
}
const message = {
  draft: draftRef.optional(),
  attachments: z
    .array(z.strictObject({ name: required(160), data: z.string().max(3600000) }))
    .max(3)
    .default([]),
  timing: z.enum(['now', 'scheduled', 'queued']).default('queued'),
  when: short(16).default(''),
  zone: short(80).default('UTC'),
  audience: z.enum(['selected', 'members', 'only', 'all']),
  selected: z
    .array(id)
    .max(5000)
    .refine((ids) => new Set(ids).size === ids.length)
    .default([]),
  subject: required(140).regex(/^[^\r\n]+$/),
  body: required(6000),
  formatting,
}
const canSend = (c) => !!(c.mailSender || (c.staff && (!c.owner || c.ownerReady)))
function requireSender(c) {
  requireVerifiedSession(c)
  check(canSend(c), 'Sign in again before sending announcements.')
}
const addresses = `SELECT a.id,a.email,a.revision,a.mode,p.name,p.status,p.institution
 FROM (${recipients}) a LEFT JOIN person p ON p.id=a.person`

async function audience(c, d, key) {
  checkContent(d, 6000)
  files(d.attachments)
  const sendAt = await schedule(c, d)
  const individual = d.audience === 'selected'
  check(individual ? d.selected.length > 0 : !d.selected.length, 'Choose recipients before previewing.', 400)
  const rows = await c.all(
    `${addresses}
    WHERE CASE $1::text
      WHEN 'selected' THEN a.id=ANY($2::uuid[])
      WHEN 'members' THEN p.status='member'
      WHEN 'only' THEN a.person IS NULL
      WHEN 'all' THEN true ELSE false END
    ORDER BY a.id`,
    d.audience,
    d.selected,
  )
  check(
    rows.length > 0 && (!individual || rows.length === d.selected.length),
    'Some recipients are no longer available. Refresh and check your selection.',
    409,
  )
  return {
    key,
    sendAt,
    rows,
    signature: digest(
      c.secret,
      'bulletin',
      JSON.stringify([
        c.session.id,
        key,
        d.subject,
        d.body,
        d.formatting,
        d.audience,
        d.draft,
        d.attachments,
        d.timing,
        d.when,
        d.zone,
        sendAt,
        rows,
      ]),
    ),
  }
}
export const mailingActions = {
  listPreference: action({}, async (c) => {
    requireVerifiedSession(c)
    const row = await accountList(c)
    return {
      alternate: !!row?.email && row.email !== c.user.email,
      mode: row?.mode ?? 'off',
      revision: row?.revision ?? null,
    }
  }),
  saveList: action({ mode: modes, revision: id.nullable() }, async (c, d) => {
    requireVerifiedSession(c)
    const row = await accountList(c)
    if (row?.email && row.email !== c.user.email) {
      check(d.mode === 'off', revisionError, 409)
      const own = await lookup(c, c.user.email)
      const result = await update(c, row.email, d.mode, d.revision, 'account')
      if (own && own.mode !== 'off') await update(c, c.user.email, 'off', own.revision, 'account')
      return result
    }
    return update(c, c.user.email, d.mode, d.revision, 'account')
  }),
  sendListLink: action({ email: address }, async (c, d) => {
    await limit(c.db, c.secret, 'list-ip', c.ip, 8, 3600)
    await limit(c.db, c.secret, 'list-email', d.email, 3, 3600)
    await limit(c.db, c.secret, 'list-budget', 'all', 24, 86400)
    const key = token()
    const row = await lookup(c, d.email)
    await c.one(
      `INSERT INTO list_confirmation(code,email,revision,expires) VALUES($1,$2,$3,now()+interval '30 minutes')`,
      digest(c.secret, 'list-link', key),
      d.email,
      row?.revision,
    )
    c.after.push(async () => {
      try {
        await c.mail(
          d.email,
          'Manage your TMM mailing list subscription',
          `Choose how you receive announcements from Theory, Model, Measurement. This link is valid for 30 minutes.\n\n${link(c)}confirm/${key}\n\nNothing changes until you confirm. If you did not request this link, ignore this message.\n\nTMM Network`,
          true,
        )
      } catch {
        await c.pool.query('DELETE FROM list_confirmation WHERE code=$1', [
          digest(c.secret, 'list-link', key),
        ])
        throw new MemberError(503, 'We could not send a link. Please try again later.')
      }
    })
    return { note: 'Check your inbox or junk folder for a private link. It expires in 30 minutes.' }
  }),
  confirmList: action({ code, mode: modes }, async (c, d) => {
    const hash = digest(c.secret, 'list-link', d.code)
    const item = await c.one(
      'SELECT email,revision FROM list_confirmation WHERE code=$1 AND expires>now()',
      hash,
    )
    check(item, 'This link has expired or was used. Request a new one.', 409)
    await lookup(c, item.email)
    check(
      await c.one('DELETE FROM list_confirmation WHERE code=$1 AND expires>now() RETURNING code', hash),
      revisionError,
      409,
    )
    return update(c, item.email, d.mode, item.revision, 'confirmed')
  }),
  stopList: action({ subscriber: id, code: signature }, async (c, d) => {
    const row = await c.one('SELECT id,email,revision FROM subscriber WHERE id=$1 FOR UPDATE', d.subscriber)
    check(row && stopKey(c, row) === d.code, revisionError, 409)
    return update(c, row.email, 'off', row.revision, 'confirmed')
  }),
  mailingAdmin: action({}, async (c) => {
    if (!c.mailSender) requireStaff(c)
    const subscribers = await c.all(`${addresses} ORDER BY p.name NULLS LAST,a.email`)
    const summary = await c.one(`SELECT count(*)::int AS members,count(u.id)::int AS linked FROM person p
      LEFT JOIN "user" u ON u.id=p.account AND u."emailVerified" WHERE p.status='member'`)
    const drafts = canSend(c)
      ? await c.all(
          `SELECT id,revision,updated_at,content->>'subject' AS subject,
      jsonb_array_length(content->'attachments') AS files FROM mail_draft WHERE author=$1 AND account=$2 ORDER BY updated_at DESC`,
          c.me.id,
          c.user.id,
        )
      : []
    const history = await c.all(
      `SELECT b.id,b.subject,b.body,b.formatting,b.created_at,b.cancelled_at,b.send_at,b.zone,
      b.author, (SELECT name FROM person WHERE id=b.author) AS sender,
      ARRAY(SELECT f->>'name' FROM jsonb_array_elements(b.attachments) f) AS files,
      count(*) FILTER(WHERE d.status='queued')::int AS queued,
      count(*) FILTER(WHERE d.status='sent')::int AS sent,
      count(*) FILTER(WHERE d.status='skipped')::int AS skipped,
      count(*) FILTER(WHERE d.status IN ('sending','uncertain'))::int AS uncertain
      FROM bulletin b LEFT JOIN bulletin_delivery d ON d.bulletin=b.id WHERE $1 OR b.author=$2 GROUP BY b.id ORDER BY queued DESC,b.created_at DESC`,
      c.staff,
      c.me.id,
    )
    const { used } = await c.one(
      "SELECT count(*)::int AS used FROM delivery WHERE attempted_at>now()-interval '24 hours'",
    )
    const cap = c.mailLimit ?? dailyMailLimit
    const available = Math.max(0, optionalMailLimit(cap) - used)
    return {
      drafts,
      subscribers,
      ...summary,
      history,
      canSend: canSend(c),
      mailSignature: canSend(c) ? await savedSignature(c) : undefined,
      budget: { cap, used, available },
    }
  }),
  removeSubscriber: action({ subscriber: id, revision: id }, async (c, d) => {
    requireStaff(c)
    const row = await c.one('SELECT email FROM subscriber WHERE id=$1', d.subscriber)
    check(row)
    return update(c, row.email, 'off', d.revision, 'coordinator')
  }),
  saveMailDraft: action(
    { ...message, subject: short(140).regex(/^[^\r\n]*$/), body: short(6000) },
    async (c, { draft, ...content }) => {
      requireSender(c)
      checkContent(content, 6000)
      files(content.attachments)
      const saved = draft
        ? await c.one(
            `UPDATE mail_draft SET content=$2,revision=gen_random_uuid(),updated_at=now()
      WHERE author=$1 AND id=$3 AND revision=$4 AND account=$5 RETURNING id,revision`,
            c.me.id,
            JSON.stringify(content),
            draft.id,
            draft.revision,
            c.user.id,
          )
        : await c.one(
            'INSERT INTO mail_draft(author,content,account) VALUES($1,$2,$3) RETURNING id,revision',
            c.me.id,
            JSON.stringify(content),
            c.user.id,
          )
      check(saved, staleDraft, 409)
      return { draft: saved, note: 'Draft saved.' }
    },
  ),
  readMailDraft: action({ id }, async (c, d) => {
    requireSender(c)
    const row = await c.one(
      'SELECT content,revision FROM mail_draft WHERE author=$1 AND id=$2 AND account=$3',
      c.me.id,
      d.id,
      c.user.id,
    )
    check(row, staleDraft, 409)
    return { ...row.content, draft: { id: d.id, revision: row.revision } }
  }),
  deleteMailDraft: action({ draft: draftRef }, async (c, d) => {
    requireSender(c)
    await removeDraft(c, d.draft)
    return { note: 'Draft deleted.' }
  }),
  previewBulletin: action(message, async (c, d) => {
    requireSender(c)
    const { key, signature, rows, sendAt } = await audience(c, d, randomUUID())
    return {
      key,
      signature,
      sendAt,
      digests: rows.filter((r) => r.mode === 'digest').length,
      recipients: rows.map(({ name, email }) => ({ name, email })),
    }
  }),
  queueBulletin: action({ ...message, key: id, signature, agree: z.literal(true) }, async (c, d) => {
    requireSender(c)
    await c.one('SELECT pg_advisory_xact_lock(930058)')
    await c.one('LOCK TABLE subscriber IN SHARE MODE')
    const preview = await audience(c, d, d.key)
    check(preview.signature === d.signature, 'The audience or message changed. Preview again.', 409)
    check(
      !(await c.one(
        `SELECT 1 FROM bulletin b JOIN bulletin_delivery x ON x.bulletin=b.id
          WHERE b.subject=$1 AND b.body=$2 AND (x.status='queued' OR b.created_at>now()-interval '24 hours')
          AND x.subscriber=ANY($3::uuid[]) AND x.status<>'skipped'`,
        d.subject,
        d.body,
        preview.rows.map((r) => r.id),
      )),
      'Already scheduled for at least one of these recipients.',
      409,
    )
    check(
      await c.one(
        `INSERT INTO bulletin(id,author,subject,body,attachments,send_at,zone,formatting,sender_account)
         VALUES($1,$2,$3,$4,$5,coalesce($6,now()),$7,$8,$9) ON CONFLICT DO NOTHING RETURNING id`,
        d.key,
        c.me.id,
        d.subject,
        d.body,
        JSON.stringify(d.attachments),
        preview.sendAt,
        preview.sendAt ? d.zone : 'UTC',
        d.formatting ? JSON.stringify(d.formatting) : null,
        c.user.id,
      ),
      'Already scheduled.',
      409,
    )
    await c.one(
      `INSERT INTO bulletin_delivery(bulletin,subscriber,revision)
        SELECT $1,id,revision FROM jsonb_to_recordset($2::jsonb) AS chosen(id uuid,revision uuid)`,
      d.key,
      JSON.stringify(preview.rows.map(({ id, revision }) => ({ id, revision }))),
    )
    await c.audit('bulletin.queued', d.key)
    if (d.draft) await removeDraft(c, d.draft)
    if (d.timing === 'now')
      c.after.push(async () => {
        // The queue is committed already. A timeout must not suggest resubmitting the message.
        try {
          await deliverBulletins(c, Date.now() + 8000, { regular: true, key: d.key })
        } catch {
          console.error('Announcement delivery interrupted. Check the queue.')
        }
      })
    return {
      note: preview.sendAt
        ? 'Announcement scheduled.'
        : 'Announcement queued. Check delivery progress below.',
    }
  }),
  cancelBulletin: action({ bulletin: id }, async (c, d) => {
    requireSender(c)
    check(
      await c.one(
        'UPDATE bulletin SET cancelled_at=now() WHERE id=$1 AND cancelled_at IS NULL AND (author=$2 OR $3) RETURNING id',
        d.bulletin,
        c.me.id,
        !!c.ownerReady,
      ),
    )
    await c.one(
      "UPDATE bulletin_delivery SET status='skipped' WHERE bulletin=$1 AND status='queued'",
      d.bulletin,
    )
    await c.audit('bulletin.cancelled', d.bulletin)
    return { note: 'Remaining queued deliveries cancelled.' }
  }),
}

// Older announcements predate account binding. New jobs need the original
// sender to still hold a coordination role when the mail worker picks them up.
const activeSender = `(b.sender_account IS NULL OR EXISTS(
  SELECT 1 FROM person p JOIN "user" u ON u.id=p.account
  WHERE p.id=b.author AND p.account=b.sender_account AND p.status='member' AND u."emailVerified"
    AND (EXISTS(SELECT 1 FROM staff WHERE person=p.id) OR EXISTS(
      SELECT 1 FROM mail_sender s JOIN membership m ON m.id=s.term
      WHERE m.person=p.id AND m.ended IS NULL AND s.account=p.account AND s.granted_at<=b.created_at))))`

// Claim one recipient at a time. Never automatically repeat an ambiguous SMTP attempt.
async function reserve(c, cutoff, options) {
  return transaction(c.pool, async ({ one, all }) => {
    const row = await one(
      `SELECT s.* FROM subscriber s WHERE s.id IN (SELECT id FROM (${recipients}) a) AND EXISTS(
    SELECT 1 FROM bulletin_delivery d JOIN bulletin b ON b.id=d.bulletin
    WHERE d.subscriber=s.id AND s.revision=d.revision AND d.status='queued' AND b.cancelled_at IS NULL AND ${activeSender} AND b.send_at<=$1 AND ($2::uuid IS NULL OR b.id=$2)) AND (NOT $3 OR s.mode='each')
    ORDER BY s.id LIMIT 1 FOR UPDATE OF s SKIP LOCKED`,
      cutoff,
      options.key,
      !!options.regular,
    )
    if (!row) return
    const items = await all(
      `SELECT b.id,b.subject,b.body,b.formatting,jsonb_array_length(b.attachments)>0 AS attached FROM bulletin_delivery d JOIN bulletin b ON b.id=d.bulletin
    WHERE d.subscriber=$1 AND d.revision=$2 AND d.status='queued' AND b.cancelled_at IS NULL AND ${activeSender} AND b.send_at<=$3 AND ($5::uuid IS NULL OR b.id=$5)
    ORDER BY b.created_at LIMIT $4 FOR UPDATE OF d SKIP LOCKED`,
      row.id,
      row.revision,
      cutoff,
      row.mode === 'digest' ? 100 : 1,
      options.key,
    )
    if (!items.length) return
    // Keep an attachment with its own message, even in a legacy digest.
    const attached = items.findIndex((i) => i.attached)
    if (attached >= 0) items.splice(Math.max(1, attached))
    const attachments = items[0].attached ? await options.load(one, items[0].id) : []
    await one(
      "UPDATE bulletin_delivery SET status='sending' WHERE subscriber=$1 AND bulletin=ANY($2::uuid[])",
      row.id,
      items.map((x) => x.id),
    )
    return { row, items, attachments }
  })
}

export async function deliverBulletins(c, deadline = Infinity, filter = {}) {
  const cache = new Map()
  const options = {
    ...filter,
    async load(one, key) {
      if (!cache.has(key)) {
        if (cache.size >= 4) cache.delete(cache.keys().next().value)
        cache.set(
          key,
          one('SELECT attachments FROM bulletin WHERE id=$1', key).then((row) => files(row.attachments)),
        )
      }
      return cache.get(key)
    },
  }
  await c.pool.query('DELETE FROM list_confirmation WHERE expires<=now()')
  await c.pool.query(`UPDATE bulletin_delivery SET status='skipped' WHERE status='queued'
    AND subscriber NOT IN (SELECT id FROM (${recipients}) a)`)
  await c.pool.query(`UPDATE bulletin_delivery d SET status='skipped' FROM bulletin b
    WHERE b.id=d.bulletin AND d.status='queued' AND NOT ${activeSender}`)
  const cutoff = (await c.pool.query('SELECT now()::text AS cutoff')).rows[0].cutoff
  let full = false
  async function worker() {
    while (!full && Date.now() < deadline) {
      const job = await reserve(c, cutoff, options)
      if (!job) return
      const { row, items, attachments } = job
      const digestMode = row.mode === 'digest'
      const subject = digestMode ? 'TMM daily digest' : '[TMM] ' + items[0].subject
      const body = items
        .map((x) => (digestMode ? x.subject + '\n\n' : '') + messageText(x))
        .join('\n\n——\n\n')
      const footer = `\n\nTMM Network · ${certificateOrigin(c.origin)}/\nYou receive TMM announcements at this address.\nUnsubscribe: ${link(c)}stop/${row.id}/${stopKey(c, row)}\nManage subscription: ${link(c)}`
      let status = 'sent'
      try {
        const html = items.some((x) => x.formatting)
          ? emailHtml(items, {
              digest: digestMode,
              home: certificateOrigin(c.origin) + '/',
              manage: link(c),
              stop: link(c) + 'stop/' + row.id + '/' + stopKey(c, row),
            })
          : undefined
        await c.mail(row.email, subject, body + footer, true, attachments, html)
      } catch (e) {
        if (e.status === 429) {
          full = true
          status = 'queued'
        } else status = 'uncertain'
      }
      await c.pool.query(
        `UPDATE bulletin_delivery d SET status=CASE WHEN $3='queued' AND
      (s.revision<>d.revision OR b.cancelled_at IS NOT NULL) THEN 'skipped' ELSE $3 END
      FROM subscriber s,bulletin b WHERE s.id=d.subscriber AND b.id=d.bulletin AND d.subscriber=$1
      AND d.bulletin=ANY($2::uuid[]) AND d.status='sending'`,
        [row.id, items.map((x) => x.id), status],
      )
    }
  }
  await Promise.all([worker(), worker(), worker()])
}
