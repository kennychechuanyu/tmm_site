import { ref } from 'lit-html/directives/ref.js'
import { html, app, api, btn, render, heading, nothing } from './ui.js'
import { editor } from './mail-editor.js'
import { formattedLines } from './mail-view.js'
import { fromText, visibleText } from '../../members/message-format.mjs'

const template = (name) => [
  { kind: 'p', runs: [{ text: 'Best wishes,' }] },
  { kind: 'p', runs: [{ text: name, bold: true }] },
  {
    kind: 'p',
    runs: [
      { text: 'TMM Network', color: 'Ink' },
      { text: ' · ' },
      { text: 'tmmpsych.org', href: 'https://tmmpsych.org/' },
    ],
  },
]

// A message owns a copy of the signature. Only an explicit save changes
// the account default, and an existing draft never inherits a newer default.
function signature(saved, draft, changed) {
  const settings = !changed
  let root,
    revision = saved.revision,
    editing = false
  const initial = draft ? draft.formatting?.signoff : saved.enabled ? saved.content : null
  let included = !!initial
  const available = initial || saved.content
  const input = editor('signoff', 'Signature', available, 800, () => {
    if (!editing && !settings) included = true
    editing = true
    update()
    if (settings) app.dirty = 'signature'
    else changed()
  })
  function update(status = '') {
    if (!root) return
    root.querySelector('[role=status]').textContent = status
    root.querySelector('[data-remove]').hidden = !revision
    if (settings) return
    root.querySelector('summary').textContent = revision || included ? 'Edit signature' : 'Add a signature'
    const check = root.querySelector('[data-include]')
    check.checked = included
    check.parentElement.hidden = !revision && !included && !editing
    const review = root.querySelector('[data-review]')
    review.hidden = !included
    if (included) render(formattedLines(input.lines()), review)
  }
  async function save() {
    const content = input.read()
    if (!visibleText(content).trim()) throw Error('Write your signature first.')
    const enabled = root.querySelector('[data-enabled]').checked
    const result = await api('saveMailSignature', { content, enabled, revision })
    if (!root?.isConnected) return
    revision = result.revision
    const same =
      JSON.stringify(content) === JSON.stringify(input.read()) &&
      enabled === root.querySelector('[data-enabled]').checked
    if (settings && same) app.dirty = false
    update(
      same
        ? enabled
          ? 'Signature saved for new messages.'
          : 'Signature saved. Choose when to include it.'
        : 'Saved. More recent edits have not been saved.',
    )
  }
  async function remove() {
    if (!confirm('Remove your saved signature? Drafts and scheduled messages will keep their own copies.'))
      return
    await api('removeMailSignature', { revision })
    if (!root?.isConnected) return
    revision = null
    input.replace(fromText())
    included = false
    editing = false
    if (settings) app.dirty = false
    update('Saved signature removed.')
  }
  const controls = html`<div class="actions">
      ${btn(
        'Use my TMM details',
        () => {
          if (
            visibleText(input.read()).trim() &&
            !confirm('Replace the signature in this editor with your name and TMM website?')
          )
            return
          input.replace(template(app.state.me.name))
        },
        'link',
      )}
    </div>
    ${input.field}
    <label class="agree"
      ><input
        data-enabled
        type="checkbox"
        .checked=${saved.enabled || !saved.content}
        @input=${() => {
          if (settings) app.dirty = 'signature'
        }}
      />
      Include automatically in new messages</label
    >
    <div class="actions">
      ${btn('Save my signature', save, settings ? 'primary' : 'line')}
      <span data-remove ?hidden=${!revision}>${btn('Remove saved signature', remove, 'link')}</span>
    </div>
    <div role="status"></div>`
  const attach = (el) => {
    root = el
  }
  const field = html`<div class="mail-signature-tools" ${ref(attach)}>
    ${
      settings
        ? controls
        : html` <label class="agree" ?hidden=${!revision && !included}
              ><input
                type="checkbox"
                data-include
                .checked=${included}
                @change=${(e) => {
                  included = e.target.checked
                  update()
                  changed()
                }}
              />
              Include signature</label
            >
            <div class="mail-copy mail-signature-review" data-review ?hidden=${!included}>
              ${included ? formattedLines(initial) : nothing}
            </div>
            <details>
              <summary>${revision || included ? 'Edit signature' : 'Add a signature'}</summary>
              <small>Changes apply to this message. Save your signature to use it again.</small>
              ${controls}
            </details>`
    }
  </div>`
  return {
    field,
    read() {
      if (!included) return
      const content = input.read()
      if (!visibleText(content).trim()) throw Error('Enter a signature or turn off Include signature.')
      return content
    },
  }
}

export async function signatureSettings() {
  const saved = await api('mailSignature')
  const s = signature(saved)
  return html`<a href="#settings">← Settings</a>
    ${heading('Email signature', 'Use your own signature in TMM messages. You can edit or omit it before sending.')}
    <div class="mail-signature-settings">${s.field}</div>`
}

export function composer(max, saved, draft, changed) {
  const input = editor('body', 'Message', draft?.formatting?.message || fromText(draft?.body), max, changed)
  const footer = signature(saved, draft, changed)
  return {
    field: html`${input.field}${footer.field}`,
    read(allowEmpty = false) {
      const message = input.read()
      const body = visibleText(message).trim()
      if (!body && !allowEmpty) throw Error('Enter a message before previewing it.')
      return { body, formatting: { message, signoff: footer.read() } }
    },
  }
}
