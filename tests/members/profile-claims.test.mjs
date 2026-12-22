import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { serve } from '../../scripts/members/http.mjs'
import { sandbox } from '../../scripts/members/sandbox.mjs'
import { sample, sampleAddress } from '../../scripts/members/sample.mjs'
import { appointOwner } from '../../scripts/members/network-owner.mjs'
import { MemberError, queries } from '../../members/core.mjs'
import { deliverPending } from '../../members/mail.mjs'
import { recipientKey } from '../../members/event-claims.mjs'
import { createClaimCode } from '../../members/people.mjs'
import { account, client, code, password, totp } from './client.mjs'

const oldAddress = 'former@example.test'
const newAddress = 'current@example.test'
const name = 'Niels Vanhasbroeck'
const setup = async (t, config) => {
  const c = await serve({ dist: '.members-dist', debug: true, config })
  t.after(() => c.stop())
  const db = queries(c.pool)
  const owner = await account(c, sampleAddress)
  const invite = (await sample(c)).split('#claim=')[1]
  await owner('claim', { code: invite, agree: true, visibility: 'public' })
  const { me } = await owner('state')
  const { key } = await owner('enroll', { password })
  await owner('challenge', { code: totp(key), recovery: false })
  await db.one('INSERT INTO staff(person) VALUES($1)', me.id)
  await appointOwner(c.pool, me.id, sampleAddress, true)
  await owner('logout')
  await owner('login', { email: sampleAddress, password })
  await owner('challenge', { code: totp(key), recovery: false })
  const person = await db.one("SELECT * FROM person WHERE legacy_key='niels-vanhasbroeck'")
  await db.one(
    `UPDATE recognition SET approved_by=$1,state='offered',issued_name=$2 WHERE person=$3`,
    me.id,
    name,
    person.id,
  )
  await db.one(
    `INSERT INTO event_claim(activity,person,recipient,approved_by)
    SELECT id,$1,$2,$3 FROM activity WHERE inaugural`,
    person.id,
    recipientKey(c.secret, oldAddress),
    me.id,
  )
  return { c, owner, key, person, db }
}
const choice = async (post, who = name) => {
  const p = (await post('claimOptions')).people.find((p) => p.name === who)
  return { person: p.id, stamp: p.stamp, agree: true }
}
const action = ({ ticket, revision }, decision = { type: 'approve', verified: true }) => ({
  ticket,
  revision,
  decision,
})
const answer = ({ ticket, revision }, response = { type: 'withdraw' }) => ({ ticket, revision, response })

