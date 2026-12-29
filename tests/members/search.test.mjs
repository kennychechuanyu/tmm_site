import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { serve } from '../../scripts/members/http.mjs'

const read = (path) => readFileSync('.members-dist/' + path, 'utf8')

test('Site search links to current public profiles alongside indexed pages', async (t) => {
  const c = await serve({ dist: '.members-dist' })
  t.after(() => c.stop())
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(6500)
  await page.context().addCookies([{ url: c.origin, name: 'search-test', value: 'private' }])
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const requests = []
  let unavailable = false
  await page.route('**/*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== c.origin) return route.abort()
    if (url.pathname === '/api/members' && request.postDataJSON().action === 'directory') {
      requests.push({ data: request.postDataJSON(), cookie: await request.headerValue('cookie') })
      if (unavailable) return route.fulfill({ status: 503 })
    }
    return route.continue()
  })
  const { rows: [person] } = await c.pool.query(
    `INSERT INTO person(name, institution, profile, visibility, status)
     VALUES ('New Member', 'Example Institute', '{"interests":"Rare topic <img src=x>"}', 'public', 'member')
     RETURNING id`,
  )
  const modal = page.locator('#search-modal')
  const field = modal.locator('.pagefind-ui__search-input')
  const links = modal.locator('.search-people a')
  const result = (name) => links.filter({ hasText: name }).first()
  const open = async () => {
    await page.keyboard.press('Control+k')
    await field.waitFor()
  }
  await page.goto(c.origin + '/')
  await open()
  assert.equal(requests.length, 0)
  await field.fill('Kenny Yu')
  await result('Kenny Yu').waitFor()
  await modal.locator('.pagefind-ui__result').first().waitFor()
  await field.fill('tamas szucs')
  await result('Tamás Szűcs').waitFor()
  await field.fill('Lin Tzu Yao')
  await result('Tzu-Yao Lin').waitFor()
  await field.fill('KU Leuven')
  await modal.getByRole('button', { name: 'Show more people' }).click()
  assert.ok(await links.count() > 4)
  await modal.locator('.pagefind-ui__search-clear').click()
  assert.equal(await links.count(), 0)
  await field.fill('rare topic')
  await result('New Member').waitFor()
  assert.equal(await links.first().getAttribute('href'), '/people/#person/' + person.id)
  assert.equal(await links.locator('img').count(), 0)
  assert.deepEqual(requests, [{ data: { action: 'directory', publicOnly: true }, cookie: null }])
  await page.keyboard.press('Escape')
  await modal.waitFor({ state: 'hidden' })
  await c.pool.query("UPDATE person SET visibility='members' WHERE id=$1", [person.id])
  await open()
  await field.fill('Niels')
  await result('Niels Vanhasbroeck').waitFor()
  // Simulate the previous dialog's close event arriving after a quick reopen.
  await modal.dispatchEvent('close')
  assert.equal(await result('Niels Vanhasbroeck').count(), 1)
  await field.fill('rare topic')
  assert.equal(await links.count(), 0)
  await page.setViewportSize({ width: 360, height: 800 })
  await field.fill('Wu Yufei')
  await result('Yufei Wu').click()
  await page.locator('.profile-view h1').filter({ hasText: 'Yufei Wu' }).waitFor()
  await page.locator('[data-search-open]').click()
  await field.fill('maria rob')
  await result('Maria Robinson').click()
  await modal.waitFor({ state: 'hidden' })
  await page.locator('.profile-view h1').filter({ hasText: 'Maria Robinson' }).waitFor()
  unavailable = true
  await page.goto(c.origin + '/resources/')
  await open()
  await field.fill('measurement')
  await modal.getByText('People search is temporarily unavailable.').waitFor()
  await modal.locator('.pagefind-ui__result').first().waitFor()
  assert.deepEqual(errors, [])
})

