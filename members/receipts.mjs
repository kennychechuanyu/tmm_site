import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto'
import { check } from './core.mjs'

const fingerprint = (bytes) => createHash('sha256').update(bytes).digest('hex')
const key = (secret, entry) => hkdfSync('sha256', secret, entry, 'TMM finance receipt v1', 32)
const metadata = (entry, name, hash) => Buffer.from(JSON.stringify([entry, name, hash]))

export function validatePdf(document, bytes) {
  check(
    document.length <= 180 && /^[^/\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]+\.pdf$/i.test(document),
    'Choose a PDF with a simple filename.',
    400,
  )
  check(bytes.length <= 3000000, 'Choose a PDF up to 3 MB.', 413)
  const pdf = bytes.toString('latin1')
  check(
    /^%PDF-(1\.[0-7]|2\.0)[\r\n]/.test(pdf) &&
      /startxref\s{1,32}\d{1,12}\s{1,32}%%EOF\s{0,64}$/.test(pdf) &&
      !/\/(?:Encrypt|JavaScript|JS|Launch|EmbeddedFile|RichMedia|XFA|SubmitForm|AA)\b/i.test(pdf),
    'Choose a plain PDF without passwords, scripts or embedded files.',
    400,
  )
}

export async function storeReceipt(c, entry, document, bytes) {
  validatePdf(document, bytes)
  const hash = fingerprint(bytes)
  check(!entry.fingerprint || entry.fingerprint === hash, 'This PDF does not match the recorded file.', 409)
  const duplicate = await c.one(
    `SELECT 1 FROM finance_receipt r WHERE r.entry=$1 OR (r.fingerprint=$2
      AND NOT EXISTS (SELECT 1 FROM finance_entry v WHERE v.kind='void' AND v.related=r.entry))
     UNION ALL SELECT 1 FROM finance_entry e WHERE e.id<>$1 AND e.fingerprint=$2
      AND NOT EXISTS (SELECT 1 FROM finance_entry v WHERE v.kind='void' AND v.related=e.id) LIMIT 1`,
    entry.id,
    hash,
  )
  check(!duplicate, 'This entry already has a PDF or this document is already recorded.', 409)
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(c.secret, entry.id), nonce)
  cipher.setAAD(metadata(entry.id, document, hash))
  const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()])
  const sealed = Buffer.concat([nonce, cipher.getAuthTag(), encrypted])
  await c.one(
    'INSERT INTO finance_receipt(entry,document,fingerprint,sealed,actor) VALUES ($1,$2,$3,$4,$5)',
    entry.id,
    document,
    hash,
    sealed,
    c.me.id,
  )
  await c.audit('finance.attach', entry.id)
}

export function openReceipt(secret, { entry, document, fingerprint: hash, sealed }) {
  const cipher = createDecipheriv('aes-256-gcm', key(secret, entry), sealed.subarray(0, 12))
  cipher.setAAD(metadata(entry, document, hash))
  cipher.setAuthTag(sealed.subarray(12, 28))
  const bytes = Buffer.concat([cipher.update(sealed.subarray(28)), cipher.final()])
  check(fingerprint(bytes) === hash, 'Unable to verify this PDF.', 409)
  return bytes
}
