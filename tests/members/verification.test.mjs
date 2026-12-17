import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { serve } from '../../scripts/members/http.mjs'
import { sample, sampleAddress } from '../../scripts/members/sample.mjs'
import { account, client, password, totp } from './client.mjs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

const capture = async (page, name) => {
  await page.evaluate(() => document.fonts.ready)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name)
  const folder = process.env.TMM_SAMPLE_OUTPUT
  if (folder) {
    await mkdir(folder, { recursive: true })
    await page.screenshot({ path: join(folder, name + '.png') })
  }
}
async function preview(t) {
  const c = await serve({ dist: '.members-dist', debug: true })
  t.after(() => c.stop())
  const code = (await sample(c)).split('#claim=')[1]
  const owner = await account(c, sampleAddress)
  await owner('claim', { code, agree: true })
  const { records } = await owner('records')
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  page.setDefaultTimeout(7500)
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === c.origin ? route.continue() : route.abort(),
  )
  return { c, owner, records, page }
}

test('A sole coordinator sees their pending roles and cannot issue or approve their own certificates', async (t) => {
  const { c, owner, records, page } = await preview(t)
  const { me } = await owner('state')
  await c.pool.query(
    "UPDATE recognition SET state='draft',approved_by=NULL,issued_name=NULL WHERE person=$1",
    [me.id],
  )
  assert.deepEqual(await owner('records'), { records: [] })
  const setup = await owner('enroll', { password })
  await owner('challenge', { code: totp(setup.key), recovery: false })
  await c.pool.query('INSERT INTO staff(person) VALUES ($1)', [me.id])
  const info = await owner('records')
  assert.equal(info.needsReviewer, true)
  assert.deepEqual(
    info.pending.map((r) => r.role),
    ['lead', 'moderator'],
  )
  assert.deepEqual(info.records, [])
  const record = records[0].id
  await owner('review', { record, decision: 'offer' }, 403)
  await owner('respond', { record, accept: true }, 404)
  await owner('certificatePdf', { record }, 404)
  await owner('logout')
  await page.goto(c.origin + '/my-tmm/')
  await page.locator('input[name=email]').fill(sampleAddress)
  await page.locator('input[name=password]').fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByLabel('Six-digit authenticator code').fill(totp(setup.key))
  await page.getByRole('button', { name: 'Verify authenticator' }).click()
  await page.getByText(/needs a second coordinator/).waitFor()
  await capture(page, 'pending-home')
  await page.locator('.tabs a[href="#records"]').click()
  await page.getByRole('heading', { name: 'Certificates', exact: true }).waitFor()
  await page.getByText('Awaiting independent review').waitFor()
  assert.equal(await page.getByText('Download original PDF').count(), 0)
  await page.setViewportSize({ width: 320, height: 800 })
  await capture(page, 'pending-mobile')
  await page.getByText('Guide to badges and downloads →').click()
  await page.waitForURL(c.origin + '/community/recognition/#downloads')
  await page.locator('#downloads').getByText('Download original PDF').waitFor()
})

test('The verifier checks original bytes, scope and live status without uploading the PDF', async (t) => {
  const { c, owner, records, page } = await preview(t)
  const anon = client(c)
  const record = records[0].id
  const path = c.origin + '/verify/'
  const download = async (record) => Buffer.from((await owner('certificatePdf', { record })).pdf, 'base64')
  const checkFile = async (buffer) => {
    await page
      .locator('input[type=file]')
      .setInputFiles({ name: 'example.pdf', mimeType: 'application/pdf', buffer })
  }
  const sent = []
  page.on('request', (req) => {
    if (req.method() === 'POST') sent.push(req.postDataJSON())
  })
  await anon('certificatePdf', { record }, 401)
  await owner('certificatePdf', { record }, 404)
  await owner('certificatePdf', { record, name: 'Someone else' }, 400)
  for (const r of records) await owner('respond', { record: r.id, accept: true })
  const privatePdf = await download(record)
  assert.ok(!privatePdf.includes(record))
  const review = await owner('issueLink', { record, days: 1 })
  assert.ok(!privatePdf.includes('review='))
  await page.goto(c.origin + '/community/')
  await page.locator('.paths a[href="/community/recognition/"]').click()
  await page.locator('figure img').evaluate((img) => img.decode())
  await capture(page, 'recognition')
  await page.locator('main header a[href="/verify/"]').click()
  await page.getByRole('heading', { name: 'Verify a certificate' }).waitFor()
  await capture(page, 'verify-home')
  await checkFile(privatePdf)
  await page.getByText(/This PDF is private/).waitFor()
  assert.equal(sent.length, 0)
  await page.goto(review.url)
  await checkFile(privatePdf)
  await page.getByText('Original PDF confirmed').waitFor()
  assert.ok(!page.url().includes('review='))
  assert.equal(await page.locator('.qr').count(), 0)
  await owner('expireLink', { record })
  await checkFile(privatePdf)
  await page.getByText('This item is unavailable.').waitFor()
  assert.equal(await page.locator('.certificate').count(), 0)
  await owner('share', { record, visible: true })
  const original = await download(record)
  assert.ok(original.includes(record))
  await page.goto(path)
  await page.getByLabel('Certificate ID or public TMM link').fill('https://invalid.example/verify/#' + record)
  await page.getByText('Look up record').click()
  await page.getByText(/Enter the certificate ID/).waitFor()
  await page.getByLabel('Certificate ID or public TMM link').fill(record)
  await page.getByText('Look up record').click()
  await page.locator('.qr').waitFor()
  assert.equal(await page.locator('.file-result').count(), 0)
  await page.locator('a[href="/verify/"]').first().click()
  await checkFile(original)
  await page.getByText('Original PDF confirmed').waitFor()
  assert.equal(page.url(), path + '#' + record)
  await capture(page, 'pdf-confirmed')
  const tampered = Buffer.from(original)
  tampered[20] ^= 1
  await checkFile(tampered)
  await page.getByText('PDF could not be authenticated').waitFor()
  assert.equal(await page.getByText('Original PDF confirmed').count(), 0)
  assert.equal(await page.getByText('TMM issued this record').count(), 0)
  assert.equal(await page.getByText('Print a copy').count(), 0)
  await capture(page, 'pdf-mismatch')
  const previous = await page.locator('.file-result').elementHandle()
  await checkFile(await download(records[1].id))
  await previous.waitForElementState('hidden')
  await page.getByText('PDF could not be authenticated').waitFor()
  await checkFile(original)
  await page.getByText('Original PDF confirmed').waitFor()
  await checkFile(Buffer.from('not a PDF'))
  await page.getByText(/This file cannot be authenticated/).waitFor()
  assert.equal(await page.locator('.file-result:visible').count(), 0)
  assert.ok(sent.every((body) => JSON.stringify(body).length < 340 && !JSON.stringify(body).includes('%PDF')))
  await page.goto(c.origin + '/my-tmm/#verify/' + record)
  await page.locator('.qr').waitFor()
  await page.setViewportSize({ width: 320, height: 810 })
  await capture(page, 'verify-mobile')
  await owner('share', { record, visible: false })
  await checkFile(original)
  await page.getByText('Unable to verify this record').waitFor()
  assert.equal(await page.locator('.certificate').count(), 0)
  await page.goto(path)
  await capture(page, 'lookup-mobile')
})
