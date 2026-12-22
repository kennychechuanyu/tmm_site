import assert from 'node:assert/strict'
import test from 'node:test'
import { applyInBrowser } from './client.mjs'
import { chromium } from 'playwright'
import { serve } from '../../scripts/members/http.mjs'
import { activities, ideaKind, interestKind, volunteerKind } from '../../members/open-call.mjs'
import { account, client, password, totp } from './client.mjs'

const application = {
  opportunity: 'reading-club',
  response: {
    type: 'volunteer',
    role: 'lead',
    team: 'connect',
    motivation: 'Compare interpretations.',
    plan: 'Discuss a paper on learning rates.',
    support: 'Help with publicity.',
  },
  agree: true,
}
const notice = { opportunity: 'reading-club', response: { type: 'interest' }, agree: true }

test('The five open calls collect private, independent requests without granting access or enrolling members', async (t) => {
  const c = await serve({ debug: true })
  t.after(() => c.stop())
  const coordinator = await account(c, 'coordinator@example.test')
  await coordinator.seedMember({ name: 'Test Reviewer', institution: 'Test', agree: true })
  const setup = await coordinator('enroll', { password })
  await coordinator('challenge', { code: totp(setup.key), recovery: false })
  await c.pool.query('INSERT INTO staff(person) VALUES ($1)', [(await coordinator('state')).me.id])
  const user = await account(c, 'reader@example.test')
  await client(c)('respondToCall', application, 401)
  await user('respondToCall', application, 403)
  await user.seedMember({ name: 'Test Reader', institution: 'Test University', agree: true })
  const mail = c.inbox.length
  await user('respondToCall', { ...application, opportunity: 'seminar-series' }, 400)
  await user('respondToCall', { ...application, agree: false }, 400)
  await user('respondToCall', { ...application, response: { ...application.response, role: 'staff' } }, 400)
  await user('respondToCall', { ...notice, response: { ...notice.response, role: 'co' } }, 400)
  // A stale organizer link must stop working when the team forms. Notices stay available.
  const first = activities[0]
  first.stage = 'preparing'
  try {
    await user('respondToCall', application, 409)
    await user('respondToCall', notice)
  } finally {
    first.stage = 'recruiting'
  }
  for (const a of activities) await user('respondToCall', { ...application, opportunity: a.slug })
  await Promise.all([user('respondToCall', notice), user('respondToCall', notice)])
  await user('respondToCall', application)
  const { requests } = await coordinator('queue')
  assert.equal(requests.filter((r) => r.kind === volunteerKind).length, 5)
  assert.equal(requests.filter((r) => r.kind === interestKind).length, 1)
  const ticket = requests.find((r) => r.target === activities[0].id && r.kind === volunteerKind)
  assert.equal(ticket.applicant, 'Test Reader')
  assert.equal(ticket.institution, 'Test University')
  assert.match(ticket.detail, /Reading Group · Lead Organizer/)
  assert.match(ticket.detail, /finding a co-organizer/)
  const state = await user('state')
  assert.equal(state.organizer, false)
  assert.equal(state.me.updates, false)
  assert.equal(state.requests.length, 6)
  await user('queue', {}, 403)
  assert.equal((await coordinator('state')).requests.length, 0)
  assert.equal((await client(c)('programme')).events.length, 0)
  const dump = await user('export')
  assert.ok(dump.requests.some((r) => r.detail.includes(application.response.plan)))
  assert.equal(dump.registrations.length, 0)
  await coordinator('withdrawCall', { ticket: ticket.id }, 404)
  await user('withdrawApplication', { ticket: ticket.id }, 404)
  await user('withdrawCall', { ticket: ticket.id })
  assert.equal((await coordinator('queue')).requests.length, 5)
  await coordinator('resolve', { ticket: ticket.id }, 404)
  await user('respondToCall', { ...application, response: { ...application.response, role: 'co' } })
  const second = (await coordinator('queue')).requests.find((r) =>
    r.detail.includes('Reading Group · Co-organizer'),
  )
  await coordinator('resolve', { ticket: second.id })
  await user('withdrawCall', { ticket: second.id }, 404)
  await user('leave', { confirm: 'LEAVE' })
  assert.equal((await coordinator('queue')).requests.length, 0)
  assert.equal(c.inbox.length, mail)
  assert.equal((await c.pool.query('SELECT * FROM notification')).rowCount, 0)
})