test('Only the owner can approve a verified profile claim. Other claims, links and old matches close atomically', async (t) => {
  const { c, owner, person, db } = await setup(t)
  await c.pool.query(`UPDATE staff SET owner_since=now()-interval '5 hours' WHERE owner_account IS NOT NULL`)
  await c.pool.query(`UPDATE session SET "createdAt"=now()-interval '4 hours'`)
  const other = await account(c, 'another@example.test')
  const post = await account(c, newAddress)
  const old = await account(c, oldAddress)
  const staff = await account(c, 'coordinator@example.test')
  await staff.seedMember({ name: 'Another coordinator', institution: 'Lab', agree: true })
  const setup2 = await staff('enroll', { password })
  await staff('challenge', { code: totp(setup2.key), recovery: false })
  await db.one('INSERT INTO staff(person) VALUES($1)', (await staff('state')).me.id)
  const anon = client(c)
  await anon('claimOptions', {}, 401)
  const options = await post('claimOptions')
  const p = options.people.find((p) => p.id === person.id)
  const publicProfile = async () => (await anon('person', { person: p.id, publicOnly: true })).person
  assert.equal((await publicProfile()).claimable, true)
  assert.deepEqual(Object.keys(p).sort(), ['id', 'institution', 'name', 'stamp'])
  assert.ok(!JSON.stringify(options).includes('Marcel Binz'))
  const input = await choice(post)
  const invitation = await createClaimCode({ ...c, ...db }, person.id, oldAddress)
  const mail = c.inbox.length
  await post('requestProfile', { ...input, agree: false }, 400)
  await post(
    'requestProfile',
    { ...input, person: (await db.one("SELECT id FROM person WHERE status='guest' LIMIT 1")).id },
    409,
  )
  await post('requestProfile', await choice(post, 'Kenny Yu'), 409)
  await other('requestProfile', input, 409)
  await post('requestProfile', input)
  await post('requestProfile', input, 409)
  await post('join', { name: 'New Person', institution: 'Lab',group:'Field',interests:'Test', agree: true }, 409)
  await post('records', {}, 403)
  await other('requestProfile', await choice(other))
  const pending = (await post('claimOptions')).pending
  assert.ok(!('stamp' in pending))
  assert.equal((await owner('state')).claimCount, 2)
  const q = await owner('queue')
  assert.equal(q.claims.length, 2)
  assert.deepEqual(q.claims[0].roles, ['co', 'moderator'])
  assert.equal(q.claims[0].email, newAddress)
  assert.equal((await staff('queue')).claims, undefined)
  assert.ok(!JSON.stringify((await staff('queue')).requests).includes(newAddress))
  await post('reviewProfile', action(pending), 403)
  await staff('reviewProfile', action(pending), 403)
  await staff('invite', { person: p.id, email: newAddress, verified: true }, 403)
  await owner('resolve', { ticket: pending.ticket }, 404)
  await other('respondProfile', answer(pending), 404)
  await owner('reviewProfile', action(pending, { type: 'approve' }), 400)
  assert.equal(c.inbox.length, mail)
  const clarification = await owner('reviewProfile', action(pending, { type: 'clarify', message: 'Which group did you organize?' }))
  assert.match(clarification.note, /Email sent/)
  assert.equal(c.inbox.length, mail + 1)
  assert.equal(c.inbox.at(-1).to, newAddress)
  assert.match(c.inbox.at(-1).subject, /question/)
  assert.ok(c.inbox.at(-1).text.includes(c.origin + '/my-tmm/#claim/status'))
  await owner('reviewProfile', action(pending), 409)
  const question = (await post('claimOptions')).pending
  await owner('reviewProfile', action(question), 409)
  await post('respondProfile', answer(question, { type: 'reply', message: 'The panel' }))
  await post('respondProfile', answer(question), 409)
  const reply = (await owner('queue')).claims.find((r) => r.ticket === pending.ticket)
  assert.equal(reply.answer, 'The panel')
  const approval = await owner('reviewProfile', action(reply))
  assert.match(approval.note, /Email sent/)
  await owner('reviewProfile', action(reply), 404)
  const state = await post('state')
  assert.equal(state.me.id, p.id)
  assert.equal(state.me.visibility, 'public')
  assert.deepEqual(state.me.profile, person.profile)
  assert.equal(state.me.photo, person.photo)
  assert.ok(!state.owner && !state.staff && !state.organizer)
  assert.equal(state.requests[0].claim_status, 'approved')
  assert.equal(state.profileGuide, 'linked')
  assert.equal((await other('claimOptions')).previous, 'closed')
  assert.equal((await old('eventMatch')).match, null)
  await old('claim', { code: invitation, agree: true }, 404)
  assert.equal((await anon('person', { person: p.id, publicOnly: true })).records.length, 0)
  const linked = await publicProfile()
  assert.equal(linked.claimable, false)
  assert.ok(!('account' in linked || 'email' in linked))
  const records = (await post('records')).records
  assert.equal(records.length, 2)
  assert.ok(records.every((r) => !r.visible && r.state === 'offered'))
  assert.equal(
    (await db.one("SELECT count(*)::int AS n FROM audit WHERE action='profile.claim.approved'")).n,
    1,
  )
  assert.equal((await db.one('SELECT count(*)::int AS n FROM notification')).n, 0)
  assert.equal(await deliverPending(c), 0)
  assert.equal(c.inbox.length, mail + 2)
  assert.equal(c.inbox.at(-1).to, newAddress)
  assert.match(c.inbox.at(-1).subject, /profile is connected/)
  assert.ok(c.inbox.at(-1).text.includes(c.origin + '/my-tmm/#profile'))
  assert.ok(c.inbox.at(-1).text.includes(c.origin + '/my-tmm/#records'))
  for (const { text } of c.inbox.slice(mail)) {
    for (const value of [name, oldAddress, pending.ticket, pending.revision, 'Which group', 'The panel', '#claim='])
      assert.ok(!text.includes(value))
  }
})

test('Declining a valid request sends one decision with a private link to the applicant', async (t) => {
  const { c, owner } = await setup(t)
  const user = await account(c, newAddress)
  const before = c.inbox.length
  await user('requestProfile', await choice(user))
  const pending = (await user('claimOptions')).pending
  const decline = action(pending, { type: 'decline' })
  await owner('reviewProfile', decline)
  await owner('reviewProfile', decline, 404)
  assert.equal(c.inbox.length, before + 1)
  const mail = c.inbox.at(-1)
  assert.equal(mail.to, newAddress)
  assert.match(mail.subject, /declined/)
  assert.ok(mail.text.includes(c.origin + '/my-tmm/#claim/status'))
  assert.match(mail.text, /Ask for help or appeal/)
  assert.equal((await user('claimOptions')).previous, 'declined')
  assert.equal((await user('state')).me, undefined)
})

