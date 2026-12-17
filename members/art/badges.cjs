const ot = require('opentype.js')
const { motif } = require('./motifs.cjs')

const serif = ot.loadSync(
  require.resolve('@fontsource/brygada-1918/files/brygada-1918-latin-600-normal.woff'),
)
const sans = ot.loadSync(
  require.resolve('@fontsource/source-sans-3/files/source-sans-3-latin-600-normal.woff'),
)

const roles = {
  lead: 'Lead Organizer',
  co: 'Co-lead Organizer',
  speaker: 'Speaker',
  panelist: 'Panelist',
  moderator: 'Moderator',
  organizer: 'Organizer',
  discussant: 'Discussant',
  contributor: 'Contributor',
  challenge: 'Challenge Participant',
  reading: 'Reading Club Completion',
}
const series = {
  first: ['speaker', 'panelist', 'moderator', 'lead', 'co'],
  service: ['speaker', 'panelist', 'moderator', 'organizer', 'discussant', 'contributor'],
  completion: ['reading', 'challenge'],
}
const labels = { first: 'Inaugural Event', service: 'Academic Service', completion: 'Participation' }
const ink = 'currentColor'
const brass = '#ac702a'

// Outline the type so the badge looks the same in a CV, a browser or a printed certificate.
function lettering(font, text, size, x, y, { track = 0, max = Infinity, align = 'center' } = {}) {
  const options = { letterSpacing: track / size }
  const length = font.getAdvanceWidth(text, size, options) - track
  const scale = Math.min(1, max / length)
  const offset = { left: 0, center: 0.5, right: 1 }[align] * length * scale
  const path = font.getPath(text, x - offset, y, size * scale, options)
  return `<path fill="${ink}" d="${path.toPathData(2)}"/>`
}

function square(figure, role, label, year) {
  return `
    ${lettering(serif, 'TMM', 49, 32, 68, { align: 'left' })}
    ${lettering(sans, year, 43, 448, 68, { align: 'right', track: 1 })}
    <path d="M32 93H448" stroke="${ink}" stroke-width="2"/>
    <g transform="translate(134 128) scale(5.3)">${figure}</g>
    ${lettering(serif, role, 57, 240, 368, { max: 426, track: -1 })}
    ${lettering(sans, label.toUpperCase(), 27, 240, 434, { track: 3.2 })}`
}

function horizontal(figure, role, label, year) {
  return `
    <g transform="translate(28 43.2) scale(4.3)">${figure}</g>
    <path d="M230 32V192" stroke="${ink}" stroke-width="2"/>
    ${lettering(serif, 'TMM', 37, 268, 78, { align: 'left' })}
    ${lettering(sans, label.toUpperCase() + '  ·  ' + year, 27, 774, 77, { align: 'right', max: 378, track: 1.65 })}
    ${lettering(serif, role, 60, 266, 158, { align: 'left', max: 508, track: -1 })}`
}

module.exports = (edition, role, year, format, source = 'record') => {
  if (!Object.hasOwn(series, edition) || !series[edition].includes(role) || !Number.isInteger(year))
    throw new Error('Invalid badge')
  const label = labels[edition]
  const wide = format === 'plate'
  const [width, height] = wide ? [810, 224] : [480, 480]
  const draw = wide ? horizontal : square
  const programme = source === 'programme'
  const description = programme
    ? `Role listed in the ${year} inaugural programme.`
    : 'Verify the associated record at TMM.'
  const background = programme
    ? `<style>@media (prefers-color-scheme: dark) { svg { color: #edf3fc } circle[fill="${brass}"] { fill: #ecc688 } }</style>`
    : '<rect width="100%" height="100%" fill="white"/>'
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" color="#132e50" role="img" aria-labelledby="name">
    <title id="name">TMM ${label} ${year} — ${roles[role]}</title>
    <desc>Theory, Model, Measurement Network. ${description}</desc>
    ${background}
    ${draw(motif(role, ink, brass), roles[role], label, String(year))}
  </svg>`
}
