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

const modes = { each: 'Each announcement', digest: 'Daily digest', off: 'Unsubscribed' }
const intro =
  'Occasional news about TMM events and discussions. A daily digest combines announcements on days with news.'
function preferences(submit, handle, mode = '') {
  return form(
    submit,
    select('mode', 'Delivery', mode ? modes : { '': 'Choose a preference', ...modes }, mode),
    handle,
  )
}

export async function mailing(path) {
  const [step, first, second] = path
  const title = heading('TMM mailing list', intro)
  const request = form(
    'Email me a private link',
    html`${email('email', 'Email address')}
      <p>Use this link to subscribe, change delivery or unsubscribe. No account is needed.</p>`,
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
        ${preferences('Confirm preference', (d) => complete('confirmList', { ...d, code: first }))}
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
  const { mode, revision } = await api('listPreference')
  return html`${title}
    <section class="panel">
      <h2 style="overflow-wrap:anywhere">${app.state.email}</h2>
      <p>Current delivery · ${modes[mode]}</p>
      ${preferences('Save preference', (d) => change('saveList', { ...d, revision }), mode)}
    </section>
    ${fold('Manage another address', request)}
    <p>
      Preferences stay with this email address if you change your sign-in email or leave TMM.
      <a href="#settings">Back to Settings</a>
    </p>`
}

function compose() {
  return form(
    'Preview announcement',
    html`${text('subject', 'Subject', '', { max: 140 })} ${area('body', 'Message (plain text)', '', 6000)}
      <p>
        Each email includes an unsubscribe link. Announcements run daily at 06:20 UTC, subject to the
        available email allowance.
      </p>`,
    async (d) => {
      const preview = await api('previewBulletin', d)
      const { key, signature, each, digest } = preview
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
          <p>${each + digest} recipients · ${each} individual · ${digest} digest</p>
          ${form('Schedule announcement', agree('I have checked the message above and approve sending it to these subscribers.'), (v) => change('queueBulletin', { ...d, ...v, key, signature }))}
        </section>`,
        target,
      )
      target.scrollIntoView({ block: 'nearest' })
    },
  )
}

export function roster(rows, kind) {
  const audience = kind === 'subscribers'
  const filters = audience
    ? {
        all: 'All subscribers',
        each: 'Each announcement',
        digest: 'Daily digest',
        matched: 'Matched members',
        other: 'Other addresses',
      }
    : {
        all: 'All records',
        member: 'Active members',
        linked: 'Connected members',
        unlinked: 'Unclaimed members',
        subscribed: 'Subscribed at sign-in email',
        guest: 'Guests',
        left: 'Former members',
        suspended: 'Suspended',
      }
  function filter(event) {
    const el = event.currentTarget
    const query = el.querySelector('input').value.trim().toLowerCase()
    const mode = el.querySelector('select').value
    let count = 0
    el.querySelectorAll('li').forEach((item, i) => {
      const r = rows[i]
      const matches =
        mode === 'all' ||
        mode === r.mode ||
        mode === r.status ||
        (mode === 'subscribed' && ['each','digest'].includes(r.delivery)) ||
        (mode === 'matched' && !!r.name) ||
        (mode === 'other' && !r.name) ||
        (r.status === 'member' && ((mode === 'linked' && r.linked) || (mode === 'unlinked' && !r.linked)))
      item.hidden =
        !matches || ![r.name, r.institution, r.email].some((s) => s?.toLowerCase().includes(query))
      if (!item.hidden) count++
    })
    el.querySelector('output').textContent = count + (count === 1 ? ' result' : ' results')
  }
  return html`<section @input=${filter} @change=${filter} style="overflow-wrap:anywhere">
    ${text('search', audience ? 'Search name or email' : 'Search name or institution', '', { optional: true, type: 'search' })}
    ${select('filter', 'Show', filters, 'all')}
    <output aria-live="polite">${rows.length} ${rows.length===1?'result':'results'}</output>
    <ul style="max-height:28rem;overflow:auto;list-style:none;padding:0">
      ${rows.map(
        (r) =>
          html`<li style="padding:0.75rem 0;border-bottom:1px solid #ddd">
            ${
              audience
                ? html`<strong>${r.email}</strong><br />${r.name || 'No verified member match'} ·
                    ${modes[r.mode]}
                    <br />${act('Unsubscribe', 'removeSubscriber', { subscriber: r.id, revision: r.revision }, 'link', 'Stop TMM announcements for ' + r.email + '?')}`
                : html`<strong>${r.name}</strong> · ${r.status} · ${r.linked ? 'Connected' : 'Unclaimed'}
                    <br />${r.institution}
                    ${
                      r.status === 'member' &&
                      html`<br />Mailing list ·
                        ${r.linked ? modes[r.delivery] || 'Not subscribed at sign-in email' : 'No verified account'}
                        · <a href=${'#person/' + r.id}>Profile →</a>`
                    }`
            }
          </li>`,
      )}
    </ul>
  </section>`
}

export async function subscribers() {
  const data = await api('mailingAdmin')
  const { subscribers: rows, members, linked, history, canSend } = data
  const matched = rows.filter((r) => r.name).length
  const each = rows.filter((r) => r.mode === 'each').length
  return html`${heading('Mailing list', 'Subscribers choose their own delivery preferences. Membership does not add an address.', 'Coordination')}
    <h2>${rows.length} subscribers</h2>
    <p>${each} individual · ${rows.length - each} digest</p>
    <p>
      ${matched} of ${members} members matched (${members ? ((100 * matched) / members).toFixed(1) : 0}%). We
      can check only the ${linked} verified member sign-in addresses. Members may use a different address.
    </p>
    <p><a href="#access">People & access →</a></p>
    ${app.state.owner && !canSend && html`<p>Sign out and sign back in to schedule announcements.</p>`}
    ${
      canSend &&
      fold(
        'New announcement',
        html`<div
            id="bulletin-source"
            @input=${() => {
              const el = document.getElementById('bulletin-preview')
              if (el) render(null, el)
            }}
          >
            ${compose()}
          </div>
          <div id="bulletin-preview"></div>`,
      )
    }
    ${
      history.length > 0 &&
      html`<h2>Recent announcements</h2>
        ${history.map(
          (r) =>
            html`<div><p>
              <strong style="overflow-wrap:anywhere">${r.subject}</strong> · ${date(r.created_at)}
              ${r.cancelled_at ? ' · Cancelled' : ''} <br />${r.queued} queued · ${r.sent} accepted by mail
              server · ${r.skipped} skipped · ${r.uncertain} unconfirmed
              ${canSend && r.queued > 0 && act('Cancel remaining deliveries', 'cancelBulletin', { bulletin: r.id }, 'link', 'Cancel all queued deliveries for this announcement?')}
            </p>${fold('View announcement',html`<p style="white-space:pre-wrap;overflow-wrap:anywhere">${r.body}</p>`)}</div>`,
        )}`
    }
    <h2>Manage subscribers</h2>
    <p>
      Unsubscribe only at the recipient’s request. To rejoin, they can confirm a new subscription themselves.
    </p>
    ${roster(rows, 'subscribers')}`
}
