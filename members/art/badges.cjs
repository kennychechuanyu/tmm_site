const ot = require('opentype.js')
const { motif } = require('./motifs.cjs')
const { wordmark } = require('./wordmark.cjs')
const { navy, ochre } = require('./identity.cjs')

const serif = ot.loadSync(
  require.resolve('@fontsource/brygada-1918/files/brygada-1918-latin-600-normal.woff'),
)
const sans = ot.loadSync(
  require.resolve('@fontsource/source-sans-3/files/source-sans-3-latin-600-normal.woff'),
)

const roles = require('../roles.json')
const series = {
  first: ['speaker', 'panelist', 'moderator', 'lead', 'co', 'attendance'],
  service: ['speaker', 'panelist', 'moderator', 'organizer', 'discussant', 'contributor'],
  completion: ['reading', 'challenge', 'attendance'],
  mixed: ['speaker', 'panelist', 'moderator', 'organizer', 'discussant', 'contributor', 'reading', 'challenge', 'attendance'],
}
const labels = { first: 'Inaugural Event', service: 'Academic Service', completion: 'Participation', mixed: 'Service & Participation' }
const ink = 'currentColor'
const brass = ochre

// Outline the type so the badge looks the same in a CV, a browser or a printed certificate.
function lettering(font, text, size, x, y, { track = 0, max = Infinity, align = 'center' } = {}) {
  const options = { letterSpacing: track / size }
  const length = font.getAdvanceWidth(text, size, options) - track
  const scale = Math.min(1, max / length)
  const offset = { left: 0, center: 0.5, right: 1 }[align] * length * scale
  const path = font.getPath(text, x - offset, y, size * scale, options)
  return `<path fill="${ink}" d="${path.toPathData(2)}"/>`
}

const body = ot.loadSync(
  require.resolve('@fontsource/source-sans-3/files/source-sans-3-latin-400-normal.woff'),
)
const xml = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

// Keep words together where possible. A long word can break between graphemes.
function titleLines(text, width, size) {
  const segments = new Intl.Segmenter('en', { granularity: 'grapheme' })
  const lines = []
  let current = ''
  let length = 0
  for (const word of text.split(' ')) {
    const letters = Array.from(segments.segment(word), ({ segment }) => segment)
    const widths = letters.map((c) => (body.charToGlyphIndex(c) ? body.getAdvanceWidth(c, size) : size))
    const space = body.getAdvanceWidth(' ', size)
    if (current && length + space + widths.reduce((a, b) => a + b, 0) > width) {
      lines.push(current)
      current = ''
      length = 0
    }
    if (current) {
      current += ' '
      length += space
    }
    letters.forEach((c, i) => {
      if (current && length + widths[i] > width) {
        lines.push(current)
        current = ''
        length = 0
      }
      current += c
      length += widths[i]
    })
  }
  return [...lines, current]
}

function eventLine(text, size, x, y, width, align) {
  if (Array.from(text).every((c) => body.charToGlyphIndex(c))) {
    return lettering(body, text, size, x, y, { max: width, align })
  }
  // Fall back to the reader's fonts for scripts outside the bundled Latin font.
  const anchor = align === 'center' ? 'middle' : 'start'
  return `<text x="${x}" y="${y}" fill="${ink}" font-family="sans-serif" font-size="${size}" text-anchor="${anchor}">${xml(text)}</text>`
}

