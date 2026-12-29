import { ref } from 'lit-html/directives/ref.js'
import { html, app, api, act, btn, fold, select, download, heading, render, note } from './ui.js'
import { agendaCalendar } from './calendar.js'
import { meetingButton, calendarButton } from './events.js'

const confirmed = (e) => e.assigned || e.booking === 'registered'
const included = (e) => e.state === 'open' && confirmed(e) && Date.parse(e.ends) > Date.now()
const labels = { registered: 'Registered', waitlist: 'Waitlisted', interested: 'Interested' }
const display = (d, zone, options) => new Date(d).toLocaleString('en-GB', { ...options, timeZone: zone })
const key = (d, zone) => new Date(d).toLocaleDateString('sv-SE', { timeZone: zone })
const pad = (n) => String(n).padStart(2, '0')
function feedTools(events, subscription) {
  let active = !!subscription,
    link = ''
  let target
  function save() {
    const items = events.filter(included)
    if (!items.length) throw Error('There are no upcoming confirmed sessions to download.')
    const file = agendaCalendar(items, (id) => location.origin + '/my-tmm/#activities/' + id)
    const href = URL.createObjectURL(new Blob([file], { type: 'text/calendar;charset=utf-8' }))
    download('My-TMM.ics', href)
    setTimeout(() => URL.revokeObjectURL(href), 30000)
  }
  async function create() {
    if (active && !confirm('Replace the private link? Calendars using the old link will stop updating.'))
      return
    const result = await api('createCalendarFeed')
    active = true
    link = result.url
    if (target?.isConnected) render(tools(), target)
  }
  function tools() {
    return html`<p>
        Subscribe in a calendar app to follow confirmed bookings and sessions you organize. The feed includes
        the last 90 days. Your app controls how often it refreshes.
      </p>
      <p>
        Anyone with the private link can see those titles and times. Meeting links and participant details
        stay in My TMM.
      </p>
      ${active && html`<p><strong>Private link active</strong> · Revoking it stops future access. Your app may keep earlier copies.</p>`}
      ${
        link &&
        html`<label
            >Private URL · shown once <input readonly .value=${link} @focus=${(e) => e.target.select()}
          /></label>
          <p>Copy this URL into your calendar app’s subscription field before leaving this page.</p>
          ${btn(
            'Copy private URL',
            async () => {
              await navigator.clipboard.writeText(link)
              note('Private URL copied.')
            },
            'primary',
          )}`
      }
      <div class="actions">
        ${btn(active ? 'Replace private link' : 'Create private link', create)}
        ${active && act('Revoke link', 'revokeCalendarFeed', {}, 'link', 'Stop all calendars using this link?')}
      </div>
      ${
        events.some(included) &&
        html`<p>
            Prefer a one-time copy of upcoming confirmed sessions? Download it again after schedule changes.
          </p>
          ${btn('Download upcoming sessions (.ics)', save, 'link')}`
      }`
  }
  return fold(
    'Subscribe or download',
    html`<div
      ${ref((el) => {
        target = el
        if (el) render(tools(), el)
      })}
    ></div>`,
  )
}

