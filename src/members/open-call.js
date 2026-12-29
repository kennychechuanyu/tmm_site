import {
  activities,
  callFor,
  ideaKind,
  interestKind,
  involvement,
  roles,
  teams,
  volunteerKind,
} from '../../members/open-call.mjs'
import { act, agree, app, area, change, date, fold, form, heading, html, select, text } from './ui.js'

const route = (activity, kind) => (kind === volunteerKind ? 'organize/' : 'interest/') + activity.slug
const pending = (r) => !r.resolved_at && callFor(r)
const withdraw = (r) =>
  act(
    r.kind === volunteerKind ? 'Withdraw application' : 'Cancel notice',
    'withdrawCall',
    { ticket: r.id },
    'link',
    r.kind === volunteerKind
      ? 'Withdraw your application for this activity?'
      : 'Cancel this registration notice?',
  )

export function proposeActivity() {
  return html`<section>
    <a href="/activities/">← TMM activities</a>
    ${heading('Propose an activity', 'A few sentences are enough. You can suggest an idea before you have a team or a date.')}
    ${form(
      'Send proposal',
      html`
      ${text('title', 'Working title', '', { max: 120, hint: 'For example, a workshop on model recovery' })}
      ${area('description', 'What would members do together, and what question would they explore?', '', 1200)}
      ${select('role', 'How would you like to be involved?', { '': 'Choose an option', ...involvement })}
      <p>The coordinating team will review your idea and follow up before sharing it or recruiting organizers.</p>
      ${agree('TMM coordinators may review my name, affiliation and proposal and contact me at my sign-in email about this idea.')}
    `,
      (d) => change('suggestActivity', d, 'activities/applications'),
    )}
    <p>Already have a date and capacity? <a href="#activities/schedule">Submit a session for review →</a></p>
  </section>`
}

export function progress(r) {
  if (r.decision === 'approved') return r.linked_session ? 'Preparing' : 'Approved for planning'
  if (r.decision === 'declined') return 'Declined'
  if (r.awaiting_reply) return 'Waiting for a reply'
  return r.under_review ? 'Under review' : 'Submitted'
}

export function sessionProgress(a) {
  if (a.state === 'cancelled') return 'Cancelled'
  if (a.recognized) return 'Recognition issued'
  if (a.state === 'proposed') return 'Preparing · session under review'
  if (a.state === 'closed' || Date.parse(a.ends) <= Date.now()) return 'Completed'
  if (Date.parse(a.starts) <= Date.now()) return 'In progress'
  if (a.registration_paused) return 'Registration paused'
  return a.seats >= a.capacity ? 'Waitlist open' : 'Registration open'
}

export function myResponses(events) {
  const decisions = app.state.requests.filter((r) => r.decision && (r.kind === ideaKind || callFor(r)))
  const requests = app.state.requests.filter(pending)
  const ideas = app.state.requests.filter((r) => r.kind === ideaKind && !r.resolved_at)
  const volunteers = app.state.requests.filter((r) => r.kind === 'organizer application' && !r.resolved_at)
  return html`<section class="application-status">
    <div class="actions">
      <a href="/activities/">View calls for organizers</a>
      <a href="#activities/propose">Propose an activity or research project</a>
      <a href="#activities/schedule">Submit a scheduled session</a>
    </div>
    ${!decisions.length && !ideas.length && !requests.length && !volunteers.length && html`<p>You have no open requests or decisions yet.</p>`}
    ${volunteers.map((r) => {
      const session = events.find((e) => e.id === r.target)
      return html`<div class="row">
        ${session ? html`<a href=${'#activities/' + session.id}>${session.title}</a>` : 'Session'}
        · Organizer application · ${progress(r)}
        · ${act('Withdraw application', 'withdrawApplication', { ticket:r.id }, 'link', 'Withdraw your application?')}
      </div>`
    })}
    ${
      decisions.length > 0 &&
      html`<h2>Decisions</h2>
      ${decisions.map(
        (r) => html`<div class="row"><strong>${r.idea_title || callFor(r)?.name}</strong>
      · ${r.kind === ideaKind ? 'Proposal' : 'Organizer application'} · ${r.decision === 'approved' ? 'Approved for planning' : 'Declined'} · ${date(r.resolved_at)}
      ${
        r.decision === 'approved' &&
        html`
        ${!r.linked_session && html`<p>Agree on a date with your team, then submit the session once. A coordinator reviews it before registration opens. Organizer access is assigned separately.</p>`}
        ${r.linked_session && !r.session_ids.length && html`<p>${r.cancelled_session ? 'Session cancelled' : 'Preparing · session details will appear after approval.'}</p>`}
        ${events
          .filter((a) => r.session_ids.includes(a.id))
          .map(
            (a) => html`<p><a href=${'#activities/' + a.id}>${a.title}</a> · ${sessionProgress(a)}
          ${a.recognized && html`<a href="#records">Certificates →</a>`}</p>`,
          )}
        <a href=${'#activities/schedule/' + r.id}>${r.linked_session ? 'Submit another session' : 'Submit a session'} →</a>`
      }</div>`,
      )}`
    }
    ${ideas.map(
      (r) => html`<div class="row">
      <strong>${r.idea_title}</strong> · Proposal pending · ${progress(r)} ·
      ${act('Withdraw proposal', 'withdrawCall', { ticket: r.id }, 'link', 'Withdraw this activity proposal?')}
    </div>`,
    )}
    ${requests.map(
      (r) =>
        html`<div class="row">
          <a href=${'#' + route(callFor(r), r.kind)}>${callFor(r).name}</a>
          · ${r.kind === interestKind ? 'Notice requested · Register separately when booking opens' : 'Application pending · ' + progress(r)} · ${withdraw(r)}
        </div>`,
    )}
  </section>`
}

