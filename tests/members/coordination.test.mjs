import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { serve } from '../../scripts/members/http.mjs'
import { account, client, password } from './client.mjs'
import { saveBackup, restoreBackup } from '../../scripts/members/backup.mjs'
import { sandbox } from '../../scripts/members/sandbox.mjs'

const idea = {
  title: 'Measurement across groups',
  description: 'Discuss invariance with other groups.',
  role: 'lead',
  agree: true,
}
const application = {
  opportunity: 'reading-club',
  agree: true,
  response: {
    type: 'volunteer',
    role: 'lead',
    team: 'solo',
    motivation: 'Learn together',
    plan: 'Discuss the first paper',
    support: '',
  },
}
const notice = { opportunity: 'reading-club', agree: true, response: { type: 'interest' } }
async function participant(c, name, staff = false) {
  const email = name.toLowerCase() + '@example.test'
  const post = await account(c, email)
  await post.seedMember({ name, institution: 'Local university', agree: true })
  const { me } = await post('state')
  if (staff) await c.pool.query('INSERT INTO staff(person) VALUES ($1)', [me.id])
  return { post, email, id: me.id }
}

test('Review assignments are private, versioned and separate from event access and notifications', async (t) => {
  const c = await serve({ debug: true })
  t.after(() => c.stop())
  const { post: first } = await participant(c, 'Primary', true)
  const { post: second, id } = await participant(c, 'Second', true)
  const { post: applicant, id: person } = await participant(c, 'Member')
  const baseline = (await first('state')).inboxCount
  assert.equal(baseline, (await first('queue')).reviews.length)
  const before = await applicant('calendar')
  const mail = c.inbox.length
  await applicant('suggestActivity', idea)
  await applicant('respondToCall', notice)
  await applicant('respondToCall', application)
  assert.equal((await first('state')).inboxCount, baseline + 2)
  assert.equal((await applicant('state')).inboxCount, undefined)
  const rows = (await first('queue')).requests
  const ticket = rows.find((r) => r.kind === 'activity volunteer').id
  const transfer = { ticket, assignee: id, revision: 0, waiting: true, note: 'Internal handoff' }
  const verdict = { ticket, revision: 1, decision: 'approved' }
  await client(c)('handoff', transfer, 401)
  await applicant('handoff', transfer, 403)
  await applicant('decideRequest', verdict, 403)
  await first('handoff', { ...transfer, assignee: person }, 400)
  await first('handoff', { ...transfer, ticket: rows.find((r) => r.kind === 'activity interest').id }, 403)
  await first('handoff', transfer)
  await second('handoff', transfer, 409)
  await second('resolve', { ticket }, 409)
  await second('decideRequest', { ...verdict, revision: 0 }, 409)
  assert.equal((await second('state')).inboxCount, baseline + 1)
  assert.equal((await second('queue')).requests.find((r) => r.id === ticket).note, transfer.note)
  for (const key of ['state', 'export'])
    assert.ok(!JSON.stringify(await applicant(key)).includes(transfer.note))
  await second('decideRequest', verdict)
  await first('decideRequest', verdict, 404)
  const result = await applicant('state')
  assert.equal(result.requests.find((r) => r.id === ticket).decision, 'approved')
  assert.equal(result.organizer, false)
  await applicant('respondToCall', application, 409)
  assert.deepEqual(await applicant('calendar'), before)
  assert.equal((await first('queue')).decisions.length, 1)
  await first('suggestActivity', idea)
  const own = (await first('state')).requests[0].id
  await first('handoff', { ...transfer, ticket: own }, 404)
  await first('decideRequest', { ...verdict, ticket: own, revision: 0 }, 404)
  const open = rows.find((r) => r.kind === 'activity idea')
  await c.pool.query('DELETE FROM staff WHERE person=$1', [id])
  await second('handoff', { ...transfer, ticket: open.id }, 403)
  await second('queue', {}, 403)
  assert.equal(c.inbox.length, mail)
  await assert.rejects(c.runtime.query('DELETE FROM request_review'), { code: '42501' })
  const path = join(c.dir, 'review.tmm-backup')
  await saveBackup(c, path)
  const restored = await sandbox({ empty: true, keys: { secret: c.secret, backupKey: c.backupKey } })
  t.after(() => restored.stop())
  await restoreBackup({ ...restored, origin: c.origin }, path)
  assert.equal(
    (await restored.pool.query('SELECT decision FROM request_review')).rows[0].decision,
    'approved',
  )
})

