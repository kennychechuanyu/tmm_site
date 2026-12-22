import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { serve } from '../../scripts/members/http.mjs'
import { sandbox } from '../../scripts/members/sandbox.mjs'
import { prepareInaugural } from '../../scripts/members/inaugural.mjs'
import { appointOwner } from '../../scripts/members/network-owner.mjs'
import { queries } from '../../members/core.mjs'
import { createClaimCode } from '../../members/people.mjs'
import { account, client, code, password, totp } from './client.mjs'

const guestEmail = 'listener@example.test'
const listener = 'Zoë Łukasz'
async function sample(t) {
  const c = await serve({ dist: '.members-dist', debug: true })
  t.after(() => c.stop())
  const db = queries(c.pool)
  const ownerEmail = 'owner@example.test'
  const owner = await account(c, ownerEmail)
  const person = await db.one("SELECT id FROM person WHERE legacy_key='kenny-yu'")
  const invite = await createClaimCode({ ...c, ...db }, person.id, ownerEmail)
  await owner('claim', { code: invite, agree: true })
  const setup = await owner('enroll', { password })
  await owner('challenge', { code: totp(setup.key), recovery: false })
  await db.one('INSERT INTO staff(person) VALUES ($1)', person.id)
  await appointOwner(c.pool, person.id, ownerEmail, true)
  await owner('logout')
  await owner('login', { email: ownerEmail, password })
  await owner('challenge', { code: totp(setup.key), recovery: false })
  const { me } = await owner('state')
  for (const item of (await owner('records')).pending) {
    await owner('approveOwnRecord', { record: item.id, profileVersion: me.profile_version })
  }
  const contacts = await db.all(
    `SELECT DISTINCT p.name, p.legacy_key||'@example.test' AS email FROM person p
    JOIN recognition r ON r.person=p.id WHERE r.person<>$1`,
    person.id,
  )
  const member = await db.one(
    'SELECT name FROM person WHERE legacy_key IS NOT NULL AND id NOT IN (SELECT person FROM recognition) ORDER BY name LIMIT 1',
  )
  const attendees = [
    { name: listener, email: guestEmail, roster: false },
    { name: member.name, email: 'reader@example.test', roster: true },
  ]
  return { c, owner, db, input: { contacts, attendees, ownerEmail } }
}

test('Programme approval checks every role, preserves previous issues and never sends invitations', async (t) => {
  const { c, owner, db, input } = await sample(t)
  const expected = {
    service: 26,
    contributors: 25,
    attendance: 2,
    existing: 1,
    privateGuests: 1,
    matches: 27,
  }
  const mail = c.inbox.length
  await assert.rejects(prepareInaugural({ ...c, pool: c.runtime }, input, true))
  await assert.rejects(prepareInaugural(c, { ...input, contacts: input.contacts.slice(1) }, true))
  await assert.rejects(
    prepareInaugural(c, { ...input, attendees: [...input.attendees, ...input.attendees] }, true),
  )
  assert.deepEqual(await prepareInaugural(c, input), expected)
  assert.equal((await db.one("SELECT count(*)::int n FROM recognition WHERE state='draft'")).n, 26)
  assert.deepEqual(await prepareInaugural(c, input, true), expected)
  await assert.rejects(prepareInaugural(c, input, true))
  assert.equal((await owner('records')).records.filter((r) => r.self_approved).length, 2)
  assert.equal((await db.one('SELECT count(*)::int n FROM notification')).n, 0)
  assert.equal((await db.one('SELECT count(*)::int n FROM invitation WHERE used IS NULL')).n, 0)
  assert.equal(c.inbox.length, mail)
  const post = await account(c, 'niels-vanhasbroeck@example.test')
  const { match } = await post('eventMatch')
  assert.deepEqual(match.roles, ['co', 'moderator'])
  await post('join', { name: 'Another name', institution: 'Independent', group:'Field',interests:'Test',agree: true }, 409)
  await post('connectEvent', { match: match.id, agree: true, visibility: 'private' }, 400)
  await post('connectEvent', { match: match.id, agree: true })
  assert.equal((await post('state')).me.visibility, 'public')
  assert.equal((await post('state')).profileGuide, 'linked')
  const result = await post('records')
  assert.deepEqual(
    result.records.map((r) => r.state),
    ['offered', 'offered'],
  )
  const anon = client(c)
  for (const r of result.records) await anon('verify', { record: r.id }, 404)
  const maria = await account(c, 'maria-robinson@example.test')
  assert.deepEqual((await maria('eventMatch')).match.roles, ['co'])
  const member = await account(c, 'reader@example.test')
  assert.equal((await member('eventMatch')).match.status, 'member')
})