test('Visitors can pick a role, sign in, join, respond and withdraw from My activities on mobile', async (t) => {
  const c = await serve({ dist: '.members-dist', debug: true })
  t.after(() => c.stop())
  const address = 'volunteer@example.test'
  const user = await account(c, address)
  await user('logout')
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('dialog', (dialog) => dialog.accept())
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === c.origin ? route.continue() : route.abort(),
  )
  const frame = page.locator('#member-frame')
  const button = (name) => frame.getByRole('button', { name, exact: true })
  const input = (key) => frame.locator('[name="' + key + '"]').first()
  await page.goto(c.origin + '/events/')
  await page.getByRole('navigation', { name: 'Activities' }).getByRole('link', { name: 'Calls for organizers' }).click()
  const items = page.locator('.opportunities article')
  assert.equal(await items.count(), 5)
  assert.deepEqual(
    await items.locator('summary h3').allTextContents(),
    activities.map((a) => a.name),
  )
  assert.equal(await page.locator('.opportunities [href*="#interest/"]').count(), 5)
  assert.equal(await page.locator('.opportunities [href*="#organize/"]').count(), 5)
  assert.equal(await page.locator('.proposal [href="/my-tmm/#activities/propose"]').count(), 1)
  assert.equal(await items.locator('[href*="#activities/"]').count(), 0)
  assert.equal(await items.locator('details[open]').count(), 0)
  const example = page.locator('#measurement-challenge')
  await example.locator('summary').click()
  assert.ok(await example.locator('dl').isVisible())
  assert.deepEqual(await example.locator('dt').allTextContents(), ['Lead Organizer', 'Co-organizer'])
  assert.match(await example.locator('[href*="#organize/"]').innerText(), /Volunteer to organize/)
  assert.match(await example.locator('[href*="#interest/"]').innerText(), /Notify me when registration opens/)
  for (const width of [320, 390, 768, 1280, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await page.evaluate(() => document.fonts.ready)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  }
  await example.locator('[href*="#organize/"]').click()
  await input('email').fill(address)
  await input('password').fill(password)
  await button('Sign in').click()
  await input('name').fill('Test Organizer')
  await input('agree').check()
  await applyInBrowser(c,page,frame)
  await button('Submit application').waitFor()
  assert.equal(await frame.locator('h1').innerText(), 'Measurement Challenge')
  assert.deepEqual(await input('role').locator('option').allTextContents(), [
    'Choose a role', 'Lead Organizer', 'Co-organizer', 'Either role',
  ])
  await input('role').selectOption('co')
  await input('team').selectOption('together')
  await input('motivation').fill('I study memory.')
  await input('plan').fill('Compare recall measures.')
  await input('agree').check()
  assert.equal(await input('support').evaluate((el) => el.required), false)
  await button('Submit application').click()
  await frame.getByText('Application received').waitFor()
  await frame.getByText('← Activity details').click()
  await example.locator('dl').waitFor()
  await example.locator('[href*="#organize/"]').click()
  await frame.getByText('Application received').waitFor()
  await frame.locator('a[href^="#interest/"]').click()
  await input('agree').check()
  await button('Notify me when registration opens').click()
  await frame.getByText('Notice requested', { exact: true }).waitFor()
  await frame.getByText('My activities →', { exact: true }).click()
  await button('Cancel notice').click()
  await button('Cancel notice').waitFor({ state: 'detached' })
  await button('Withdraw application').click()
  await button('Withdraw application').waitFor({ state: 'detached' })
  await page.goto(c.origin + '/activities/')
  await page.locator('.proposal a').click()
  await button('Send proposal').waitFor()
  assert.equal(await frame.locator('[name=starts], [name=capacity]').count(), 0)
  await input('title').fill('Learning models workshop')
  await input('description').fill('Compare simulations of learning curves.')
  await input('role').selectOption('suggest')
  await input('agree').check()
  await button('Send proposal').click()
  await frame.getByText('Learning models workshop').waitFor()
  await button('Withdraw proposal').click()
  await button('Withdraw proposal').waitFor({ state: 'detached' })
  await frame.getByText('Submit a scheduled session').click()
  await input('capacity').waitFor()
  assert.ok(await input('starts').isVisible())
  assert.equal((await c.pool.query('SELECT * FROM request WHERE resolved_at IS NULL')).rowCount, 0)
  assert.deepEqual(errors, [])
})