test('Public pages have distinct titles, canonical URLs and parseable search metadata', () => {
  const links = [...read('sitemap-0.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => new URL(m[1]))
  const titles = new Set()
  const descriptions = new Set()
  const origin = links[0].origin
  assert.equal(origin, 'https://tmmpsych.org')
  assert.ok(read('sitemap-index.xml').includes('<loc>' + origin + '/sitemap-0.xml</loc>'))
  assert.ok(links.length >= 14)
  assert.ok(read('robots.txt').includes('Sitemap: ' + origin + '/sitemap-index.xml'))
  for (const url of links) {
    assert.equal(url.origin, origin)
    assert.doesNotMatch(url.pathname, /^\/(thanks|my-tmm|verify|404|api)\b/)
    const page = read(url.pathname.slice(1) + 'index.html')
    assert.equal(page.match(/<h1\b/g)?.length, 1, url.href)
    assert.equal(page.match(/rel="canonical"/g)?.length, 1, url.href)
    const title = page.match(/<title>(.*?)<\/title>/)[1]
    titles.add(title)
    descriptions.add(page.match(/<meta name="description" content="([^"]+)"/)[1])
    assert.ok(page.includes('rel="canonical" href="' + url.href + '"'))
    assert.ok(page.includes('property="og:url" content="' + url.href + '"'))
    assert.ok(!page.includes('noindex'))
    const image = new URL(page.match(/property="og:image" content="([^"]+)"/)[1])
    assert.equal(image.origin, origin)
    assert.ok(existsSync('.members-dist' + image.pathname))
    const graph = JSON.parse(page.match(/<script type="application\/ld\+json"[^>]*>(.*?)<\/script>/)[1])[
      '@graph'
    ]
    const node = (type) => graph.find((item) => item['@type'] === type)
    const webPage = graph.find((item) => item['@id'] === url.href)
    assert.equal(webPage.url, url.href)
    assert.equal(webPage.publisher['@id'], node('Organization')['@id'])
    assert.equal(webPage.isPartOf['@id'], origin + '/#site')
    if (webPage.mainEntity)
      assert.ok(graph.some((item) => item['@id'] === webPage.mainEntity['@id']), url.href)
    if (url.pathname === '/') {
      assert.equal(node('WebSite').name, 'TMM')
      assert.ok(node('WebSite').alternateName.includes('TMM Network'))
      assert.ok(existsSync('.members-dist' + new URL(node('Organization').logo).pathname))
      assert.equal(node('Organization').url, url.href)
      assert.ok(title.includes(node('Organization').name))
      assert.ok(title.includes('Psychological Science'))
    } else assert.equal(node('BreadcrumbList').itemListElement.at(-1).item, url.href)
    if (url.pathname === '/resources/') {
      for (const entry of node('ItemList').itemListElement) {
        assert.ok(links.some((link) => link.href === entry.url))
        assert.ok(page.includes('href="' + new URL(entry.url).pathname + '"'))
      }
    }
    if (['/resources/data-versus-phenomena/', '/resources/illusions-of-understanding/'].includes(url.pathname)) {
      const { citation } = node('LearningResource')
      assert.ok(citation.length > 0)
      for (const link of citation) assert.ok(page.includes('href="' + link + '"'), link)
    }
    if (url.pathname === '/events/interpretability-panel/') {
      assert.equal(node('Event').startDate, '2026-10-15T13:30:00.000Z')
      assert.equal(node('Event').location.url, url.href)
      assert.ok(!JSON.stringify(graph).includes('teams.microsoft.com'))
    }
    if (url.pathname === '/news/2025-11-14-founding-discussion/')
      assert.equal(node('Article').datePublished, '2025-11-14')
  }
  assert.equal(titles.size, links.length)
  assert.equal(descriptions.size, links.length)
  for (const path of ['my-tmm/index.html', 'verify/index.html', 'thanks/index.html', '404.html']) {
    const page = read(path)
    assert.ok(page.includes('noindex'))
    assert.ok(!page.includes('application/ld+json'))
    assert.ok(!page.includes('rel="canonical"'))
  }
})

test('Every sitemap page is reachable through ordinary HTML links from the homepage', () => {
  const paths = new Set([...read('sitemap-0.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => new URL(m[1]).pathname))
  const reached = new Set(['/'])
  for (const path of reached) {
    const html = read(path.slice(1) + 'index.html')
    for (const [, target] of html.matchAll(/<a\b[^>]*\bhref="(\/[^"#?]*)/g)) {
      if (paths.has(target)) reached.add(target)
    }
  }
  assert.deepEqual(reached, paths)
})

test('Public directory redirects preserve assets, functions and private routes', () => {
  const { redirects } = JSON.parse(readFileSync('vercel.json', 'utf8'))
  const rule = redirects.find((r) => r.source.startsWith('/:directory('))
  assert.equal(rule.destination, 'https://tmmpsych.org/:directory/')
  assert.equal(rule.permanent, true)
  const pattern = new RegExp('^/' + rule.source.slice('/:directory'.length) + '$')
  for (const [, url] of read('sitemap-0.xml').matchAll(/<loc>(.*?)<\/loc>/g)) {
    const { pathname } = new URL(url)
    assert.doesNotMatch(pathname, pattern)
    if (pathname !== '/') assert.match(pathname.slice(0, -1), pattern)
  }
  for (const path of ['/my-tmm', '/verify', '/api/calendar', '/people-private', '/events/inaugural-roles.json', '/events/interpretability-panel.ics'])
    assert.doesNotMatch(path, pattern)
  for (const suffix of ['', '/', '/index.html']) {
    const old = redirects.find((r) => r.source === '/news/2025-10-14-founding-discussion' + suffix)
    assert.ok(old.permanent && redirects.indexOf(old) < redirects.indexOf(rule))
    assert.equal(old.destination, 'https://tmmpsych.org/news/2025-11-14-founding-discussion/')
  }
  assert.equal(redirects.find((r) => r.source === '/sitemap.xml').destination, 'https://tmmpsych.org/sitemap-index.xml')
})

test('The original host redirects the public sitemap while leaving sessions and review links in place', () => {
  const { redirects } = JSON.parse(readFileSync('vercel.json', 'utf8'))
  const rules = redirects.filter((r) => r.has?.some((h) => h.type === 'host'))
  const paths = [...read('sitemap-0.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => new URL(m[1]).pathname)
  const publicRule = rules.find((r) => r.source.startsWith('/:path('))
  const pattern = new RegExp('^/' + publicRule.source.slice('/:path'.length) + '$')
  assert.equal(rules.length, 2)
  for (const rule of rules) {
    assert.equal(rule.permanent, true)
    assert.deepEqual(rule.has, [{ type: 'host', value: 'tmmpsych.vercel.app' }])
  }
  assert.equal(rules.find((r) => r.source === '/').destination, 'https://tmmpsych.org/')
  assert.equal(publicRule.destination, 'https://tmmpsych.org/:path')
  for (const path of paths.filter((p) => p !== '/')) {
    assert.match(path, pattern)
    assert.match(path.replace(/\/$/, ''), pattern)
  }
  for (const path of ['/my-tmm/', '/verify/', '/api/members', '/api/membership-daily', '/_astro/main.js', '/people-private'])
    assert.doesNotMatch(path, pattern)
})

test('Explicit public index files lead directly to the canonical directory URL', () => {
  const { redirects } = JSON.parse(readFileSync('vercel.json', 'utf8'))
  const home = redirects.find((r) => r.source === '/index.html')
  const pages = redirects.find((r) => r.source.startsWith('/:page('))
  const migration = redirects.find((r) => r.source.startsWith('/:path('))
  assert.equal(home.destination, 'https://tmmpsych.org/')
  assert.equal(pages.destination, 'https://tmmpsych.org/:page/')
  for (const rule of [home, pages]) {
    assert.ok(rule.permanent && !rule.has)
    assert.ok(redirects.indexOf(rule) < redirects.indexOf(migration))
  }
  const pattern = new RegExp('^/' + pages.source.slice('/:page'.length, -'/index.html'.length) + '/index\\.html$')
  for (const [, url] of read('sitemap-0.xml').matchAll(/<loc>(.*?)<\/loc>/g)) {
    const path = new URL(url).pathname
    if (path === '/') continue
    assert.equal((path + 'index.html').replace(pattern, '/$1/'), path)
    assert.doesNotMatch(path, pattern)
  }
  for (const path of ['/my-tmm/', '/verify/', '/api/', '/people-private/', '/_astro/'])
    assert.doesNotMatch(path + 'index.html', pattern)
})
