import {
  html,
  app,
  api,
  act,
  form,
  fold,
  select,
  area,
  text,
  email,
  agree,
  heading,
  change,
  date,
} from './ui.js'
import { peopleList, approveOrganizer } from './events.js'
import { callFor, ideaKind } from '../../members/open-call.mjs'
import { reviewCalls, reviewIdeas } from './open-call.js'
import { reviewProfiles } from './profile-claims.js'

const categories = {
  collaboration: 'Research collaboration',
  methods: 'Methods question',
  discussion: 'Paper discussion',
  'co-organizer': 'Co-organizer wanted',
}
export async function board(selected) {
  const { posts, introductions, blocked } = await api('board')
  const { me, staff } = app.state
  return html`${heading('Community board', html`Find a collaborator, ask about a method, discuss a paper or look for a co-organizer.
    <a href="/community/#board">How introductions work →</a>`)}
    <p>Members can read calls after review. Calls expire 30 days after submission.
      Check <strong>Introductions</strong> for replies. Both people must agree to exchange email addresses.</p>
    ${fold(
      'Share a call',
      form(
        'Send for review',
        html`
      ${select('kind', 'Looking for', categories)}
      ${text('title', 'Title', '', { max: 160 })}
      ${area('details', 'Question, work and expected outcomes', '', 1400)}
      ${text('commitment', 'Expected time and how contributions will be credited', '', { max: 240 })}
      ${agree('Show my name with this post to members. I have permission to share this material and have left out sensitive information.')}
    `,
        (d) => change('post', d),
      ),
      selected === 'post',
    )}
    ${fold(
      'Introductions (' + introductions.length + ')',
      html`
      ${introductions.map((i) => {
        const mine = i.sender === me.id
        const person = mine ? i.person : i.sender
        return html`<article class="row"><h3>${i.title}</h3>
          <p>${mine ? 'To ' + i.author : 'From ' + i.sender_name} · ${i.state}</p><p>${i.message}</p>
          ${i.state === 'accepted' && html`<p>Contact · ${mine ? i.reply : i.address}</p>`}
          ${
            i.state === 'pending' &&
            (mine
              ? act('Withdraw request', 'reply', { item: i.id, decision: 'withdrawn' })
              : html`
            ${form('Accept and exchange addresses', email('address', 'Email to share'), (d) => change('reply', { ...d, item: i.id, decision: 'accepted' }))}
            ${act('Decline', 'reply', { item: i.id, decision: 'declined' })}`)
          }
          ${act('Block', 'block', { person, block: true }, 'link', 'Block future contact and remove shared addresses here?')}
        </article>`
      })}
      ${blocked.map((p) => html`<p>${p.name} · ${act('Unblock', 'block', { person: p.id, block: false }, 'link')}</p>`)}`,
    )}
    ${posts.length === 0 && html`<p class="aside">There are no open calls. Share a question, a project or a plan for a reading group.</p>`}
    ${posts.map((p) => {
      const mine = p.person === me.id
      const expired = new Date(p.expires) <= new Date()
      return html`<article class="row">
        <p class="eyebrow">${categories[p.kind]} · ${expired ? 'expired' : p.state}</p>
        <h2>${p.title}</h2><p>${p.name} · Until ${date(p.expires)}</p>
        <p class="prose-text">${p.details}</p><p>${p.commitment}</p>
        <div class="actions">
          ${staff && !mine && p.state === 'pending' && !expired && act('Approve', 'moderate', { post: p.id, decision: 'open' }, 'primary')}
          ${(staff || mine) && p.state !== 'closed' && act('Close call', 'moderate', { post: p.id, decision: 'closed' })}
          ${mine && (expired || p.state === 'closed') && act('Renew for review', 'moderate', { post: p.id, decision: 'renew' })}
        </div>
        ${
          !mine &&
          p.state === 'open' &&
          !expired &&
          html`
          ${fold(
            'Request an introduction',
            form(
              'Request introduction',
              html`
            ${area('message', 'How can you help? Keep contact details out of the message.', '', 600)}
            ${email('address', 'Contact email to exchange')}
            ${agree('Show my name and message to the author and share my contact address only if accepted.')}
          `,
              (d) => change('introduction', { ...d, post: p.id }),
            ),
          )}
          ${fold(
            'Report or block',
            html`${form('Report privately', area('detail', 'Reason', '', 600), (d) => change('report', { ...d, post: p.id }))}
            ${act('Block author', 'block', { person: p.person, block: true })}`,
          )}`
        }
      </article>`
    })}`
}
export async function queue() {
  const queue = await api('queue')
  const { requests: all, people, log } = queue
  const requests = all.filter((r) => !callFor(r) && r.kind !== ideaKind)
  return html`${heading('Coordination', 'Review requests and manage access to TMM.', 'Restricted')}
    ${reviewProfiles(queue)}
    ${fold(
      'Invite someone to connect a record',
      form(
        'Send invitation',
        html`
      ${select('person', 'Existing record', peopleList(people.filter((p) => !p.linked && p.status !== 'suspended' && (app.state.owner || p.status !== 'member'))))}
      ${email('email', 'Verified recipient address')}
      ${agree('I verified this address against the original application or trusted correspondence.')}
    `,
        ({ person, email, agree }) => change('invite', { person, email, verified: agree }),
      ),
    )}
    ${fold(
      'Add a guest contributor',
      form(
        'Create private record',
        html`
      ${text('name', 'Name', '', { max: 120 })}${text('institution', 'Institution', '', { optional: true })}`,
        (d) => change('guest', d),
      ),
    )}
    ${fold(
      'Suspend or restore eligibility',
      html`
      ${form(
        'Suspend membership',
        select(
          'person',
          'Member',
          peopleList(people.filter((p) => p.status === 'member' && p.id !== app.state.me.id)),
        ),
        (d) =>
          confirm('End membership, roles and registrations, hide records and sign out this person?') &&
          change('suspend', d),
        'danger',
      )}
      ${form('Allow rejoining', select('person', 'Suspended person', peopleList(people.filter((p) => p.status === 'suspended'))), (d) => change('reinstate', d))}
    `,
    )}
    ${reviewIdeas(all)}
    ${reviewCalls(all)}
    <h2>Requests awaiting review</h2>
    <p>Use the original correspondence to verify sensitive changes. Closing a request records the decision only. Complete the requested work and notify the requester first.</p>
    ${!requests.length && html`<p>No open requests.</p>`}
    ${requests.map(
      (r) => html`<article class="row">
      <h3>${r.kind} · ${date(r.created_at)}</h3>
      ${r.event_title && html`<h4><a href=${'#manage/' + r.target}>${r.event_title}</a></h4><p>${r.applicant} · ${r.institution}</p>`}
      <p>${r.email || 'Closed account'} ${r.event_title ? '' : r.activity ? html`<a href=${'#manage/' + r.activity + '/' + r.target}>Review this ${r.role} record →</a>` : r.target}</p><p>${r.detail}</p>
      ${r.kind === 'attendance review' && r.email && fold('Check inaugural attendance',
        form('Approve attendance privately', html`
          <p>Use the 15 October 2026 Teams attendance report. Resolve name conflicts and shared links before approving. Registration alone does not count.</p>
          ${text('name', 'Verified certificate name', '', {max:120})}
          ${agree('I verified this person’s identity and attendance during the programme. This account may receive the certificate.')}
        `, ({name, agree})=>change('attendanceReview',{ticket:r.id, name, verified:agree})))}
      ${
        r.kind === 'possible duplicate' &&
        r.email &&
        fold(
          'Confirm a different person with the same name',
          form(
            'Create separate membership',
            html`
        ${text('name', 'Verified name', '', { max: 120 })}
        ${text('institution', 'Institution', '', { optional: true })}
        ${agree('I verified the applicant is a different person. Leave all existing records untouched.')}
      `,
            (d) =>
              change('separateProfile', {
                ticket: r.id,
                name: d.name,
                institution: d.institution,
                verified: true,
              }),
          ),
        )
      }
      ${r.event_title && (r.eligible ? fold('Approve as organizer', approveOrganizer(r)) : html`<p>Approval requires a current member with an authenticator and an upcoming, open activity.</p>`)}
      ${act('Mark reviewed', 'resolve', { ticket: r.id }, 'line', 'Confirm review is complete?')}
    </article>`,
    )}
    ${fold('Recent changes', html`${log.map((r) => html`<p class="row">${date(r.at)} · ${r.action}<br/>${r.actor} → ${r.target}</p>`)}`)}
  `
}
