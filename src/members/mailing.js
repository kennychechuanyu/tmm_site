import { formattedMessage } from './mail-view.js'
import { ref } from 'lit-html/directives/ref.js'
import {
  html,
  run,
  download,
  app,
  api,
  act,
  btn,
  form,
  select,
  text,
  email,
  agree,
  heading,
  change,
  date,
  go,
  note,
  render,
  fold,
} from './ui.js'

const intro = 'Get occasional emails about TMM events and discussions. Unsubscribe at any time.'
export async function mailing(path) {
  const [step, first, second] = path
  const title = heading('TMM mailing list', intro)
  const request = form(
    'Email me a private link',
    html`${email('email', 'Email address')}
      <p>Use this link to subscribe or unsubscribe. No account is needed.</p>`,
    async (d) => {
      const result = await api('sendListLink', d)
      note(result.note)
    },
  )
  const complete = async (action, values) => {
    const result = await api(action, values)
    history.replaceState(null, '', '#mailing')
    await go()
    note(result.note)
  }
  if (step === 'confirm')
    return html`${title}
      <section class="panel">
        <h2>Confirm your preference</h2>
        <p>This applies to the address that received this link.</p>
        ${btn('Subscribe', () => complete('confirmList', { mode: 'on', code: first }), 'primary')}
        ${btn('Unsubscribe', () => complete('confirmList', { mode: 'off', code: first }))}
      </section>
      <a href="#mailing">Request another link</a>`
  if (step === 'stop')
    return html`${title}
      <section class="panel">
        <h2>Stop announcements?</h2>
        <p>This applies to the recipient of this email. Account and activity messages are separate.</p>
        ${btn('Unsubscribe', () => complete('stopList', { subscriber: first, code: second }), 'primary')}
      </section>
      <a href="#mailing">Request another link</a>`
  if (!app.state.email || app.state.recovery)
    return html`${title}
      <section class="panel">${request}</section>
      <p>
        Already have an account? <a href="#settings">Sign in</a> and choose Manage mailing list in Settings.
      </p>
      <p><a href="#privacy">How TMM uses your email</a></p>`
  const { mode, revision, alternate } = await api('listPreference')
  const pending =
    mode === 'off' && app.state.application?.announcements && !app.state.application?.addressChanged
  return html`${title}
    <section class="panel">
      <h2 style="overflow-wrap:anywhere">${alternate ? 'Your existing subscription' : app.state.email}</h2>
      ${alternate && html`<p>Announcements go to the address on your member record, which differs from your sign-in email.</p>`}
      <p>
        ${pending ? 'Your subscription will start when your membership is approved.' : mode === 'off' ? 'You are not subscribed.' : 'You are subscribed.'}
      </p>
      ${pending ? act('Cancel subscription request', 'saveList', { mode: 'off', revision }) : mode === 'off' ? act('Subscribe', 'saveList', { mode: 'on', revision }, 'primary') : act('Unsubscribe', 'saveList', { mode: 'off', revision })}
    </section>
    ${fold('Manage another address', request)}
    <p>
      Changing your sign-in email does not move your subscription. If you leave TMM, automatic member
      subscriptions end and independent subscriptions continue.
      <a href="#settings">Back to Settings</a>
    </p>`
}

const stamp = (time, zone) =>
  new Date(time).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }) +
  ' · ' +
  zone
