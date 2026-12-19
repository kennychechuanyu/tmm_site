import { publicOrigins } from '../../members/domains.mjs'
import { html, form, text, run, app, frame } from './ui.js'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const invalid =
  'This file cannot be authenticated. Ask for the original TMM PDF. Scans and printed copies cannot be checked this way.'

export function publicId(value) {
  const link = value.trim()
  const origins = publicOrigins.includes(location.origin) ? publicOrigins : [location.origin]
  const prefix = origins
    .flatMap((origin) => [origin + '/verify/#', origin + '/my-tmm/#verify/'])
    .find((start) => link.startsWith(start))
  const input = prefix ? link.slice(prefix.length) : link
  if (!uuid.test(input))
    throw Error('Enter the certificate ID or a public verification link from this TMM site.')
  return input.toLowerCase()
}

// Read bytes only. Do not open the PDF or send it to the server. Mask precisely the
// 64 ASCII characters occupied by the authentication tag before hashing the file.
async function readProof(file) {
  if (!file?.size || file.size > 2_000_000) throw Error(invalid)
  const bytes = new Uint8Array(await file.arrayBuffer())
  const raw = new TextDecoder('latin1').decode(bytes)
  const matches = [...raw.matchAll(/\(TMM1_(private|[a-f0-9-]{36})_([a-f0-9]{64})\)/g)]
  if (!raw.startsWith('%PDF-') || matches.length !== 1) throw Error(invalid)
  const [match, id, tag] = matches[0]
  const end = matches[0].index + match.length - 1
  bytes.fill(48, end - 64, end)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const hash = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return { id, proof: { hash, tag } }
}

function filePicker(lookup = false) {
  async function checkFile(event) {
    const input = event.target
    const file = input.files[0]
    if (!file) return
    input.value = ''
    app.fileProof = undefined
    const result = frame.querySelector('.file-result')
    if (result) result.hidden = true
    const { id, proof } = await readProof(file)
    if (!input.isConnected) return
    if (lookup) {
      if (id === 'private')
        throw Error(
          'This PDF is private. Open the recipient’s temporary review link and choose the file there.',
        )
      history.pushState(null, '', '/verify/#' + publicId(id))
    }
    await app.load(proof)
  }
  return html`<div class="file-check">
    <label
      >Check an original TMM PDF
      <input
        type="file"
        accept=".pdf,application/pdf"
        aria-describedby="file-privacy"
        @change=${(event) => run(() => checkFile(event))}
      />
    </label>
    <p id="file-privacy">
      The PDF stays on your device. Your browser sends a file fingerprint and the TMM verification code for
      comparison.
    </p>
  </div>`
}

export function verificationHome(message = '') {
  return html`<section class="verify-home">
    ${headingForCheck(message)}
    <div class="columns">
      <section>
        ${form(
          'Look up record',
          text('record', 'Certificate ID or public TMM link', '', { max: 250 }),
          ({ record }) => {
            const target = '/verify/#' + publicId(record)
            if (location.pathname + location.hash === target) return app.load()
            location.href = target
          },
        )}
        ${filePicker(true)}
      </section>
      <section class="verify-guide">
        <h2>What to check</h2>
        <p>
          Compare the recipient, affiliation, role, event and dates with the live entry. A genuine QR code can
          be copied onto an altered document.
        </p>
        <h3>Private certificate?</h3>
        <p>
          Ask the recipient for a temporary review link. Open that link to check their PDF without making the
          record public.
        </p>
        <a href="/community/recognition/#sharing">How recognition works →</a>
      </section>
    </div>
  </section>`
}

function headingForCheck(message) {
  return html`<div class="portal-head">
    <p class="eyebrow">Theory, Model, Measurement Network</p>
    <h1>Verify a certificate</h1>
    <p>Look up a public record or select the original PDF. No account is needed.</p>
    ${
      message &&
      html`<div class="verification-error" role="alert">
        <strong>Unable to verify this record</strong>
        <p>${message}</p>
        <p>
          Check the ID or ask the recipient for a current link. Private and withdrawn records do not appear in
          a public lookup.
        </p>
      </div>`
    }
  </div>`
}

export function reviewStatus({ checkedAt, fileMatch, record }, review, role) {
  const checked = new Date(checkedAt).toLocaleString('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'long',
    timeZone: 'UTC',
  })
  return html`<section class="verify-result columns">
    <div>
      ${
        fileMatch !== undefined &&
        html`<div role="status" class="file-result" data-match=${String(fileMatch)}>
          <strong>${fileMatch ? 'Original PDF confirmed' : 'PDF could not be authenticated'}</strong>
          <p>
            ${
              fileMatch
                ? 'The file matches the PDF issued by TMM for this record.'
                : 'Do not rely on this file. It may have been edited, resaved or issued for a different record. Ask for a current original.'
            }
          </p>
        </div>`
      }
      <p class="eyebrow">${review ? 'Private review' : 'Public record'} · Checked ${checked}</p>
      <h2>${fileMatch === false ? 'Record for comparison' : 'TMM issued this record'}</h2>
      <p><strong>${record.issued_name} · ${role}</strong><br />${record.title}</p>
      ${record.self_approved && html`<p>A second coordinator’s approval was not required.</p>`}
      ${fileMatch === undefined && html`<p>Compare the name, role, event and dates below. A link alone cannot confirm the contents of a PDF.</p>`}
      <a href="/verify/">Check another certificate →</a>
    </div>
    ${filePicker()}
  </section>`
}
