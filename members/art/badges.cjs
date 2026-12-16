const ot = require('opentype.js')
const { repeat, coord, polar, line, star, both, motif } = require('./motifs.cjs')

const title = ot.loadSync(
  require.resolve('@fontsource/brygada-1918/files/brygada-1918-latin-600-normal.woff'),
)
const monogram = ot.loadSync(
  require.resolve('@fontsource/brygada-1918/files/brygada-1918-latin-700-normal.woff'),
)
const sans = ot.loadSync(
  require.resolve('@fontsource/source-sans-3/files/source-sans-3-latin-600-normal.woff'),
)

const editions = {
  first: {
    ink: '#122d50',
    paper: '#fffaf0',
    gilt: '#b28c48',
    shade: '#e3c88b',
    ring: '#122d50',
    letter: '#fff9e8',
    foil: '#ebce86',
  },
  service: {
    ink: '#183f6c',
    paper: '#f8fbff',
    gilt: '#6793b6',
    shade: '#b8d5ed',
    ring: '#e4eef8',
    letter: '#13375d',
    foil: '#254f79',
  },
  completion: {
    ink: '#215b59',
    paper: '#f6fcf8',
    gilt: '#71a398',
    shade: '#b0d7c8',
    ring: '#f6fcf8',
    letter: '#194e4e',
    foil: '#286965',
  },
}
const roles = {
  speaker: 'Speaker',
  panelist: 'Panelist',
  moderator: 'Moderator',
  organizer: 'Organizer',
  discussant: 'Discussant',
  contributor: 'Contributor',
  challenge: 'Challenge',
  reading: 'Reading Club',
}
const names = {
  lead: 'Lead Organizer',
  co: 'Co-lead Organizer',
  challenge: 'Challenge Participant',
  reading: 'Reading Club',
}
const series = {
  first: ['speaker', 'panelist', 'moderator', 'lead', 'co'],
  service: ['speaker', 'panelist', 'moderator', 'organizer', 'discussant', 'contributor'],
  completion: ['reading', 'challenge'],
}
const labels = { first: 'Inaugural Event', service: 'Academic Service', completion: 'Participation' }

