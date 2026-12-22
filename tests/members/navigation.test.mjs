import test from 'node:test'
import { applyInBrowser } from './client.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { serve } from '../../scripts/members/http.mjs'
import { account, client, password } from './client.mjs'

test('Both menus group open calls and scheduled events under Activities', async (t) => {
  const c = await serve({ dist: '.members-dist' })
  t.after(() => c.stop())
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(7500)
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === c.origin ? route.continue() : route.abort(),
  )
  const header = page.getByRole('navigation', { name: 'Main', exact: true })
  const views = page.getByRole('navigation', { name: 'Activities', exact: true })
  const activeSection = page.locator('.mast-pages [aria-current], .mobile-menu [aria-current]')
  const checkLocation = async (path, view) => {
    await page.waitForURL(c.origin + path)
    assert.deepEqual(await activeSection.allTextContents(), ['Activities', 'Activities'])
    if (view) assert.equal(await views.locator('[aria-current="page"]').innerText(), view)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  }
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 720 })
    await page.goto(c.origin + '/')
    if (width === 320) await header.getByRole('button', { name: 'Toggle menu' }).click()
    assert.equal(await header.getByRole('link', { name: 'Events', exact: true }).count(), 0)
    await header.getByRole('link', { name: 'Activities', exact: true }).click()
    await checkLocation('/activities/', 'Calls for organizers')
    await views.getByRole('link', { name: 'Events & registration' }).click()
    await checkLocation('/events/', 'Events & registration')
    await page.locator('main a[href^="/events/interpretability-panel"]').click()
    await page.waitForURL(c.origin + '/events/interpretability-panel/')
    assert.deepEqual(await activeSection.allTextContents(), ['Activities', 'Activities'])
    await page.locator('.page-kicker a').click()
    await checkLocation('/events/', 'Events & registration')
    await views.getByRole('link', { name: 'Calls for organizers' }).click()
    await checkLocation('/activities/', 'Calls for organizers')
    await page.locator('.site-footer a[href="/events/"]').click()
    await checkLocation('/events/', 'Events & registration')
  }
})