function square(figure, role, label, year, title, names) {
  let size = 31
  let lines = titleLines(title, 416, size)
  while (lines.length * (size + 5) > 160 && size > 12) {
    size--
    lines = titleLines(title, 416, size)
  }
  // Balance short two-line titles without adding a third line.
  if (lines.length === 2) {
    const balanced = titleLines(title, 330, size)
    if (balanced.length === 2) lines = balanced
  }
  const step = size + 5
  const baseline = 380 - step * lines.length
  const multi = names.length > 1
  const rows = names.length === 2 ? [names[0], '& ' + names[1]] : names
  const rowHeight = Math.min(41, (baseline - 139) / rows.length)
  const top = multi ? baseline - (rows.length - 1) * rowHeight : baseline
  const scale = Math.min(4.7, (top - 168) / 32)
  const mark = multi && scale < 1.3 ? '' :
    `<g transform="translate(240 ${(top + 30) / 2}) scale(${scale}) translate(-20 -16)">${figure}</g>`
  return `
    ${wordmark(30, 17, 58)}
    ${lettering(sans, year, 43, 448, 63, { align: 'right', track: 1 })}
    <path d="M32 86H448" stroke="${ink}" stroke-width="2"/>
    ${mark}
    ${rows.map((name, i) => lettering(serif, name, multi ? rowHeight - 2 : 54, 240, top + i * rowHeight, { max: 426, track: -1 })).join('')}
    ${lines.map((line, i) => eventLine(line, size, 240, baseline + 10 + (i + 1) * step, 424, 'center')).join('')}
    ${lettering(sans, label.toUpperCase(), 25, 240, 448, { track: 3, max: 418 })}`
}

function horizontal(figure, role, label, year, title, names) {
  if (names.length > 1) {
    const lines = titleLines(title, 576, 33)
    const rows = names.length === 2 ? [role] : names
    const height = 204 + rows.length * 52 + (lines.length - 1) * 40
    const art = `
      <g transform="translate(15 ${height / 2 - 60}) scale(3.75)">${figure}</g>
      <path d="M183 32V${height - 32}" stroke="${ink}" stroke-width="2"/>
      ${wordmark(208, 29, 44)}
      ${lettering(sans, label.toUpperCase() + '  ·  ' + year, 28, 778, 64, { align: 'right', max: 410, track: 1.65 })}
      ${rows.map((line, i) => lettering(serif, line, 44, 209, 137 + i * 52, { align: 'left', max: 574, track: -0.75 })).join('')}
      ${lines.map((line, i) => eventLine(line, 33, 210, 154 + rows.length * 52 + i * 40, 574, 'left')).join('')}`
    return { width: 810, height, art }
  }
  const lines = titleLines(title, 506, 30)
  const height = 244 + (lines.length - 1) * 36
  const art = `
    <g transform="translate(28 ${height / 2 - 68.8}) scale(4.3)">${figure}</g>
    <path d="M230 32V${height - 32}" stroke="${ink}" stroke-width="2"/>
    ${wordmark(266, 29, 44)}
    ${lettering(sans, label.toUpperCase() + '  ·  ' + year, 27, 774, 63, { align: 'right', max: 350, track: 1.65 })}
    ${lettering(serif, role, 60, 266, 142, { align: 'left', max: 508, track: -1 })}
    ${lines.map((line, i) => eventLine(line, 30, 268, 197 + i * 36, 506, 'left')).join('')}`
  return { width: 810, height, art }
}

module.exports = (edition, role, year, format, title, source = 'record') => {
  const keys = Array.isArray(role) ? role : [role]
  if (!Object.hasOwn(series, edition) || !keys.length || keys.some((key) => !series[edition].includes(key)) || !Number.isInteger(year))
    throw new Error('Invalid badge')
  if (typeof title !== 'string' || !title.trim()) throw new Error('Missing activity title')
  const event = title.trim().replace(/\s+/gu, ' ').normalize('NFC')
  const label = labels[edition]
  const ordered = Object.keys(roles).filter((key) => keys.includes(key))
  const names = ordered.map((key) => roles[key])
  const combined = new Intl.ListFormat('en', { style: 'short' }).format(names)
  const args = [motif(ordered[0], ink, brass), combined, label, String(year), event, names]
  const { width, height, art } =
    format === 'plate' ? horizontal(...args) : { width: 480, height: 480, art: square(...args) }
  const programme = source === 'programme'
  const description = programme
    ? `${names.length > 1 ? 'Roles' : 'Role'} listed in the ${year} inaugural program.`
    : names.length > 1 ? 'Verify each associated record at TMM.' : 'Verify the associated record at TMM.'
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" color="${navy}" role="img" aria-labelledby="name">
    <title id="name">TMM ${xml(label)} ${year} — ${xml(combined)} · ${xml(event)}</title>
    <desc>Theory, Model, Measurement Network. ${description}</desc>
    <rect width="100%" height="100%" fill="white"/>
    ${art}
  </svg>`
}
