import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { chromium } from 'playwright'
import { serve } from '../../scripts/members/http.mjs'
import { account, client, password, totp } from './client.mjs'
import { appointOwner } from '../../scripts/members/network-owner.mjs'
import { saveBackup, restoreBackup } from '../../scripts/members/backup.mjs'
import { sandbox } from '../../scripts/members/sandbox.mjs'
import { join } from 'node:path'

async function coordinator(c, email, owner = false) {
  const post = await account(c, email)
  await post.seedMember({
    name: owner ? 'Finance Owner' : 'Finance Reviewer',
    institution: 'Example',
    agree: true,
  })
  const setup = await post('enroll', { password })
  await post('challenge', { code: totp(setup.key), recovery: false })
  const { me } = await post('state')
  await c.pool.query('INSERT INTO staff(person) VALUES ($1)', [me.id])
  if (owner) {
    await appointOwner(c.pool, me.id, email, true)
    await post('logout')
    await post('login', { email, password })
    await post('challenge', { code: totp(setup.key), recovery: false })
  }
  return { post, key: setup.key, person: me.id }
}
const item = () => ({
  id: randomUUID(),
  booked: '2025-01-02',
  kind: 'advance',
  currency: 'EUR',
  cents: 1705,
  vat: 205,
  description: 'Workshop materials',
  party: 'Sample supplier',
  payer: 'Example',
  reference: 'EXAMPLE-001',
  note: 'Pending funding',
  document: 'sample.pdf',
  fingerprint: '1'.repeat(64),
})

test('Only authenticated coordinators can see finances and only the appointed owner can post corrections or repayments', async (t) => {
  const c = await serve({ dist: '.members-dist' })
  t.after(() => c.stop())
  const entry = item()
  await client(c)('finance', {}, 401)
  const member = await account(c, 'ordinary@example.test')
  await member.seedMember({ name: 'Ordinary Member', institution: 'Example', agree: true })
  await member('finance', {}, 403)
  const { post: owner } = await coordinator(c, 'test-primary@example.test', true)
  const { post: viewer, person, key } = await coordinator(c, 'test-coord@example.test')
  await viewer('disableTwoFactor', { password, code: totp(key) })
  assert.equal((await viewer('state')).staff, true)
  assert.equal((await viewer('state')).enrolled, false)
  await viewer('recordFinance', entry, 403)
  await c.pool.query(`UPDATE staff SET owner_since=now()-interval '3 hours' WHERE owner_account IS NOT NULL`)
  await c.pool.query(`UPDATE session SET "createdAt"=now()-interval '2 hours'`)
  assert.equal((await owner('finance')).canWrite, true)
  assert.equal((await viewer('finance')).canWrite, false)
  await owner('recordFinance', { ...entry, vat: 2000 }, 400)
  await owner('recordFinance', { ...entry, cents: 1.9 }, 400)
  await owner('recordFinance', { ...entry, booked: '2099-01-01' }, 400)
  await owner('recordFinance', entry)
  await owner('recordFinance', { ...entry, id: randomUUID(), reference: 'OTHER' }, 409)
  await owner('recordFinance', { ...entry, id: randomUUID(), document: '', fingerprint: '' }, 409)
  const record = await viewer('finance')
  assert.equal(record.entries[0].cents, 1705)
  assert.equal(record.entries[0].vat, 205)
  assert.equal(record.entries[0].booked, '2025-01-02')
  const payment = {
    id: randomUUID(),
    related: entry.id,
    cents: 700,
    booked: '2025-10-10',
    reference: 'P-1',
    note: '',
    document: '',
    fingerprint: '',
  }
  await viewer('reimburse', payment, 403)
  await owner('reimburse', payment)
  await owner('reimburse', { ...payment, id: randomUUID(), reference: 'P-2', cents: 1006 }, 409)
  const voidEntry = { related: entry.id, id: randomUUID(), reason: 'Test correction' }
  await owner('voidFinance', voidEntry, 409)
  await owner('voidFinance', { ...voidEntry, related: payment.id, id: randomUUID() })
  await owner('voidFinance', voidEntry)
  await owner('voidFinance', { ...voidEntry, id: randomUUID() }, 409)
  await owner('reimburse', { ...payment, id: randomUUID() }, 409)
  await owner('recordFinance', item())
  const live = (await viewer('finance')).entries
  assert.equal(live.length, 5)
  await c.pool.query('DELETE FROM staff WHERE person=$1', [person])
  await viewer('finance', {}, 403)
  // A session from before the owner's appointment is still ineligible.
  await c.pool.query(`UPDATE session SET "createdAt"=now()-interval '4 hours'`)
  assert.equal((await owner('finance')).canWrite, false)
  await owner('recordFinance', item(), 403)
  await assert.rejects(c.runtime.query('DELETE FROM finance_entry'), { code: '42501' })
  await assert.rejects(c.runtime.query('UPDATE finance_entry SET cents=0'), { code: '42501' })
  const path = join(c.dir, 'finance.tmm-backup')
  await saveBackup(c, path)
  const empty = await sandbox({ empty: true, keys: { secret: c.secret, backupKey: c.backupKey } })
  t.after(() => empty.stop())
  await restoreBackup({ ...empty, origin: c.origin }, path)
  assert.equal((await empty.pool.query('SELECT * FROM finance_entry')).rowCount, 5)
  assert.equal((await empty.pool.query('SELECT * FROM staff')).rowCount, 0)
})

