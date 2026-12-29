import { html, api, act, form, area, heading, change, fold, date } from './ui.js'

function review(a) {
  const ref = { ticket: a.ticket, revision: a.revision }
  return html`<section class="panel" style="overflow-wrap:anywhere">
    <p class="eyebrow">
      ${date(a.created_at)} ·
      ${a.status === 'clarification' ? 'Waiting for a reply' : a.status === 'replied' ? 'Reply received' : 'New application'}
    </p>
    <h2>${a.name}</h2>
    <p>${a.group} · ${a.institution}</p>
    <p>${a.interests}</p>
    <p>Verified email · ${a.email}</p>
    ${a.website && html`<p>Website · ${a.website}</p>`} ${a.orcid && html`<p>ORCID · ${a.orcid}</p>`}
    ${a.question && html`<p><strong>Question</strong> · ${a.question}</p>`}
    ${a.answer && html`<p><strong>Reply</strong> · ${a.answer}</p>`}
    ${a.duplicate && html`<p class="aside">A profile has the same name. Check People and confirm they are different people before approving.</p>`}
    ${act(
      a.duplicate ? 'Approve as a separate person' : 'Approve membership',
      'reviewMembership',
      { ...ref, decision: 'approved', ...(a.duplicate ? { distinct: true } : {}) },
      'primary',
      'Publish the profile for ' + a.name + ' in People and email the applicant?',
    )}
    ${act('Decline', 'reviewMembership', { ...ref, decision: 'declined' }, 'line', 'Decline the application from ' + a.name + ' and email the applicant?')}
    ${
      a.status !== 'clarification' &&
      fold(
        'Ask for more information',
        form(
          'Send question',
          html`${area('question', 'Question for the applicant', '', 600)}
            <p>
              Ask only for relevant details. The applicant will receive an email directing them to My TMM.
            </p>`,
          (d) => change('reviewMembership', { ...ref, ...d, decision: 'clarification' }),
        ),
      )
    }
  </section>`
}
export async function membership(page) {
  const { applications } = page ?? await api('membershipQueue')
  return html`${heading('Membership applications', 'One coordinator can decide. Check the affiliation and research interests, and look for an existing profile before approving.', 'Coordination')}
  ${applications.length ? applications.map(review) : html`<p>No open applications.</p>`}`
}
