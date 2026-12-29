import { html, nothing } from './ui.js'
import { blocks, colors, linkUrl, messageText } from '../../members/message-format.mjs'
import './mail-view.css'

function span(run) {
  let text = run.text
  if (run.bold) text = html`<strong>${text}</strong>`
  if (run.italic) text = html`<em>${text}</em>`
  if (run.underline) text = html`<u>${text}</u>`
  if (run.strike) text = html`<s>${text}</s>`
  if (Object.hasOwn(colors, run.color))
    text = html`<span style=${'color:' + colors[run.color]}>${text}</span>`
  const href = linkUrl(run.href)
  return href
    ? html`<a href=${href} title=${href} target="_blank" rel="noopener noreferrer">${text}</a>`
    : text
}

const line = ({ runs }) => (runs.length ? runs.map(span) : html`<br />`)
export function formattedLines(data) {
  return blocks(data).map(({ kind, lines }) => {
    if (kind === 'heading') return html`<div class="mail-heading">${line(lines[0])}</div>`
    if (kind === 'bullet')
      return html`<ul>
        ${lines.map((l) => html`<li>${line(l)}</li>`)}
      </ul>`
    if (kind === 'number')
      return html`<ol>
        ${lines.map((l) => html`<li>${line(l)}</li>`)}
      </ol>`
    return html`<div>${line(lines[0])}</div>`
  })
}

export function formattedMessage({ body, formatting }, preview = false) {
  if (!formatting) return html`<p class="prose-text">${body}</p>`
  const { message, signoff } = formatting
  const links = preview
    ? [
        ...new Set(
          [...message, ...(signoff || [])].flatMap((l) => l.runs.map((r) => linkUrl(r.href))).filter(Boolean),
        ),
      ]
    : []
  return html`<div class="mail-copy">
      ${formattedLines(message)}
      ${signoff ? html`<div class="mail-signoff">${formattedLines(signoff)}</div>` : nothing}
    </div>
    ${
      preview &&
      html`<details class="mail-links">
        <summary>Plain text version</summary>
        <p class="prose-text">${messageText({ body, formatting })}</p>
      </details>`
    }
    ${
      links.length
        ? html`<details class="mail-links">
            <summary>Check links (${links.length})</summary>
            ${links.map((url) => html`<p><a href=${url} target="_blank" rel="noopener noreferrer">${url}</a></p>`)}
          </details>`
        : nothing
    }`
}
