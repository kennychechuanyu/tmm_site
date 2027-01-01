import {
  html,
  app,
  api,
  act,
  btn,
  download,
  form,
  fold,
  select,
  area,
  text,
  heading,
  change,
  eventUrl,
} from './ui.js'
import { sections } from './workspaces.js'
import { registrationTools } from './registration.js'
import { roles } from './records.js'
import { eventCalendar } from './calendar.js'
import { callFor } from '../../members/open-call.mjs'
import { myResponses, proposeActivity, sessionProgress, progress } from './open-call.js'

const local = (iso) => {
  if (!iso) return ''
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
const iso = (input) => {
  const parsed = new Date(input)
  if (!Number.isFinite(parsed.getTime()) || local(parsed) !== input.slice(0, 16))
    throw Error('This local time does not exist. Check the date and daylight saving time.')
  return parsed.toISOString()
}
const stamp = (t) => new Date(t).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
const kinds = {
  event: 'Event',
  project: 'Research project',
  reading: 'Reading group',
  challenge: 'Modeling or measurement challenge',
}
export const peopleList = (rows) =>
  Object.fromEntries([['', 'Choose a person'], ...rows.map((p) => [p.id, p.name + ' · ' + p.institution])])
const eventForm = (a = {}, plan) =>
  form(
    a.id ? 'Update activity' : 'Submit session',
    html`
  <p>Times use ${zone}. The description appears on the public activity page after approval. Keep meeting links and personal contact information private.</p>
  ${select('kind', 'Activity type', kinds, a.kind)}
  ${text('title', 'Title', a.title)}${area('notes', 'Description and completion criteria', a.notes, 2000)}
  ${text('starts', 'Starts', local(a.starts), { type: 'datetime-local' })}
  ${text('ends', 'Ends', local(a.ends), { type: 'datetime-local' })}
  ${text('capacity', 'Capacity (1 to 10,000)', a.capacity || 30, { type: 'number' })}`,
    (d) =>
      change(
        a.id ? 'editEvent' : 'propose',
        {
          ...d,
          starts: iso(d.starts),
          ends: iso(d.ends),
          capacity: Number(d.capacity),
          ...(a.id ? { activity: a.id } : {}),
          ...(plan ? { ticket: plan.id } : {}),
        },
        a.id ? undefined : plan ? 'activities/applications' : 'activities',
      ),
  )
const eventSummary = (a, detail = false) => html`<p class="eyebrow">${kinds[a.kind]} · ${a.state}</p>
  ${detail ? html`<h1>${a.title}</h1>` : html`<h3><a href=${'#activities/' + a.id}>${a.title}</a></h3>`}<p>${stamp(a.starts)} – ${stamp(a.ends)} · ${zone}</p>
  ${detail && html`<p class="prose-text">${a.notes}</p>`}`
export async function activity(activity) {
  const { event } = await api('activity', { activity })
  const open = event.state === 'open' && new Date(event.starts) > new Date()
  const ongoing = event.state === 'open' && !open && new Date(event.ends) > new Date()
  const member = app.state.me?.status === 'member'
  return html`<article class="panel"><a href="/events/">← All events</a>
    ${eventSummary(event,true)}
    ${open&&event.registration_paused&&html`<p>New registrations are paused. Existing bookings remain valid.</p>`}
    <div class="actions">
      ${open && html`<a class="primary" href=${'#activities/' + event.id}>${event.registration_paused ? 'Check activity status' : member ? 'Registration & meeting access' : app.state.email ? 'Join TMM to register' : 'Sign in to register'} →</a>`}
      ${open && calendarButton(event)}
      ${ongoing && html`<a class="primary" href=${'#activities/' + event.id}>${member ? 'Meeting access' : 'Sign in for meeting access'} →</a>`}
      ${!open && html`<a href="/events/">Explore other events →</a>`}
    </div></article>`
}
export const approveOrganizer = (r) =>
  form(
    'Grant event access',
    html`<p>Approve ${r.applicant} for this activity only.</p>
    ${text('expires', 'Expires within one year · ' + zone, '', { type: 'datetime-local' })}`,
    (d) => change('grant', { ticket: r.id, revision: r.revision, activity: r.target, person: r.person, expires: iso(d.expires) }),
  )
export function calendarButton(event) {
  return btn(
    'Add to calendar',
    () => {
      const pageURL = new URL(eventUrl(event), location.origin).href
      download(
        'TMM-' + event.id + '.ics',
        'data:text/calendar;charset=utf-8,' + encodeURIComponent(eventCalendar(event, pageURL)),
      )
    },
    'link',
  )
}
export function meetingButton(activity) {
  return btn(
    'Join meeting',
    async () => {
      const { url } = await api('meeting', { activity })
      if (confirm('This meeting opens on ' + new URL(url).hostname + '. Continue?')) location.assign(url)
    },
    'primary',
  )
}
function application(activity) {
  const pending = app.state.requests.find(
    (r) => r.kind === 'organizer application' && r.target === activity && !r.resolved_at,
  )
  return pending
    ? html`<p>Organizer application pending · ${progress(pending)} · ${act('Withdraw application', 'withdrawApplication', { ticket: pending.id }, 'link', 'Withdraw your application?')}</p>`
    : fold(
        'Volunteer as an organizer',
        form(
          'Send application',
          html`
      <p>The coordinating team will see your name, sign-in email, affiliation and message. If approved, sign in with your password to manage this activity.</p>
      ${area('detail', 'How would you help?', '', 800)}`,
          (d) => change('applyOrganizer', { ...d, activity }),
        ),
      )
}
export function managedSessions(events) {
  const now = Date.now()
  const stages = [
    ['Scheduled', (a) => a.state === 'open' && Date.parse(a.ends) > now],
    ['Proposed sessions', (a) => a.state === 'proposed'],
    ['Past sessions', (a) => a.state === 'closed' || (a.state === 'open' && Date.parse(a.ends) <= now)],
    ['Cancelled', (a) => a.state === 'cancelled'],
  ]
  if (!events.length) return html`<p>No sessions to manage yet.</p>`
  return stages.map(([title, filter]) => {
    const rows = events.filter(filter)
    if (!rows.length) return null
    if (title === 'Scheduled') rows.reverse()
    return html`<h2>${title}</h2>${rows.map((a) => {
      const published = ['open','closed'].includes(a.state)
      const imported = a.report_registered != null
      const summary = imported
        ? a.report_registered + ' registered · ' + a.report_attendance + ' attended (Teams)'
        : a.seats + ' / ' + a.capacity + ' registered'
      return html`<div class="workspace-line">
        <div><h3>${a.title}</h3>
          <small>${stamp(a.starts)} · ${sessionProgress({...a,recognized:false})}${published ? ' · ' + summary : ''}</small>
        </div>
        <div class="actions">
          ${published && !imported && html`<a href=${'#manage/'+a.id+'/roster'}>Registrations</a><a href=${'#manage/'+a.id+'/messages'}>Messages</a>`}
          <a href=${'#manage/'+a.id}>${imported ? 'Session record' : 'Manage'} →</a>
        </div>
      </div>`
    })}`
  })
}

export async function activities(selected, ticket, page) {
  if (selected === 'propose') return proposeActivity()
  if (selected === 'schedule') {
    const plan = app.state.requests.find((r) => r.id === ticket && r.decision === 'approved')
    if (ticket && !plan) throw Error('Open an approved plan in My activities to submit a linked session.')
    return html`<section>
      <a href="#activities">← My activities</a>
      ${heading('Submit a scheduled session', 'Use this form when your group has agreed on a date and capacity.')}
      <p>Still developing the idea? <a href="#activities/propose">Propose an activity →</a></p>
      ${plan && html`<p>Linked plan · <strong>${plan.idea_title || callFor(plan)?.name}</strong></p>`}
      ${eventForm({}, plan)}
    </section>`
  }
  const { events: calendar } = page ?? await api('calendar')
  const assigned = calendar.filter(e => e.assigned)
  const hosting = assigned.length > 0 && app.state.managementLogin
  const subsections = sections('My activities', {
    activities:'Sessions',
    'activities/applications':'Applications & proposals',
    ...(hosting && {'activities/hosting':'Organizing'}),
  }, selected==='applications' || selected==='hosting' ? 'activities/'+selected : 'activities')
  if (selected === 'applications') return html`${subsections}
    ${heading('Applications & proposals','Track open calls, registration notices and proposals. Register separately for a place when a session opens.')}
    ${myResponses(calendar)}`
  if (selected === 'hosting') return html`${subsections}
    ${heading('Sessions you organize', 'Manage registration, send session updates and review contributions. Times shown in ' + zone + '.')}
    ${hosting ? managedSessions(assigned) : html`<p>No active organizer access for this sign-in.</p>`}`
  const events = selected ? calendar.filter(e => e.id===selected) : calendar.filter(
    e => e.mine || e.assigned || e.booking || ['open','closed'].includes(e.state))
  if (selected && !events.length) return html`${subsections}${heading('Session unavailable')}
    <a href="#activities">All sessions →</a>`
  const now = Date.now()
  const rank = (e) => {
    if (e.state === 'cancelled' || e.state === 'closed' || Date.parse(e.ends) <= now) return 3
    if (e.state==='proposed') return 1
    if (e.assigned || e.booking === 'registered') return 0
    return e.mine || ['interested', 'waitlist'].includes(e.booking) ? 1 : 2
  }
  events.sort((a,b) => rank(a)-rank(b) || (rank(a) === 3 ? -1 : 1)*(Date.parse(a.starts)-Date.parse(b.starts)))
  return html`${subsections}
    ${selected
      ? null
      : html`${heading('My activities', 'Register for a session or check your place. Times shown in ' + zone + '.')}
        <div class="actions">
          <a href="/activities/">Explore open calls</a>
          <a href="#activities/propose">Propose an activity or research project</a>
        </div>`}
    ${!events.length && html`<p>No sessions yet. Applications and registration notices are under Applications & proposals.</p>`}
    ${events.map((a,i) => {
      const upcoming = a.state === 'open' && new Date(a.starts) > new Date()
      const enrolled = ['registered', 'waitlist'].includes(a.booking)
      return html`${!selected && (!i || rank(events[i-1])!==rank(a)) && html`<h2>${['Coming up','Following & proposed','Other sessions','Past & cancelled'][rank(a)]}</h2>`}<article class=${selected ? 'row current-activity' : 'row'}>
        ${eventSummary(a, !!selected)}
        <p>${a.mine ? 'Your proposal · ' : ''}${a.assigned ? 'Organizer · ' : ''}${sessionProgress(a)}${
          a.booking && a.state !== 'cancelled'
            ? ' · ' +
              {
                registered: 'Registered · place confirmed',
                waitlist: 'Waitlisted · position '+a.position+' · no place yet',
                interested: upcoming && !a.registration_paused ? 'Interested · register to reserve a place' : 'Interested',
                cancelled: 'Registration cancelled',
              }[a.booking]
            : ''
        }${a.attended ? ' · Attendance confirmed' : ''}
        ${upcoming && html` · ${a.seats} of ${a.capacity} places taken`}</p>
        ${upcoming&&a.registration_paused&&html`<p>Waitlist promotions are also paused. You can still cancel an existing booking.</p>`}
        ${upcoming&&selected&&html`<p>Session messages appear in <a href="#updates">Notifications</a>. Turn on <a href="#settings">email updates</a> to receive a copy.</p>`}
        <div class="actions">
          ${a.recognized && html`<a href="#records">Certificates →</a>`}
          ${a.joining && meetingButton(a.id)}
          ${upcoming && (a.booking === 'registered' || a.assigned) && calendarButton(a)}
          ${upcoming && !a.registration_paused && !enrolled && act(a.seats < a.capacity ? 'Register' : 'Join waitlist', 'register', { activity: a.id, state: 'registered' }, 'primary')}
          ${upcoming && !a.registration_paused && (!a.booking || a.booking === 'cancelled') && act('Interested', 'register', { activity: a.id, state: 'interested' })}
          ${upcoming && a.booking && a.booking !== 'cancelled' && act('Cancel', 'register', { activity: a.id, state: 'cancelled' }, 'line', 'Give up your place or remove your interest?')}
          ${(selected || a.inaugural) && ['open', 'closed'].includes(a.state) && html`<a href=${eventUrl(a)}>Activity page ↗</a>`}
          ${(a.assigned && app.state.managementLogin) && html`<a class="line" href=${'#manage/' + a.id}>Manage activity</a>`}
        </div>
        ${a.assigned && !app.state.managementLogin && html`<p>Sign in with your password to manage this activity.</p>`}
        ${upcoming && !a.assigned && application(a.id)}
      </article>`
    })}`
}

function sessionReport(a, r) {
  const timeZone = 'Europe/Brussels'
  const time = (t) => new Date(t).toLocaleTimeString('en-GB', { timeZone, timeStyle: 'short' })
  return html`<section id="session-report">
    <h2>Registration & attendance</h2>
    <p>Final Microsoft Teams reports · ${new Date(a.starts).toLocaleDateString('en-GB', { timeZone, dateStyle: 'long' })}</p>
    <dl class="network-stats">
      <div><dt>Registered</dt><dd>${r.registered}</dd></div>
      <div><dt>Cancelled</dt><dd>${r.cancelled}</dd></div>
      <div><dt>Teams attendance</dt><dd>${r.reported}</dd></div>
      <div><dt>During the programme</dt><dd>${r.during}</dd></div>
    </dl>
    <p>Teams counted ${r.listed} participant records and ${r.unidentified} unidentified participants.
      Of the ${r.listed} records with connection times, ${r.during} overlapped the programme
      (${time(a.starts)}–${time(a.ends)} Brussels time) and ${r.listed - r.during} fell entirely outside it.</p>
    ${fold('How to read these figures', html`<p>Registered excludes the ${r.cancelled} cancellations.
        The ${r.connections} connections include people leaving and rejoining.</p>
      <p>${r.linked} registrations were linked to at least one participant record.
        ${r.multiple} were linked to several. People could share a link or join without one,
        so the reports cannot give a reliable attendance rate for registrants.</p>`)}
    <p><small>Only totals were imported. Individual attendance and certificates are reviewed separately
      under Recognition.</small></p>
  </section>`
}

export async function manage(activity, selected, page) {
  const { event: a, report, roster = [], team, duties = [], messages, mailSignature, candidates: directory } = page ?? await api('dashboard', { activity })
  const { staff, me } = app.state
  const started = new Date(a.starts) <= new Date(),
    ended = new Date(a.ends) <= new Date()
  function filterDuties() {
    const filters = document.querySelector('.duty-filters')
    const match = filters.querySelector('input').value.toLowerCase().trim().split(/\s+/)
    const role = filters.querySelector('[name=role]').value
    const state = filters.querySelector('[name=state]').value
    let count = 0
    for (const entry of document.querySelectorAll('[data-duty]')) {
      const data = entry.dataset
      entry.hidden =
        !match.every((word) => data.duty.includes(word)) ||
        (!!role && role !== data.role) ||
        (!!state && state !== data.state)
      if (!entry.hidden) count++
    }
    filters.querySelector('output').textContent = count + ' of ' + duties.length + ' records'
  }
  const canEdit = !started && ['proposed', 'open'].includes(a.state)
  const published = ['open','closed'].includes(a.state)
  const base = 'manage/' + activity + '/'
  const seats = roster.filter(p=>p.state==='registered').length
  const tabs = {
    [base+'details']: 'Details & team',
    ...(published && {
      [base+'roster']: report ? 'Session record' : 'Registrations',
      ...(!report && { [base+'messages']: 'Event communications' }),
    }),
    ...((published || duties.length) && {[base+'recognition']:'Recognition'}),
  }
  const fallback = !published ? 'details' : ended && !report ? 'recognition' : 'roster'
  const view = Object.hasOwn(tabs,base+selected) ? selected
    : duties.some(d => d.id===selected) ? 'recognition' : fallback
  const head = html`<a href=${staff ? '#planning' : '#activities/hosting'}>← ${staff ? 'Manage sessions' : 'Sessions you organize'}</a>
    ${heading(a.title, stamp(a.starts) + ' · ' + zone + ' · ' + sessionProgress({...a,seats,recognized:false}), 'Organizer dashboard')}
    ${sections('Manage this session', tabs, base+view)}`
  if (report && view === 'roster') return html`${head}${sessionReport(a, report)}`
  if (view === 'roster' || view === 'messages') return html`${head}${await registrationTools(a,roster,messages,view,mailSignature)}`
  const people = staff ? directory : roster.filter((p) => p.state === 'registered')
  const candidates = people.filter((p) => p.id !== me.id && !['left', 'suspended'].includes(p.status))
  if (view === 'details') return html`${head}
    <p class="prose-text">${a.notes}</p>
    <p>${stamp(a.starts)} – ${stamp(a.ends)}${report ? '' : ' · Capacity ' + a.capacity}</p>
    <div class="actions">
      ${staff && a.proposer !== me.id && a.state === 'proposed' && !started && act('Approve and open', 'decideEvent', { activity, state: 'open' }, 'primary')}
      ${a.state === 'open' && ended && act('Close activity', 'decideEvent', { activity, state: 'closed' })}
      ${(canEdit || a.state === 'proposed') && act('Cancel activity', 'decideEvent', { activity, state: 'cancelled' }, 'danger', 'Cancel this activity and all registrations?')}
    </div>
    ${canEdit && fold('Edit activity details', eventForm(a))}
    ${
      !ended &&
      a.state === 'open' &&
      fold(
        'Meeting access',
        form(
          'Save joining link',
          html`<p>Only confirmed registrants and the organizing team can retrieve this link. Leave it blank to remove it. Anyone who saved the link may still use it. Rotate it at the meeting provider if necessary.</p>
        ${text('url', 'Private HTTPS meeting URL', a.meeting_url || '', { type: 'url', max: 2048, optional: true })}`,
          (d) => change('setMeeting', { activity, url: d.url.trim() }),
        ),
      )
    }
    ${fold(
      'Organizing team',
      html`
      ${team.map((p) => html`<p>${p.name} · until ${stamp(p.expires)} ${staff && act('Remove access', 'unassign', { activity, person: p.id }, 'link')}</p>`)}
      ${
        staff &&
        a.state !== 'cancelled' &&
        form(
          'Grant event access',
          html`
        ${select('person', 'Member with a verified account', peopleList(candidates.filter((p) => p.status === 'member' && p.eligible)))}
        ${text('expires', 'Expires within one year · ' + zone, '', { type: 'datetime-local' })}
      `,
          (d) => change('grant', { activity, ...d, expires: iso(d.expires) }),
        )
      }`,
    )}
    `
  return html`${head}
    <h2>Recognition review</h2>
    ${
      duties.length > 0 &&
      html`<div class="duty-filters" @input=${filterDuties}>
      <label>Find a person or session
        <input type="search" placeholder="Name, institution or topic"/>
      </label>
      ${select('role', 'Role', { '': 'All roles', ...Object.fromEntries([...new Set(duties.map((d) => d.role))].map((k) => [k, roles[k]])) })}
      ${select('state', 'Review status', { '': 'All statuses', draft: 'Draft', offered: 'Awaiting recipient', issued: 'Issued', declined: 'Declined', revoked: 'Revoked' })}
      <output aria-live="polite">${duties.length} of ${duties.length} records</output>
    </div>`
    }
    ${!ended && html`<p>You can record contributions after this session ends.</p>`}
    ${ended && !duties.length && html`<p>No contributions recorded yet.</p>`}
    ${duties.length > 0 && html`<p>${staff ? 'Check the evidence and the recipient. Assigning a record adds it to the person’s Certificates without sending email.' : 'The coordinating team reviews contributions before assigning certificates.'} Only the recipient can accept and share a certificate.</p>`}
    ${
      !a.inaugural &&
      ended &&
      ['closed', 'open'].includes(a.state) &&
      fold(
        'Record a contribution',
        form(
          'Save for review',
          html`
      ${select('person', 'Contributor', peopleList(candidates))}
      ${select('role', 'Role', Object.fromEntries(Object.entries(roles).filter(([k]) => !['lead', 'co', 'attendance'].includes(k) && (!['reading', 'challenge'].includes(k) || k === a.kind))))}
      ${area('detail', 'Session or verified contribution for the record', '', 600)}
    `,
          (d) => change('draft', { activity, ...d }),
        ),
      )
    }
    ${duties.map(
      (
        d,
      ) => html`<article class="row" data-duty=${[d.name, d.issued_name, d.affiliation, d.detail].join(' ').toLowerCase()} data-role=${d.role} data-state=${d.state} id=${'duty-' + d.id} aria-current=${selected === d.id ? 'true' : 'false'}><p class="eyebrow">${roles[d.role]} · ${d.state}</p>
      <h3>${d.issued_name || d.name} · ${d.affiliation}</h3><p>${d.detail}</p>
      ${d.self_approved && html`<p>A second coordinator’s approval was not required.</p>`}
      ${app.state.owner && me.id === d.person && d.state === 'draft' &&
        html`<a href="#records">Review your role in Certificates →</a>`}
      ${
        staff &&
        me.id !== d.person &&
        html`<div class="actions">
        ${d.state === 'draft' && act('Assign to profile', 'review', { record: d.id, decision: 'offer' }, 'primary', 'Assign ' + roles[d.role] + ' for ' + a.title + ' to ' + d.name + '? This will appear privately in My TMM. No email will be sent.')}
        ${d.state !== 'revoked' && act('Revoke', 'review', { record: d.id, decision: 'revoke' }, 'danger', 'Revoke this record and disable verification?')}
      </div>`
      }
      ${
        staff &&
        me.id !== d.person &&
        !d.superseded &&
        fold(
          'Correct and reissue',
          form(
            'Offer corrected record',
            html`
        <p>Replaces this record under a new ID. The original verification link will stay inactive.</p>
        ${text('name', 'Name on the certificate', d.issued_name || d.name, { max: 120 })}
        ${text('affiliation', 'Affiliation at the time', d.affiliation, { optional: true })}
        ${area('detail', 'Session or contribution', d.detail, 600)}
      `,
            (fields) =>
              confirm('Revoke the previous record and offer a correction?') &&
              change('revise', { record: d.id, ...fields }),
          ),
        )
      }
    </article>`,
    )}`
}
