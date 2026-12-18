import { createHash, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import QRCode from 'qrcode'
import { check, digest } from './core.mjs'
import { installationId } from './domains.mjs'

const hex = z.string().regex(/^[0-9a-f]{64}$/)
export const fileProof = z.strictObject({ hash: hex, tag: hex }).optional()
export const verificationUrl = (origin, id) => origin + '/verify/#' + id
export const verificationQr = (origin, id) =>
  QRCode.toDataURL(verificationUrl(origin, id), {
    margin: 4,
    width: 280,
    errorCorrectionLevel: 'M',
    color: { dark: '#142e51' },
  })

// Bind the original file to this installation, record and snapshot. Never authenticate
// arbitrary client-supplied bytes. The browser sends a digest and tag for comparison only.
function fileTag(c, row, hash) {
  return digest(
    c.secret,
    'certificate-pdf-v1',
    JSON.stringify([
      installationId(c.origin),
      !!c.local,
      row.id,
      row.activity,
      row.role,
      row.issued_name,
      row.affiliation,
      row.title,
      row.starts,
      row.detail,
      row.session_no,
      row.issued_at,
      row.visible,
      // Keep existing independently reviewed PDFs verifiable across the rollout.
      ...(row.self_approved ? ['owner.self-approve'] : []),
      hash,
    ]),
  )
}

export function checked(c, row, proof) {
  return {
    checkedAt: new Date().toISOString(),
    fileMatch: proof
      ? timingSafeEqual(Buffer.from(proof.tag, 'hex'), Buffer.from(fileTag(c, row, proof.hash), 'hex'))
      : undefined,
  }
}

export async function originalPdf(c, row) {
  const { renderCertificate } = await import('./render-certificate.mjs')
  const placeholder = 'TMM1_' + (row.visible ? row.id : 'private') + '_' + '0'.repeat(64)
  const origin = c.publicOrigin ?? c.origin
  const qr = row.visible ? await verificationQr(origin, row.id) : null
  const pdf = await renderCertificate(row, origin, c.local, placeholder, qr)
  const offset = pdf.indexOf(placeholder)
  check(
    offset >= 0 && offset === pdf.lastIndexOf(placeholder) && pdf.length <= 2_000_000,
    'Unable to prepare the original file. Use the live record instead.',
    500,
  )
  const hash = createHash('sha256').update(pdf).digest('hex')
  // Replace only the fixed-width metadata field. PDF object offsets stay unchanged.
  pdf.write(fileTag(c, row, hash), offset + placeholder.length - 64, 64, 'ascii')
  return pdf.toString('base64')
}
