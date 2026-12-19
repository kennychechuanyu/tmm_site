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
        a.id ? undefined : 'activities',
      ),
  )
const eventSummary = (a) => html`<p class="eyebrow">${kinds[a.kind]} · ${a.state}</p>
  <h2>${a.title}</h2><p>${stamp(a.starts)} – ${stamp(a.ends)} · ${zone}</p>
  <p class="prose-text">${a.notes}</p>`
export async function activity(activity) {
  const { event } = await api('activity', { activity })
  const open = event.state === 'open' && new Date(event.starts) > new Date()
  const ongoing = event.state === 'open' && !open && new Date(event.ends) > new Date()
  const member = app.state.me?.status === 'member'
  return html`<article class="panel"><a href="/events/">← All events</a>
    ${eventSummary(event)}
    <div class="actions">
      ${open && html`<a class="primary" href=${'#activities/' + event.id}>${member ? 'Registration & meeting access' : app.state.email ? 'Join TMM to register' : 'Sign in to register'} →</a>`}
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
export async function activities(selected, ticket) {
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
  const { events: calendar } = await api('calendar')
  const events = calendar.filter(e => !app.state.staff || e.mine || e.assigned || e.booking ||
    e.id===selected || ['open','closed'].includes(e.state))
  const rank = (e) => {
    if (e.state === 'cancelled' || e.state === 'closed' || Date.parse(e.ends) <= Date.now()) return 3
    if (e.assigned || e.booking === 'registered') return 0
    return e.mine || ['interested', 'waitlist'].includes(e.booking) ? 1 : 2
  }
  events.sort((a,b) => rank(a)-rank(b) || (rank(a) === 3 ? -1 : 1)*(Date.parse(a.starts)-Date.parse(b.starts)))
  const visible = selected && events.find((e) => e.id === selected)
  if (visible) events.splice(0, 0, ...events.splice(events.indexOf(visible), 1))
  return html`${heading('My activities', 'Times are shown in ' + zone + '. Check here for schedule changes and waitlist promotions.')}
    ${!selected && myResponses(events)}
    ${selected && html`<a href="#activities">← All activities and applications</a>`}
    ${!events.length && html`<p>No sessions yet. <a href="/activities/">Explore open calls →</a></p>`}
    ${events.map((a,i) => {
      const upcoming = a.state === 'open' && new Date(a.starts) > new Date()
      const enrolled = ['registered', 'waitlist'].includes(a.booking)
      return html`${!visible && (!i || rank(events[i-1])!==rank(a)) && html`<h2>${['Coming up','Following & proposed','Other sessions','Past & cancelled'][rank(a)]}</h2>`}<article class=${visible === a ? 'row current-activity' : 'row'}>
        ${eventSummary(a)}
        <p>${a.mine ? 'Your proposal · ' : ''}${a.assigned ? 'Organizer · ' : ''}${sessionProgress(a)}${
          a.booking && a.state !== 'cancelled'
            ? ' · ' +
              {
                registered: 'Registered · place confirmed',
                waitlist: 'Waitlisted · no place yet',
                interested: 'Interested · register to reserve a place',
                cancelled: 'Registration cancelled',
              }[a.booking]
            : ''
        }${a.attended ? ' · Attendance confirmed' : ''}
        ${upcoming && html` · ${a.seats} of ${a.capacity} places taken`}</p>
        <div class="actions">
          ${a.recognized && html`<a href="#records">Certificates →</a>`}
          ${a.joining && meetingButton(a.id)}
          ${upcoming && (a.booking === 'registered' || a.assigned) && calendarButton(a)}
          ${upcoming && !enrolled && act(a.seats < a.capacity ? 'Register' : 'Join waitlist', 'register', { activity: a.id, state: 'registered' }, 'primary')}
          ${upcoming && (!a.booking || a.booking === 'cancelled') && act('Interested', 'register', { activity: a.id, state: 'interested' })}
          ${upcoming && a.booking && a.booking !== 'cancelled' && act('Cancel', 'register', { activity: a.id, state: 'cancelled' }, 'line', 'Give up your place or remove your interest?')}
          ${['open', 'closed'].includes(a.state) && html`<a href=${eventUrl(a)}>Activity page ↗</a>`}
          ${(a.assigned && app.state.managementLogin) && html`<a class="line" href=${'#manage/' + a.id}>Manage activity</a>`}
        </div>
        ${a.assigned && !app.state.managementLogin && html`<p>Sign in with your password to manage this activity.</p>`}
        ${upcoming && !a.assigned && application(a.id)}
      </article>`
    })}`
}
export async function manage(activity, selected) {
  const { event: a, roster, team, duties, candidates: directory } = await api('dashboard', { activity })
  const { staff, me } = app.state
  const people = staff ? directory : roster.filter((p) => p.state === 'registered')
  const candidates = people.filter((p) => p.id !== me.id && !['left', 'suspended'].includes(p.status))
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
  return html`<a href=${staff ? '#planning' : '#activities'}>← All activities</a>
    ${heading(a.title, stamp(a.starts) + ' · ' + a.state, 'Organizer dashboard')}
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
    ${fold(
      'Registrations (' + roster.length + ')',
      html`${roster.map(
        (p) => html`
      <div class="row">${p.name} · ${p.institution} · ${p.state} ${p.attended ? ' · attended' : ''}
      ${started && p.state === 'registered' && p.id !== me.id && act(p.attended ? 'Undo attendance' : 'Mark attended', 'attendance', { activity, person: p.id, attended: !p.attended })}</div>`,
      )}`,
    )}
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
    <p>Check the evidence and the recipient. Assigning a record adds it to the person’s Certificates without sending email. Only the recipient can accept and share it.</p>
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