test('Delivery failures preserve decisions and retry only the latest notice for the same verified account', async (t) => {
  const config = await sandbox()
  const capture = config.mail
  let failure
  config.mail = async (...args) => {
    if (failure) throw failure
    await capture(...args)
  }
  const { c, db, owner } = await setup(t, config)
  const user = await account(c, newAddress)
  const other = await account(c, 'other@example.test')
  const before = c.inbox.length
  const submit = async (who) => {
    await who('requestProfile', await choice(who))
    return (await who('claimOptions')).pending
  }
  const due = (ticket) => db.one(
    "UPDATE request SET detail=jsonb_set(detail::jsonb,'{notice,retryAt}','0')::text WHERE id=$1", ticket,
  )
  const notice = async (ticket) =>
    (await db.one("SELECT detail::jsonb->'notice' AS item FROM request WHERE id=$1", ticket)).item
  const first = await submit(other)
  const pending = await submit(user)
  failure = new MemberError(429, 'Budget full')
  const declined = await owner('reviewProfile', action(first, { type: 'decline' }))
  assert.match(declined.note, /queued for retry/)
  assert.equal((await notice(first.ticket)).attempts, 0)
  await db.one('UPDATE "user" SET email=$2 WHERE email=$1', 'other@example.test', 'changed@example.test')
  await due(first.ticket)
  failure = new Error('SMTP unavailable')
  await owner('reviewProfile', action(pending, { type: 'clarify', message: 'Private question' }))
  assert.equal((await notice(pending.ticket)).attempts, 1)
  assert.ok(!JSON.stringify((await owner('queue')).claims).includes('recipient'))
  assert.ok(!JSON.stringify((await user('export')).requests).includes('notice'))
  const question = (await user('claimOptions')).pending
  await user('respondProfile', answer(question, { type: 'reply', message: 'Private reply' }))
  assert.equal(await notice(pending.ticket), null)
  const reply = (await user('claimOptions')).pending
  const approval = await owner('reviewProfile', action(reply))
  assert.match(approval.note, /queued for retry/)
  assert.ok((await user('state')).me)
  assert.equal((await notice(pending.ticket)).attempts, 1)
  failure = null
  assert.equal(await deliverPending(c), 0)
  assert.equal(await notice(first.ticket), null)
  await due(pending.ticket)
  const counts = await Promise.all([deliverPending(c), deliverPending(c)])
  assert.equal(counts[0] + counts[1], 1)
  assert.equal(await notice(pending.ticket), null)
  assert.equal(c.inbox.length, before + 1)
  assert.equal(c.inbox.at(-1).to, newAddress)
  assert.match(c.inbox.at(-1).subject, /profile is connected/)
})

test('Stale addresses, withdrawn requests and sessions from before appointment cannot grant access', async (t) => {
  const { c, owner, db, person } = await setup(t)
  const post = await account(c, newAddress)
  const old = await account(c, oldAddress)
  const match = (await old('eventMatch')).match
  const mail = c.inbox.length
  await owner('retireProfileMatch', { match: match.id, person: person.id, verified: true })
  await old('connectEvent', { match: match.id, agree: true }, 404)
  await post('requestProfile', await choice(post))
  const first = (await post('claimOptions')).pending
  await post('respondProfile', answer(first))
  await owner('reviewProfile', action(first), 404)
  await post('requestProfile', await choice(post))
  const second = (await post('claimOptions')).pending
  await db.one('UPDATE "user" SET email=$2 WHERE email=$1', newAddress, 'changed@example.test')
  await owner('reviewProfile', action(second), 409)
  assert.equal((await owner('queue')).claims[0].valid, false)
  await owner('reviewProfile', action(second, { type: 'decline' }))
  await db.one('UPDATE "user" SET email=$2 WHERE email=$1', 'changed@example.test', newAddress)
  assert.equal((await post('claimOptions')).previous, 'declined')
  await post('requestProfile', await choice(post))
  const last = (await post('claimOptions')).pending
  await db.one(
    `UPDATE session SET "createdAt"=now()-interval '16 minutes' WHERE "userId"=$1`,
    (await owner('state')).me.account,
  )
  await owner('reviewProfile', action(last), 403)
  assert.equal((await db.one('SELECT account FROM person WHERE id=$1', person.id)).account, null)
  await post('close', { confirm: 'CLOSE' })
  assert.equal((await owner('queue')).claims.length, 0)
  assert.equal(c.inbox.length, mail)
})

