import {
  html,
  app,
  api,
  act,
  btn,
  form,
  select,
  area,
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

function compose(rows, initial) {
  const count = rows.filter((r) => r.status === 'member').length
  const only = rows.filter((r) => !r.status).length
  const picked = new Set(rows.filter((r) => r.id === initial).map((r) => r.id))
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
    if (event.target.type !== 'search') {
      revision++
      render(null, document.getElementById('bulletin-preview'))
    }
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
      'selected',
    )}
    <div class="recipient-picker">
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
    html`${chooser}${text('subject', 'Subject', '', { max: 140 })}
      ${area('body', 'Message (plain text)', '', 6000)}
      <p>
        Each email includes an unsubscribe link. Announcements run daily at 06:20 UTC, subject to the
        available email allowance.
      </p>`,
    async (d) => {
      const current = revision
      if (d.audience === 'selected' && !picked.size) throw Error('Choose at least one recipient.')
      d.selected = d.audience === 'selected' ? [...picked] : []
      const { key, signature, recipients } = await api('previewBulletin', d)
      if (current !== revision) return
      const target = document.getElementById('bulletin-preview')
      const source = document.getElementById('bulletin-source')
      if (
        !target?.isConnected ||
        source.querySelector('[name=subject]').value !== d.subject ||
        source.querySelector('[name=body]').value !== d.body
      )
        return
      render(
        html`<section class="panel" style="overflow-wrap:anywhere">
          <h3>${d.subject}</h3>
          <p style="white-space:pre-wrap">${d.body}</p>
          <p><strong>${recipients.length} ${recipients.length === 1 ? 'recipient' : 'recipients'}</strong></p>
          <ul class="recipient-options">
            ${recipients.map((r) => html`<li>${r.name && html`${r.name} · `}${r.email}</li>`)}
          </ul>
          ${form('Schedule announcement', agree('I have checked the message above and approve sending it to these subscribers.'), (v) => change('queueBulletin', { ...d, ...v, key, signature }))}
        </section>`,
        target,
      )
      target.scrollIntoView({ block: 'nearest' })
    },
  )
}

export async function subscribers(initial) {
  const data = await api('mailingAdmin')
  const { subscribers: rows, history, canSend, budget } = data
  return html`${heading('Mailing list', rows.length + ' subscribers receive TMM announcements.', 'Coordination')}
    <p>
      <a href="#access/subscribed">All subscribers (${rows.length})</a> ·
      <a href="#access/only">Mailing list only (${rows.filter((r) => !r.name).length})</a>
    </p>
    <p>
      Mail allowance · ${budget.used} of ${budget.cap} used in the past 24 hours. Up to ${budget.available}
      announcement emails available now.
    </p>
    ${rows.length > budget.available && html`<p>At the current allowance, a full mailing will take multiple daily runs. Remaining messages stay queued.</p>`}
    ${app.state.owner && !canSend && html`<p>Sign out and sign back in to schedule announcements.</p>`}
    ${
      canSend &&
      fold(
        'New announcement',
        html`<div
            id="bulletin-source"
            @input=${(e) => {
              if (e.target.type === 'search') return
              const el = document.getElementById('bulletin-preview')
              if (el) render(null, el)
            }}
          >
            ${compose(rows, initial)}
          </div>
          <div id="bulletin-preview"></div>`,
        !!initial,
      )
    }
    ${
      history.length > 0 &&
      html`<h2>Recent announcements</h2>
        ${history.map(
          (r) =>
            html`<div>
              <p>
                <strong style="overflow-wrap:anywhere">${r.subject}</strong> · ${date(r.created_at)}
                ${r.cancelled_at ? ' · Cancelled' : ''} <br />${r.queued} queued · ${r.sent} accepted by mail
                server · ${r.skipped} skipped · ${r.uncertain} unconfirmed
                ${canSend && r.queued > 0 && act('Cancel remaining deliveries', 'cancelBulletin', { bulletin: r.id }, 'link', 'Cancel all queued deliveries for this announcement?')}
              </p>
              ${fold('View announcement', html`<p style="white-space:pre-wrap;overflow-wrap:anywhere">${r.body}</p>`)}
            </div>`,
        )}`
    } `
}