test('Undated proposals stay private, allow separate ideas and never create sessions or assign roles', async (t) => {
  const c = await serve({ debug: true })
  t.after(() => c.stop())
  const coordinator = await account(c, 'idea-reviewer@example.test')
  await coordinator.seedMember({ name: 'Test Coordinator', institution: '', agree: true })
  const setup = await coordinator('enroll', { password })
  await coordinator('challenge', { code: totp(setup.key), recovery: false })
  await c.pool.query('INSERT INTO staff(person) VALUES ($1)', [(await coordinator('state')).me.id])
  const member = await account(c, 'ideas@example.test')
  const idea = {
    title: 'What makes a useful measure?',
    description: 'Read two studies together and compare their assumptions.',
    role: 'suggest',
    agree: true,
  }
  await client(c)('suggestActivity', idea, 401)
  await member('suggestActivity', idea, 403)
  await member.seedMember({ name: 'Test Proposer', institution: 'Test Lab', agree: true })
  const mail = c.inbox.length
  await member('suggestActivity', { ...idea, agree: false }, 400)
  await member('suggestActivity', { ...idea, role: 'staff' }, 400)
  await member('suggestActivity', { ...idea, title: 'Multi\nline' }, 400)
  await member('suggestActivity', { ...idea, description: ' ' }, 400)
  await member('suggestActivity', idea)
  await member('suggestActivity', { ...idea, title: idea.title.toLowerCase() }, 409)
  await member('suggestActivity', { ...idea, title: 'Workshop on learning', role: 'lead' })
  const { requests } = await coordinator('queue')
  assert.equal(requests.length, 2)
  const ticket = requests.find((r) => r.detail.startsWith(idea.title))
  assert.equal(ticket.kind, ideaKind)
  assert.equal(ticket.applicant, 'Test Proposer')
  assert.match(ticket.detail, /suggest the idea only/)
  const state = await member('state')
  assert.equal(state.organizer, false)
  assert.ok(state.requests.some((r) => r.idea_title === idea.title))
  assert.ok(!(await coordinator('state')).requests.length)
  assert.ok((await member('export')).requests.some((r) => r.detail.includes(idea.description)))
  await member('queue', {}, 403)
  await coordinator('withdrawCall', { ticket: ticket.id }, 404)
  await member('withdrawCall', { ticket: ticket.id })
  await coordinator('resolve', { ticket: ticket.id }, 404)
  const remaining = (await coordinator('queue')).requests[0]
  await coordinator('resolve', { ticket: remaining.id })
  await member('withdrawCall', { ticket: remaining.id }, 404)
  await member('suggestActivity', idea)
  await member('leave', { confirm: 'LEAVE' })
  assert.equal((await coordinator('queue')).requests.length, 0)
  assert.equal((await client(c)('programme')).events.length, 0)
  assert.equal((await c.pool.query('SELECT 1 FROM activity WHERE NOT inaugural')).rowCount, 0)
  assert.equal((await c.pool.query('SELECT 1 FROM registration')).rowCount, 0)
  assert.equal(c.inbox.length, mail)
})
