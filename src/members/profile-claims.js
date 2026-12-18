import { ref } from 'lit-html/directives/ref.js'
import {
  act,
  agree,
  app,
  area,
  btn,
  change,
  date,
  fold,
  form,
  go,
  heading,
  html,
  render,
  select,
} from './ui.js'
import { audiences as audience, audienceSelect } from './profile.js'
import roles from '../../members/roles.json'

const normalize = (s) =>
  s
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/[\p{P}\s]+/gu, ' ')
    .trim()
const publicPage = (id) =>
  html`<a href=${'/people/#person/' + id} target="_blank" rel="noopener">View profile ↗</a>`
const noSecrets = html`<small>Keep passwords, verification codes and identity documents out of this conversation.</small>`

export function findProfile(people) {
  let results
  const filter = (event) => {
    const value = normalize(event.target.value)
    const words = value.split(' ')
    const matches = value
      ? people.filter((p) => {
          const label = normalize(p.name + ' ' + p.institution)
          return words.every((word) => label.includes(word))
        })
      : []
    render(
      !value
        ? null
        : !matches.length
          ? html`<p>No public matches. Try your last name or <a href="#settings">request help in Settings</a>.</p>`
          : html`<small>${matches.length > 6 ? 'Showing the first 6 matches. Add an institution to narrow your search.' : 'Select your name to check the profile.'}</small>
        ${matches.slice(0, 6).map(
          (p) => html`<div class="claim-result">
          <a href=${'#claim/' + p.id}><strong>${p.name}</strong><span>${p.institution}</span></a>
          ${publicPage(p.id)}
        </div>`,
        )}`,
      results,
    )
  }
  return html`<section class="panel">
    <h2>Already in People?</h2>
    <p>Find your existing profile, even if your email has changed. Your contributions stay with it.</p>
    <label>Search by name or institution
      <input type="search" autocomplete="off" placeholder="Enter your name" @input=${filter} />
    </label>
    <div aria-live="polite" ${ref((el) => {
      results = el
    })}></div>
    <p>Can’t find your profile? <a href="#settings">Ask for help</a> before joining again.</p>
  </section>`
}

export function confirmProfile(person, rules) {
  return html`<section>
    <a href="#claim/search">← Search again</a>
    ${heading('Is this your profile?', 'Check the name and affiliation before submitting your request.')}
    <div class="panel">
      <h2>${person.name}</h2><p>${person.institution}</p>${publicPage(person.id)}
      <p>The network owner will review your request. We’ll email <strong>${app.state.email}</strong> when there’s a decision or a question for you. You can also check My TMM at any time.</p>
      ${form(
        'Request to link this profile',
        html`
        ${audienceSelect('public')}
        <p>This choice takes effect after approval. Certificate sharing stays separate.</p>
        ${agree(html`This is my profile. ${rules}`)}
      `,
        (data) => change('requestProfile', { ...data, person: person.id, stamp: person.stamp }, 'claim'),
      )}
      <p>Already connected it to another account? <a href="#settings">Request access recovery</a>.</p>
    </div>
  </section>`
}

export function pendingProfile(p) {
  const request = { ticket: p.ticket, revision: p.revision }
  const outdated = p.status === 'outdated'
  const needsReply = p.status === 'clarification'
  return html`<section>
    ${heading(
      outdated
        ? 'Please check your request'
        : needsReply
          ? 'The network owner has a question'
          : 'Profile claim pending',
      outdated
        ? 'Your account or the profile changed. Withdraw this request and check the details before trying again.'
        : needsReply
          ? 'Read the question and reply here. Your conversation stays in My TMM.'
          : 'We’ll email you when there’s an update. You can also return to My TMM to check your request.',
    )}
    ${
      !outdated &&
      html`<div class="panel">
      <h2>${p.name}</h2><p>${p.institution}</p>
      <p>Sign-in email · ${app.state.email}<br>Profile after approval · ${audience[p.visibility]}</p>
      ${p.question && html`<h3>Question</h3><p class="prose-text">${p.question}</p>`}
      ${
        needsReply &&
        form('Send reply', html`${area('message', 'Your reply', '', 600)}${noSecrets}`, ({ message }) =>
          change('respondProfile', { ...request, response: { type: 'reply', message } }, 'claim'),
        )
      }
      ${p.answer && html`<h3>Your reply</h3><p class="prose-text">${p.answer}</p>`}
      ${!needsReply && html`<p>Once approved, you can edit your profile and review your records in Certificates.</p>`}
    </div>`
    }
    <div class="actions">
      ${btn('Check status', () => go('claim'))}
      ${act('Withdraw request', 'respondProfile', { ...request, response: { type: 'withdraw' } }, 'link', 'Withdraw this profile claim? Your account will stay open.')}
    </div>
  </section>`
}