function typeface(font, text, size, x, y, color, track = 0, cap = 999, align = 'middle') {
  const width = font.getAdvanceWidth(text, size) + (text.length - 1) * track
  if (width > cap)
    return typeface(font, text, (size * cap) / width, x, y, color, (track * cap) / width, cap, align)
  const pos = align === 'middle' ? x - width / 2 : x
  const path = font.getPath(text, pos, y, size, { letterSpacing: track / size })
  return `<path fill="${color}" d="${path.toPathData(2)}"/>`
}
function lettering(text, size, radius, sweep, lower, color) {
  const glyphs = sans.stringToGlyphs(text)
  const widths = glyphs.map((g) => (g.advanceWidth * size) / sans.unitsPerEm)
  const extra = (((sweep * Math.PI) / 180) * radius - widths.reduce((a, b) => a + b, 0)) / (glyphs.length - 1)
  let length = 0
  return glyphs
    .map((g, i) => {
      const a = coord((((length + widths[i] / 2) / radius) * 180) / Math.PI - sweep / 2)
      length += widths[i] + extra
      if (g.name === 'space' || text[i] === ' ') return ''
      const p = g.getPath(-widths[i] / 2, 0, size).toPathData(2)
      return `<path fill="${color}" transform="rotate(${lower ? -a : a}) translate(0 ${lower ? radius : -radius})" d="${p}"/>`
    })
    .join('')
}
function circle(r, fill, stroke = 'none', w = 1) {
  return `<circle r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${w}"/>`
}
function rosette(r, n, a, phase, color, w) {
  const data = repeat(
    n * 12,
    (i) => (i ? 'L' : 'M') + polar((i * 360) / (n * 12), r + a * Math.sin((i * Math.PI) / 6 + phase)),
  )
  return `<path d="${data}Z" fill="none" stroke="${color}" stroke-width="${w}"/>`
}
function head(id, year) {
  const [edition, key] = id.split('-')
  const role = ['lead', 'co'].includes(key) ? 'organizer' : key
  const sub = { lead: 'Lead', co: 'Co-lead', reading: 'Completed', challenge: 'Participant' }[key] || ''
  const display = names[key] || roles[role]
  const text = `TMM ${labels[edition]} ${year} — ${display}`
  return { edition, role, sub, display, text, key }
}
function root(label, width, height, art) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="name">
<title id="name">${label}</title>
<desc>Theory, Model, Measurement Network. Verify the associated record at TMM.</desc>
${art}</svg>`
}
function dial(id, year) {
  const { edition, role, sub, text } = head(id, year)
  const p = editions[edition],
    { ink, ring, paper, gilt, shade, letter, foil } = p
  const first = edition === 'first',
    completion = edition === 'completion'
  const lineColor = first ? '#d8b772' : gilt
  const rim = first
    ? `
    ${circle(298, ink)}
    ${circle(293, 'none', 'url(#gold)', 4)}
    ${repeat(180, (i) => line(polar(2 * i, i % 5 ? 281 : 279), polar(2 * i, 288), lineColor, i % 5 ? 1.4 : 2.6))}
    ${circle(276, 'none', lineColor, 1.8)}`
    : `
    ${circle(296, ring, ink, completion ? 4 : 6)}
    ${circle(283, 'none', gilt, 2.4)}
    ${!completion ? repeat(90, (i) => line(polar(4 * i, 283), polar(4 * i, 288), ink, 1.6)) : ''}`
  const legend = labels[edition].toUpperCase() + '  ·  ' + year
  const fontSize = role === 'reading' ? 45 : 54
  return root(
    text,
    600,
    600,
    `
    <defs>
      <linearGradient id="gold" x2="0.9" y2="0.6"><stop stop-color="#b18848"/><stop offset=".26" stop-color="#ffe8ae"/><stop offset=".58" stop-color="#c4984c"/><stop offset=".85" stop-color="#ffe2a1"/><stop offset="1" stop-color="#b78a43"/></linearGradient>
      <radialGradient id="face"><stop stop-color="#fffefa"/><stop offset=".81" stop-color="${paper}"/><stop offset="1" stop-color="${first ? '#f8ecd0' : paper}"/></radialGradient>
    </defs>
    <g transform="translate(300 300)">
    ${rim}
    ${circle(223, 'url(#face)', first ? 'url(#gold)' : gilt, first ? 5 : 3)}
    ${first ? rosette(211, 48, 5, 0, gilt, 1.25) + rosette(211, 48, 5, Math.PI, gilt, 1.25) : ''}
    ${circle(first ? 203 : 213, 'none', gilt, 1.5)}
    ${lettering('THEORY  ·  MODEL  ·  MEASUREMENT', 27, 239, 146, false, letter)}
    ${lettering(legend, 30, 260, 116, true, foil)}
    ${both(`<g transform="rotate(7)">
        ${star(250, 0, 13, foil)}
        ${[1, -1].map((s) => `<path d="M249 ${s * 20}Q246 ${s * 51} 237 ${s * 76}" stroke="${lineColor}" stroke-width="1.8" fill="none"/>`).join('')}
    </g>`)}
    ${typeface(monogram, 'TMM', 74, 0, -95, ink, 1.3)}
    ${both(`<g transform="translate(104 -115)">
       ${line([-2, 0], [24, 0], gilt, 2)}${star(32, 0, 6, gilt)}
    </g>`)}
    <g transform="translate(0 -3) scale(1.05)">${motif(role, p)}</g>
    ${typeface(title, roles[role], fontSize, 0, sub ? 122 : 128, ink, -0.7, 298)}
    ${sub ? typeface(sans, sub.toUpperCase(), 22, 0, 157, ink, 3.8, 170) : star(0, 157, 8.5, gilt)}
    ${both(line([sub ? Math.min(102, sans.getAdvanceWidth(sub.toUpperCase(), 22) / 2 + sub.length * 1.9 + 10) : 16, sub ? 150 : 157], [sub ? 109 : 61, sub ? 150 : 157], gilt, 1.7))}
    </g>`,
  )
}
function plate(id, year) {
  const { edition, role, display, text } = head(id, year)
  const p = editions[edition],
    { ink, paper, gilt, shade, letter, foil } = p
  const first = edition === 'first'
  const border = first ? '#bd9550' : gilt
  const tag = (role === 'reading' ? 'COMPLETED' : labels[edition].toUpperCase()) + '  ·  ' + year
  const rule = first ? '#d5af6a' : shade
  return root(
    text,
    768,
    224,
    `
    <rect x="2" y="2" width="764" height="220" rx="4" fill="${paper}" stroke="${ink}" stroke-width="4"/>
    <path d="M2 2H213V222H2Z" fill="${ink}"/>
    <path d="M24 13H744Q744 24 755 24V200Q744 200 744 211H24Q24 200 13 200V24Q24 24 24 13Z" stroke="${border}" stroke-width="2.2" fill="none"/>
    <g transform="translate(109 112)">
      ${circle(81, paper, rule, 3)}${circle(75, 'none', gilt, 1.5)}
      ${repeat(60, (i) => line(polar(i * 6, 84), polar(i * 6, i % 5 ? 87 : 91), rule, 1.7))}
      <g transform="scale(.68)">${motif(role, p)}</g>
    </g>
    ${line([221, 14], [221, 210], border, 2.3)}
    ${typeface(monogram, 'TMM', 42, 257, 81, ink, 0, 107, 'start')}
    ${typeface(sans, tag, 25, 553, 79, ink, 2.4, 321)}
    ${line([257, 105], [713, 105], border, 2)}
    ${typeface(title, display, 62, 254, 170, ink, -0.9, 466, 'start')}`,
  )
}
module.exports = (edition, role, year, format) => {
  if (!series[edition]?.includes(role) || !Number.isInteger(year)) throw new Error('Invalid badge')
  const draw = format === 'plate' ? plate : dial
  return draw(edition + '-' + role, year)
}
