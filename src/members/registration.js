import { formattedMessage } from './mail-view.js'
import { ref } from 'lit-html/directives/ref.js'
import { html, app, api, btn, act, form, select, text, fold, agree, change, render } from './ui.js'
import { saveCsv } from './data-export.js'

const stamp = (t) => new Date(t).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
const label = (p) =>
  p.state === 'waitlist' ? 'Waitlist #' + p.position : p.attended ? 'Attended' : 'Registered'
const matches = (p, q) => (p.name + ' ' + p.institution).toLowerCase().includes(q.trim().toLowerCase())

function bookings(a, roster) {
  const activity = a.id
  const started = Date.parse(a.starts) <= Date.now()
  const open = a.state === 'open' && !started
  const full = roster.filter((p) => p.state === 'registered').length >= a.capacity
  let target,
    search = '',
    status = 'all'
  const filtered = (rows) =>
    rows.filter(
      (p) =>
        matches(p, search) &&
        (status === 'all' ||
          p.state === status ||
          (status === 'attended' && p.attended) ||
          (status === 'unmarked' && p.state === 'registered' && !p.attended)),
    )
  const options = { all: 'All bookings', registered: 'Registered', waitlist: 'Waitlist' }
  if (started) Object.assign(options, { attended: 'Marked present', unmarked: 'Attendance unmarked' })
  async function exportRows() {
    const latest = await api('dashboard', { activity })
    const rows = filtered(latest.roster)
    if (!rows.length) throw Error('No matching bookings remain.')
    if (
      !confirm(
        'Download ' +
          rows.length +
          ' current records for ' +
          latest.event.title +
          '? Keep this file private and delete it when you finish.',
      )
    )
      return
    await saveCsv('TMM-roster-' + activity, [
      [
        'Event',
        'Starts (UTC)',
        'Name',
        'Affiliation',
        'Booking',
        'Waitlist position',
        'Attendance',
        'Entered (UTC)',
      ],
      ...rows.map((p) => [
        latest.event.title,
        latest.event.starts,
        p.name,
        p.institution,
        p.state,
        p.position,
        p.attended
          ? 'Present'
          : p.state === 'waitlist' || Date.parse(latest.event.starts) > Date.now()
            ? ''
            : 'Unmarked',
        new Date(p.entered).toISOString(),
      ]),
    ])
  }
  const route = 'manage/' + activity + '/roster'
  function list() {
    const rows = filtered(roster)
    return html`<div class="actions">
        <output aria-live="polite"
          >${rows.length} of ${roster.length} ${roster.length === 1 ? 'booking' : 'bookings'}</output
        >
        ${rows.length > 0 && btn('Export matching bookings (.csv)', exportRows, 'link')}
      </div>
      ${rows.map((p) => {
        const mine = p.id === app.state.me.id
        const base = { activity, person: p.id, entered: p.entered }
        return html`<div class="workspace-line">
          <div>
            <strong>${p.name}</strong> · ${label(p)}
            <small>${p.institution} · Joined ${stamp(p.entered)}</small>
          </div>
          ${
            open &&
            btn(
              'Cancel booking',
              () => {
                if (
                  confirm(
                    'Cancel the ' +
                      p.state +
                      ' booking for ' +
                      p.name +
                      '? They will be notified. A released seat may go to the next person on the waitlist.',
                  )
                )
                  return change('cancelBooking', { ...base, state: p.state }, route)
              },
              'link',
            )
          }
          ${
            started &&
            p.state === 'registered' &&
            !mine &&
            btn(p.attended ? 'Undo attendance' : 'Mark attended', () =>
              change('attendance', { ...base, attended: !p.attended }, route),
            )
          }
          ${started && p.state === 'registered' && mine && html`<small>Another organizer must confirm your attendance.</small>`}
        </div>`
      })}`
  }
  return html`${
    open &&
    html`<p>
        ${a.registration_paused ? 'New bookings and promotions are paused. Members can still cancel.' : full ? 'All places are taken. New registrations join the waitlist in order of signup.' : 'Registration is open.'}
      </p>
      <div class="actions">
        ${btn(a.registration_paused ? 'Resume registration' : 'Pause registration', () => {
          if (
            confirm(
              a.registration_paused
                ? 'Resume registration and fill available places in waitlist order?'
                : 'Pause registration and waitlist promotions? Existing bookings will be kept.',
            )
          )
            return change('registrationGate', { activity, paused: !a.registration_paused }, route)
        })}<span
          ><a href=${'#manage/' + activity + '/details'}>Edit capacity in Details &amp; team →</a></span
        >
      </div>`
  }
  ${
    roster.length
      ? html` <div class="roster-filters">
            <label
              >Find a booking<input
                type="search"
                placeholder="Name or affiliation"
                @input=${(e) => {
                  search = e.target.value
                  render(list(), target)
                }}
            /></label>
            <div
              @change=${(e) => {
                status = e.target.value
                render(list(), target)
              }}
            >
              ${select('bookingStatus', 'Booking status', options, status)}
            </div>
          </div>
          <div
            ${ref((el) => {
              target = el
              if (el) render(list(), el)
            })}
          ></div>`
      : html`<p>No current bookings.</p>`
  }`
}