test('Coordinators can review and hand off work on desktop and mobile, and switch to their member view', async (t) => {
  const c = await serve({ dist: '.members-dist', debug: true })
  t.after(() => c.stop())
  const { email, post, id } = await participant(c, 'Coordinator', true)
  const { post: user } = await participant(c, 'Applicant')
  const baseline = (await post('state')).inboxCount
  await user('suggestActivity', idea)
  await user('respondToCall', application)
  await user('respondToCall', notice)
  await user('post', {
    kind: 'discussion',
    title: 'Which model?',
    details: 'Compare assumptions',
    commitment: 'One hour',
    agree: true,
  })
  assert.equal((await post('state')).inboxCount, baseline + 3)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 940 } })
  page.setDefaultTimeout(7500)
  await page.route('**/*', (r) => (new URL(r.request().url()).origin === c.origin ? r.continue() : r.abort()))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const link = (route) => page.locator('nav.workspace-nav a[href="#' + route + '"]')
  const shot = async (label) => {
    await page.evaluate(() => document.fonts.ready)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, label)
    if (process.env.TMM_SAMPLE_OUTPUT)
      await page.screenshot({ path: join(process.env.TMM_SAMPLE_OUTPUT, label + '.png'), fullPage: true })
  }
  await page.goto(c.origin + '/my-tmm/')
  await page.locator('[name=email]').fill(email)
  await page.locator('[name=password]').fill(password)
  await button('Sign in').click()
  await link('queue').click()
  await page.getByText('Review inbox', { exact: true }).waitFor()
  await shot('inbox')
  await page.locator('.review-entry').filter({ hasText: 'Reading Group' }).click()
  await page.locator('.review-pane').getByRole('heading', { name: 'Reading Group' }).waitFor()
  await page.getByText(/Manage follow-up/).click()
  await page.getByLabel('Responsible coordinator').selectOption(id)
  await page.locator('select[name=status]').selectOption('waiting')
  await page.locator('textarea[name=note]').fill('Review again on Friday.')
  await button('Save follow-up').click()
  await page.getByText('Follow-up saved. No email sent.').waitFor()
  await page.setViewportSize({ width: 320, height: 800 })
  await page.locator('.back-inbox').click()
  await page.locator('.review-entry').filter({ hasText: idea.title }).waitFor()
  await shot('inbox-mobile')
  const filter = page.getByRole('navigation', { name: 'Filter requests' })
  await filter.getByText(/Assigned to me/).click()
  await filter.locator('[aria-current=page]').filter({ hasText: 'Assigned to me' }).waitFor()
  await page.locator('.review-list summary').filter({ hasText: 'Waiting for a reply' }).waitFor()
  assert.equal(await page.locator('.review-entry').count(), 1)
  await filter.getByText(/Unassigned/).click()
  await filter.locator('[aria-current=page]').filter({ hasText: 'Unassigned' }).waitFor()
  await page.locator('.review-entry').filter({ hasText: idea.title }).waitFor()
  assert.equal(await page.locator('.review-entry').filter({ hasText: 'Reading Group' }).count(), 0)
  await filter.getByText(/All requests/).click()
  await filter.locator('[aria-current=page]').filter({ hasText: 'All requests' }).waitFor()
  await page.locator('.review-list summary').filter({ hasText: 'Service records' }).click()
  await page.locator('.review-entry').filter({ hasText: 'Service record' }).first().click()
  await button('Offer certificate').first().waitFor()
  const pending = await button('Offer certificate').count()
  assert.ok(pending > 1)
  page.once('dialog', (dialog) => dialog.accept())
  await button('Offer certificate').first().click()
  await page.getByText(/Assigned to the profile/).waitFor()
  assert.equal(await button('Offer certificate').count(), pending - 1)
  await page.locator('.back-inbox').click()
  await page.locator('.review-entry').filter({ hasText: idea.title }).click()
  await button('Approve').waitFor()
  await shot('review-mobile')
  page.once('dialog', (dialog) => dialog.accept())
  await button('Approve').click()
  await page.getByText(/Decision visible in My activities/).waitFor()
  assert.equal((await user('state')).requests.find((r) => r.kind === 'activity idea').decision, 'approved')
  await page.locator('button.workspace-menu').click()
  await link('planning').click()
  await page.getByRole('heading', { name: 'Manage sessions' }).waitFor()
  await page.getByRole('link', { name: 'Open calls & plans', exact: true }).click()
  await page.getByText('Planning teams', { exact: true }).waitFor()
  const member = await browser.newPage({ viewport: { width: 360, height: 800 } })
  member.setDefaultTimeout(7500)
  await member.route('**/*', (r) =>
    new URL(r.request().url()).origin === c.origin ? r.continue() : r.abort(),
  )
  await member.goto(c.origin + '/my-tmm/#updates')
  await member.locator('[name=email]').fill('applicant@example.test')
  await member.locator('[name=password]').fill(password)
  await member.getByRole('button', { name: 'Sign in', exact: true }).click()
  await member.getByRole('link', { name: /Approved for planning/ }).click()
  await member.getByRole('link', { name: 'Submit a session →', exact: true }).click()
  await member.getByText(/Linked plan/).waitFor()
  await member.getByRole('textbox', { name: 'Title', exact: true }).fill('Joint workshop')
  await member.locator('[name=notes]').fill('Compare measures')
  await member.locator('[name=starts]').fill('2099-12-01T10:00')
  await member.locator('[name=ends]').fill('2099-12-01T11:00')
  await member.getByRole('button', { name: 'Submit session', exact: true }).click()
  await member.getByRole('link', { name: 'Joint workshop', exact: true }).waitFor()
  assert.equal(await member.getByRole('link', { name: 'Manage activity' }).count(), 0)
  assert.equal((await user('state')).requests.find((r) => r.kind === 'activity idea').session_ids.length, 1)
  await member.close()
  await page.getByText(/Reading Group · 1 pending/).click()
  await page.getByText('Private notice list').waitFor()
  await shot('planning-mobile')
  await page.locator('button.workspace-menu').click()
  await link('access').click()
  await page.getByText('People & access', { exact: true }).waitFor()
  await page.locator('button.workspace-menu').click()
  await link('changes').click()
  await page.getByRole('heading', { name: 'Recent changes' }).waitFor()
  // Keep the response in flight to verify that taps cannot reopen the previous menu.
  let resume
  const pause = new Promise((resolve) => { resume = resolve })
  await page.route('**/api/members', async (route) => {
    await pause
    await route.continue()
  }, { times: 1 })
  try {
    await link('overview').click()
    await page.locator('nav.workspace-nav[aria-label="Coordination"][inert]').waitFor({ state: 'attached' })
  } finally {
    resume()
  }
  await page.getByRole('navigation', { name: 'Member area' }).getByRole('button', {name:'My TMM menu'}).click()
  await link('board').click()
  await page.getByRole('heading', { name: 'Community board' }).waitFor()
  await page.getByRole('link', { name: 'Find people', exact: true }).click()
  await page.getByRole('heading', { name: 'Find members' }).waitFor()
})

