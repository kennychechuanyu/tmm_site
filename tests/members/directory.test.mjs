import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { serve } from '../../scripts/members/http.mjs'
import { seed } from '../../scripts/members/seed.mjs'
import { queries } from '../../members/core.mjs'
import { client, account } from './client.mjs'

test('Portrait batches recheck the profile audience and removals', async (t) => {
  const c = await serve()
  t.after(() => c.stop())
  const { one } = queries(c.pool)
  const anon = client(c)
  const viewer = await account(c, 'viewer@example.test')
  const only = { publicOnly: true }
  const internal = { publicOnly: false }
  const photo =
    'data:image/webp;base64,' +
    (await readFile('public/images/people/small/yu-kenny.webp')).toString('base64')
  const { id } = await one("UPDATE person SET photo=$1 WHERE legacy_key='kenny-yu' RETURNING id", photo)
  const list = async (post, scope) => (await post('directory', scope)).people.find((p) => p.id === id)
  const images = async (post, scope) => (await post('directory', { ...scope, portraits: [id] })).portraits
  const p = await list(anon, only)
  assert.ok(p.uploaded)
  assert.equal(p.photo, null)
  assert.deepEqual(p.roles, [])
  assert.deepEqual(await images(anon, only), [{ id, photo }])
  await anon('directory', { ...only, portraits: Array(5).fill(id) }, 400)
  await anon('directory', { ...only, portraits: [] }, 400)
  await one("UPDATE person SET visibility='members' WHERE id=$1", id)
  assert.equal(await list(anon, internal), undefined)
  assert.deepEqual(await images(anon, internal), [])
  assert.deepEqual(await images(viewer, internal), [])
  await viewer.seedMember({ name: 'Anonymous Viewer', institution: 'Lab', agree: true })
  assert.deepEqual(await images(viewer, only), [])
  assert.equal(await list(viewer, only), undefined)
  assert.deepEqual(await images(viewer, internal), [{ id, photo }])
  await one("UPDATE person SET visibility='private' WHERE id=$1", id)
  assert.deepEqual(await images(viewer, internal), [])
  await one("UPDATE person SET visibility='public',status='left' WHERE id=$1", id)
  assert.deepEqual(await images(anon, only), [])
  await one("UPDATE person SET status='member',photo=NULL WHERE id=$1", id)
  assert.deepEqual(await images(anon, only), [])
  assert.equal((await list(anon, only)).uploaded, false)
})

