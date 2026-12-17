import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import makeBadge from '../../members/art/badges.cjs'
import figures from '../../members/art/motifs.cjs'

test('Each role has a distinct figure and fits both downloadable badge layouts', async () => {
  const designs = figures.roles.map((role) => figures.motif(role, 'navy', 'gold'))
  assert.equal(new Set(designs).size, figures.roles.length)
  const editions = {
    first: ['lead', 'co', 'moderator', 'speaker', 'panelist', 'attendance'],
    service: ['organizer', 'moderator', 'speaker', 'panelist', 'contributor', 'discussant'],
    completion: ['reading', 'challenge'],
  }
  for (const [series, roles] of Object.entries(editions)) {
    for (const role of roles) {
      for (const format of ['plate', 'seal']) {
        const svg = makeBadge(series, role, 2026, format, 'Interpretability in Psychological Models')
        assert.match(svg, / · Interpretability in Psychological Models<\/title>/)
        assert.match(svg, /<title id="name">TMM .* 2026 — /)
        assert.ok(!/<text|href=|NaN|Infinity/.test(svg))
        const image = sharp(Buffer.from(svg))
        const { width, height } = await image.metadata()
        assert.equal(width > height, format === 'plate')
        const { info } = await image.trim({ background: 'white' }).toBuffer({ resolveWithObject: true })
        const left = -info.trimOffsetLeft
        const top = -info.trimOffsetTop
        const margin = Math.min(left, top, width - left - info.width, height - top - info.height)
        assert.ok(margin > 10, [series, role, format].join(' '))
      }
    }
  }
  const programme = makeBadge(
    'first',
    'lead',
    2026,
    'plate',
    'Interpretability in Psychological Models',
    'programme',
  )
  assert.match(programme, /listed in the 2026 inaugural programme/)
  assert.doesNotMatch(programme, /Verify/)
  assert.doesNotMatch(programme, /prefers-color-scheme/)
  const issued = makeBadge('first', 'lead', 2026, 'plate', 'Interpretability in Psychological Models')
  const pixels = (svg) => sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer()
  const image = await pixels(programme)
  assert.deepEqual(image.slice(0, 4), Buffer.from([255, 255, 255, 255]))
  assert.deepEqual(image, await pixels(issued))
  assert.throws(() => makeBadge('service', 'speaker', 2026, 'seal', ' '), /Missing activity title/)
  assert.throws(() => makeBadge('completion', 'speaker', 2026, 'seal'), /Invalid badge/)
})

test('One event badge shows both roles in a stable order and names the event once', async () => {
  const title = 'Interpretability in Psychological Models'
  for (const [role, label] of [['lead', 'Lead Organizer'], ['co', 'Co-organizer']]) {
    for (const format of ['plate', 'seal']) {
      const svg = makeBadge('first', [role, 'moderator'], 2026, format, title)
      assert.equal(svg, makeBadge('first', ['moderator', role], 2026, format, title))
      assert.ok(svg.includes(label + ' &amp; Moderator · ' + title))
      assert.equal(svg.split(title).length, 2)
      assert.doesNotMatch(svg, /NaN|Infinity|Co-lead Organizer/)
      const image = sharp(Buffer.from(svg))
      const { width, height } = await image.metadata()
      const { info } = await image.trim({ background: 'white' }).toBuffer({ resolveWithObject: true })
      assert.ok(Math.min(-info.trimOffsetLeft, -info.trimOffsetTop,
        width + info.trimOffsetLeft - info.width, height + info.trimOffsetTop - info.height) > 10)
    }
  }
  assert.throws(() => makeBadge('first', ['lead', 'unknown'], 2026, 'seal', title), /Invalid badge/)
})

test('Badge titles wrap long words and treat markup and non-Latin text as plain text', async () => {
  for (const format of ['plate', 'seal']) {
    const svg = makeBadge('service', 'speaker', 2026, format, '測量研究 <script> & "models"')
    assert.match(svg, /測量研究 &lt;script&gt; &amp;/)
    assert.doesNotMatch(svg, /<script>/)
    const long = makeBadge('service', 'speaker', 2026, format, 'W'.repeat(180))
    assert.doesNotMatch(long, /NaN|Infinity/)
    const image = sharp(Buffer.from(long))
    const { width, height } = await image.metadata()
    const { info } = await image.trim({ background: 'white' }).toBuffer({ resolveWithObject: true })
    assert.ok(-info.trimOffsetLeft > 10 && width + info.trimOffsetLeft - info.width > 10)
    assert.ok(-info.trimOffsetTop > 10 && height + info.trimOffsetTop - info.height > 10)
  }
})
