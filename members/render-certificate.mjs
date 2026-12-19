import { createRequire } from 'node:module'
import PDFDocument from 'pdfkit'
import identity from './art/identity.cjs'
import { check } from './core.mjs'
import { certificateOrigin, verificationUrl } from './domains.mjs'
import { attestation, certificateText, issuer, privateCheck } from './certificate-text.mjs'

const require = createRequire(import.meta.url)
const { lettering } = require('./art/wordmark.cjs')
const serif = require.resolve('@fontsource/brygada-1918/files/brygada-1918-latin-400-normal.woff')
const italic = require.resolve('@fontsource/brygada-1918/files/brygada-1918-latin-400-italic.woff')
const medium = require.resolve('@fontsource/brygada-1918/files/brygada-1918-latin-500-normal.woff')
const sans = require.resolve('@fontsource/source-sans-3/files/source-sans-3-latin-400-normal.woff')
const bold = require.resolve('@fontsource/source-sans-3/files/source-sans-3-latin-600-normal.woff')
const extended = new Map([
  [serif, require.resolve('@fontsource/brygada-1918/files/brygada-1918-latin-ext-400-normal.woff')],
  [italic, require.resolve('@fontsource/brygada-1918/files/brygada-1918-latin-ext-400-italic.woff')],
  [medium, require.resolve('@fontsource/brygada-1918/files/brygada-1918-latin-ext-500-normal.woff')],
  [sans, require.resolve('@fontsource/source-sans-3/files/source-sans-3-latin-ext-400-normal.woff')],
])
const ink = identity.navy,
  muted = '#42576b',
  gold = '#906024',
  brass = identity.ochre,
  pale = '#b9c6d1'
const fallback =
  'This record needs a different font or layout. Use the live verification link or print a copy.'

// Measure with the same fonts used for output, including names with extended Latin letters.
function paragraph(doc, value, font, width, size) {
  const base = doc.font(font)._font.font
  const extra = extended.get(font)
  const runs = (text) => {
    const parts = []
    for (const ch of text) {
      const code = ch.codePointAt(0)
      const face = base.hasGlyphForCodePoint(code) ? font : extra
      check(face === font || (face && doc.font(face)._font.font.hasGlyphForCodePoint(code)), fallback, 422)
      if (parts.at(-1)?.face !== face) parts.push({ face, text: '' })
      parts.at(-1).text += ch
    }
    return parts
  }
  doc.fontSize(size)
  const measure = (str) => runs(str).reduce((w, part) => w + doc.font(part.face).widthOfString(part.text), 0)
  const lines = []
  let line = ''
  for (const word of value.normalize('NFC').trim().split(/\s+/u)) {
    const next = line ? line + ' ' + word : word
    if (measure(next) <= width) {
      line = next
      continue
    }
    if (line) lines.push(runs(line))
    if (measure(word) <= width) {
      line = word
      continue
    }
    line = ''
    for (const ch of word) {
      if (measure(line + ch) > width) {
        lines.push(runs(line))
        line = ''
      }
      line += ch
    }
  }
  if (line) lines.push(runs(line))
  const leading = doc.font(font).currentLineHeight(true)
  return { lines, leading, size, height: leading * lines.length }
}

function body(doc, r, copy, left, width) {
  const fields = [
    [attestation, serif, 16.5, 0],
    [r.issued_name, medium, 36, 20],
    [r.affiliation, sans, 15, 5, muted],
    [copy.verb, serif, 16.5, 22],
    [copy.title + (r.inaugural ? ',' : ''), italic, 20, 10],
    [copy.when, serif, 16.5, 11],
    [copy.detail, sans, 12, 14, muted],
  ].filter(([value]) => value)
  // Fit the entire attestation before drawing. Never clip a long session title or an approval disclosure.
  for (let step = 0; step <= 12; step++) {
    const scale = 1 - step * 0.05
    const blocks = fields.map(([value, face, size, gap, color = ink]) => ({
      ...paragraph(doc, value, face, width, Math.max(10, size * scale)),
      gap: gap * scale,
      color,
    }))
    const height = blocks.reduce((h, b) => h + b.height + b.gap, 0)
    if (height > 308) continue
    let y = 302 + (308 - height) / 2
    for (const b of blocks) {
      y += b.gap
      doc.fontSize(b.size).fillColor(b.color)
      for (const line of b.lines) {
        let x = left
        for (const run of line) {
          doc.font(run.face).text(run.text, x, y, { lineBreak: false })
          x += doc.widthOfString(run.text)
        }
        y += b.leading
      }
    }
    return
  }
  check(false, fallback, 422)
}

