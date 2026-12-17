import { createRequire } from 'node:module'
import PDFDocument from 'pdfkit'
import roles from './roles.json' with { type: 'json' }
import { check } from './core.mjs'
import { verificationUrl } from './certificate.mjs'

const require = createRequire(import.meta.url)
const serif = require.resolve('@fontsource/brygada-1918/files/brygada-1918-latin-400-normal.woff')
const sans = require.resolve('@fontsource/source-sans-3/files/source-sans-3-latin-400-normal.woff')
const bold = require.resolve('@fontsource/source-sans-3/files/source-sans-3-latin-600-normal.woff')
const extended = new Map([
  [serif, require.resolve('@fontsource/brygada-1918/files/brygada-1918-latin-ext-400-normal.woff')],
  [sans, require.resolve('@fontsource/source-sans-3/files/source-sans-3-latin-ext-400-normal.woff')],
])
const ink = '#132e50',
  muted = '#445973',
  brass = '#905b21'
const issuer = 'Theory, Model, Measurement Network'
const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' })
const fallback =
  'This record needs a different font or layout. Use the live verification link or print a copy.'

export async function renderCertificate(r, origin, local, placeholder, qr) {
  const purpose =
    r.role === 'attendance'
      ? 'Attendance'
      : ['challenge', 'reading'].includes(r.role)
        ? 'Participation'
        : 'Academic Service'
  const title = 'Certificate of ' + purpose
  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margin: 0,
    font: null,
    info: { Title: title, Author: issuer, TMMProof: placeholder },
  })
  const parts = []
  doc.on('data', (part) => parts.push(part))
  const width = doc.page.width
  const line = (y, color) =>
    doc
      .lineWidth(0.75)
      .moveTo(52, y)
      .lineTo(width - 52, y)
      .stroke(color)
  const center = (value, y, font, max, height, color = ink) => {
    const text = value.normalize('NFC').replace(/\s+/gu, ' ').trim()
    if (!text) return
    doc.font(font).fillColor(color)
    // Never silently substitute missing letters in someone's name or truncate a claim.
    const base = doc._font.font
    if (![...text].every((ch) => base.hasGlyphForCodePoint(ch.codePointAt(0)))) {
      const extra = extended.get(font)
      check(extra, fallback, 422)
      const secondary = doc.font(extra)._font.font
      const runs = []
      for (const ch of text) {
        const face = base.hasGlyphForCodePoint(ch.codePointAt(0)) ? font : extra
        check(face === font || secondary.hasGlyphForCodePoint(ch.codePointAt(0)), fallback, 422)
        if (runs.at(-1)?.face !== face) runs.push({ face, text: '' })
        runs.at(-1).text += ch
      }
      for (let size = max; size >= 10; size--) {
        doc.fontSize(size)
        const length = runs.reduce((w, r) => w + doc.font(r.face).widthOfString(r.text), 0)
        const h = doc.currentLineHeight()
        if (length > width - 122 || h > height) continue
        let x = (width - length) / 2
        for (const r of runs) {
          doc.font(r.face).text(r.text, x, y + (height - h) / 2, { lineBreak: false })
          x += doc.widthOfString(r.text)
        }
        return
      }
      check(false, fallback, 422)
    }
    const options = { width: width - 122, align: 'center', lineGap: 0 }
    for (let size = max; size >= 10; size--) {
      doc.fontSize(size)
      const h = doc.heightOfString(text, options)
      if (h <= height) {
        doc.text(text, 61, y + (height - h) / 2, options)
        return
      }
    }
    check(false, fallback, 422)
  }
  doc
    .rect(25, 25, width - 50, doc.page.height - 50)
    .lineWidth(0.8)
    .stroke(ink)
  for (const angle of [0, 60, -60]) {
    doc.save().translate(71, 66).rotate(angle).ellipse(0, 0, 8.2, 19).lineWidth(1.55).stroke(ink).restore()
  }
  doc.circle(71, 66, 3).fill(brass)
  doc.font(serif).fontSize(24).fillColor(ink).text('TMM', 100, 51)
  doc
    .font(sans)
    .fontSize(13)
    .text(issuer, 200, 57, { width: width - 252, align: 'right' })
  line(99, ink)
  center(
    local ? 'LOCAL SAMPLE   /   NOT A CREDENTIAL' : r.inaugural ? 'TMM INAUGURAL EVENT' : 'TMM NETWORK',
    114,
    bold,
    11,
    18,
    brass,
  )
  center(title, 138, serif, 34, 49)
  center('Presented to', 198, sans, 13, 20, muted)
  center(r.issued_name, 217, serif, 37, 54)
  center(r.affiliation, 272, sans, 15, 30, muted)
  center(roles[r.role], 311, bold, 21, 33, brass)
  center(r.title, 344, serif, 20, 51)
  center(date.format(r.starts), 398, sans, 14, 21)
  center(r.detail, 423, sans, 13, 48, muted)
  line(483, brass)
  const left = 57
  const label =
    (qr ? 'Public record' : 'Private record') +
    (r.self_approved ? '   /   Self-approved by the TMM network owner' : '')
  doc
    .font(bold)
    .fontSize(12)
    .fillColor(ink)
    .text('Issued ' + date.format(r.issued_at) + '   /   ' + label, left, 497)
  doc.font(sans).fontSize(11).fillColor(muted)
  if (qr) {
    doc.text('Certificate ID   ' + r.id, left, 517)
    doc.fillColor(ink).text('Check the original PDF at ' + origin + '/verify/', left, 536, {
      link: verificationUrl(origin, r.id),
      underline: true,
    })
    doc.image(Buffer.from(qr.split(',')[1], 'base64'), width - 122, 490, { width: 70 })
  } else {
    doc.text('Ask the recipient for a temporary TMM review link to check this original PDF.', left, 517)
    doc.text(
      'Compare the name, role and event with the live record on ' + new URL(origin).host + '.',
      left,
      536,
    )
  }
  const done = new Promise((resolve, reject) => {
    doc.once('error', reject)
    doc.once('end', () => resolve(Buffer.concat(parts)))
  })
  doc.end()
  return done
}