test('Public People loads once without a session, retries, and rechecks visibility on return', async (t) => {
  const c = await serve({ dist: '.members-dist' })
  let browser
  t.after(async () => {
    await browser?.close()
    await c.stop()
  })
  browser = await chromium.launch()
  const page = await browser.newPage()
  page.setDefaultTimeout(7500)
  await page.context().addCookies([{ url: c.origin, name: 'session-check', value: 'sample' }])
  const calls = []
  const resources = []
  let start
  const started = new Promise((resolve) => { start = resolve })
  await page.route('**/*', async (route) => {
    const req = route.request()
    const { origin, pathname } = new URL(req.url())
    if (origin !== c.origin) return route.abort()
    resources.push(pathname)
    // The first read must be able to start independently of the member UI script.
    if (/MemberPortal.*\.js$/.test(pathname)) await started
    if (pathname === '/api/members') {
      const body = req.postDataJSON()
      if (!body.portraits) {
        calls.push([body.action, body.publicOnly, await req.headerValue('cookie')])
        if (calls.length === 1) {
          start()
          return route.fulfill({ status: 503, json: { error: 'Unable to load public profiles.' } })
        }
      }
    }
    return route.continue()
  })
  await page.goto(c.origin + '/people/')
  await page.getByText('Unable to load public profiles.').waitFor()
  assert.equal(calls.length, 1)
  await page.getByRole('button', { name: 'Try again' }).click()
  const link = page.locator('#kenny-yu h3 a')
  await link.waitFor()
  assert.equal(await page.locator('#kenny-yu .directory-photo').getAttribute('loading'), 'eager')
  const profile = await link.getAttribute('href')
  assert.match(profile, /#person\//)
  await page.goto(new URL(profile, page.url()).href)
  await page.locator('.profile-view').waitFor()
  await page.reload()
  await page.locator('.profile-view').waitFor()
  await c.pool.query("UPDATE person SET visibility='private' WHERE legacy_key='kenny-yu'")
  await page.locator('.profile-actions a[href="#directory"]').click()
  await page.locator('.people-grid article').first().waitFor()
  assert.equal(await link.count(), 0)
  assert.deepEqual(calls, ['directory', 'directory', 'person', 'person', 'directory'].map((a) => [a, true, null]))
  assert.ok(!resources.some((path) => /inaugural-roles\.json|member-pages\..*\.js/.test(path)))
})

test('People shows portraits and distinct public roles, with a searchable 30-record history', async (t) => {
  const c = await serve({ dist: '.members-dist' })
  t.after(() => c.stop())
  const { one } = queries(c.pool)
  const { id } = await one("SELECT id FROM person WHERE legacy_key='kenny-yu'")
  const { id: reviewer } = await one("SELECT id FROM person WHERE legacy_key='maria-robinson'")
  await one(
    `WITH events AS (
    INSERT INTO activity(title,notes,starts,ends,capacity,kind,state)
    SELECT CASE WHEN n=31 THEN 'Private workshop' WHEN n=6 THEN 'A second contribution'
      ELSE (ARRAY['Measurement across groups','Models of decision making','Research methods reading group',
      'Theories of attention','Model comparison workshop'])[1 + (n % 5)] END,'Local example',
      d,d+interval '1 hour',50,CASE WHEN n%5=2 THEN 'reading' ELSE 'event' END,'closed'
      FROM generate_series(1,31) n, LATERAL (SELECT timestamptz '2030-12-01 15:00Z' - n * interval '1 month' AS d) dates
    RETURNING id,starts
  ), numbered AS (SELECT *,row_number() OVER (ORDER BY starts DESC)::int AS n FROM events)
    INSERT INTO recognition(person,activity,role,detail,affiliation,approved_by,issued_name,issued_at,visible,state)
    SELECT $1,id,CASE WHEN n=31 THEN 'discussant'
      ELSE (ARRAY['speaker','organizer','reading','speaker','panelist'])[1+(n%5)] END,
      'Local example','KU Leuven',$2,'Kenny Yu',starts,n<=30,'issued'
    FROM numbered`,
    id,
    reviewer,
  )
  await one(
    `UPDATE person SET profile=profile || $2::jsonb WHERE id=$1`,
    id,
    JSON.stringify({
      position: 'Visiting Scholar',
      interests: 'Visual perception',
      methods: 'Hierarchical inference',
      openTo: ['papers', 'feedback'],
      looking: 'Comparing memory models',
      timezone: 'Europe/Brussels',
    }),
  )
  const list = (await client(c)('directory', { publicOnly: true })).people
  for (const [key, file] of [
    ['tzu-yao-lin', 'lin-tzu-yao'],
    ['yufei-wu', 'wu-yufei'],
  ]) {
    const member = list.find((p) => p.legacy_key === key)
    assert.equal(member.photo, '/images/people/' + file + '.jpg')
    assert.deepEqual(member.roles, [])
    const { person } = await client(c)('person', { person: member.id, publicOnly: true })
    assert.equal(person.photo, member.photo)
    assert.ok(!person.profile.bio && !person.profile.contact && !person.profile.website)
  }
  const item = list.find((p) => p.id === id)
  assert.ok(list.every((p) => !('position' in p) && !('methods' in p)))
  const details = await client(c)('person', { person: id, publicOnly: true })
  assert.equal(details.person.profile.methods, undefined)
  assert.deepEqual(item.roles, ['organizer', 'reading', 'speaker', 'panelist'])
  assert.equal(item.events.length, 30)
  assert.doesNotMatch(JSON.stringify(item), /Private workshop/)
  const twins = await c.pool.query(
    `SELECT r.id,a.title FROM recognition r JOIN activity a ON a.id=r.activity
      WHERE r.person=$1 AND r.role='organizer' AND r.state='issued' AND r.visible
      ORDER BY a.starts DESC LIMIT 2`,
    [id],
  )
  assert.deepEqual(
    twins.rows.map((row) => row.title),
    ['Models of decision making', 'A second contribution'],
  )
  await client(c)('artwork', {
    record: twins.rows[0].id, additional: [twins.rows[1].id], format: 'seal',
  }, 404)
  for (const row of twins.rows) {
    const { image } = await client(c)('artwork', { record: row.id, format: 'plate' })
    const svg = Buffer.from(image.split(',')[1], 'base64').toString()
    assert.ok(svg.includes('2030 — Organizer · ' + row.title + '</title>'))
  }
  assert.ok(!('contact' in item || 'profile' in item || 'account' in item))
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1360, height: 940 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(5200)
  const errors = []
  let artworks = 0
  page.on('pageerror', (err) => errors.push(err.message))
  await page.route('**/*', (route) => {
    const req = route.request()
    if (new URL(req.url()).origin !== c.origin) return route.abort()
    if (req.method() === 'POST' && req.postDataJSON()?.action === 'artwork') artworks++
    return route.continue()
  })
  const capture = async (name, selector) => {
    if (!process.env.TMM_DIRECTORY_OUTPUT) return
    await page.evaluate(() => document.fonts.ready)
    const target = selector ? page.locator(selector) : page
    await target.screenshot({ path: join(process.env.TMM_DIRECTORY_OUTPUT, name + '.png') })
  }
  await page.goto(c.origin + '/people/', { waitUntil: 'networkidle' })
  const cards = page.locator('.people-grid article:visible')
  const kenny = page.locator('#kenny-yu')
  await kenny.waitFor()
  assert.doesNotMatch(await kenny.textContent(), /Visiting Scholar/)
  assert.ok(await page.locator('.directory-title h1').evaluate((h) => !h.closest('[data-pagefind-ignore]')))
  assert.ok(await kenny.evaluate((row) => Boolean(row.closest('[data-pagefind-ignore]'))))
  const badge = kenny.locator('.directory-badge')
  assert.equal(await cards.first().getAttribute('id'), 'kenny-yu')
  assert.equal(
    await kenny.locator('.directory-photo').getAttribute('src'),
    '/images/people/small/yu-kenny.webp',
  )
  await kenny.locator('img.directory-photo').evaluate((img) => img.decode())
  assert.equal(await badge.count(), 1)
  assert.equal(await kenny.getByText('30 more events').count(), 1)
  const title = badge.locator('.badge-event')
  assert.equal(await title.innerText(), 'Models of decision making')
  assert.equal(await badge.locator('.badge-year').innerText(), '· 2030')
  assert.equal(await badge.getAttribute('href'), '/my-tmm/#activity/' + item.events[0].activity)
  assert.ok(await title.isVisible())
  assert.equal(await page.locator('.directory-photo').count(), list.filter((p) => p.photo).length)
  assert.equal(await page.locator('.photo-credit a').count(), 1)
  assert.equal(artworks, 0)
  await capture('people-sample')
  const unit = kenny.locator('.directory-unit')
  assert.equal(await unit.innerText(), 'Quantitative Psychology and Individual Differences')
  const query = page.locator('.directory-query input')
  const context = kenny.locator('.directory-match')
  assert.ok(await context.isHidden())
  await query.fill('Kenny hierarchical')
  assert.equal(await cards.count(), 0)
  await query.fill('Kenny papers feedback memory')
  assert.equal(await cards.count(), 1)
  assert.equal(await context.innerText(), 'Open to · Discussing papers · Exchanging feedback on drafts · Comparing memory models')
  await query.fill('Kenny perception Brussels')
  assert.equal(await context.locator('p').count(), 2)
  await query.fill('Kenny Leuven')
  assert.ok(await context.isHidden())
  await query.fill('')
  await page.getByRole('button', { name: 'Back to search' }).click()
  assert.ok(
    await query.evaluate(
      (input) => document.activeElement === input && input.getBoundingClientRect().top > 0,
    ),
  )
  const roleFilter = page.locator('#directory-role')
  const marked = await cards.evaluateAll((entries) =>
    entries.map((el) => Boolean(el.querySelector('.role-summary'))),
  )
  assert.equal(marked.filter(Boolean).length, 24)
  assert.ok(marked.slice(0, 24).every(Boolean))
  assert.ok(await roleFilter.isHidden())
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  await roleFilter.selectOption('panelist')
  assert.equal(await cards.count(), 19)
  await roleFilter.selectOption('reading')
  assert.equal(await cards.count(), 1)
  assert.match(await kenny.locator('.role-summary').textContent(), /Reading Group/)
  assert.match(await title.innerText(), /Research methods reading group/)
  const eventFilter = page.locator('#directory-event')
  await eventFilter.selectOption('inaugural')
  assert.equal(await cards.count(), 0)
  await roleFilter.selectOption('moderator')
  assert.equal(await cards.count(), 2)
  assert.match(await badge.textContent(), /Moderator/)
  assert.ok(await title.isVisible())
  assert.equal(await title.innerText(), 'Interpretability in Psychological Models')
  assert.equal(await badge.locator('.badge-year').innerText(), '· 2026')
  assert.equal(await badge.getAttribute('href'), '/events/interpretability-panel/#moderators')
  await eventFilter.selectOption('')
  await roleFilter.selectOption('any')
  assert.equal(await cards.count(), 24)
  assert.equal(await badge.count(), 1)
  await page.locator('.directory-query input').fill('kenny comparison 2030')
  assert.equal(await cards.count(), 1)
  assert.equal(await title.innerText(), 'Model comparison workshop')
  assert.equal(await badge.locator('.badge-year').innerText(), '· 2030')
  assert.match(await badge.innerText(), /Panelist/)
  await roleFilter.selectOption('')
  await page.locator('.directory-query input').fill('speaker')
  assert.equal(await cards.count(), 4)
  await page.locator('.directory-query input').fill('discussant')
  assert.equal(await cards.count(), 0)
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await page.locator('#directory-team').check()
  assert.equal(await cards.first().getAttribute('id'), 'kenny-yu')
  await page.locator('.directory-query input').fill('Niels')
  assert.equal(await cards.count(), 1)
  assert.ok(await kenny.isHidden())
  await page.getByRole('button', { name: 'Clear filters' }).click()
  const photoBox = await kenny.locator('img.directory-photo').boundingBox()
  await page.mouse.click(photoBox.x + photoBox.width / 2, photoBox.y + photoBox.height / 2)
  const history = page.locator('.public-history')
  await history.waitFor()
  assert.match(await page.locator('.profile-view .lead').innerText(), /Visiting Scholar/)
  const visible = history.locator('.history-line:visible')
  assert.equal(await visible.count(), 6)
  assert.equal(await history.locator('output').innerText(), '6 of 31 events')
  assert.equal(await history.locator('[data-role=discussant]').count(), 0)
  assert.equal(await history.locator('.history-roles button').count(), 6)
  assert.equal(artworks, 0)
  await capture('history-30', '.public-history')
  await history.locator('button[data-role=speaker]').click()
  assert.equal(await history.locator('output').innerText(), '6 of 12 events')
  await history.locator('.more-records').click()
  assert.equal(await visible.count(), 12)
  await history.locator('select').selectOption('2030')
  assert.ok((await visible.count()) > 0 && (await visible.count()) < 12)
  assert.equal(await history.locator('details:visible:not([data-role=speaker][data-year="2030"])').count(), 0)
  await visible.first().locator('summary').click()
  await visible
    .first()
    .locator('img.seal[src]')
    .evaluate((img) => img.decode())
  assert.equal(artworks, 1)
  assert.ok(await visible.first().getByText('Verify record →').isVisible())
  await capture('history-speaker', '.public-history')
  await history.locator('button[data-role=""]').click()
  await history.locator('select').selectOption('')
  await history.locator('button[data-role=moderator]').click()
  assert.equal(await visible.count(), 1)
  assert.equal(await visible.locator('.inaugural-mark').count(), 1)
  assert.match(await visible.locator('summary').innerText(), /Lead Organizer & Moderator/)
  await history.locator('button[data-role=""]').click()
  for (const width of [320, 390, 768, 1024, 1360]) {
    await page.setViewportSize({ width, height: 844 })
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'history at ' + width,
    )
    if (width === 390) await capture('history-mobile', '.public-history')
  }
  await page.getByText('← All people').click()
  await kenny.waitFor()
  for (const width of [320, 390, 760, 820, 970, 1024, 1360]) {
    await page.setViewportSize({ width, height: 844 })
    const layout = await cards.evaluateAll((rows) => {
      const names = new Set()
      for (const row of rows) {
        const name = row.querySelector('h3').getBoundingClientRect()
        if (!row.closest('.team')) names.add(Math.round(name.left))
        const next = row.querySelector('.directory-affiliation p')?.getBoundingClientRect()
        if (next && name.bottom > next.top + 1 && name.right > next.left + 1) return 'overlap'
      }
      if (document.documentElement.scrollWidth > innerWidth) return 'overflow'
      if (innerWidth >= 760 && names.size !== 1) return 'misaligned names'
      return 'ok'
    })
    assert.equal(layout, 'ok', 'directory at ' + width)
  }
  const last = cards.last().locator('h3 a')
  await last.scrollIntoViewIfNeeded()
  const before = (await last.boundingBox()).y
  await last.click()
  await page.getByText('← All people', { exact: true }).click()
  await last.waitFor()
  assert.ok(Math.abs((await last.boundingBox()).y - before) < 3)
  assert.ok(await last.evaluate((link) => document.activeElement === link))
  const uploaded =
    'data:image/webp;base64,' +
    (await readFile('public/images/people/small/yu-kenny.webp')).toString('base64')
  await one('UPDATE person SET photo=$2 WHERE id=$1', id, uploaded)
  await page.reload()
  // Reload can restore the bottom of the directory. Uploads load near the viewport.
  await kenny.scrollIntoViewIfNeeded()
  await kenny.locator('img[src^="data:image/webp"]').evaluate((img) => img.decode())
  await one("UPDATE person SET visibility='private' WHERE id=$1", id)
  await page.reload()
  await cards.first().waitFor()
  assert.equal(await kenny.count(), 0)
  await one("UPDATE person SET photo=NULL WHERE legacy_key='yufei-wu'")
  assert.equal(await seed(c.pool), false)
  const updated = (await client(c)('directory', { publicOnly: true })).people
  assert.equal(updated.find((p) => p.legacy_key === 'yufei-wu').photo, null)
  assert.deepEqual(errors, [])
})
