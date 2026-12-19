// Run from the repository root with node scripts/identity.cjs after changing the network mark.
const { mkdir, writeFile } = require('node:fs/promises')
const ot = require('opentype.js')
const sharp = require('sharp')
const { wordmark, width } = require('../members/art/wordmark.cjs')
const { symbol, navy, ochre, designs, centreY, offset } = require('../members/art/identity.cjs')

const folder = 'public/images/identity'
const svg = (width, height, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>\n`
const mark = (style, ink, accent) =>
  svg(42, 42, `<g transform="translate(21 21)">${symbol(style, ink, accent)}</g>`)
const png = (source, size) => sharp(Buffer.from(source), { density: 288 }).resize(size).png().toBuffer()

// Browsers may keep a rasterized icon after the tab background changes.
const tabIcon = (variant) =>
  svg(42, 42, `<rect width="42" height="42" rx="11" fill="white"/><g transform="translate(21 21)">${symbol(variant)}</g>`)

// Safari pinned tabs use a single black silhouette on a transparent 16-unit square.
function pinnedTab() {
  const { strokes, radius } = designs.small
  const centre = `scale(${16 / 42}) translate(21 ${21 + centreY})`
  const paths = strokes.map(
    ({ angle, path, weight }) =>
      `<path d="${path}" transform="${centre} rotate(${angle}) translate(0 ${offset})" fill="none" stroke="#000" stroke-linecap="round" stroke-width="${weight}"/>`,
  )
  return svg(16, 16, paths.join('') + `<circle transform="${centre}" r="${radius}" fill="#000"/>`)
}

// Use the same raster for a tab's explicit PNG link and its legacy ICO fallback.
async function icons() {
  const sizes = [16, 32, 48]
  const header = Buffer.alloc(6 + sizes.length * 16)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(sizes.length, 4)
  const files = [header]
  let offset = header.length
  for (const [i, size] of sizes.entries()) {
    const file = await png(tabIcon(size < 48 ? 'small' : 'standard'), size)
    await writeFile(`public/icons/tmm-rings-${size}.png`, file)
    const start = 6 + i * 16
    header[start] = header[start + 1] = size
    header.writeUInt16LE(1, start + 4)
    header.writeUInt16LE(32, start + 6)
    header.writeUInt32LE(file.length, start + 8)
    header.writeUInt32LE(offset, start + 12)
    files.push(file)
    offset += file.length
  }
  return Buffer.concat(files)
}

const cards = {
  home: ['Theory, Model,|Measurement', 'An international network for psychological science'],
  about: ['About TMM', 'Connecting psychological theory, modeling and measurement'],
  activities: ['Activities', 'Propose an activity or join an organizing team'],
  events: ['Events', 'Upcoming sessions and past meetings'],
  people: ['People', 'Meet the researchers in the TMM network'],
  community: ['How TMM works', 'Membership, collaboration and academic service'],
  recognition: ['Recognition|& certificates', 'Academic service and participation'],
  resources: ['Resources', 'Readings and discussion questions'],
  news: ['News', 'Announcements and meeting notes'],
  contact: ['Contact', 'Get in touch with the coordinating team'],
  'data-versus-phenomena': ['Data versus|Phenomena', 'Reading collection'],
  'illusions-of-understanding': ['Illusions of Understanding|in the Sciences', 'Discussion collection'],
  'founding-discussion': ['TMM Founding|Discussion', 'Bridging modeling and measurement · 14 November 2025'],
  'interpretability-panel': [
    'Interpretability in|Psychological Models',
    'Inaugural webinar · 15 October 2026',
  ],
}
const serif = ot.loadSync(
  require.resolve('@fontsource/brygada-1918/files/brygada-1918-latin-400-normal.woff'),
)
const sans = ot.loadSync(
  require.resolve('@fontsource/source-sans-3/files/source-sans-3-latin-400-normal.woff'),
)

function card(title, caption) {
  function type(font, text, x, y, size, color) {
    return `<path d="${font.getPath(text, x, y, size).toPathData(2)}" fill="${color}"/>`
  }
  const lines = title.split('|')
  const width = Math.max(...lines.map((s) => serif.getAdvanceWidth(s, 100)))
  const size = Math.min(93, 72000 / width)
  const captionSize = Math.min(29, 73300 / sans.getAdvanceWidth(caption, 100))
  return svg(
    1200,
    630,
    `
    <rect width="1200" height="630" fill="white"/>
    ${wordmark(66, 52, 68)}
    <path d="M302 65V107" stroke="#bccbd7" stroke-width="1.5"/>
    ${type(sans, 'Theory, Model, Measurement Network', 330, 95, 28, navy)}
    <path d="M70 154H1130" stroke="#bccbd7" stroke-width="1.5"/>
    <g transform="translate(975 349) scale(7.5)">${symbol('engraved', '#486582')}</g>
    ${lines.map((s, i) => type(serif, s, 66, 368 + (i - (lines.length - 1) / 2) * size * 1.1, size, navy)).join('')}
    <path d="M70 493H143" stroke="${ochre}" stroke-width="3"/>
    ${type(sans, caption, 70, 562, captionSize, '#405974')}
    ${type(sans, 'tmmpsych.org', 967, 562, 27, navy)}`,
  )
}

async function generate() {
  await mkdir(folder, { recursive: true })
  await mkdir('public/icons', { recursive: true })
  const favicon = tabIcon('small')
  await writeFile('public/icons/tmm-rings-96.png', await png(tabIcon('standard'), 96))
  await writeFile('public/icons/tmm-rings.svg', favicon)
  await writeFile('public/icons/tmm-rings-mask.svg', pinnedTab())
  await writeFile('public/favicon.svg', favicon)
  await writeFile('public/favicon.ico', await icons())
  await writeFile(folder + '/mark.svg', mark('standard'))
  await writeFile(folder + '/engraving.svg', mark('engraved', '#667e98'))
  await writeFile(folder + '/wordmark.svg', svg(width, 42, wordmark(0, 0, 42)))
  const avatar = svg(
    56,
    56,
    `<rect width="56" height="56" fill="white"/><g transform="translate(28 28)">${symbol()}</g>`,
  )
  await writeFile(folder + '/avatar.png', await png(avatar, 1024))
  const touch = await png(avatar, 180)
  await writeFile('public/icons/tmm-rings-touch.png', touch)
  await writeFile('public/apple-touch-icon.png', touch)
  for (const [key, args] of Object.entries(cards)) {
    await writeFile('public/images/share/' + key + '.png', await png(card(...args), 1200))
  }
}

generate().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
