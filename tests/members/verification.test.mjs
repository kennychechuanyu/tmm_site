import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { installationOrigin, networkOrigin } from '../../members/domains.mjs'
import { serve } from '../../scripts/members/http.mjs'
import { sample, sampleAddress } from '../../scripts/members/sample.mjs'
import { appointOwner, installOwnerPolicy, useOwnerPassword } from '../../scripts/members/network-owner.mjs'
import { account, client, password, totp } from './client.mjs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { saveBackup } from '../../scripts/members/backup.mjs'
import { checkRestore } from '../../scripts/members/pilot.mjs'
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
  assert.equal(await page.getByText('Download certificate (PDF)').count(), 0)
  await page.setViewportSize({ width: 320, height: 800 })
  await capture(page, 'pending-mobile')
  await page.getByText('Guide to badges and downloads →').click()
  await page.waitForURL(c.origin + '/community/recognition/#downloads')
  await page.locator('#downloads').getByText('Download certificate (PDF)').waitFor()
})

test('Owner approval is scoped to a post-appointment sign-in, one draft and the appointed account', async (t) => {
  const { c, owner, records, page } = await preview(t)
  await installOwnerPolicy(c.pool)
  const { me } = await owner('state')
  const record = records.find((r) => r.role === 'lead').id
  const second = records.find((r) => r.role === 'moderator').id
  const request = { record, profileVersion: me.profile_version }
  await c.pool.query(
    "UPDATE recognition SET state='draft',approved_by=NULL,issued_name=NULL WHERE person=$1",
    [me.id],
  )
  await c.pool.query('INSERT INTO staff(person) VALUES ($1)', [me.id])
  await owner('approveOwnRecord', request, 403)
  const setup = await owner('enroll', { password })
  await owner('challenge', { code: totp(setup.key), recovery: false })
  await owner('approveOwnRecord', request, 403)
  await assert.rejects(appointOwner(c.runtime, me.id, sampleAddress, true), { status: 403 })
  await assert.rejects(appointOwner(c.pool, me.id, 'other@example.test', true), { status: 403 })
  await appointOwner(c.pool, me.id, sampleAddress, true)
  assert.equal((await owner('state')).owner, true)
  assert.equal((await owner('records')).ownerReady, false)
  await owner('approveOwnRecord', request, 403)
  const bypass = () =>
    c.runtime.query(
      "UPDATE recognition SET approved_by=person,state='issued',issued_at=now(),issued_name='Test' WHERE id=$1",
      [second],
    )
  await assert.rejects(bypass(), { code: '23514' })
  await owner('logout')
  await owner('login', { email: sampleAddress, password })
  await owner('challenge', { code: totp(setup.key), recovery: false })
  assert.equal((await owner('records')).ownerReady, true)
  const other = (
    await c.pool.query("SELECT id FROM recognition WHERE person<>$1 AND state='draft' LIMIT 1", [me.id])
  ).rows[0]
  await owner('approveOwnRecord', { ...request, record: other.id }, 404)
  await owner('approveOwnRecord', { ...request, profileVersion: me.profile_version + 1 }, 409)
  await owner('approveOwnRecord', { ...request, role: 'speaker' }, 400)
  await owner('review', { record, decision: 'offer' }, 403)
  await page.goto(c.origin + '/my-tmm/#records')
  await page.locator('input[name=email]').fill(sampleAddress)
  await page.locator('input[name=password]').fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByLabel('Six-digit authenticator code').fill(totp(setup.key))
  await page.getByRole('button', { name: 'Verify authenticator' }).click()
  await page.getByText('Review your own service').waitFor()
  const mailCount = c.inbox.length
  await capture(page, 'owner-review')
  await page.setViewportSize({ width: 320, height: 820 })
  await capture(page, 'owner-mobile')
  page.once('dialog', (d) => d.accept())
  await page
    .locator('.owner-role')
    .filter({ hasText: 'Lead Organizer' })
    .getByRole('button', { name: 'Approve and issue privately' })
    .click()
  await page.getByText('Download certificate (PDF)').waitFor()
  const approvalTerms = /approv|network owner|coordinator/i
  assert.doesNotMatch(await page.locator('.record-role').first().textContent(), approvalTerms)
  await page.getByRole('link', { name: 'View certificate', exact: true }).click()
  await page.locator('.certificate .cert-issuer').waitFor()
  assert.doesNotMatch(await page.locator('.certificate').textContent(), approvalTerms)
  await capture(page, 'owner-certificate')
  await owner('approveOwnRecord', request, 404)
  const result = await owner('records')
  assert.deepEqual(
    result.pending.map((r) => r.id),
    [second],
  )
  assert.equal(result.records[0].self_approved, true)
  assert.equal(result.records[0].visible, false)
  assert.equal(c.inbox.length, mailCount)
  const audit = await c.pool.query('SELECT action FROM audit WHERE target=$1 AND actor=$2 ORDER BY action', [
    record,
    me.id,
  ])
  assert.deepEqual(
    audit.rows.map((r) => r.action),
    ['issue', 'owner.self-approve'],
  )
  const pdf = async () => Buffer.from((await owner('certificatePdf', { record })).pdf, 'base64')
  const checkFile = async () => {
    await page
      .locator('input[type=file]')
      .setInputFiles({ name: 'test.pdf', mimeType: 'application/pdf', buffer: await pdf() })
    await page.getByText('Original PDF confirmed').waitFor()
    const result = page.locator('.verify-result')
    await result.getByText('A second coordinator’s approval was not required.').waitFor()
    assert.doesNotMatch(await result.textContent(), /self-approved|network owner/i)
    assert.doesNotMatch(await page.locator('.certificate').textContent(), approvalTerms)
  }
  assert.ok(!(await pdf()).includes(record))
  const link = await owner('issueLink', { record, days: 1 })
  await page.goto(link.url)
  await checkFile()
  await assert.rejects(c.runtime.query("UPDATE recognition SET issued_name='Other' WHERE id=$1", [record]), {
    code: '23514',
  })
  const folder = await mkdtemp(join(tmpdir(), 'tmm-owner-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const backup = join(folder, 'owner.tmm-backup')
  await saveBackup(c, backup)
  const restored = await checkRestore(c, backup)
  assert.equal(restored.staff, 0)
  assert.equal(restored.exposed, 0)
  assert.equal(restored.sessions, 0)
  await c.pool.query('UPDATE session SET "createdAt"=now()-interval \'16 minutes\' WHERE "userId"=$1', [
    me.account,
  ])
  assert.equal((await owner('records')).ownerReady, false)
  await owner('approveOwnRecord', { ...request, record: second }, 403)
  await appointOwner(c.pool, me.id, null, false)
  assert.equal((await owner('state')).owner, false)
  await owner('approveOwnRecord', { ...request, record: second }, 403)
  await assert.rejects(bypass(), { code: '23514' })
  await owner('share', { record, visible: true })
  await page.goto(c.origin + '/verify/')
  await checkFile()
  await capture(page, 'owner-verification')
})

test('A recovery code does not unlock approval for the network owner', async (t) => {
  const { c, owner, records } = await preview(t)
  const { me } = await owner('state')
  const record = records[0].id
  await c.pool.query("UPDATE recognition SET state='draft',approved_by=NULL,issued_name=NULL WHERE id=$1", [
    record,
  ])
  const setup = await owner('enroll', { password })
  await owner('challenge', { code: totp(setup.key), recovery: false })
  await c.pool.query('INSERT INTO staff(person) VALUES ($1)', [me.id])
  await appointOwner(c.pool, me.id, sampleAddress, true)
  await owner('logout')
  const recovered = client(c)
  await recovered('login', { email: sampleAddress, password })
  await recovered('challenge', { code: setup.backupCodes[0], recovery: true })
  assert.equal((await recovered('state')).owner, false)
  await recovered('approveOwnRecord', { record, profileVersion: me.profile_version }, 403)
})

test('Both production hosts accept older verification links and display the official certificate address', async (t) => {
  const { c, owner, records, page } = await preview(t)
  const record = records[0].id
  await owner('respond', { record, accept: true })
  await owner('share', { record, visible: true })
  const verified = await client(c)('verify', { record })

  // Emulate both hostnames while serving only local fixtures and built assets.
  for (const [site, other] of [[installationOrigin, networkOrigin], [networkOrigin, installationOrigin]]) {
    await page.route(site + '/**', async (route) => {
      const request = route.request()
      const { pathname } = new URL(request.url())
      if (pathname === '/api/members') {
        assert.deepEqual(request.postDataJSON(), { action: 'verify', record })
        return route.fulfill({ json: verified })
      }
      return route.fulfill({ response: await page.request.get(c.origin + pathname) })
    })
    await page.goto(site + '/verify/')
    await page.getByLabel('Certificate ID or public TMM link').fill(other + '/verify/#' + record)
    await page.getByText('Look up record').click()
    await page.locator('.certificate .qr').waitFor()
    assert.equal(await page.locator('.cert-copy span:last-child').textContent(), 'tmmpsych.org')
    assert.equal(await page.locator('.cert-foot a').getAttribute('href'), networkOrigin + '/verify/#' + record)
    assert.doesNotMatch(await page.locator('.certificate').textContent(), /vercel\.app/)
  }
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

test('Password sign-in is scoped to the current owner and a newly issued session', async (t) => {
  const { c, owner, records, page } = await preview(t)
  const { me } = await owner('state')
  const record = records.find((r) => r.role === 'lead').id
  await c.pool.query("UPDATE recognition SET state='draft',approved_by=NULL,issued_name=NULL WHERE id=$1", [
    record,
  ])
  const setup = await owner('enroll', { password })
  await owner('challenge', { code: totp(setup.key), recovery: false })
  await c.pool.query('INSERT INTO staff(person) VALUES ($1)', [me.id])
  await assert.rejects(useOwnerPassword(c.pool, me.id, sampleAddress), {
    status: 403,
  })
  await appointOwner(c.pool, me.id, sampleAddress, true)
  const pending = client(c)
  const credentials = { email: sampleAddress, password }
  assert.equal((await pending('login', credentials)).challenge, true)
  await assert.rejects(useOwnerPassword(c.runtime, me.id, sampleAddress), {
    status: 403,
  })
  await assert.rejects(useOwnerPassword(c.pool, me.id, 'other@example.test'), {
    status: 403,
  })
  await useOwnerPassword(c.pool, me.id, sampleAddress)
  assert.equal((await owner('state')).me, undefined)
  assert.equal((await c.pool.query('SELECT 1 FROM "twoFactor" WHERE "userId"=$1', [me.account])).rowCount, 0)
  await pending('challenge', { code: setup.backupCodes[0], recovery: true }, 400)
  await c.pool.query('DELETE FROM "rateLimit"')
  const post = client(c)
  const sent = c.inbox.length
  await post('sendCode', { email: sampleAddress })
  assert.equal(c.inbox.length, sent)
  await post('codeLogin', { email: sampleAddress, otp: '01234567' }, 400)
  await post('login', { ...credentials, password: 'wrong-password' }, 400)
  assert.deepEqual(await post('login', credentials), { challenge: false })
  await c.pool.query(`UPDATE staff SET owner_since=now()-interval '6 hours',
    owner_password_since=now()-interval '5 hours' WHERE person=$1`, [me.id])
  await c.pool.query(`UPDATE session SET "createdAt"=now()-interval '4 hours' WHERE "userId"=$1`, [me.account])
  const state = await post('state')
  assert.equal(state.enrolled, false)
  assert.equal(state.strong, false)
  assert.equal(state.owner, true)
  assert.equal((await post('finance')).canWrite, true)
  assert.equal((await post('queue')).ownerReady, true)
  await post('approveOwnRecord', {
    record,
    profileVersion: me.profile_version,
  })
  await c.pool.query('UPDATE session SET owner_password=false WHERE "userId"=$1', [me.account])
  await post('finance', {}, 403)
  await page.goto(c.origin + '/my-tmm/')
  await page.locator('input[name=email]').fill(sampleAddress)
  await page.locator('input[name=password]').fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.locator('a[href="#finance"]').first().click()
  await page.getByRole('heading', { name: 'Finances', exact: true }).waitFor()
  await c.pool.query('DELETE FROM "rateLimit"')
  await page.setViewportSize({ width: 375, height: 812 })
  const settings = async () => {
    await page.locator('button.workspace-menu').click()
    await page.locator('a[href="#settings"]').first().click()
  }
  await settings()
  await page.getByText('Two-step sign-in · Off').waitFor()
  await page.getByText('Set up two-step sign-in', { exact: true }).click()
  await page.getByLabel('My TMM password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Generate setup key' }).click()
  const key = await page.locator('.two-step code').textContent()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  await page.getByLabel('Six-digit authenticator code').fill(totp(key))
  await page.getByRole('button', { name: 'Verify authenticator' }).click()
  await page.getByText('Two-step sign-in · On').waitFor()
  await page.getByText('Turn off two-step sign-in', { exact: true }).click()
  await page.getByLabel('My TMM password', { exact: true }).fill(password)
  await page.getByLabel('Six-digit authenticator code').fill(totp(key))
  await page.getByRole('button', { name: 'Confirm and turn off' }).click()
  await page.getByText('Two-step sign-in · Off').waitFor()
  await page.locator('a[href="#queue"]').first().click()
  await page.getByRole('heading', {name:'Review inbox'}).waitFor()
  await page.locator('button.workspace-menu').click()
  await page.locator('a[href="#finance"]').first().click()
  await page.getByText('Add income or an expense').waitFor()
  await appointOwner(c.pool, me.id, null, false)
  assert.equal(
    (await c.pool.query('SELECT owner_password_since FROM staff WHERE person=$1', [me.id])).rows[0]
      .owner_password_since,
    null,
  )
  await c.pool.query('DELETE FROM "rateLimit"')
  const after = client(c)
  await after('login', credentials)
  assert.equal((await after('state')).staff, true)
  assert.equal((await after('state')).owner, false)
  assert.equal((await after('finance')).canWrite, false)
})