test('Email matching is private and single use. Guests can check and download proof of attendance', async (t) => {
  const { c, db, input } = await sample(t)
  await prepareInaugural(c, input, true)
  const anon = client(c)
  await anon('eventMatch', {}, 401)
  const row = await db.one('SELECT * FROM event_claim WHERE person IS NULL')
  assert.ok(!row.guest_name.includes(listener))
  assert.ok(!JSON.stringify(row).includes(guestEmail))
  assert.equal(await db.one('SELECT id FROM person WHERE name=$1', listener), undefined)
  const other = await account(c, 'unmatched@example.test')
  assert.equal((await other('eventMatch')).match, null)
  await other('eventMatch', { email: guestEmail }, 400)
  await other('connectEvent', { match: row.id, agree: true }, 404)
  const post = await account(c, guestEmail)
  const { match } = await post('eventMatch')
  assert.equal(match.name, listener)
  await post('connectEvent', { match: match.id, name: 'Altered', agree: true }, 400)
  await post('connectEvent', { match: match.id, agree: false }, 400)
  await post('connectEvent', { match: match.id, agree: true, visibility: 'public' })
  assert.equal((await post('state')).profileGuide, undefined)
  await post('connectEvent', { match: match.id, agree: true }, 403)
  const { me } = await post('state')
  assert.equal(me.status, 'guest')
  assert.equal(me.visibility, 'private')
  assert.equal(await db.one('SELECT id FROM event_claim WHERE id=$1', row.id), undefined)
  const [offer] = (await post('records')).records
  assert.equal(offer.role, 'attendance')
  assert.equal(offer.state, 'offered')
  assert.equal(offer.issued_name, listener)
  assert.equal(offer.detail, 'Attended the online event on 15 October 2026.')
  const record = offer.id
  await post('certificatePdf', { record }, 404)
  await post('respond', { record, accept: true })
  await other('certificatePdf', { record }, 403)
  const { pdf } = await post('certificatePdf', { record })
  assert.ok(Buffer.from(pdf, 'base64').toString('ascii', 0, 4) === '%PDF')
  await anon('verify', { record }, 404)
  await post('share', { record, visible: true })
  const result = await anon('verify', { record })
  assert.equal(result.record.role, 'attendance')
  assert.equal(result.record.self_approved, false)
  assert.ok(!(await anon('directory', { publicOnly: true })).people.some((p) => p.name === listener))
  await post('share', { record, visible: false })
  await anon('verify', { record }, 404)
})

test('A visitor can start at the event and collect a private attendance PDF without joining', async (t) => {
  const { c, input } = await sample(t)
  await prepareInaugural(c, input, true)
  await c.pool.query('DELETE FROM "rateLimit"')
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } })
  page.setDefaultTimeout(7500)
  await page.route('**/*', (r) => (new URL(r.request().url()).origin === c.origin ? r.continue() : r.abort()))
  const field = (name) => page.locator('input[name="' + name + '"]').first()
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.goto(c.origin + '/events/interpretability-panel/')
  await page.getByText('Get your certificate →').click()
  await page.locator('#inaugural a[href="/my-tmm/#attendance/create"]').click()
  await field('email').fill(guestEmail)
  await button('Send verification code').click()
  await field('otp').waitFor()
  await field('otp').fill(code(c, guestEmail))
  await field('password').fill(password)
  await button('Save password').click()
  await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor()
  await field('password').fill(password)
  await button('Sign in').click()
  await page.getByRole('heading', { name: listener }).waitFor()
  await field('agree').check()
  await button('Link to my account').click()
  await button('Accept certificate').click()
  const file = page.waitForEvent('download')
  await button('Download certificate (PDF)').click()
  assert.match((await file).suggestedFilename(), /\.pdf$/)
  await page.getByText('View certificate').click()
  await page.getByRole('heading', { name: 'Certificate of Attendance' }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
})

test('Unmatched attendees request a private review and only another coordinator can approve it', async (t) => {
  const { c, db, owner, input } = await sample(t)
  await prepareInaugural(c, input, true)
  await db.one("UPDATE event_claim SET expires=now()-interval '1 minute' WHERE person IS NULL")
  const post = await account(c, guestEmail)
  assert.equal((await post('eventMatch')).match, null)
  await post('requestAttendance', { detail: 'My event details', agree: true })
  const req = (await owner('queue')).requests.find((r) => r.kind === 'attendance review')
  const data = { ticket: req.id, verified: true, name: 'Example Person' }
  await post('attendanceReview', data, 403)
  await owner('attendanceReview', { ...data, verified: false }, 400)
  await owner('attendanceReview', data)
  await owner('attendanceReview', data, 404)
  assert.equal((await post('records')).records[0].state, 'offered')
  assert.equal((await post('state')).me.status, 'guest')
})

test('A full email budget explains when to retry without creating an account', async (t) => {
  const c = await serve({ config: { ...(await sandbox()), mailLimit: 1 } })
  t.after(() => c.stop())
  await c.pool.query("INSERT INTO delivery(attempted_at) VALUES(now()-interval '23 hours')")
  const user = client(c)
  const result = await user('start', { email: guestEmail, create: true }, 429)
  assert.match(result.error, /about 60 minutes/)
  assert.equal((await c.pool.query('SELECT id FROM "user" WHERE email=$1', [guestEmail])).rows.length, 0)
  assert.equal(c.inbox.length, 0)
})

test('An account with no match can request attendance review without joining or listing a profile', async (t) => {
  const { c, input } = await sample(t)
  await prepareInaugural(c, input, true)
  const email = 'attendance-only@example.test'
  const post = await account(c, email)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } })
  page.setDefaultTimeout(6500)
  await page.route('**/*', (r) => (new URL(r.request().url()).origin === c.origin ? r.continue() : r.abort()))
  await page.goto(c.origin + '/my-tmm/#attendance')
  await page.locator('input[name=email]').fill(email)
  await page.locator('input[name=password]').fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByRole('heading', { name: 'Attendance certificate', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Join TMM' }).count(), 0)
  await page.locator('textarea[name=detail]').fill('Guest only, testing attendance review.')
  await page.locator('input[name=agree]').check()
  await page.getByRole('button', { name: 'Request attendance review' }).click()
  await page.getByText(/Attendance review pending for/).waitFor()
  const state = await post('state')
  assert.equal(state.me, undefined)
  assert.equal(state.requests.filter((r) => r.kind === 'attendance review').length, 1)
})