export function reviewProfiles({ claims, matches, ownerReady }) {
  if (!claims) return null
  return html`<section class="claim-review">
    <h2>Profile claims (${claims.length})</h2>
    ${!claims.length && html`<p>No profile claims awaiting review.</p>`}
    ${
      claims.length > 0 &&
      html`<p>Confirm the new sign-in email with the person through a channel you already trust.
      TMM emails the applicant when you approve, decline or ask a question. The conversation stays in My TMM. Approval links the profile and its records without granting staff access.</p>
      ${!ownerReady && html`<p><strong>Sign out and sign in again with your authenticator to review claims.</strong></p>`}`
    }
    ${claims.map((p) => {
      const request = { ticket: p.ticket, revision: p.revision }
      const review = (decision) => change('reviewProfile', { ...request, decision })
      const waiting = p.status === 'clarification'
      return html`<article class="row">
        <small>${date(p.created_at)} · ${!p.valid ? 'Details changed' : waiting ? 'Waiting for reply' : p.answer ? 'Reply received' : 'Awaiting review'}</small>
        <h3>${p.name}</h3>
        <p>${p.institution} ${publicPage(p.person)}</p>
        ${
          p.valid
            ? html`
          <p>Verified sign-in email · <strong>${p.email}</strong><br>
          Profile after approval · ${audience[p.visibility]}</p>
          ${p.roles.length > 0 && html`<p>Existing roles · ${p.roles.map((k) => roles[k]).join(' · ')}</p>`}
          ${p.question && html`<p class="prose-text"><b>Your question</b> · ${p.question}</p>`}
          ${p.answer && html`<p class="prose-text"><b>Applicant’s reply</b> · ${p.answer}</p>`}
          ${
            !waiting &&
            ownerReady &&
            html`
            ${form(
              'Approve claim',
              agree('I independently verified this person and their sign-in email.'),
              () =>
                confirm(
                  'Connect ' +
                    p.name +
                    ' to ' +
                    p.email +
                    '? This will disable previous invitations and automatic matching for this profile.',
                ) && review({ type: 'approve', verified: true }),
            )}
            ${fold(
              'Request clarification',
              form(
                'Send question',
                html`${area('message', 'Question for the applicant', '', 400)}${noSecrets}`,
                ({ message }) => review({ type: 'clarify', message }),
                'line',
              ),
            )}`
          }
        `
          : html`<p>This application is no longer valid. Decline it so the applicant can start again. We won’t email an outdated request.</p>`
        }
        ${ownerReady && act('Decline claim', 'reviewProfile', { ...request, decision: { type: 'decline' } }, 'link', 'Decline the request for ' + p.name + '? The profile will stay unchanged.')}
      </article>`
    })}
    ${
      matches.length > 0 &&
      fold(
        'Retire a former event email',
        html`
      <p>Only use this if you have confirmed the old address no longer belongs to the member. This disables automatic matching and outstanding invitations. The member can still request a profile claim.</p>
      ${
        ownerReady
          ? form(
              'Disable automatic match',
              html`
        ${select('person', 'Existing profile', Object.fromEntries([['', 'Choose a profile'], ...matches.map((p) => [p.id, p.name + ' · ' + p.institution])]))}
        ${agree('I confirmed the former email is no longer in use by this person.')}
      `,
              ({ person }) => {
                const entry = matches.find((p) => p.id === person)
                return (
                  confirm(
                    'Disable automatic matching and cancel outstanding invitations for ' + entry.name + '?',
                  ) && change('retireProfileMatch', { person, match: entry.match, verified: true })
                )
              },
              'danger',
            )
          : html`<p>Sign out and sign in again with your authenticator first.</p>`
      }
    `,
      )
    }
  </section>`
}