test('Matching the event address closes a competing manual request without revealing the owner', async (t) => {
  const { c, owner } = await setup(t)
  const old = await account(c, oldAddress)
  const other = await account(c, newAddress)
  await other('requestProfile', await choice(other))
  const ticket = (await other('claimOptions')).pending
  const match = (await old('eventMatch')).match
  await old('connectEvent', { match: match.id, agree: true, visibility: 'public' })
  await owner('reviewProfile', action(ticket), 404)
  assert.equal((await other('claimOptions')).previous, 'closed')
  await other('requestProfile', await choice(other), 409)
  assert.ok(!JSON.stringify(await other('claimOptions')).includes(oldAddress))
})

test('A direct match and owner approval racing for one profile can only link one account', async (t) => {
  const { c, owner, person, db } = await setup(t)
  const old = await account(c, oldAddress)
  const other = await account(c, newAddress)
  await other('requestProfile', await choice(other))
  const pending = (await other('claimOptions')).pending
  const { match } = await old('eventMatch')
  const result = await Promise.allSettled([
    owner('reviewProfile', action(pending)),
    old('connectEvent', { match: match.id, agree: true, visibility: 'public' }),
  ])
  assert.equal(result.filter((r) => r.status === 'fulfilled').length, 1)
  assert.match(result.find((r) => r.status === 'rejected').reason.message, /404|409/)
  const linked = [(await old('state')).me, (await other('state')).me].filter(Boolean)
  assert.equal(linked.length, 1)
  assert.equal(linked[0].id, person.id)
  assert.equal((await owner('queue')).claims.length, 0)
  assert.equal(await db.one('SELECT 1 FROM event_claim WHERE person=$1', person.id), undefined)
})

test('A direct People link still offers an exact match to an existing verified account', async (t) => {
  const { c, person, owner } = await setup(t)
  await account(c, oldAddress)
  const mail = c.inbox.length
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(5000)
  await page.route('**/*', (r) => new URL(r.request().url()).origin === c.origin ? r.continue() : r.abort())
  await page.goto(c.origin + '/my-tmm/#claim/' + person.id)
  const login = page.getByRole('button', { name: 'Sign in', exact: true })
  await page.locator('[name=email]').fill(oldAddress)
  await login.click()
  await page.locator('[name=password]').fill(password)
  assert.equal(await page.locator('[name=email]').inputValue(), oldAddress)
  await login.click()
  await page.getByRole('heading', { name }).waitFor()
  await page.locator('[name=agree]').check()
  await page.getByRole('button', { name: 'Link to my account' }).click()
  await page.getByRole('button', { name: 'Accept certificate' }).first().waitFor()
  await page.getByRole('link', { name: 'Review my profile' }).click()
  await page.getByText(/Choose Save profile to confirm/).waitFor()
  assert.equal(await page.locator('[name=name]').inputValue(), name)
  assert.equal((await owner('queue')).claims.length, 0)
  assert.equal(c.inbox.length, mail)
})

