import { activities, callFor, interestKind, roles, teams, volunteerKind } from '../../members/open-call.mjs'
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

export function myResponses() {
  const requests = app.state.requests.filter(pending)
  return html`<section class="panel">
    <h2>Activities seeking organizers</h2>
    <p>
      <a href="/activities/">Explore five activities →</a> Volunteer to lead or co-lead, or ask for a
      registration notice.
    </p>
    ${requests.map(
      (r) =>
        html`<div class="row">
          <a href=${'#' + route(callFor(r), r.kind)}>${callFor(r).name}</a>
          · ${r.kind === interestKind ? 'Notice requested' : 'Application pending'} · ${withdraw(r)}
        </div>`,
    )}
  </section>`
}

function responsePage(slug, kind) {
  const activity = activities.find((a) => a.slug === slug)
  if (!activity) return html`<a href="/activities/">Choose an activity →</a>`
  const volunteer = kind === volunteerKind
  const current = app.state.requests.find((r) => r.kind === kind && r.target === activity.id && pending(r))
  if (volunteer && !current && activity.stage !== 'recruiting') {
    return html`${heading(activity.name, 'The organizing team is preparing its first session.')}
      <a href=${'#interest/' + slug}>Request a registration notice →</a>`
  }
  const send = ({ agree, ...fields }) =>
    change('respondToCall', {
      opportunity: slug,
      agree,
      response: { type: volunteer ? 'volunteer' : 'interest', ...fields },
    })
  return html`<section class="narrow">
    <a href=${'/activities/#' + slug}>← Activity details</a>
    ${heading(activity.name, '', volunteer ? 'Volunteer to lead or co-lead' : 'Registration notice')}
    ${
      current
        ? html`<h2>${volunteer ? 'Application received' : 'Notice requested'}</h2>
            <p>
              ${volunteer ? 'The coordinating team will follow up privately about your proposal. Roles are agreed separately.' : 'You asked to hear when registration opens. You can decide then whether to attend.'}
            </p>
            <div class="actions">${withdraw(current)}<a href="#activities">My activities →</a></div>`
        : volunteer
          ? html`<p>
                Share a few sentences about your first session or round. You can decide on dates and frequency
                with your team later.
              </p>
              ${fold(
                'What could each role do?',
                html`<p><b>Lead</b> · ${activity.lead}</p>
                  <p><b>Co-lead</b> · ${activity.co}</p>`,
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
                Ask for one email when registration opens. This does not reserve a place, commit you to
                organizing or subscribe you to the mailing list.
              </p>
              ${form(
                'Request a notice',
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
          ${volunteer ? 'Interested in attending? Request a notice' : 'Prefer to organize? Volunteer as Lead or Co-lead'}
          →
        </a>
      </p>`
    }
  </section>`
}

export const organize = (slug) => responsePage(slug, volunteerKind)
export const interest = (slug) => responsePage(slug, interestKind)

export function reviewCalls(requests) {
  const responses = requests.filter(callFor)
  if (!responses.length) return false
  return html`<h2>Activity responses</h2>
    <p>
      Follow up privately before closing applications. Confirm permission with both people before an
      introduction. Closing an application grants no event access.
    </p>
    ${activities.map((activity) => {
      const rows = responses.filter((r) => r.target === activity.id)
      if (!rows.length) return null
      const volunteers = rows.filter((r) => r.kind === volunteerKind)
      const notices = rows.filter((r) => r.kind === interestKind)
      return fold(
        activity.name + ' · Applications ' + volunteers.length + ' · Notices ' + notices.length,
        html`
          ${volunteers.map(
            (r) =>
              html`<article class="row">
                <h3>${r.applicant}</h3>
                <p>${[r.institution, r.email, date(r.created_at)].filter(Boolean).join(' · ')}</p>
                <p class="prose-text">${r.detail}</p>
                ${act('Close application', 'resolve', { ticket: r.id }, 'line', 'Have you followed up with the applicant?')}
              </article>`,
          )}
          ${
            notices.length > 0 &&
            fold(
              'Private notice list',
              html`
                <p>
                  Refresh before contacting members. Send individual notices only when registration opens.
                  This list is separate from the mailing list.
                </p>
                ${notices.map(
                  (r) =>
                    html`<p class="row">
                      ${r.applicant} · ${r.email} ·
                      ${act('Mark notified', 'resolve', { ticket: r.id }, 'link', 'Confirm you already sent this notice. This action sends no email.')}
                    </p>`,
                )}
              `,
            )
          }
        `,
      )
    })}`
}
