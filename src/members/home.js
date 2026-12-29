import { html, app, api, date } from './ui.js'
import { roles, events as groupEvents, badge, status, awaitingReview, participation } from './records.js'
import { calendarButton, meetingButton } from './events.js'
import { profileReminder } from './profile.js'
import { progress } from './open-call.js'
import { callFor, ideaKind, interestKind } from '../../members/open-call.mjs'

const section = (title, body) =>
  html`<section>
    <h2>${title}</h2>
    ${body}
  </section>`
const line = (title, subtitle, action) =>
  html`<div class="workspace-line">
    <div>
      <h3>${title}</h3>
      <small>${subtitle}</small>
    </div>
    ${action}
  </div>`
const jump = (href, label) =>
  html`<a class="workspace-link" href=${href}>${label}<span aria-hidden="true">→</span></a>`
const fullDate = (d, options) => new Date(d).toLocaleString('en-GB', options)
function session(e) {
  const organizer = e.assigned && app.state.managementLogin
  const start = fullDate(e.starts, { weekday: 'long', hour: '2-digit', minute: '2-digit' })
  const end = fullDate(e.ends, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  })
  return html`<div class="workspace-line next-session">
    <div class="session-date" aria-hidden="true">
      <strong>${fullDate(e.starts, { month: 'short' })}</strong>${fullDate(e.starts, { day: 'numeric' })}
    </div>
    <div>
      <h3>${e.title}</h3>
      <small>${start} – ${end}</small>
      <p>
        ${e.assigned ? 'Organizer' : 'Registered'}${e.assigned && !organizer ? ' · Sign in with a password to manage this session.' : ''}
      </p>
      <div class="actions">
        ${e.joining && meetingButton(e.id)}
        <a href=${(organizer ? '#manage/' : '#activities/') + e.id}
          >${organizer ? 'Manage session' : 'Session details'} →</a
        >
        ${calendarButton(e)}
      </div>
    </div>
  </div>`
}