test('People and My TMM support search, questions and an owner decision on mobile', async (t) => {
  const { c, owner, key } = await setup(t)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const errors = []
  const pageFor = async (width) => {
    const page = await browser.newPage({ viewport: { width, height: 820 }, reducedMotion: 'reduce' })
    page.setDefaultTimeout(5000)
    page.on('pageerror', (err) => errors.push(err.message))
    await page.route('**/*', (r) =>
      new URL(r.request().url()).origin === c.origin ? r.continue() : r.abort(),
    )
    return page
  }
  const screen = async (page, label) => {
    await page.evaluate(() => document.fonts.ready)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, label)
    if (process.env.TMM_SAMPLE_OUTPUT) {
      await mkdir(process.env.TMM_SAMPLE_OUTPUT, { recursive: true })
      await page.screenshot({ path: join(process.env.TMM_SAMPLE_OUTPUT, label + '.png'), fullPage: true })
    }
  }
  const page = await pageFor(1280)
  const admin = await pageFor(1200)
  const button = (p, name) => p.getByRole('button', { name, exact: true }).first()
  await page.goto(c.origin + '/people/')
  await page.locator('#kenny-yu h3 a').click()
  const lead = page.locator('.profile-view .lead')
  await lead.waitFor()
  assert.equal(await page.locator('.profile-actions a[href*="#claim/"]').count(), 0)
  await screen(page, 'claim-affiliation')
  assert.equal(
    await lead.evaluate((el) => Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight))),
    1,
  )
  await page.setViewportSize({ width: 360, height: 820 })
  await screen(page, 'claim-affiliation-mobile')
  assert.ok(await lead.evaluate((el) => el.clientWidth >= innerWidth - 40))
  await page.setViewportSize({ width: 1280, height: 820 })
  await page.getByText('← All people', { exact: true }).click()
  await page.locator('#niels-vanhasbroeck h3 a').click()
  await page.setViewportSize({ width: 360, height: 820 })
  await page.getByRole('link', { name: 'Claim this profile →' }).click()
  await page.locator('[name=email]').fill(newAddress)
  await button(page, 'Send verification code').click()
  await page.locator('[name=otp]').waitFor()
  await page.locator('[name=otp]').fill(code(c, newAddress))
  await page.locator('[name=password]').fill(password)
  await button(page, 'Save password').click()
  await page.getByText(/Password saved/).waitFor()
  await page.locator('[name=password]').fill(password)
  await button(page, 'Sign in').click()
  await page.getByRole('heading', { name: 'Is this your profile?' }).waitFor()
  await page.getByText('← Search again').click()
  await page.getByLabel('Search by name or institution').fill('Niels m-path')
  await screen(page, 'claim-search')
  await page.locator('.claim-result').getByText(name).click()
  await page.getByRole('heading', { name: 'Is this your profile?' }).waitFor()
  assert.equal(await page.locator('[name=visibility]').count(), 0)
  await page.locator('[name=agree]').check()
  await page.evaluate(() => window.scrollTo(0, 0))
  await screen(page, 'claim-confirm')
  const mail = c.inbox.length
  await button(page, 'Request to link this profile').click()
  await page.getByRole('heading', { name: 'Profile claim pending' }).waitFor()
  await screen(page, 'claim-pending')
  await owner('logout')
  // The two browsers share a loopback IP in this isolated database.
  await c.pool.query('DELETE FROM "rateLimit"')
  await admin.goto(c.origin + '/my-tmm/#queue')
  await admin.locator('[name=email]').fill(sampleAddress)
  await admin.locator('[name=password]').fill(password)
  await button(admin, 'Sign in').click()
  await admin.getByLabel('Six-digit authenticator code').fill(totp(key))
  await button(admin, 'Verify authenticator').click()
  await admin.locator('.review-entry').first().click()
  await admin.getByRole('heading', { name: 'Profile claim', exact: true }).waitFor()
  await screen(admin, 'claim-review')
  await admin.getByText('Request clarification', { exact: true }).click()
  await admin.locator('.claim-review textarea').fill('Which event did you organize?')
  await button(admin, 'Send question').click()
  await admin.getByText(/Waiting for reply/).waitFor()
  assert.equal(c.inbox.length, mail + 1)
  const link = c.inbox.at(-1).text.split('\n').find((line) => line.startsWith(c.origin))
  const signedOut = await pageFor(360)
  await signedOut.goto(link)
  await signedOut.getByRole('heading', { name: 'Sign in', exact: true }).waitFor()
  await signedOut.close()
  await page.goto(link)
  await page.locator('textarea').fill('The inaugural event.')
  await button(page, 'Send reply').click()
  await page.getByText('Your reply', { exact: true }).waitFor()
  await admin.reload()
  await admin.getByText(/Reply received/).waitFor()
  await admin.locator('.claim-review article input[type=checkbox]').check()
  admin.once('dialog', (dialog) => dialog.accept())
  await button(admin, 'Approve claim').click()
  await admin.getByText(/Profile connected. Existing records/).waitFor()
  const visitor = await pageFor(360)
  await visitor.goto(c.origin + '/people/')
  await visitor.locator('#niels-vanhasbroeck h3 a').click()
  await visitor.locator('.profile-view .lead').waitFor()
  assert.equal(await visitor.locator('.profile-actions a[href*="#claim/"]').count(), 0)
  await visitor.close()
  await button(page, 'Check status').click()
  await page.getByRole('heading', { name: 'Your profile is connected' }).waitFor()
  await page.getByRole('link', { name: 'Review my profile' }).waitFor()
  await page.getByText('View certificates →', { exact: true }).click()
  await button(page, 'Accept certificate').waitFor()
  assert.equal(c.inbox.length, mail + 2)
  const profileLink = c.inbox.at(-1).text.split('\n').find((line) => line.startsWith(c.origin))
  await page.goto(profileLink)
  await page.getByRole('heading', { name: 'My profile', exact: true }).waitFor()
  await page.getByText(/Choose Save profile to confirm/).waitFor()
  assert.deepEqual(errors, [])
})