test('Planning links never grant access and private updates follow the recipient and booking', async (t) => {
  const c = await serve({ debug: true })
  t.after(() => c.stop())
  const { post: team } = await participant(c, 'Team', true)
  const { post: author } = await participant(c, 'Author')
  const { post: other } = await participant(c, 'Other')
  const later = (n) => new Date(Date.now() + n * 86400000).toISOString()
  await author('suggestActivity', idea)
  const ticket = (await author('state')).requests[0].id
  const draft = {
    ticket,
    title: 'Measurement workshop',
    kind: 'event',
    notes: 'Discuss results.',
    capacity: 1,
    starts: later(3),
    ends: later(4),
  }
  await author('propose', draft, 404)
  await team('decideRequest', { ticket, decision: 'approved', revision: 0 })
  await other('propose', draft, 403)
  const { activity } = await author('propose', draft)
  const links = async () => (await author('state')).requests.find((r) => r.id === ticket).session_ids
  assert.deepEqual(await links(), [activity])
  await author('dashboard', { activity }, 403)
  await author('linkSession', { ticket, activity, active: false }, 403)
  await team('linkSession', { ticket, activity, active: false })
  assert.deepEqual(await links(), [])
  await team('linkSession', { ticket, activity, active: true })
  assert.deepEqual((await team('queue')).decisions.find((r) => r.id === ticket).session_ids, [activity])
  await team('decideEvent', { activity, state: 'open' })
  await author('register', { activity, state: 'registered' })
  await other('register', { activity, state: 'registered' })
  const updates = async (post) => (await post('notices')).items
  assert.deepEqual(
    (await updates(author)).map((n) => n.kind),
    ['opened', 'approved'],
  )
  assert.deepEqual(await updates(other), [])
  await author('register', { activity, state: 'cancelled' })
  const [promotion] = await updates(other)
  assert.equal(promotion.kind, 'promoted')
  await author('readNotices', { ids: [promotion.id] })
  assert.equal((await other('state')).unread, 1)
  await other('readNotices', { ids: [promotion.id] })
  assert.equal((await other('state')).unread, 0)
  const { ticket: ignored, ...session } = draft
  await team('editEvent', { ...session, activity, starts: later(2) })
  await team('decideEvent', { activity, state: 'cancelled' })
  assert.deepEqual(
    (await updates(other)).map((n) => n.kind),
    ['cancelled', 'rescheduled', 'promoted'],
  )
  assert.equal((await other('state')).unread, 2)
  await assert.rejects(c.runtime.query('DELETE FROM member_notice'), { code: '42501' })
  await assert.rejects(c.runtime.query('DELETE FROM plan_session'), { code: '42501' })
})