export async function renderCertificate(r, site, local, placeholder, qr) {
  const origin = certificateOrigin(site)
  const copy = certificateText(r)
  const doc = new PDFDocument({
    size: 'A4',
    margin: 0,
    font: null,
    info: { Title: 'Certificate of ' + copy.purpose, Author: issuer, TMMProof: placeholder },
  })
  const parts = []
  doc.on('data', (part) => parts.push(part))
  const l = 53,
    end = doc.page.width - l
  const rule = (y, color, size = 0.55, right = end) =>
    doc.moveTo(l, y).lineTo(right, y).lineWidth(size).stroke(color)
  const text = (value, x, y, font, size, color = ink, options = {}) =>
    doc
      .font(font)
      .fontSize(size)
      .fillColor(color)
      .text(value, x, y, { lineBreak: false, ...options })
  const label = (value, x, y) => text(value, x, y, bold, 9, gold, { characterSpacing: 1.55 })

  function mark(variant, x, y, size, color) {
    const { strokes, radius } = identity.designs[variant]
    doc.save().translate(x, y).scale(size / 42).translate(0, identity.centreY)
    for (const { angle, path, scale = 1, weight } of strokes) {
      doc.save().rotate(angle).scale(scale).translate(0, identity.offset)
        .path(path).lineCap('round').lineWidth(weight).stroke(color).restore()
    }
    doc.circle(0, 0, radius).fill(brass).restore()
  }

  rule(39, ink, 1.15)
  const size = 33
  mark('standard', l + size / 2, 79, size, ink)
  doc.save().translate(l, 79 - size / 2).scale(size / 42)
    .translate(lettering.x, lettering.y).scale(lettering.scale)
  for (const path of lettering.paths) doc.path(path).fill(ink)
  doc.restore()
  doc
    .moveTo(l + 119, 65)
    .lineTo(l + 119, 92)
    .lineWidth(0.65)
    .stroke(pale)
  text(issuer, l + 134, 69, sans, 13.5)
  if (local) label('SAMPLE', end - 46, 72)
  rule(117, pale)
  mark('engraved', 473, 214, 137, '#667e98')
  text('Certificate of', l - 1, 161, serif, 37)
  text(copy.purpose, l - 1, 202, medium, 39)
  rule(286, brass, 1.55, l + 54)
  body(doc, r, copy, l, end - l)

  rule(622, ink, 0.9)
  label('ISSUED BY', l, 641)
  text(issuer, l, 662, bold, 13)
  text('contact@tmmpsych.org', l, 683, sans, 11.5, muted)
  label('DATE OF ISSUE', end - 123, 641)
  text(copy.issued, end - 123, 662, sans, 13)
  rule(720, pale)
  if (qr) {
    label('PUBLIC VERIFICATION', l, 733)
    text('Certificate ID   ' + r.id, l, 751, bold, 11)
    text('Check the original PDF at ' + origin + '/verify/', l, 768, sans, 11, ink, {
      link: verificationUrl(origin, r.id),
      underline: true,
    })
    doc.image(Buffer.from(qr.split(',')[1], 'base64'), end - 66, 723, { width: 66 })
  } else {
    label('PRIVATE VERIFICATION', l, 738)
    text(privateCheck, l, 757, sans, 11.5, muted)
  }
  rule(793, brass, 1)
  if (local) text('LOCAL SAMPLE   /   NOT A CREDENTIAL', l, 804, bold, 8.2, muted, { characterSpacing: 0.95 })
  const host = new URL(origin).host
  text(host, end - doc.font(bold).fontSize(10).widthOfString(host), 802, bold, 10)
  const done = new Promise((resolve, reject) => {
    doc.once('error', reject)
    doc.once('end', () => resolve(Buffer.concat(parts)))
  })
  doc.end()
  return done
}
