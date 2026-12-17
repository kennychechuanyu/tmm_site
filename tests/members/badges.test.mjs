import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import makeBadge from '../../members/art/badges.cjs'
import figures from '../../members/art/motifs.cjs'

test('Each role has a distinct figure and fits both downloadable badge layouts', async () => {
  const designs = figures.roles.map((role) => figures.motif(role, 'navy', 'gold'))
  assert.equal(new Set(designs).size, figures.roles.length)
  const editions = {
    first: ['lead', 'co', 'moderator', 'speaker', 'panelist'],
    service: ['organizer', 'moderator', 'speaker', 'panelist', 'contributor', 'discussant'],
    completion: ['reading', 'challenge'],
  }
  for (const [series, roles] of Object.entries(editions)) {
    for (const role of roles) {
      for (const format of ['plate', 'seal']) {
        const svg = makeBadge(series, role, 2026, format)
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
  const programme = makeBadge('first', 'lead', 2026, 'plate', 'programme')
  assert.match(programme, /listed in the 2026 inaugural programme/)
  assert.doesNotMatch(programme, /Verify/)
  assert.throws(() => makeBadge('completion', 'speaker', 2026, 'seal'), /Invalid badge/)
})