test('Visitors can find people and return to an activity after joining on mobile', async (t) => {
  const c = await serve({ dist: '.members-dist' })
  t.after(() => c.stop())
  const {
    rows: [activity],
  } = await c.pool.query(`INSERT INTO activity (title,notes,starts,ends,capacity,kind,state)
    SELECT 'Reading group ('||stage||')', 'Description with <em>text</em>',now()+interval '2 days',now()+interval '2 days 1 hour',10,'reading',stage
    FROM unnest(ARRAY['open','closed','cancelled','proposed']) AS stage RETURNING id,title`)
  await c.pool.query(`INSERT INTO activity(title,notes,starts,ends,capacity,kind,state)
     VALUES ('Over','Completed',now()-interval '2 hours',now()-interval '1 hour',2,'event','open')`)
  const { events } = await client(c)('programme')
  assert.deepEqual(
    events.map((e) => e.id),
    [activity.id],
  )
  assert.deepEqual(Object.keys(events[0]).sort(), ['ends', 'id', 'kind', 'starts', 'title'])

  const address = 'reader@example.test'
  await account(c, address)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
    colorScheme: 'dark',
  })
  await page.addInitScript(() => localStorage.setItem('theme', 'dark'))
  const errors = []
  page.setDefaultTimeout(7500)
  page.on('pageerror', (err) => errors.push(err.message))
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === c.origin ? route.continue() : route.abort(),
  )
  const open = (path) => page.goto(c.origin + path)
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const frame = page.locator('#member-frame')
  const field = (name) => frame.locator('input[name="' + name + '"]').first()
  const navigation = () =>
    page.evaluate(() =>
      ['.mast-pages', '.mast-tools > .member-entry', '.mobile-menu', '.site-footer'].map((selector) => {
        const area = document.querySelector(selector)
        const links = area.matches('a') ? [area] : [...area.querySelectorAll('a')]
        return links.map((a) => [a.textContent.trim(), a.getAttribute('href')])
      }),
    )
  const fit = async (label) => {
    await page.evaluate(() => document.fonts.ready)
    assert.equal(await page.locator('.theme-toggle, html.dark').count(), 0, label)
    assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#ffffff', label)
    assert.deepEqual(
      await page.evaluate(() =>
        ['html', 'body', '.site-header'].map((selector) => getComputedStyle(document.querySelector(selector)).backgroundColor),
      ),
      Array(3).fill('rgb(255, 255, 255)'),
      label,
    )
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
      false,
      label,
    )
  }
  await open('/')
  const homeNavigation = await navigation()
  const item = page.locator('[data-schedule] a')
  await item.waitFor()
  assert.equal(await item.getAttribute('href'), '/my-tmm/#activity/' + activity.id)
  for (const width of [320, 768, 900, 1024, 1160, 1440, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await fit('Home at ' + width)
    assert.ok(await page.locator('.mast-tools > .member-entry[href="/my-tmm/"]').isVisible())
    for (const region of ['.site-header', '.site-footer']) {
      const link = page.locator(region).getByRole('link', { name: 'TMM, home', exact: true })
      assert.equal(await link.getAttribute('href'), '/')
      assert.ok(await link.locator('svg.network-mark').isVisible())
    }
    assert.ok(await page.locator('.hero-title').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  }
  assert.deepEqual(await page.locator('.hero-title span').allTextContents(), [
    'Theory,',
    'Model,',
    'Measurement',
  ])
  assert.deepEqual(await page.locator('main h2').allTextContents(), [
    'Calls for organizers',
    'Upcoming events',
    'Our focus',
  ])
  assert.equal(await page.locator('.hero a').first().getAttribute('href'), '/community/')
  assert.equal(await page.locator('.hero a').last().getAttribute('href'), '/my-tmm/#join')
  assert.deepEqual(await page.locator('.routes a').evaluateAll((items) => items.map((a) => a.getAttribute('href'))),
    ['/events/', '/activities/', '/community/#board'])
  assert.equal(await page.locator('.recruitment a[href^="/activities/#"]').count(), 5)
  assert.equal(await page.locator('[data-curve], .practice-plot, main .paths').count(), 0)
  assert.equal(await page.locator('[data-event-note]').isVisible(), false)
  await button('Toggle menu').click()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Escape')
  assert.equal(await button('Toggle menu').getAttribute('aria-expanded'), 'false')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'mobile-menu-button')
  await button('Toggle menu').click()
  const menu = page.locator('#mobile-menu-dropdown')
  assert.equal(await menu.getByRole('link', { name: 'My TMM', exact: true }).count(), 0)
  await menu.getByRole('link', { name: 'People', exact: true }).click()
  const first = page.locator('.people-grid article').first()
  assert.equal(await first.getAttribute('id'), 'kenny-yu')
  const badges = first.locator('.directory-badge')
  assert.equal(await badges.count(), 1)
  assert.equal(await badges.locator('strong').innerText(), 'Lead Organizer & Moderator')
  assert.equal(await badges.getAttribute('href'), '/events/interpretability-panel/#organizers')
  const niels = page.locator('#niels-vanhasbroeck .directory-badge')
  assert.equal(await niels.count(), 1)
  assert.equal(await niels.locator('strong').innerText(), 'Co-organizer & Moderator')
  const title = 'Interpretability in Psychological Models'
  const allBadges = page.locator('.directory-badge:visible')
  assert.equal(await allBadges.count(), 24)
  assert.deepEqual(await allBadges.locator('.badge-event:visible').allTextContents(), Array(24).fill(title))
  assert.deepEqual(await badges.locator('.badge-year').allTextContents(), ['· 2026'])
  assert.deepEqual(await badges.locator('.badge-event').allTextContents(), [title])
  const maria = page.locator('#maria-robinson .directory-badge')
  assert.equal(await maria.count(), 1)
  assert.equal(await maria.locator('strong').innerText(), 'Co-organizer')
  assert.equal(await maria.getAttribute('href'), '/events/interpretability-panel/#organizers')
  assert.deepEqual(await page.locator('.directory-group h2').allTextContents(), [
    'Coordinating team',
    'Network members',
  ])
  assert.deepEqual(
    await badges.locator('use').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('href'))),
    ['#role-lead'],
  )
  assert.ok(
    await badges
      .locator('svg')
      .first()
      .evaluate((svg) => svg.getBBox().width > 0),
  )
  const toggle = button('Filters')
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  assert.ok(await page.locator('.directory-summary').isHidden())
  await toggle.click()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  await page.locator('#directory-role').selectOption('speaker')
  assert.equal(await page.locator('.directory-group h2:visible').count(), 0)
  assert.equal(await page.locator('.people-grid article:visible').count(), 3)
  await page.locator('#directory-role').selectOption('moderator')
  assert.deepEqual(
    await page.locator('.people-grid article:visible').evaluateAll((rows) => rows.map((row) => row.id)),
    ['kenny-yu', 'niels-vanhasbroeck'],
  )
  assert.equal(await badges.count(), 1)
  assert.equal(await badges.first().getAttribute('href'), '/events/interpretability-panel/#moderators')
  assert.equal(await allBadges.locator('.badge-event:visible').count(), 2)
  await page.locator('#directory-team').check()
  await toggle.click()
  assert.equal(await page.locator('#directory-applied').innerText(), 'Moderator · Coordinating team')
  await toggle.click()
  assert.deepEqual(await navigation(), homeNavigation)
  const query = page.locator('.directory-query input')
  await query.fill('Kenny Yu')
  assert.equal(await badges.locator('.badge-event:visible').innerText(), title)
  await page.locator('#kenny-yu h3 a').click()
  await page.locator('.programme-history').waitFor()
  assert.equal(await page.locator('.programme-history .inaugural-mark').count(), 1)
  assert.equal(await page.locator('.inaugural-mark').getAttribute('src'), '/images/inaugural/lead-moderator.svg')
  await page
    .locator('.programme-history .inaugural-mark')
    .first()
    .evaluate((img) => img.decode())
  assert.equal(await page.locator('.profile-view h1').textContent(), 'Kenny Yu')
  assert.equal(await page.locator('.record a[href*="#verify/"]').count(), 0)
  await page.getByText('← All people', { exact: true }).click()
  await page.getByText('1 result', { exact: true }).waitFor()
  assert.equal(await query.inputValue(), 'Kenny Yu')
  assert.ok(await page.locator('#directory-team').isChecked())
  assert.equal(await page.locator('#directory-role').inputValue(), 'moderator')
  await query.fill('no-such-profile')
  await page.locator('#directory-empty').waitFor()
  await button('Clear filters').click()
  await page.locator('#niels-vanhasbroeck h3 a').click()
  await page.locator('.programme-history .inaugural-mark').waitFor()
  assert.equal(await page.locator('.inaugural-mark').getAttribute('src'), '/images/inaugural/co-moderator.svg')
  await page.locator('.inaugural-mark').evaluate((img) => img.decode())
  await page.getByText('← All people', { exact: true }).click()
  assert.equal(await query.inputValue(), '')
  assert.ok(!(await page.locator('#directory-team').isChecked()))
  assert.equal(await page.locator('.directory-group h2:visible').count(), 2)
  await page.locator('#directory-team').focus()
  await page.keyboard.press('Escape')
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'directory-toggle')
  await fit('Mobile directory')
  await open('/people/#amy-criss')
  const amy = page.locator('#amy-criss .directory-badge')
  await amy.locator('.badge-event').waitFor()
  assert.equal(await amy.locator('.badge-event').innerText(), title)
  assert.equal(await amy.getAttribute('href'), '/events/interpretability-panel/#session-2')
  await open('/events/interpretability-panel/')
  assert.deepEqual(await page.locator('#moderators li a').allTextContents(), [
    'Kenny Yu',
    'Niels Vanhasbroeck',
  ])
  assert.deepEqual(await page.locator('#organizers li a').allTextContents(), [
    'Kenny Yu',
    'Maria Robinson',
    'Niels Vanhasbroeck',
  ])
  await fit('Inaugural program')
  await open('/events/')
  assert.deepEqual(await navigation(), homeNavigation)
  await item.click()
  await frame.getByText(activity.title, { exact: true }).waitFor()
  await frame.getByRole('link', { name: /Sign in to register/ }).click()
  await field('password').waitFor()
  await fit('Mobile sign in')
  assert.deepEqual(await navigation(), homeNavigation)
  const area = await button('Sign in').boundingBox()
  assert.ok(area.y + area.height < 844)
  assert.match(await field('email').evaluate((el) => getComputedStyle(el).colorScheme), /light/)
  await field('email').fill(address)
  await button('Create account').click()
  await button('Send verification code').waitFor()
  assert.equal(await field('email').inputValue(), address)
  await button('Sign in').click()
  await field('password').fill(password)
  await button('Show password').click()
  assert.equal(await field('password').getAttribute('type'), 'text')
  await button('Hide password').click()
  assert.equal(await field('password').getAttribute('type'), 'password')
  await button('Sign in').click()
  await field('name').fill('Example Reader')
  assert.equal(await frame.locator('select[name=visibility]').count(), 0)
  assert.equal(await frame.locator('[name=languages]').count(), 0)
  await field('agree').check()
  await applyInBrowser(c,page,frame)
  await frame.locator('.current-activity').getByText(activity.title, { exact: true }).waitFor()
  await button('Register').waitFor()
  await fit('Selected activity')
  const entries = (await client(c)('directory', { publicOnly: true })).people
  assert.ok(entries.some((p) => p.name === 'Example Reader'))
  assert.ok(!JSON.stringify(entries).includes(address))
  await open('/community/')
  await page.getByRole('heading', { name: 'How TMM works' }).waitFor()
  for (const width of [1440, 810, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await fit('Community guide at ' + width)
    for (const selector of ['.page-sub', '.handbook .paths']) {
      const gap = await page.locator(selector).evaluate((element) => {
        const parent = element.parentElement
        const edge = parent.getBoundingClientRect().right - parseFloat(getComputedStyle(parent).paddingRight)
        return Math.abs(edge - element.getBoundingClientRect().right)
      })
      assert.ok(gap <= 1, selector + ' should fill its column at ' + width)
    }
  }
  const contents = page.getByRole('navigation', { name: 'How TMM works' })
  for (const link of await contents.getByRole('link').all()) {
    const target = await link.getAttribute('href')
    assert.equal(await page.locator('.paths ' + target).count(), 1)
  }
  await contents.getByRole('link', { name: 'Community board' }).click()
  await page.getByRole('heading', { name: 'Community board' }).waitFor()
  await fit('Community board guide')
  await page.locator('#board a[href="/my-tmm/#board"]').click()
  await page.waitForURL(c.origin + '/my-tmm/#board')
  await page.getByRole('heading', { name: 'Community board' }).waitFor()
  await page.getByText('How introductions work →').click()
  await page.waitForURL(c.origin + '/community/#board')
  await page.locator('.paths [href="/my-tmm/#activities/propose"]').click()
  await button('Send proposal').waitFor()
  await open('/community/#board')
  await page.locator('#board').getByRole('link', { name: 'Write a post' }).click()
  await button('Send for review').waitFor()
  await fit('Community board')
  await field('title').fill('Compare two models')
  await frame.locator('textarea[name=details]').fill('Help me design a task to tell them apart.')
  await field('commitment').fill('A short call and an acknowledgement.')
  await field('agree').check()
  await button('Send for review').click()
  await page.waitForURL(c.origin + '/my-tmm/#board')
  await frame.getByText(/awaiting review/).waitFor()
  assert.equal(await button('Send for review').isVisible(), false)
  assert.deepEqual(errors, [])
})