test('The coordination ledger separates advances from cash and shares only explicitly attached documents', async (t) => {
  const c = await serve({ dist: '.members-dist' })
  t.after(() => c.stop())
  const email = 'web-owner@example.test'
  const { post, key } = await coordinator(c, email, true)
  const bytes = await receiptPdf()
  await post('recordFinance', { ...item(), fingerprint: createHash('sha256').update(bytes).digest('hex') })
  await post('logout')
  const browser = await chromium.launch({ channel: 'chromium' })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 375, height: 820 } })
  page.setDefaultTimeout(8500)
  await page.route('**/*', (r) => (new URL(r.request().url()).origin === c.origin ? r.continue() : r.abort()))
  await page.goto(c.origin + '/my-tmm/')
  await page.locator('input[name=email]').fill(email)
  await page.locator('input[name=password]').fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByLabel('Six-digit authenticator code').fill(totp(key))
  await page.getByRole('button', { name: 'Verify authenticator' }).click()
  await page.locator('a[href="#finance"]').first().click()
  await page.getByRole('heading', { name: 'Finances', exact: true }).waitFor()
  const summary = page.locator('.finance-summary dd')
  assert.deepEqual(await summary.allTextContents(), ['€0.00', '€17.05', '€0.00', '€0.00', '€17.05'])
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  await page.getByText('Record a payment already made', { exact: true }).click()
  await page.getByLabel('Payment reference', { exact: true }).fill('P-2')
  page.once('dialog', (d) => d.accept())
  await page.getByRole('button', { name: 'Record reimbursement' }).click()
  await page.getByText('Entry recorded.').waitFor()
  assert.deepEqual(await summary.allTextContents(), ['€0.00', '€17.05', '€17.05', '-€17.05', '€0.00'])
  assert.equal(await page.getByRole('heading', { name: 'Awaiting reimbursement' }).count(), 0)
  await page.getByText('Add income or an expense', { exact: true }).click()
  await page.getByRole('combobox', { name: 'Type' }).selectOption('income')
  await page.getByLabel('What was this for?').fill('Travel award')
  await page.getByLabel('Supplier or source of funds').fill('Sample fund')
  await page.getByLabel('Total including VAT').fill('120,08')
  await page.getByLabel('Document or payment reference').fill('Grant-1')
  const buffer = Buffer.from('private document for fingerprint testing only')
  await page
    .locator('input[name=file]:visible')
    .setInputFiles({ name: 'grant.pdf', mimeType: 'application/pdf', buffer })
  page.once('dialog', (d) => d.accept())
  const sent = page.waitForRequest((r) => r.postDataJSON()?.action === 'recordFinance')
  await page.getByRole('button', { name: 'Record entry', exact: true }).click()
  const data = (await sent).postDataJSON()
  assert.equal(data.fingerprint, createHash('sha256').update(buffer).digest('hex'))
  assert.ok(!JSON.stringify(data).includes('private document'))
  assert.ok(!('file' in data))
  assert.ok(!('pdf' in data))
  await page.getByRole('heading', { name: 'Travel award' }).waitFor()
  assert.deepEqual(await summary.allTextContents(), ['€120.08', '€17.05', '€17.05', '€103.03', '€0.00'])
  const row = page.locator('article.row').filter({ hasText: 'Original PDF matching' }).filter({ hasText: 'Personal advance' })
  await row.getByText('Attach PDF', { exact: true }).click()
  await row.locator('input[type=file]:visible').setInputFiles({
    name: 'workshop.pdf', mimeType: 'application/pdf', buffer: bytes,
  })
  page.once('dialog', (d) => d.accept())
  await page.getByRole('button', { name: 'Attach PDF to this entry' }).click()
  const pdfDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download PDF' }).first().click()
  const received = await pdfDownload
  assert.equal(received.suggestedFilename(), 'workshop.pdf')
  const { readFile } = await import('node:fs/promises')
  assert.deepEqual(await readFile(await received.path()), bytes)
  const popup = page.waitForEvent('popup')
  await page.getByRole('button', { name: 'View PDF' }).first().click()
  const viewer = await popup
  await viewer.waitForURL(/^blob:/, { timeout: 5000 })
  await viewer.locator('link[href*="pdf_embedder.css"], embed[type="application/pdf"]').first()
    .waitFor({ state: 'attached', timeout: 5000 })
  await viewer.close()
  const file = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download CSV' }).click()
  assert.equal((await file).suggestedFilename(), 'TMM-finance.csv')
})

