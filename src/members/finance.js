import { api, app, area, btn, change, date, download, fold, form, heading, html, note, select, text } from './ui.js'

const labels = {
  income: 'Funds received',
  expense: 'Paid by TMM',
  advance: 'Personal advance',
  gift: 'Personal contribution',
}
const money = (currency, cents) =>
  new Intl.NumberFormat('en-IE', { style: 'currency', currency }).format(cents / 100)
const decimal = (cents) => (cents / 100).toFixed(2)
function amount(value) {
  const match = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(value.trim())
  if (!match) throw Error('Enter an amount with up to two decimal places.')
  return Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'))
}
async function fingerprint(file) {
  if (file.size > 20000000) throw Error('Choose a document under 20 MB.')
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
async function encodePdf(file) {
  if (!file?.size || !/\.pdf$/i.test(file.name) || file.size > 3000000)
    throw Error('Choose a PDF up to 3 MB.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(binary)
}

async function receipt(e, preview) {
  const tab = preview && window.open('about:blank', '_blank')
  if (preview && !tab) throw Error('Allow a new tab to view the PDF, or choose Download PDF.')
  if (tab) {
    tab.opener = null
    tab.document.title = 'My TMM'
    tab.document.body.textContent = 'Opening PDF…'
  }
  try {
    const { pdf } = await api('financeReceipt', { entry: e.id })
    const bytes = Uint8Array.from(atob(pdf), (s) => s.charCodeAt(0))
    const blob = new Blob([bytes], { type: 'application/pdf' })
    if ((await fingerprint(blob)) !== e.fingerprint) throw Error('The PDF could not be verified.')
    const url = URL.createObjectURL(blob)
    setTimeout(() => URL.revokeObjectURL(url), 60000)
    if (tab) tab.location.replace(url)
    else download(e.document, url)
  } catch (error) {
    if (tab) tab.close()
    throw error
  }
}

const receiptLinks = (e) => html`<div class="actions">
  ${btn('View PDF', () => receipt(e, true))}
  ${btn('Download PDF', () => receipt(e, false), 'link')}
</div>`

function attachForm(e) {
  return fold(
    'Attach PDF',
    form(
      'Attach PDF to this entry',
      html`<label><span>${e.fingerprint ? 'Original PDF matching the recorded file' : 'Supporting PDF'} · up to 3 MB</span>
        <input required type="file" name="file" accept=".pdf,application/pdf" /></label>
        <p class="aside">Coordinators can view and download the original. Check for private details before attaching. The file cannot be replaced.</p>`,
      async ({ file }) => {
        const pdf = await encodePdf(file)
        if (e.fingerprint && (await fingerprint(file)) !== e.fingerprint)
          throw Error('This PDF does not match the recorded file.')
        if (confirm('Share ' + file.name + ' with the coordinating team for ' + e.reference + '?'))
          await change('attachReceipt', { entry: e.id, document: file.name, pdf })
      },
    ),
  )
}
function summary(entries) {
  const voids = new Map(entries.filter((e) => e.kind === 'void').map((e) => [e.related, e]))
  const totals = new Map()
  const payments = new Map()
  for (const e of entries) {
    if (voids.has(e.id) || e.kind === 'void') continue
    const t = totals.get(e.currency) || { income: 0, cost: 0, paid: 0, due: 0 }
    if (e.kind === 'income') t.income += e.cents
    else if (e.kind === 'reimbursement') {
      t.paid += e.cents
      t.due -= e.cents
      payments.set(e.related, (payments.get(e.related) || 0) + e.cents)
    } else {
      t.cost += e.cents
      if (e.kind === 'expense') t.paid += e.cents
      if (e.kind === 'advance') t.due += e.cents
    }
    totals.set(e.currency, t)
  }
  return { voids, totals, payments }
}

function entryForm(today, advance, due) {
  const elements = html`
    <label
      ><span>Payment date</span
      ><input
        type="date"
        name="booked"
        min=${advance?.booked || '2000-01-01'}
        max=${today}
        value=${today}
        required
    /></label>
    ${
      !advance &&
      html`${select('kind', 'Type', labels, 'expense')}
      ${text('description', 'What was this for?', '', { max: 160 })}
      ${text('party', 'Supplier or source of funds', '', { max: 100 })}
      ${text('payer', 'Who paid? Only for a personal advance or contribution', '', { max: 100, optional: true })}
      ${select('currency', 'Currency', { EUR: 'EUR', GBP: 'GBP', USD: 'USD', CAD: 'CAD', AUD: 'AUD' }, 'EUR')}`
    }
    ${text('total', advance ? 'Amount repaid (' + advance.currency + ')' : 'Total including VAT', advance ? decimal(due) : '', { mode: 'decimal', max: 10, hint: '0.00' })}
    ${!advance && text('tax', 'VAT included, if applicable', '0.00', { mode: 'decimal', max: 10 })}
    ${text('reference', advance ? 'Payment reference' : 'Document or payment reference', '', { max: 100 })}
    ${area('note', 'Notes (optional)', '', 500, true)}
    <label><span>Supporting document (optional)</span><input type="file" name="file" /></label>
    <label class="agree"><input type="checkbox" name="attach" />
      <span>Attach the PDF for coordinators to view and download (up to 3 MB)</span></label>
    <p class="aside">Leave unchecked to save only the filename and fingerprint. Check for private details before sharing. An attached PDF cannot be replaced.</p>
  `
  const key = crypto.randomUUID()
  return form(
    advance ? 'Record reimbursement' : 'Record entry',
    elements,
    async ({ total, tax, file, attach, ...fields }) => {
      const cents = amount(total)
      if (!cents || (advance && cents > due)) throw Error('Check the amount against the outstanding advance.')
      if (!advance && ['advance', 'gift'].includes(fields.kind) !== !!fields.payer.trim())
        throw Error('Enter a payer only for a personal advance or contribution.')
      const data = {
        ...fields,
        id: key,
        cents,
        document: file?.name || '',
        fingerprint: file?.name ? await fingerprint(file) : '',
        pdf: attach ? await encodePdf(file) : undefined,
      }
      const label = advance ? 'Record a payment already made to ' + advance.payer : labels[fields.kind]
      if (
        !confirm(
          label +
            ' · ' +
            money(advance?.currency || fields.currency, cents) +
            (attach ? '? This shares the PDF with the coordinating team.' : '? This only records the transaction.'),
        )
      )
        return
      if (advance) await change('reimburse', { ...data, related: advance.id })
      else await change('recordFinance', { ...data, vat: amount(tax) })
    },
  )
}

function exportLedger(entries, voids) {
  const columns = [
    'id',
    'booked',
    'kind',
    'description',
    'party',
    'payer',
    'currency',
    'total',
    'vat_included',
    'reference',
    'note',
    'related',
    'voided_by_entry',
    'recorded_by',
    'recorded_at',
    'document',
    'fingerprint',
    'attached',
  ]
  const cell = (value) => {
    const raw = String(value ?? '')
    const safe = /^[\s\u0000-\u001f]*[=+@\-＝＋＠－]/u.test(raw) ? "'" + raw : raw
    return '"' + safe.replaceAll('"', '""') + '"'
  }
  const lines = entries.map((e) => {
    const row = {
      ...e,
      total: decimal(e.cents),
      vat_included: decimal(e.vat),
      voided_by_entry: voids.get(e.id)?.id,
    }
    return columns.map((k) => cell(row[k])).join(',')
  })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(
    new Blob(['\ufeff' + [columns.join(','), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' }),
  )
  a.download = 'TMM-finance.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

export async function finance(page) {
  if (!app.state.staff) throw Error('Only the coordinating team can view finances.')
  const { entries, today, canWrite } = page ?? await api('finance')
  const { voids, totals, payments } = summary(entries)
  const byId = new Map(entries.map((e) => [e.id, e]))
  const active = entries.filter((e) => e.kind !== 'void' && !voids.has(e.id))
  const outstanding = active.filter((e) => e.kind === 'advance' && e.cents > (payments.get(e.id) || 0))
  const canEdit = app.state.owner && canWrite
  return html`<section class="finance">
    <a href="#queue">← Coordination</a>
    ${heading('Finances', 'Only the coordinating team can see this ledger. Recording a transaction does not transfer money.', 'My TMM')}
    ${Array.from(
      totals,
      ([currency, t]) =>
        html` <h2>All transactions · ${currency}</h2>
          <dl class="finance-summary">
            ${[
              ['Income', t.income],
              ['Expenses', t.cost],
              ['Paid by TMM', t.paid],
              ['Net cash flow', t.income - t.paid],
              ['Awaiting reimbursement', t.due],
            ].map(
              ([label, n]) =>
                html`<div>
                  <dt>${label}</dt>
                  <dd>${money(currency, n)}</dd>
                </div>`,
            )}
          </dl>`,
    )}
    <p class="aside">
      Expenses include costs paid personally. Reimbursing someone reduces cash and the amount owed without
      counting the expense twice.
    </p>
    ${app.state.owner && !canWrite && html`<p class="aside">Sign out and sign in again to record a transaction.</p>`}
    ${
      outstanding.length > 0 &&
      html`<h2>Awaiting reimbursement</h2>
        ${outstanding.map((e) => {
          const due = e.cents - (payments.get(e.id) || 0)
          return html`<article class="row">
            <div class="finance-line"><strong>${e.payer}</strong><b>${money(e.currency, due)}</b></div>
            <p>${e.description} · ${date(e.booked)}</p>
            ${e.note && html`<p class="aside">${e.note}</p>`}
            ${e.attached && receiptLinks(e)}
            ${canEdit && fold('Record a payment already made', entryForm(today, e, due))}
          </article>`
        })}`
    }
    <h2>Ledger</h2>
    ${canEdit && fold('Add income or an expense', entryForm(today))}
    ${
      entries.length === 0
        ? html`<p>No entries yet.</p>`
        : html`<div class="actions">
            ${btn('Download CSV', async () => {
              const latest = await api('finance')
              exportLedger(latest.entries, summary(latest.entries).voids)
            })}
          </div>`
    }
    ${entries.map((e) => {
      const correction = voids.get(e.id)
      const parent = byId.get(e.related)
      const kind = labels[e.kind] || (e.kind === 'reimbursement' ? 'Reimbursement' : 'Correction')
      const repaid = payments.get(e.id) || 0
      return html`<article class="row">
        <p class="eyebrow">${date(e.booked)} · ${kind}${correction ? ' · Voided' : ''}</p>
        <div class="finance-line">
          <h3>${e.description}</h3>
          <b>${e.kind === 'void' ? 'Voided' : money(e.currency, e.cents)}</b>
        </div>
        <p>
          ${e.party} ·
          ${e.reference}${e.payer && ' · Paid by ' + e.payer}${e.kind === 'advance' && !correction && repaid === e.cents ? ' · Reimbursed' : ''}
        </p>
        ${e.attached ? receiptLinks(e) : canEdit && !correction && e.kind !== 'void' && attachForm(e)}
        ${fold(
          'Entry details',
          html`
            ${e.vat > 0 && html`<p>Before VAT ${money(e.currency, e.cents - e.vat)} · VAT ${money(e.currency, e.vat)}</p>`}
            ${parent && html`<p>Related entry · ${parent.reference} · ${date(parent.booked)}</p>`}
            ${e.note && html`<p>${e.note}</p>`}
            ${correction && html`<p>Voided on ${date(correction.booked)} · ${correction.note}</p>`}
            <p class="aside">Recorded by ${e.recorded_by} · ${date(e.recorded_at)}</p>
            ${
              e.document &&
              html`<p>${e.attached ? 'Attached PDF' : 'Fingerprint only'} · ${e.document}</p>
                ${form(
                  'Check file',
                  html`<label
                    ><span>Compare a document on this device</span><input required type="file" name="file"
                  /></label>`,
                  async ({ file }) => {
                    const match = (await fingerprint(file)) === e.fingerprint
                    note(
                      match
                        ? 'This file matches the archived document.'
                        : 'This file differs from the archived document.',
                      !match,
                    )
                  },
                  'line',
                )}`
            }
            ${
              canEdit &&
              !correction &&
              e.kind !== 'void' &&
              !repaid &&
              fold(
                'Correct a mistake',
                form(
                  'Void entry',
                  html` <p>The original stays in the ledger. Add the correct entry separately.</p>
                    ${text('reason', 'Reason for correction', '', { max: 250 })}`,
                  ({ reason }) => {
                    if (confirm('Void this entry? This cannot be undone.'))
                      return change('voidFinance', { related: e.id, id: crypto.randomUUID(), reason })
                  },
                  'danger',
                ),
              )
            }
          `,
        )}
      </article>`
    })}
  </section>`
}