function responsePage(slug, kind) {
  const activity = activities.find((a) => a.slug === slug)
  if (!activity) return html`<a href="/activities/">Choose an activity →</a>`
  const volunteer = kind === volunteerKind
  const current = app.state.requests.find((r) => r.kind === kind && r.target === activity.id && pending(r))
  const approved = volunteer && app.state.requests.find(r=>r.kind===kind && r.target===activity.id && r.decision==='approved')
  if (approved && !current) return html`<section>
    ${heading(activity.name,'Your organizer application has been approved for planning. Event access is assigned separately.')}
    <a href="#activities/applications">My activities →</a></section>`
  if (volunteer && !current && activity.stage !== 'recruiting') {
    return html`${heading(activity.name, 'The organizing team is preparing its first session.')}
      <a href=${'#interest/' + slug}>Notify me when registration opens →</a>`
  }
  const send = ({ agree, ...fields }) =>
    change('respondToCall', {
      opportunity: slug,
      agree,
      response: { type: volunteer ? 'volunteer' : 'interest', ...fields },
    })
  return html`<section>
    <a href=${'/activities/#' + slug}>← Activity details</a>
    ${heading(activity.name, '', volunteer ? 'Volunteer to organize' : 'Registration notice')}
    ${
      current
        ? html`<h2>${volunteer ? 'Application received' : 'Notice requested'}</h2>
            <p>
              ${volunteer ? 'The coordinating team will review your application and contact you privately to discuss your role.' : 'You asked to hear when registration opens. You can decide then whether to attend.'}
            </p>
            <div class="actions">${withdraw(current)}<a href="#activities/applications">My activities →</a></div>`
        : volunteer
          ? html`<p>
                Share a few sentences about your first session or round. You can decide on dates and frequency
                with your team later.
              </p>
              ${fold(
                'What could each role do?',
                html`<p><b>${roles.lead}</b> · ${activity.lead}</p>
                  <p><b>${roles.co}</b> · ${activity.co}</p>`,
              )}
              ${form(
                'Submit application',
                html`
                  ${select('role', 'Which role would you like?', { '': 'Choose a role', ...roles })}
                  ${select('team', 'How would you like to organize?', { '': 'Choose an option', ...teams })}
                  ${text('motivation', 'What draws you to this activity?', '', { max: 400 })}
                  ${area('plan', 'What would you like to try first?', '', 600)}
                  ${text('support', 'What help would you like from TMM? (optional)', '', { max: 300, optional: true })}
                  <p>
                    If you have a team, describe how you would divide the work. Please leave other people’s
                    contact details out. We will ask before making any introductions.
                  </p>
                  ${agree('The coordinating team may review my name, affiliation and application and contact me at my sign-in email about this role.')}
                `,
                send,
              )}`
          : html`<p>
                We’ll email you once when registration opens. You’ll still need to register to reserve a place.
                This won’t sign you up as an organizer or add you to the mailing list.
              </p>
              ${form(
                'Notify me when registration opens',
                html`
                  ${agree('The coordinating team may use my name and sign-in email to send me a registration notice for this activity.')}
                `,
                send,
              )}`
    }
    ${
      (volunteer || activity.stage === 'recruiting') &&
      html`<p>
        <a href=${'#' + route(activity, volunteer ? interestKind : volunteerKind)}>
          ${volunteer ? 'Notify me when registration opens' : 'Volunteer to organize'}
          →
        </a>
      </p>`
    }
  </section>`
}

export const organize = (slug) => responsePage(slug, volunteerKind)
export const interest = (slug) => responsePage(slug, interestKind)