async function receiptPdf() {
  const { default: PDFDocument } = await import('pdfkit')
  const doc = new PDFDocument()
  doc.text('Workshop materials')
  doc.end()
  const chunks = []
  for await (const chunk of doc) chunks.push(chunk)
  return Buffer.concat(chunks)
}

test('Receipts are private, sealed, bound to one ledger entry and included in a restore', async (t) => {
  const c = await serve({ dist: '.members-dist' })
  t.after(() => c.stop())
  const { post: owner } = await coordinator(c, 'finance-primary@example.test', true)
  const { post: reader, person } = await coordinator(c, 'finance-reader@example.test')
  const member = await account(c, 'member@example.test')
  await member.seedMember({ name: 'Member', institution: 'Example', agree: true })
  const bytes = await receiptPdf()
  const pdf = bytes.toString('base64')
  const entry = { ...item(), fingerprint: createHash('sha256').update(bytes).digest('hex') }
  const ref = { entry: entry.id }
  const upload = { ...ref, document: entry.document, pdf }
  await owner('recordFinance', entry)
  await client(c)('financeReceipt', ref, 401)
  await member('financeReceipt', ref, 403)
  await member('attachReceipt', upload, 403)
  await reader('attachReceipt', upload, 403)
  await owner('attachReceipt', { ...upload, document: 'receipt.html' }, 400)
  await owner('attachReceipt', { ...upload, pdf: Buffer.from('not pdf').toString('base64') }, 400)
  await owner('attachReceipt', { ...upload, pdf: Buffer.concat([bytes, Buffer.from('\n')]).toString('base64') }, 409)
  await reader('financeReceipt', ref, 404)
  await owner('attachReceipt', upload)
  await owner('attachReceipt', upload, 409)
  assert.equal((await reader('financeReceipt', ref)).pdf, pdf)
  const ledger = await reader('finance')
  assert.equal(ledger.entries[0].attached, true)
  assert.ok(!JSON.stringify(ledger).includes(pdf))
  const { openReceipt } = await import('../../members/receipts.mjs')
  const row = (await c.pool.query('SELECT * FROM finance_receipt')).rows[0]
  assert.equal(row.sealed.includes(bytes), false)
  assert.throws(() => openReceipt(c.secret, { ...row, entry: randomUUID() }))
  assert.throws(() => openReceipt(c.secret, { ...row, document: 'other.pdf' }))
  await assert.rejects(c.runtime.query('DELETE FROM finance_receipt'), { code: '42501' })
  const another = { ...item(), document: '', fingerprint: '', reference: 'SECOND' }
  await owner('recordFinance', another)
  await owner('attachReceipt', { ...upload, entry: another.id }, 409)
  await c.pool.query('DELETE FROM staff WHERE person=$1', [person])
  await reader('financeReceipt', ref, 403)
  const path = join(c.dir, 'receipts.tmm-backup')
  await saveBackup(c, path)
  const empty = await sandbox({ empty: true, keys: { secret: c.secret, backupKey: c.backupKey } })
  t.after(() => empty.stop())
  await restoreBackup({ ...empty, origin: c.origin }, path)
  const restored = await empty.pool.query('SELECT * FROM finance_receipt')
  assert.equal(restored.rowCount, 1)
  assert.deepEqual(openReceipt(c.secret, restored.rows[0]), bytes)
  await c.pool.query('UPDATE session SET "createdAt"=now()-interval \'20 minutes\'')
  await owner('attachReceipt', { ...upload, entry: another.id }, 403)
})

test('Saving an expense and its PDF is atomic and respects the receipt size limit', async (t) => {
  const c = await serve({ dist: '.members-dist' })
  t.after(() => c.stop())
  const { post: owner } = await coordinator(c, 'finance-primary@example.test', true)
  const headers = { 'x-tmm-view': (await owner('state')).view }
  const bytes = await receiptPdf()
  const entry = item()
  await owner('recordFinance', { ...entry, pdf: bytes.toString('base64') }, 409, headers)
  assert.equal((await owner('finance')).entries.length, 0)
  const pos = bytes.lastIndexOf('startxref')
  const large = Buffer.concat([bytes.subarray(0, pos), Buffer.alloc(3000000 - bytes.length, 32), bytes.subarray(pos)])
  const pdf = large.toString('base64')
  await owner('recordFinance', { ...entry, pdf: pdf + 'AAAA' }, 400, headers)
  await owner('recordFinance', {
    ...entry, pdf, fingerprint: createHash('sha256').update(large).digest('hex'),
  }, 200, headers)
  assert.equal((await owner('financeReceipt', {entry:entry.id})).pdf === pdf, true)
  assert.equal((await owner('finance')).entries.length, 1)
})
