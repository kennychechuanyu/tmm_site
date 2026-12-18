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
  await post('join', {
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

test('Only authenticated coordinators can see finances and only a recent owner can post corrections or repayments', async (t) => {
  const c = await serve({ dist: '.members-dist' })
  t.after(() => c.stop())
  const entry = item()
  await client(c)('finance', {}, 401)
  const member = await account(c, 'ordinary@example.test')
  await member('join', { name: 'Ordinary Member', institution: 'Example', agree: true })
  await member('finance', {}, 403)
  const { post: owner } = await coordinator(c, 'test-primary@example.test', true)
  const { post: viewer, person } = await coordinator(c, 'test-coord@example.test')
  await viewer('recordFinance', entry, 403)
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
  await c.pool.query('UPDATE session SET "createdAt"=now()-interval \'20 minutes\'')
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

test('The coordination ledger separates personal advances from cash and keeps documents on the device', async (t) => {
  const c = await serve({ dist: '.members-dist' })
  t.after(() => c.stop())
  const email = 'web-owner@example.test'
  const { post, key } = await coordinator(c, email, true)
  await post('recordFinance', item())
  await post('logout')
  const browser = await chromium.launch()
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
  await page.getByRole('heading', { name: 'Travel award' }).waitFor()
  assert.deepEqual(await summary.allTextContents(), ['€120.08', '€17.05', '€17.05', '€103.03', '€0.00'])
  const file = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download CSV' }).click()
  assert.equal((await file).suggestedFilename(), 'TMM-finance.csv')
})