const size = (file) => atob(file.data).length
const description = (file) => file.name + ' (' + Math.ceil(size(file) / 1000) + ' KB)'
function compose(rows, initial, saved, composer, signature) {
  const attachments = saved.attachments || []
  let reading = false
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone
  const zone = saved.zone || (Intl.supportedValuesOf('timeZone').includes(local) ? local : 'UTC')
  const zones = Object.fromEntries([zone, 'UTC', ...Intl.supportedValuesOf('timeZone')].map((z) => [z, z]))
  const scheduled = saved.timing === 'scheduled'
  const clear = () => {
    revision++
    const target = document.getElementById('bulletin-preview')
    if (target) render(null, target)
  }
  const edited = () => {
    clear()
    app.dirty = 'announcement'
  }
  const message = composer(6000, signature, saved.draft ? saved : null, edited)
  function fileList() {
    return attachments.map(
      (file) =>
        html`<p style="overflow-wrap:anywhere">
          ${description(file)}
          ${btn('Download', () => download(file.name, 'data:application/pdf;base64,' + file.data), 'link')}
          ${btn(
            'Remove',
            () => {
              attachments.splice(attachments.indexOf(file), 1)
              edited()
              render(fileList(), document.getElementById('mail-files'))
            },
            'link',
          )}
        </p>`,
    )
  }
  async function add(input) {
    const files = [...input.files]
    input.value = ''
    clear()
    if (
      attachments.length + files.length > 3 ||
      attachments.reduce((n, f) => n + size(f), 0) + files.reduce((n, f) => n + f.size, 0) > 2700000
    )
      throw Error('Choose up to three PDFs totalling 2.7 MB or less.')
    reading = true
    const target = document.getElementById('mail-files')
    try {
      const added = []
      for (const file of files) {
        if (
          !/\.pdf$/i.test(file.name) ||
          [...attachments, ...added].some((f) => f.name.toLowerCase() === file.name.toLowerCase())
        )
          throw Error('Use PDF files with distinct names.')
        const bytes = new Uint8Array(await file.arrayBuffer())
        let raw = ''
        for (let i = 0; i < bytes.length; i += 16384)
          raw += String.fromCharCode(...bytes.subarray(i, i + 16384))
        added.push({ name: file.name, data: btoa(raw) })
      }
      attachments.push(...added)
      if (target.isConnected) {
        edited()
        render(fileList(), target)
      }
    } finally {
      reading = false
    }
  }
  function payload(data, draft = false) {
    if (reading) throw Error('Wait for attachments to finish loading.')
    return {
      ...data,
      ...message.read(draft),
      selected: data.audience === 'selected' ? [...picked] : [],
      attachments: [...attachments],
      draft: saved.draft,
    }
  }
  const count = rows.filter((r) => r.status === 'member').length
  const only = rows.filter((r) => !r.status).length
  const picked = new Set(
    rows.filter((r) => saved.selected?.includes(r.id) || r.id === initial).map((r) => r.id),
  )
  let revision = 0
  function sync(event) {
    const source = event.currentTarget
    const list = source.querySelector('.recipient-picker')
    list.hidden = source.querySelector('[name=audience]').value !== 'selected'
    const query = list.querySelector('input[type=search]').value.toLowerCase().trim()
    let shown = 0
    list.querySelectorAll('label.agree').forEach((label) => {
      label.hidden = !label.textContent.toLowerCase().includes(query)
      if (!label.hidden) shown++
    })
    list.querySelector('output').textContent = picked.size + ' selected · ' + shown + ' shown'
  }
  const chooser = html`<div @input=${sync}>
    ${select(
      'audience',
      'Send to',
      {
        selected: 'Choose one or more people',
        members: 'Subscribed members (' + count + ')',
        only: 'Mailing list only (' + only + ')',
        all: 'All subscribers (' + rows.length + ')',
      },
      saved.audience || 'selected',
    )}
    <div class="recipient-picker" ?hidden=${!!saved.audience && saved.audience !== 'selected'}>
      ${saved.selected?.length > picked.size && html`<p>Some recipients are no longer subscribed. Check the remaining selection.</p>`}
      ${initial && !picked.size && html`<p>This recipient is no longer available. No one is selected.</p>`}
      <label
        >Find a recipient<input type="search" autocomplete="off" placeholder="Name, email or institution"
      /></label>
      <output aria-live="polite">${picked.size} selected · ${rows.length} shown</output>
      <div class="recipient-options">
        ${rows.map(
          (r) =>
            html`<label class="agree"
              ><input
                type="checkbox"
                .checked=${picked.has(r.id)}
                @input=${(e) => (e.target.checked ? picked.add(r.id) : picked.delete(r.id))}
              />
              <span
                >${r.name && html`<strong>${r.name}</strong> · `}${r.email}
                ${r.institution && html`<br /><small>${r.institution}</small>`}</span
              ></label
            >`,
        )}
      </div>
      <p>Selections stay checked when you search again. Each recipient gets a separate email.</p>
    </div>
  </div>`

  return form(
    'Preview announcement',
    html`<div
      @input=${(e) => {
        if (e.target.type !== 'search') clear()
        if (e.target.name === 'subject') app.dirty = 'announcement'
        if (e.target.name === 'timing')
          e.currentTarget.querySelector('.schedule-fields').hidden = e.target.value !== 'scheduled'
      }}
    >
      ${chooser}${text('subject', 'Subject', saved.subject, { max: 140 })} ${message.field}
      <label
        >Attach PDFs<input
          type="file"
          accept=".pdf,application/pdf"
          multiple
          @change=${(e) => {
            const input = e.target
            run(() => add(input))
          }}
      /></label>
      <small>Up to 3 PDFs · 2.7 MB total. Only attach documents you trust and can share.</small>
      <div
        id="mail-files"
        aria-live="polite"
        ${ref((el) => {
          if (el) render(fileList(), el)
        })}
      ></div>
      ${select('timing', 'Delivery', { now: 'Send now', scheduled: 'Schedule send' }, scheduled ? 'scheduled' : 'now')}
      <div class="schedule-fields" ?hidden=${!scheduled}>
        ${text('when', 'Date and time', saved.when, { type: 'datetime-local', optional: true })}
        ${select('zone', 'Time zone', zones, zone)}
      </div>
      <p>Each email includes an unsubscribe link. Messages over the allowance wait until capacity returns.</p>
      ${btn('Save draft', () => change('saveMailDraft', payload(Object.fromEntries(new FormData(document.querySelector('#bulletin-source form'))), true), 'subscribers'))}
    </div>`,
    async (values) => {
      const current = revision
      const target = document.getElementById('bulletin-preview')
      if (values.audience === 'selected' && !picked.size) throw Error('Choose at least one recipient.')
      const d = payload(values)
      const { key, signature, recipients, sendAt, digests } = await api('previewBulletin', d)
      if (current !== revision) return
      const source = document.getElementById('bulletin-source')
      if (!target?.isConnected || source.querySelector('[name=subject]').value !== d.subject) return
      render(
        html`<section class="panel" style="overflow-wrap:anywhere">
          <h3>${d.subject}</h3>
          ${formattedMessage(d, true)} ${d.attachments.map((file) => html`<p>${description(file)}</p>`)}
          <p>
            ${sendAt ? stamp(sendAt, d.zone) : 'Send now'}${digests ? ' · ' + digests + ' on daily delivery (06:20 UTC)' : ''}
          </p>
          <p><strong>${recipients.length} ${recipients.length === 1 ? 'recipient' : 'recipients'}</strong></p>
          <ul class="recipient-options">
            ${recipients.map((r) => html`<li>${r.name && html`${r.name} · `}${r.email}</li>`)}
          </ul>
          ${form(sendAt ? 'Schedule announcement' : 'Send now', agree('I have checked the message above and approve sending it to these subscribers.'), (v) => change('queueBulletin', { ...d, ...v, key, signature }, 'subscribers'))}
        </section>`,
        target,
      )
      target.scrollIntoView({ block: 'nearest' })
    },
  )
}