export async function myCalendar(page) {
  const { events, subscription } = page ?? await api('calendar')
  const mine = events
    .filter(
      (e) =>
        ['open', 'closed'].includes(e.state) &&
        (confirmed(e) || e.attended || e.recognized || ['waitlist', 'interested'].includes(e.booking)),
    )
    .sort((a, b) => Date.parse(a.starts) - Date.parse(b.starts))
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const zones = new Set([local, 'UTC', ...Intl.supportedValuesOf('timeZone')])
  const profile = app.state.me.profile.timezone
  if (profile)
    try {
      new Intl.DateTimeFormat('en', { timeZone: profile })
      zones.add(profile)
    } catch {}
  let zone = local,
    month,
    day = '',
    view = 'upcoming',
    target
  function focusUpcoming() {
    const next = mine.find(included)
    month = key(next && Date.parse(next.starts) > Date.now() ? next.starts : Date.now(), zone).slice(0, 7)
  }
  focusUpcoming()
  function setZone(value) {
    zone = value
    changeView(view, day)
  }
  function changeView(next, date = '') {
    view = next
    if (next === 'upcoming') focusUpcoming()
    day = date
    if (date) month = date.slice(0, 7)
    render(content(), target)
  }
  function shift(n) {
    const d = new Date(month + '-01T00:00:00Z')
    d.setUTCMonth(d.getUTCMonth() + n)
    month = d.toISOString().slice(0, 7)
    changeView('month')
  }
  function item(e) {
    const clock = { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }
    const same = key(e.starts, zone) === key(e.ends, zone)
    const status = [
      e.assigned ? 'Organizer' : '',
      labels[e.booking],
      e.position ? 'Waitlist position ' + e.position : '',
      e.attended ? 'Attendance confirmed' : '',
      e.recognized ? 'Certificate issued' : '',
    ].filter(Boolean)
    const active = e.assigned && app.state.managementLogin
    return html`<article class="agenda-row">
      <time datetime=${e.starts}
        >${display(e.starts, zone, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
        <small
          >${display(e.starts, zone, { hour: '2-digit', minute: '2-digit' })} –
          ${display(e.ends, zone, same ? clock : { ...clock, day: 'numeric', month: 'short', year: 'numeric' })}</small
        ></time
      >
      <div>
        <h3><a href=${'#activities/' + e.id}>${e.title}</a></h3>
        <small>${status.join(' · ')}</small>
        <div class="actions">
          ${e.joining && meetingButton(e.id)}
          ${active && html`<a href=${'#manage/' + e.id}>Manage session →</a>`}
          ${e.recognized && html`<a href="#records">Certificates →</a>`} ${included(e) && calendarButton(e)}
        </div>
      </div>
    </article>`
  }
  function content() {
    const today = key(Date.now(), zone)
    const first = new Date(month + '-01T00:00:00Z')
    const days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
    const title = display(first, 'UTC', { month: 'long', year: 'numeric' })
    const rows = mine.map((e) => ({ e, start: key(e.starts, zone), end: key(Date.parse(e.ends) - 1, zone) }))
    const covers = (date) => rows.filter((r) => r.start <= date && r.end >= date)
    const live = mine.filter((e) => Date.parse(e.ends) > Date.now())
    const tentative = live.filter((e) => !confirmed(e))
    const list = day
      ? covers(day).map((r) => r.e)
      : view === 'month'
        ? rows.filter((r) => r.start.slice(0, 7) <= month && r.end.slice(0, 7) >= month).map((r) => r.e)
        : view === 'past'
          ? mine.filter((e) => Date.parse(e.ends) <= Date.now()).reverse()
          : view === 'following'
            ? tentative
            : live.filter(confirmed)
    const tabs = { upcoming: 'Upcoming', following: 'Waitlist & interest', past: 'Past' }
    return html`<div class="agenda-layout">
      <div>
        <div class="month-nav">
          <button type="button" aria-label="Previous month" @click=${() => shift(-1)}>‹</button>
          <button type="button" aria-label=${'Show ' + title} @click=${() => changeView('month')}>
            ${title}
          </button>
          <button type="button" aria-label="Next month" @click=${() => shift(1)}>›</button>
        </div>
        <div class="month-days">
          ${['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => html`<span>${d}</span>`)}
          ${Array.from({ length: (first.getUTCDay() + 6) % 7 }, () => html`<span></span>`)}
          ${Array.from({ length: days }, (_, i) => {
            const date = month + '-' + pad(i + 1),
              matches = covers(date)
            return html`<button
              type="button"
              aria-pressed=${date === day}
              class=${[date === today ? 'today' : '', matches.length ? 'has-session' : ''].join(' ')}
              aria-label=${i + 1 + ' ' + title + ', ' + matches.length + ' sessions' + (date === today ? ', today' : '')}
              @click=${() => changeView('month', date)}
            >
              ${i + 1}
            </button>`
          })}
        </div>
        <div class="actions">
          ${btn('Today', () => changeView('month', today), 'link')}${btn('Full month', () => changeView('month'), 'link')}
        </div>
        <div @change=${(e) => setZone(e.target.value)}>
          ${select('displayZone', 'Display time zone', Object.fromEntries([...zones].map((z) => [z, z.replaceAll('_', ' ')])), zone)}
        </div>
        ${profile && zones.has(profile) && profile !== zone && btn('Use profile time zone', () => setZone(profile), 'link')}
      </div>
      <section>
        <div class="actions view-choices">
          ${Object.entries(tabs).map(([v, name]) => html`<button type="button" aria-pressed=${view === v} @click=${() => changeView(v)}>${name}${v === 'following' ? ' (' + tentative.length + ')' : ''}</button>`)}
        </div>
        <h2 aria-live="polite">
          ${day ? display(day + 'T00:00:00Z', 'UTC', { dateStyle: 'long' }) : view === 'month' ? title : { upcoming: 'Confirmed sessions', past: 'Past sessions', following: 'No place reserved' }[view]}
        </h2>
        ${list.length ? list.map(item) : html`<p>${view === 'upcoming' ? 'You have no upcoming bookings or organizer assignments.' : 'No sessions in this view.'}</p>`}
        <a class="workspace-link" href="#activities">All activities and registrations →</a>
      </section>
    </div>`
  }
  return html`${heading('My calendar', 'Dots mark sessions, including waitlists and saved interests. Choose a day to see its schedule.')}
    ${feedTools(mine, subscription)}
    <div
      ${ref((el) => {
        target = el
        if (el) render(content(), el)
      })}
    ></div>`
}