function compose(a, roster, composer, signature) {
  const chosen = new Set()
  let target,
    version = 0
  const edited = () => {
    app.dirty = 'message'
    version++
    if (target) render(null, target)
  }
  const message = composer(4000, signature, null, edited)
  const options = {
    registered: 'Confirmed participants',
    waitlist: 'People on the waitlist',
    attended: 'Marked present',
    selected: 'Choose individuals',
  }
  const audience = Object.fromEntries(
    Object.entries(options).filter(
      ([key]) =>
        key === 'selected' || roster.some((r) => (key === 'attended' ? r.attended : r.state === key)),
    ),
  )
  const start = Object.keys(audience)[0]
  function update(e) {
    const root = e.currentTarget
    const picker = root.querySelector('.recipient-picker')
    picker.hidden = root.querySelector('select').value !== 'selected'
    const query = picker.querySelector('input[type=search]').value
    picker.querySelectorAll('label.agree').forEach((el, i) => {
      el.hidden = !matches(roster[i], query)
    })
    picker.querySelector('output').textContent = chosen.size + ' selected'
    if (e.target.type !== 'search') {
      if (e.target.name === 'subject') app.dirty = 'message'
      version++
      render(null, target)
    }
  }
  async function preview(d) {
    const current = version
    const fields = {
      ...d,
      ...message.read(),
      activity: a.id,
      selected: d.audience === 'selected' ? [...chosen] : [],
    }
    const { recipients, emails, key, signature } = await api('previewEventMessage', fields)
    if (current !== version || !target?.isConnected) return
    render(
      html`<section class="panel">
        <p class="eyebrow">${a.title}</p>
        <small>From ${app.state.me.name}</small>
        <h3>${d.subject}</h3>
        ${formattedMessage(fields, true)}
        <p>
          <strong
            >${recipients.length} in My TMM · ${emails}
            ${emails === 1 ? 'email copy' : 'email copies'}</strong
          >
        </p>
        <ul class="recipient-options">
          ${recipients.map((p) => html`<li>${p.name} · ${p.institution} · ${p.state}</li>`)}
        </ul>
        ${form(
          'Send session message',
          agree('I checked the recipients and message. Send this session update now.'),
          (v) =>
            change('sendEventMessage', { ...fields, ...v, key, signature }, 'manage/' + a.id + '/messages'),
        )}
      </section>`,
      target,
    )
    target.scrollIntoView({ block: 'nearest' })
  }
  return html`<p>
      Send practical updates for this session under your name. Everyone selected receives a private
      notification in My TMM. Only members who enabled email updates also receive a separate email. Addresses
      stay private.
    </p>
    <p>
      Use <a href=${'#manage/' + a.id + '/details'}>Details &amp; team</a> for meeting links. Email copies
      include a link to this session and may wait for the shared email allowance. Unsent copies expire after
      24 hours.
    </p>
    ${form(
      'Preview session message',
      html`<div @input=${update}>
        ${select('audience', 'Send to', audience, start)}
        <div class="recipient-picker" ?hidden=${start !== 'selected'}>
          <label>Find a participant<input type="search" placeholder="Name or affiliation" /></label>
          <output aria-live="polite">0 selected</output>
          <div class="recipient-options">
            ${roster.map(
              (p) =>
                html`<label class="agree"
                  ><input
                    type="checkbox"
                    @input=${(e) => (e.target.checked ? chosen.add(p.id) : chosen.delete(p.id))}
                  />
                  <span>${p.name} · ${p.institution} · ${label(p)}</span></label
                >`,
            )}
          </div>
        </div>
        ${text('subject', 'Subject', '', { max: 140 })}${message.field}
      </div>`,
      preview,
    )}
    <div
      ${ref((el) => {
        target = el
      })}
    ></div>`
}

export async function registrationTools(a, roster, messages, selected, signature) {
  if (!['open', 'closed'].includes(a.state)) return null
  const booked = roster.filter((p) => p.state === 'registered').length
  const counts = [booked + ' / ' + a.capacity + ' confirmed', roster.length - booked + ' waiting']
  if (Date.parse(a.starts) <= Date.now()) counts.push(roster.filter((p) => p.attended).length + ' present')
  else if (a.registration_paused) counts.push('Paused')
  if (selected === 'roster')
    return html`<section id="roster">
      <h2>Registrations</h2>
      <p>${counts.join(' · ')}</p>
      ${bookings(a, roster)}
    </section>`
  const composer = roster.length ? (await import('./mail-compose.js')).composer : null
  return html`<section id="messages">
    ${roster.length ? compose(a, roster, composer, signature) : html`<p>Messages are available once someone registers or joins the waitlist.</p>`}
    ${
      messages.length > 0 &&
      html`<h3>Message history</h3>
        ${messages.map((m) =>
          fold(
            m.subject + ' · ' + stamp(m.created_at),
            html`<p>${m.name} · ${m.audience} · ${m.recipients} notified in My TMM</p>
              ${formattedMessage(m)}
              <p>
                ${m.opted_in} email copies · ${m.sent} accepted by mail server · ${m.queued} queued ·
                ${m.skipped} skipped · ${m.uncertain} unconfirmed
              </p>
              ${m.queued > 0 && act('Stop pending email copies', 'stopEventMail', { activity: a.id, message: m.id }, 'link', 'Stop queued email copies? Notifications already posted will remain.')}`,
            m.queued > 0,
          ),
        )}`
    }
  </section>`
}
