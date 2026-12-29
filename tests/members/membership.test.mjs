import test from 'node:test'
import assert from 'node:assert/strict'
import { serve } from '../../scripts/members/http.mjs'
import { chromium } from 'playwright'
import { account, client, password, reviewer } from './client.mjs'

const application = {
  name: 'New Applicant',
  institution: 'Independent',
  group: 'Research',
  interests: 'Measurement',
  agree: true,
}
const ref = ({ ticket, revision }) => ({ ticket, revision })

test('One coordinator can admit a member, with a private reply and one decision across concurrent reviews', async (t) => {
  const c = await serve({ dist: '.members-dist', debug: true })
  t.after(() => c.stop())
  const first = await reviewer(c)
  const second = await reviewer(c, 'second@example.test')
  const post = await account(c, 'new@example.test')
  const listed = async () =>
    (await client(c)('directory', { publicOnly: true })).people.some((p) => p.name === application.name)
  await post('join', { ...application, group: '' }, 400)
  await post('join', application)
  await post('join', application, 409)
  assert.equal(await listed(), false)
  const state = await post('state')
  assert.equal(state.me, undefined)
  assert.equal(state.application.stamp, undefined)
  await post('membershipQueue', {}, 403)
  await first('queue', {}, 403)
  assert.equal((await first('state')).membershipCount, 1)
  const ticket = ref(state.application)
  await post('reviewMembership', { ...ticket, decision: 'approved' }, 403)
  await first('reviewMembership', { ...ticket, decision: 'clarification', question: 'Which field?' })
  assert.equal((await first('state')).membershipCount, 0)
  assert.match(c.inbox.at(-1).text, /#join/)
  assert.ok(!c.inbox.at(-1).text.includes('Which field?'))
  const asked = (await post('state')).application
  assert.equal(asked.question, 'Which field?')
  await post('replyMembership', { ...ref(asked), answer: 'Psychology' })
  await second('reviewMembership', { ...ticket, decision: 'approved' }, 409)
  const [row] = (await second('membershipQueue')).applications
  assert.equal(row.answer, 'Psychology')
  const count = c.inbox.length
  const responses = await Promise.all(
    [first, second].map(async (reviewer) => {
      try {
        await reviewer('reviewMembership', { ...ref(row), decision: 'approved' })
        return 'approved'
      } catch (error) {
        assert.match(error.message, /reviewMembership 409/)
        return 'conflict'
      }
    }),
  )
  assert.deepEqual(responses.sort(), ['approved', 'conflict'])
  assert.equal(c.inbox.length, count + 1)
  assert.match(c.inbox.at(-1).text, /#profile/)
  assert.equal(await listed(), true)
  assert.equal((await post('state')).me.profile.interests, application.interests)
  await post('membershipQueue', {}, 403)
  const result = await c.pool.query("SELECT detail FROM request WHERE kind='membership'")
  assert.deepEqual(JSON.parse(result.rows[0].detail), { status: 'approved' })
  await c.pool.query('UPDATE membership SET ended=now() WHERE person=$1', [(await second('state')).me.id])
  await second('membershipQueue', {}, 403)
  await assert.rejects(c.runtime.query('DELETE FROM membership_reviewer'), { code: '42501' })
})

test('Guest keeps the same record through withdrawal, decline, duplicate review and approval', async (t) => {
  const c = await serve({ dist: '.members-dist', debug: true })
  t.after(() => c.stop())
  const staff = await reviewer(c)
  const post = await account(c, 'guest@example.test')
  const {
    rows: [guest],
  } = await c.pool.query(
    `INSERT INTO person(name,account) SELECT $1,id FROM "user" WHERE email='guest@example.test' RETURNING id`,
    [application.name],
  )
  await c.pool.query('INSERT INTO person(name) VALUES($1)', [application.name])
  await post('join', application)
  const initial = ref((await post('state')).application)
  await post('withdrawMembership', initial)
  await staff('reviewMembership', { ...initial, decision: 'approved' }, 409)
  await post('join', application)
  const [row] = (await staff('membershipQueue')).applications
  assert.equal(row.duplicate, true)
  await staff('reviewMembership', { ...ref(row), decision: 'declined' })
  assert.match(c.inbox.at(-1).text, /couldn’t approve/)
  assert.equal((await post('state')).me.status, 'guest')
  await post('join', application)
  const review = { ...ref((await post('state')).application), decision: 'approved' }
  await staff('reviewMembership', review, 409)
  await staff('reviewMembership', { ...review, distinct: true })
  assert.equal((await post('state')).me.id, guest.id)
})

test('A membership-only reviewer can handle applications from the mobile workspace', async (t) => {
  const c = await serve({ dist: '.members-dist' })
  t.after(() => c.stop())
  const address = 'mobile@example.test'
  await reviewer(c, address)
  const post = await account(c, 'applicant@example.test')
  await post('join', application)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } })
  page.setDefaultTimeout(6000)
  await page.route('**/*', (r) => (new URL(r.request().url()).origin === c.origin ? r.continue() : r.abort()))
  await page.goto(c.origin + '/my-tmm/')
  const frame = page.locator('#member-frame')
  await frame.locator('[name=email]').fill(address)
  await frame.locator('[name=password]').fill(password)
  await frame.getByRole('button', { name: 'Sign in', exact: true }).click()
  await frame.locator('button.workspace-menu').click()
  await frame.getByRole('link', { name: 'Membership (1)' }).click()
  await frame.getByRole('heading', { name: application.name }).waitFor()
  assert.equal(await frame.locator('[href="#finance"]').count(), 0)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  await frame.getByText('Ask for more information', { exact: true }).click()
  await frame.locator('[name=question]').fill('Tell us about your research.')
  await frame.getByRole('button', { name: 'Send question' }).click()
  await frame.getByText(/Waiting for a reply/).waitFor()
  const a = (await post('state')).application
  await post('replyMembership', { ...ref(a), answer: 'I study statistical models.' })
  await page.reload()
  await frame.getByText(/I study statistical models/).waitFor()
  page.once('dialog', (dialog) => dialog.accept())
  await frame.getByRole('button', { name: 'Approve membership' }).click()
  await frame.getByText('No open applications.').waitFor()
  assert.equal((await post('state')).me.status, 'member')
})

test('Announcement opt-in takes effect only at approval and respects later opt-outs', async (t) => {
  const c = await serve({ dist: '.members-dist' })
  t.after(() => c.stop())
  const staff = await reviewer(c)
  for (const [i, opt, decision, cancel, expected] of [
    [1, true, 'approved', false, 'each'],
    [2, false, 'approved', false, 'off'],
    [3, true, 'declined', false, 'off'],
    [4, true, 'approved', true, 'off'],
  ]) {
    const post = await account(c, 'mail' + i + '@example.test')
    await post('join', { ...application, name: 'Applicant ' + i, announcements: opt })
    assert.equal((await post('listPreference')).mode, 'off')
    const [row] = (await staff('membershipQueue')).applications
    assert.equal(row.announcements, undefined)
    if (cancel) await post('saveList', { mode: 'off', revision: null })
    await staff('reviewMembership', { ...ref(row), decision })
    assert.equal((await post('listPreference')).mode, expected)
  }
})