export async function subscribers(initial, selected, page) {
  const editing = initial === 'draft'
  const saved = editing ? await api('readMailDraft', { id: selected }) : {}
  const data = page ?? (await api('mailingAdmin'))
  const { subscribers: rows, history, drafts, canSend, budget, mailSignature } = data
  const composer = canSend ? (await import('./mail-compose.js')).composer : null
  return html`${heading('Mailing list', rows.length + ' subscribers receive TMM announcements.', 'Coordination')}
    ${
      app.state.staff &&
      html`<p>
        <a href="#access/subscribed">All subscribers (${rows.length})</a> ·
        <a href="#access/only">Mailing list only (${rows.filter((r) => !r.name).length})</a>
      </p>`
    }
    ${app.state.mailSender && html`<p>You can send announcements and review your own drafts and deliveries.</p>`}
    <p>
      Mail allowance · ${budget.used} of ${budget.cap} used in the past 24 hours. Up to ${budget.available}
      announcement emails available now.
    </p>
    ${rows.length > budget.available && html`<p>At the current allowance, a full mailing will take multiple runs. Remaining messages stay queued.</p>`}
    ${canSend && html`<p><a href="#signature">My email signature →</a></p>`}
    ${app.state.owner && !canSend && html`<p>Sign out and sign back in to schedule announcements.</p>`}
    ${
      canSend &&
      fold(
        editing ? 'Edit draft' : 'New announcement',
        html`<div id="bulletin-source">
            ${compose(rows, editing ? undefined : initial, saved, composer, mailSignature)}
          </div>
          <div id="bulletin-preview"></div>`,
        !!initial,
      )
    }
    ${
      canSend &&
      html`<h2>Drafts (${drafts.length})</h2>
        ${drafts.map(
          (r) =>
            html`<p style="overflow-wrap:anywhere">
              <a href=${'#subscribers/draft/' + r.id}>${r.subject || 'Untitled draft'}</a> ·
              ${date(r.updated_at)} · ${r.files} PDFs
              ${btn(
                'Delete draft',
                () => {
                  if (confirm('Delete this draft and its attachments?'))
                    return change(
                      'deleteMailDraft',
                      { draft: { id: r.id, revision: r.revision } },
                      'subscribers',
                    )
                },
                'link',
              )}
            </p>`,
        )}`
    }
    ${['Scheduled and queued', 'Sent and closed'].map((title, index) => {
      const group = history.filter((r) => (index ? !r.queued : r.queued))
      return html`<h2>${title} (${group.length})</h2>
        ${group.map(
          (r) =>
            html`<div>
              <p>
                <strong style="overflow-wrap:anywhere">${r.subject}</strong> · ${r.sender} ·
                ${stamp(r.send_at, r.zone)} ${r.cancelled_at ? ' · Cancelled' : ''} <br />${r.queued} queued ·
                ${r.sent} accepted by mail server · ${r.skipped} skipped · ${r.uncertain} unconfirmed
                ${canSend && (r.author === app.state.me.id || app.state.owner) && r.queued > 0 && act('Cancel remaining deliveries', 'cancelBulletin', { bulletin: r.id }, 'link', 'Cancel all queued deliveries for this announcement?')}
              </p>
              ${fold(
                'View announcement',
                html`${formattedMessage(r)} ${r.files.map((name) => html`<p>${name}</p>`)}`,
              )}
            </div>`,
        )}`
    })} `
}
