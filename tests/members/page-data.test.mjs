import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { serve } from '../../scripts/members/http.mjs'
import { account, client, password } from './client.mjs'

test('Page reads are limited to the current session, role and membership', async (t) => {
  const c = await serve()
  t.after(() => c.stop())
  const publicRead = client(c)
  const {
    rows: [event],
  } = await c.pool.query('SELECT id FROM activity LIMIT 1')
  for (const section of ['overview', 'network', 'calendar', 'access', 'finance']) {
    assert.deepEqual(await publicRead('workspace', { section }), { state: { local: true } })
  }
  const viewer = await account(c, 'reader@example.test')
  assert.equal((await viewer('workspace', { section: 'overview' })).page, undefined)
  await viewer.seedMember({ name: 'Reader', institution: 'Example University' })
  const { me, view } = await viewer('state')
  const workspace = (section, status = 200, params = {}) =>
    viewer('workspace', { section, ...params }, status, { 'x-tmm-view': view })
  await viewer('workspace', { section: 'calendar' }, 401, { 'x-tmm-view': 'old' })
  await workspace('saveProfile', 400)
  await workspace('queue', 400, { actionName: 'records' })
  await workspace('calendar', 400, { id: me.id })
  await workspace('person', 400)
  await workspace('manage', 403, { id: event.id })
  for (const section of [
    'queue',
    'changes',
    'plans',
    'planning',
    'network',
    'access',
    'finance',
    'membership',
    'reminders',
    'subscribers',
  ])
    await workspace(section, 403)
  const { page } = await workspace('overview')
  assert.deepEqual(page.recognition, await viewer('records'))
  assert.deepEqual(page.calendar, await viewer('calendar'))
  await c.pool.query('INSERT INTO staff(person) VALUES ($1)', [me.id])
  const snapshot = await viewer('queue')
  const inbox = (await workspace('queue')).page
  const changes = (await workspace('changes')).page
  const plans = (await workspace('plans')).page.queue
  assert.deepEqual(inbox.reviews, snapshot.reviews)
  assert.equal(inbox.log, undefined)
  assert.equal(inbox.decisions, undefined)
  assert.deepEqual(changes.log, snapshot.log)
  assert.equal(changes.requests, undefined)
  assert.equal(plans.reviews, undefined)
  assert.deepEqual(plans.decisions, snapshot.decisions)
  await workspace('network')
  await c.pool.query('DELETE FROM staff WHERE person=$1', [me.id])
  await workspace('network', 403)
  await viewer('logout')
  await workspace('overview', 401)
})

test('My TMM starts the home read before UI scripts and uses a fresh single request per view', async (t) => {
  const c = await serve({ dist: '.members-dist' })
  t.after(() => c.stop())
  const email = 'page@example.test'
  const post = await account(c, email)
  await post.seedMember({ name: 'Example member', institution: 'Example' })
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(7500)
  const requests = []
  let started
  const first = new Promise((resolve) => {
    started = resolve
  })
  await page.route('**/*', async (route) => {
    const req = route.request()
    const { origin, pathname } = new URL(req.url())
    if (origin !== c.origin) return route.abort()
    if (/MemberPortal.*\.js$/.test(pathname)) await first
    if (pathname === '/api/members') {
      const { action, section } = req.postDataJSON()
      requests.push([action, section])
      started()
    }
    await route.continue()
  })
  await page.goto(c.origin + '/my-tmm/')
  await page.locator('[name=email]').fill(email)
  assert.deepEqual(requests, [['workspace', 'overview']])
  await page.locator('[name=password]').fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.locator('.workspace-title').waitFor()
  for (const section of ['calendar', 'activities', 'records', 'board', 'overview', 'calendar']) {
    requests.length = 0
    const nav = page.locator('.workspace-nav')
    await nav.locator('a[href="#' + section + '"]').click()
    await nav.locator('a[href="#' + section + '"][aria-current="page"]').waitFor()
    assert.deepEqual(requests, [['workspace', section]])
  }
})

test('The directory defers distant photos and loads them after filtering and scrolling', async (t) => {
  const c = await serve({ dist: '.members-dist' })
  t.after(() => c.stop())
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 375, height: 720 } })
  page.setDefaultTimeout(8000)
  await page.route('**/*', (r) => (new URL(r.request().url()).origin === c.origin ? r.continue() : r.abort()))
  await page.goto(c.origin + '/people/')
  const photos = page.locator('img[data-portrait]')
  await photos.first().waitFor({ state: 'attached' })
  assert.ok((await photos.count()) > 5)
  await page
    .locator('.team img.directory-photo[src]')
    .first()
    .evaluate((img) => img.decode())
  const distant = photos.last()
  assert.equal(await distant.getAttribute('src'), null)
  const name = await distant.evaluate((img) => img.closest('article').querySelector('h3 a').textContent)
  await page.locator('.directory-query input').fill(name)
  await distant.waitFor({ state: 'visible' })
  await distant.evaluate((img) => img.decode())
  await page.locator('.directory-query input').fill('')
  const next = page.locator('img[data-portrait]:not([src])').last()
  const id = await next.evaluate((img) => img.closest('article').id)
  const target = page.locator('article[id="' + id + '"]')
  await target.scrollIntoViewIfNeeded()
  await target.locator('img.directory-photo[src]').evaluate((img) => img.decode())
})
