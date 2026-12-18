import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'

const read = (path) => readFileSync('.members-dist/' + path, 'utf8')

test('Public pages have distinct titles, canonical URLs and parseable search metadata', () => {
  const links = [...read('sitemap-0.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => new URL(m[1]))
  const titles = new Set()
  const descriptions = new Set()
  const origin = links[0].origin
  assert.ok(links.length >= 14)
  assert.ok(read('robots.txt').includes('Sitemap: ' + origin + '/sitemap-index.xml'))
  for (const url of links) {
    assert.equal(url.origin, origin)
    assert.doesNotMatch(url.pathname, /^\/(thanks|my-tmm|verify|404|api)\b/)
    const page = read(url.pathname.slice(1) + 'index.html')
    const title = page.match(/<title>(.*?)<\/title>/)[1]
    titles.add(title)
    descriptions.add(page.match(/<meta name="description" content="([^"]+)"/)[1])
    assert.ok(page.includes('rel="canonical" href="' + url.href + '"'))
    assert.ok(!page.includes('noindex'))
    const image = new URL(page.match(/property="og:image" content="([^"]+)"/)[1])
    assert.equal(image.origin, origin)
    assert.ok(existsSync('.members-dist' + image.pathname))
    const graph = JSON.parse(page.match(/<script type="application\/ld\+json"[^>]*>(.*?)<\/script>/)[1])[
      '@graph'
    ]
    const node = (type) => graph.find((item) => item['@type'] === type)
    if (url.pathname === '/') {
      assert.equal(node('WebSite').name, 'TMM')
      assert.equal(node('Organization').url, url.href)
      assert.ok(title.includes('Psychological Science'))
    } else assert.equal(node('BreadcrumbList').itemListElement.at(-1).item, url.href)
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
  for (const path of ['my-tmm', 'verify', 'thanks']) {
    const page = read(path + '/index.html')
    assert.ok(page.includes('noindex'))
    assert.ok(!page.includes('application/ld+json'))
  }
})