export async function overview(page) {
  const { me, requests, reminder, introductions, staff } = app.state
  const { recognition, calendar: { events } } = page ?? {
    recognition: await api('records'), calendar: await api('calendar'),
  }
  const offers = groupEvents(recognition.records.filter((r) => r.state === 'offered'))
  const confirmed = recognition.records.filter((r) => r.state === 'issued')
  const issued = groupEvents(confirmed)
  const now = Date.now()
  const next = events
    .filter(
      (e) => (e.assigned || e.booking === 'registered') && e.state === 'open' && Date.parse(e.ends) > now,
    )
    .sort((a, b) => Date.parse(a.starts) - Date.parse(b.starts))[0]
  const live = next && Date.parse(next.starts) <= now
  const waiting = events
    .filter((e) => e.booking === 'waitlist' && e.state === 'open' && Date.parse(e.starts) > now)
    .reverse()
  const assigned = events.filter((e) => e.assigned && e.state !== 'cancelled')
  const service = confirmed.filter((r) => !participation(r.role))
  const due = reminder?.due || 0
  const applications = requests.filter(
    (r) =>
      r.kind !== interestKind &&
      (!r.resolved_at || (r.decision === 'approved' && !r.linked_session)) &&
      (r.kind === ideaKind || callFor(r) || r.kind === 'organizer application'),
  )
  const reminderView = profileReminder()
  const fresh =
    !!reminderView && !issued.length && !offers.length && !next && !waiting.length && !applications.length
  const review = offers[0]
  const latest = issued[0]
  return html`<section class="workspace-title workspace-identity">
      ${me.photo && html`<img alt="" width="62" height="62" src=${me.photo} />`}
      <div>
        <h1>${me.name}</h1>
        <p>
          ${[me.institution, app.state.since && 'Member since ' + new Date(app.state.since).getUTCFullYear()].filter(Boolean).join(' · ')}
        </p>
      </div>
      <div class="actions">
        ${!reminderView && html`<a href="#profile">Edit profile</a>`}
        ${me.visibility === 'public' && html`<a href=${'/people/#person/' + me.id}>Public view ↗</a>`}
      </div>
    </section>
    <div class="workspace-grid">
      <div>
        ${live && section('In progress', session(next))} ${reminderView}
        ${
          review &&
          section(
            'For your review',
            html` ${line(
              review[0].title,
              date(review[0].starts) + ' · ' + review.map((r) => roles[r.role]).join(' · '),
              html`<a class="primary" href=${'#records/' + review[0].id}>Review</a>`,
            )}
            ${offers.length > 1 && jump('#records', 'Review all ' + offers.length + ' events')}`,
          )
        }
        ${
          introductions > 0 &&
          section(
            'Introductions',
            jump(
              '#board/introductions',
              introductions === 1 ? 'Review one introduction' : 'Review ' + introductions + ' introductions',
            ),
          )
        }
        ${!live && next && section('Next session', session(next))}
        ${
          waiting.length > 0 &&
          section(
            'On the waitlist',
            html` ${waiting
              .slice(0, 2)
              .map((e) =>
                line(
                  e.title,
                  fullDate(e.starts, { day: 'numeric', month: 'long' }) +
                    ' · Position ' +
                    e.position +
                    ' · No place yet',
                  html`<a href=${'#activities/' + e.id}>View booking →</a>`,
                ),
              )}
            ${waiting.length > 2 && jump('#calendar', 'All waitlisted sessions')}`,
          )
        }
        ${
          !next &&
          !waiting.length &&
          section(
            fresh ? 'Get started' : 'Upcoming sessions',
            html`<p>You have no confirmed sessions coming up.</p>
              <div class="actions">
                <a href="#activities">Browse sessions →</a><a href="/activities/">Explore open calls →</a>
              </div>`,
          )
        }
        ${awaitingReview(recognition)}
        ${
          applications.length > 0 &&
          section(
            'Applications',
            html`${applications
              .slice(0, 2)
              .map((r) =>
                line(
                  callFor(r)?.name ||
                    r.idea_title ||
                    events.find((e) => e.id === r.target)?.title ||
                    'Organizer application',
                  (r.kind === ideaKind ? 'Proposal' : 'Organizer application') + ' · ' + progress(r),
                  html`<a href="#activities/applications">Status →</a>`,
                ),
              )}
            ${applications.length > 2 && jump('#activities/applications', 'All applications')}`,
          )
        }
        ${
          latest &&
          section(
            latest.length > 1 ? 'Latest certificates' : 'Latest certificate',
            html`<article class="brief">
                <a
                  class="stamp"
                  href=${latest.length > 1 ? '#records' : '#certificate/' + latest[0].id}
                  aria-label=${'View certificates for ' + latest[0].title}
                  >${badge(latest)}</a
                >
                <div>
                  <small>${date(latest[0].starts)}</small>
                  <h3>${latest[0].title}</h3>
                  ${latest.map(
                    (r) =>
                      html`<div class="brief-role">
                        <a href=${'#certificate/' + r.id}>${roles[r.role]} →</a> <small>${status(r)}</small>
                      </div>`,
                  )}
                </div>
              </article>
              <div class="actions">
                <a href="#records">All certificates (${confirmed.length}) →</a>
                <a href="#statement"
                  >${service.length ? 'Academic service record' : 'Participation record'} →</a
                >
              </div>`,
          )
        }
        ${
          !review &&
          !latest &&
          !recognition.pending?.length &&
          section('Attended a TMM event?', jump('#records', 'Find an attendance certificate'))
        }
      </div>
      <aside>
        ${
          assigned.length > 0 &&
          app.state.managementLogin &&
          section(
            'Organizing',
            html` ${
              next?.assigned &&
              html`<p>${next.title}<br /><small>${next.seats} of ${next.capacity} places taken</small></p>
                <div class="actions">
                  <a href=${'#manage/' + next.id + '/roster'}>Registrations</a
                  ><a href=${'#manage/' + next.id + '/messages'}>Messages</a>
                </div>`
            }
            ${jump('#activities/hosting', 'Sessions you organize')}`,
          )
        }
        ${
          staff &&
          section(
            'Coordination',
            html` ${app.state.inboxCount > 0 && jump('#queue', 'Requests to review (' + app.state.inboxCount + ')')}
              ${app.state.membershipCount > 0 && jump('#membership', 'Membership applications (' + app.state.membershipCount + ')')}
              ${due > 0 && html`<a class="attention" href="#reminders">${due === 1 ? 'One follow-up due' : due + ' follow-ups due'} →</a>`}
              ${jump('#network', 'Network overview')} ${jump('#planning', 'Manage sessions')}
              <div class="actions">
                <a href="#reminders">Team reminders</a><a href="#finance">Finances</a>
              </div>`,
          )
        }
        ${section(
          'Get involved',
          html` ${(next || waiting.length > 0) && jump('/activities/', 'Explore open calls')}
          ${jump('#activities/propose', 'Propose an activity')} ${jump('#directory', 'Find people')}
          ${jump('#board', 'Community board')} ${jump('/community/', 'How TMM works')}`,
        )}
      </aside>
    </div>`
}
