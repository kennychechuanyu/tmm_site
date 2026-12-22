import {
  html,
  app,
  api,
  act,
  btn,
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
import { sessionProgress } from './open-call.js'
import { peopleList, approveOrganizer } from './events.js'
import { activities, callFor, ideaKind, interestKind, volunteerKind } from '../../members/open-call.mjs'
import { roster } from './mailing.js'
import { reviewProfiles } from './profile-claims.js'
import { roles } from './records.js'

const label = {
  [ideaKind]: 'Activity proposal',
  [volunteerKind]: 'Organizer application',
  'organizer application': 'Session organizer',
  post: 'Community post',
  session: 'Proposed session',
  service: 'Service record',
}
const capitalize = (s) => s[0].toUpperCase() + s.slice(1)
const team = () => {
  if (!app.state.staff) throw Error('Only the coordinating team can open this page.')
  return api('queue')
}

function requestActions(r, coordinators) {
  const request = { ticket: r.id, revision: r.revision }
  const assignees = {
    none: 'Unassigned',
    ...Object.fromEntries(coordinators.filter((p) => p.id !== r.person).map((p) => [p.id, p.name])),
  }
  const assignment = assignees[r.assignee] || 'Unassigned'
  const application = [ideaKind, volunteerKind].includes(r.kind)
  return html`
    <p class="eyebrow">${label[r.kind] || capitalize(r.kind)} · ${date(r.created_at)}</p>
    <h2>${r.event_title || callFor(r)?.name || (r.kind === ideaKind ? r.detail.split('\n')[0] : r.applicant || capitalize(r.kind))}</h2>
    <p>${[r.applicant, r.institution, r.email || 'Closed account'].filter(Boolean).join(' · ')}</p>
    ${r.event_title && html`<a href=${'#manage/' + r.target}>Manage session →</a>`}
    ${r.activity && html`<a href=${'#manage/' + r.activity + '/' + r.target}>Review this ${roles[r.role] || r.role} record →</a>`}
    <p class="prose-text">${r.kind === ideaKind ? r.detail.split('\n').slice(1).join('\n') : r.detail}</p>
    ${r.changed_at && html`<small>Follow-up updated ${date(r.changed_at)}</small>`}
    ${r.note && html`<p class="prose-text"><b>Team note</b><br>${r.note}</p>`}
    ${fold(
      assignment + ' · Manage follow-up',
      form(
        'Save follow-up',
        html`
        ${select('assignee', 'Responsible coordinator', assignees, r.assignee || 'none')}
        ${select('status', 'Status', { open: 'To review', waiting: 'Waiting for a reply' }, r.waiting ? 'waiting' : 'open')}
        ${area('note', 'Team note (optional)', r.note, 600, true)}
        <p>Visible only to coordinators. Leave out personal documents and credentials. This sends no email.</p>
      `,
        (d) =>
          change('handoff', {
            ...request,
            assignee: d.assignee === 'none' ? null : d.assignee,
            waiting: d.status === 'waiting',
            note: d.note,
          }),
      ),
    )}
    ${
      application &&
      r.email &&
      html`
      <p>The applicant will see this decision in My activities. No email will be sent. Publishing a session and assigning event access are separate steps.</p>
      <div class="actions">
        ${act('Approve', 'decideRequest', { ...request, decision: 'approved' }, 'primary', 'Approve this ' + (r.kind === ideaKind ? 'proposal' : 'organizer application') + ' for planning?')}
        ${act('Decline', 'decideRequest', { ...request, decision: 'declined' }, 'line', 'Decline this request and show the decision to the applicant?')}
      </div>`
    }
      ${
        r.kind === 'attendance review' &&
        r.email &&
        fold(
          'Check inaugural attendance',
          form(
            'Approve attendance privately',
            html`
          <p>Use the 15 October 2026 Teams attendance report. Resolve name conflicts and shared links before approving. Registration alone does not count.</p>
          ${text('name', 'Verified certificate name', '', { max: 120 })}
          ${agree('I verified this person’s identity and attendance during the event. This account may receive the certificate.')}
        `,
            ({ name, agree }) => change('attendanceReview', { ...request, name, verified: agree }),
          ),
        )
      }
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
                ...request,
                name: d.name,
                institution: d.institution,
                verified: true,
              }),
          ),
        )
      }
      ${r.event_title && (r.eligible ? fold('Approve as organizer', approveOrganizer(r)) : html`<p>Approval requires a current member with a verified account and an upcoming, open activity.</p>`)}

    ${
      (!application || !r.email) &&
      html`<p>Complete any required follow-up before closing. Closing grants no access. ${r.event_title?'The applicant will see a notification in My TMM.':'No message is sent.'}</p>
      ${act('Mark reviewed', 'resolve', request, 'line', 'Close this request without another action?')}`
    }
  `
}

function reviewTask(r) {
  const post = r.type === 'post'
  return html`<p class="eyebrow">${label[r.type]}</p><h2>${r.title}</h2>
    <p>${[r.name, roles[r.role], (post ? 'Expires ' : '') + date(r.stamp)].filter(Boolean).join(' · ')}</p>
    <p class="prose-text">${r.details}</p>${r.commitment && html`<p>${r.commitment}</p>`}
    <div class="actions">${
      post
        ? html`
      ${act('Approve post', 'moderate', { post: r.id, decision: 'open' }, 'primary')}
      ${act('Close post', 'moderate', { post: r.id, decision: 'closed' }, 'line', 'Close this post?')}
    `
        : html`<a class="primary" href=${'#manage/' + r.activity}>Review session →</a>`
    }</div>`
}

function tasks(data, filter) {
  const claims = (data.claims || []).map((r) => ({
    id: r.ticket,
    kind: 'Profile claim',
    assignee: app.state.me.id,
    title: r.name,
    meta: date(r.created_at),
    waiting: r.status === 'clarification',
    body: () => reviewProfiles({ ...data, claims: [r], matches: [] }),
  }))
  const requests = data.requests
    .filter((r) => r.kind !== interestKind)
    .map((r) => ({
      id: r.id,
      kind: label[r.kind] || capitalize(r.kind),
      waiting: r.waiting,
      assignee: r.assignee,
      title:
        r.event_title ||
        callFor(r)?.name ||
        (r.kind === ideaKind ? r.detail.split('\n')[0] : r.applicant || capitalize(r.kind)),
      meta: [r.applicant, date(r.created_at), data.coordinators.find((p) => p.id === r.assignee)?.name]
        .filter(Boolean)
        .join(' · '),
      body: () => requestActions(r, data.coordinators),
    }))
  const reviews = data.reviews.map((r) => ({
    id: r.id,
    kind: label[r.type],
    service: r.type === 'service',
    activity: r.activity,
    title: r.title,
    meta: [r.name, roles[r.role], date(r.stamp)].filter(Boolean).join(' · '),
    body: () => (r.type === 'service' ? serviceBatch(data.reviews, r, filter) : reviewTask(r)),
  }))
  return [...claims, ...requests, ...reviews]
}

function serviceBatch(reviews, selected, filter) {
  const group = reviews.filter((r) => r.type === 'service' && r.activity === selected.activity)
  const offer = async (r) => {
    if (!confirm('Offer ' + roles[r.role] + ' to ' + r.name + ' for ' + r.title + '?')) return
    const next = group.find((item) => item !== r)
    const suffix = filter === 'all' ? '' : '/' + filter
    await change('review', { record: r.id, decision: 'offer' }, 'queue/' + (next?.id || '') + suffix)
  }
  return html`<p class="eyebrow">Service records · ${date(selected.stamp)}</p>
    <h2>${selected.title}</h2><p>Check each role before offering it. Recipients choose whether to accept.</p>
    ${[selected, ...group.filter((r) => r !== selected)].map(
      (r) => html`
      <section class="row"><h3>${r.name} · ${roles[r.role]}</h3>
        ${r.commitment && html`<small>${r.commitment}</small>`}<p>${r.details}</p><div class="actions">
        ${btn('Offer certificate', () => offer(r))}
        <a href=${'#manage/' + r.activity + '/' + r.id}>Review record →</a></div>
      </section>`,
    )}`
}

export async function inbox(id, filter) {
  const data = await team()
  const filters = {
    all: ['All requests', () => true],
    mine: ['Assigned to me', (r) => r.assignee === app.state.me.id],
    free: ['Unassigned', (r) => !r.assignee],
    waiting: ['Waiting for a reply', (r) => r.waiting],
  }
  if (!Object.hasOwn(filters, filter)) filter = 'all'
  const path = (key, row = '') =>
    '#queue' + (row || key !== 'all' ? '/' + row : '') + (key !== 'all' ? '/' + key : '')
  const all = tasks(data, filter)
  const items = all.filter(filters[filter][1])
  const ready = items.filter((r) => !r.waiting)
  const service = ready.filter((r) => r.service)
  const waiting = items.filter((r) => r.waiting)
  const current = items.find((r) => r.id === id) || ready.find((r) => !r.service) || ready[0] || waiting[0]
  const groups = new Map()
  for (const item of service) {
    if (item === current || !groups.has(item.activity)) groups.set(item.activity, item)
  }
  const focused = !!id && current?.id === id
  const reminder = app.state.reminder
  const list = (rows) =>
    rows.map(
      (r) => html`
    <a class="review-entry" id=${'request-' + r.id} href=${path(filter, r.id)}
      @click=${() => {
        app.lastReview = 'request-' + r.id
      }}
      aria-current=${r === current ? 'true' : 'false'}>
      <small>${r.kind}</small><strong>${r.title}</strong>
      <small>${r.service ? service.filter((item) => item.activity === r.activity).length + ' to review' : r.meta}</small>
    </a>`,
    )
  return html`
    ${heading(
      'Review inbox',
      (ready.length === 1 ? '1 request needs' : ready.length + ' requests need') +
        ' review.' +
        (waiting.length ? ' Awaiting replies (' + waiting.length + ').' : ''),
      app.state.owner ? 'Network owner' : 'Coordinating team',
    )}
    <p><a href="#membership">Membership applications (${app.state.membershipCount} to review) →</a></p>
    <nav class="hub-filters" aria-label="Filter requests">
      ${Object.entries(filters).map(([key, [name, test]]) => html`<a href=${path(key)} aria-current=${key === filter ? 'page' : 'false'}>${name} (${all.filter(test).length})</a>`)}
    </nav>
    <div class=${'workspace-grid inbox-grid' + (focused ? ' focused' : '')}>
      <div class="review-list">
        <h2>To review</h2>
        ${ready.length ? list(ready.filter((r) => !r.service)) : html`<p>All caught up.</p>`}
        ${service.length > 0 && fold('Service records (' + service.length + ')', list([...groups.values()]), !!current?.service)}
        ${waiting.length > 0 && fold('Waiting for a reply (' + waiting.length + ')', list(waiting), !!current?.waiting)}
        <section>
          <h2>Follow-up</h2>
          ${
            reminder &&
            html`<a class="workspace-link" href="#reminders">${reminder.title} →</a>
            <small>${date(reminder.followUp)} · ${reminder.due} due</small>`
          }
          ${
            data.deadlines.length > 0 &&
            html`<h3>Deadlines</h3>
            ${data.deadlines.map((d) => html`<p>${d.title}<br><small>${date(d.deadline)}${d.provisional ? ' · Provisional' : ''}</small></p>`)}`
          }
          <div class="actions"><a href="#reminders">Team reminders →</a></div>
        </section>
      </div>
      <aside class="review-pane" tabindex="-1">
        ${focused && html`<a class="back-inbox" href=${path(filter)}>← ${filters[filter][0]}</a>`}
        ${
          current
            ? current.body()
            : html`<h2>Coordination</h2>
          <p>Applications, proposals and review requests will appear here.</p>
          <a class="workspace-link" href="#planning">Activities and open calls →</a>
          <a class="workspace-link" href="#access">People and access →</a>`
        }
      </aside>
    </div>`
}

export async function access() {
  const data = await team()
  const { people, claims } = data
  return html`${heading('People & access', 'Manage membership, contributor records and account connections.', 'Coordination')}
    <p>${people.filter(p=>p.status==='member').length} members · ${people.filter(p=>p.status==='member'&&p.linked).length} connected · ${people.filter(p=>p.status==='guest').length} guests</p>
    <a class="workspace-link" href="#membership">Membership applications (${app.state.membershipCount}) →</a>
    <a class="workspace-link" href="#subscribers">Mailing list →</a>
    <a class="workspace-link" href="#directory">Find a member →</a>
    ${fold('Search and filter records',roster(people,'people'))}
    ${
      claims?.length > 0 &&
      html`<h2>Profile claims</h2>${claims.map(
        (c) => html`
      <a class="workspace-link" href=${'#queue/' + c.ticket}>${c.name} · ${date(c.created_at)} →</a>`,
      )}`
    }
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

    ${data.matches?.length > 0 && reviewProfiles({ ...data, claims: [], matchesOnly: true })}
    <a class="workspace-link" href="#changes">Recent changes →</a>`
}

export async function planning(selected) {
  const data = await team()
  const { events } = await api('calendar')
  const ideas = data.requests.filter((r) => r.kind === ideaKind)
  const plans=data.decisions.filter(r=>r.decision==='approved')
  const stages = [
    ['Proposed sessions', (a) => a.state === 'proposed'],
    ['Scheduled', (a) => a.state === 'open' && Date.parse(a.ends) > Date.now()],
    [
      'Past sessions',
      (a) => a.state === 'closed' || (a.state === 'open' && Date.parse(a.ends) <= Date.now()),
    ],
    ['Cancelled', (a) => a.state === 'cancelled'],
  ]
  return html`${heading('Activities', 'From proposals and open calls to registration, attendance and service.', 'Coordination')}
    <div class="actions"><a href="#activities/schedule">Submit a scheduled session →</a><a href="/activities/">Public activities ↗</a></div>
    ${
      ideas.length > 0 &&
      html`<h2>Proposals</h2>${ideas.map(
        (r) => html`
      <a class="workspace-link" href=${'#queue/' + r.id}>${r.detail.split('\n')[0]} →</a>`,
      )}`
    }
    ${plans.length>0 && html`<h2>Planning teams</h2>
      <p>Link approved plans to one or more sessions. Assign organizer access separately under Manage.</p>
      ${plans.map(r=>{
        const linked=events.filter(a=>r.session_ids.includes(a.id))
        const available=events.filter(a=>!r.session_ids.includes(a.id) && a.state!=='cancelled')
        return fold([r.title,r.name,linked.length?linked.length+(linked.length===1?' session':' sessions'):'Preparing · needs a date'].join(' · '),html`
          ${linked.map(a=>html`<div class="workspace-line"><div><a href=${'#manage/'+a.id}>${a.title} · Manage →</a>
            <small>${date(a.starts)} · ${sessionProgress({...a,recognized:false})}</small></div>
            ${act('Unlink','linkSession',{ticket:r.id,activity:a.id,active:false},'link','Remove this link? The session and access will stay unchanged.')}</div>`)}
          ${available.length>0 && form('Link session',select('activity','Session',{'':'Choose a session',...Object.fromEntries(available.map(a=>[a.id,a.title+' · '+date(a.starts)]))}),({activity})=>change('linkSession',{ticket:r.id,activity,active:true}),'line')}
          ${!linked.length && !available.length && html`<p>Agree on a date with the applicant and submit a session for review.</p>`}`)
      })}`}
    <h2>Open calls</h2>
    <p>Requests for a registration notice do not reserve places. Contact each person privately when registration opens.</p>
    ${activities.map((a) => {
      const rows = data.requests.filter((r) => r.target === a.id)
      const applicants = rows.filter((r) => r.kind === volunteerKind)
      const notices = rows.filter((r) => r.kind === interestKind)
      const approved = data.decisions.filter((r) => r.target === a.id && r.decision === 'approved')
      const summary = [
        a.name,
        applicants.length && applicants.length + ' pending',
        approved.length && approved.length + ' approved',
        notices.length && notices.length + (notices.length === 1 ? ' notice' : ' notices'),
      ]
        .filter(Boolean)
        .join(' · ')
      return fold(
        summary,
        html`
          ${applicants.map((r) => html`<a class="workspace-link" href=${'#queue/' + r.id}>${r.applicant} · Review application →</a>`)}
          ${approved.map((r) => html`<p><a href=${'#person/' + r.person}>${r.name}</a> · ${r.title} · Approved for planning</p>`)}
          ${!rows.length && !approved.length && html`<p>No applications or notice requests yet.</p>`}
          ${
            notices.length > 0 &&
            fold(
              'Private notice list',
              html`<p>Mark each notice only after contacting the member. This sends no email.</p>
            ${notices.map((r) => html`<p>${r.applicant} · ${r.email} · ${act('Mark notified', 'resolve', { ticket: r.id }, 'link', 'Confirm this person has already been notified?')}</p>`)}`,
            )
          }
        `,
        selected === a.slug,
      )
    })}
    ${
      data.decisions.length > 0 &&
      fold(
        'Application decisions',
        html`${data.decisions.map(
          (r) => html`
      <p>${r.title || callFor(r)?.name} · ${r.name} · ${r.decision} · ${date(r.changed_at)}</p>`,
        )}`,
      )
    }
    ${stages.map(([title, filter]) => {
      const rows = events.filter(filter)
      if (!rows.length) return null
      if (title === 'Scheduled') rows.reverse()
      return html`<h2>${title}</h2>${rows.map(
        (a) => html`
        <div class="workspace-line"><div><h3>${a.title}</h3>
        <small>${date(a.starts)} · ${a.seats} registered · ${a.state}</small></div>
        <a href=${'#manage/' + a.id}>Manage →</a></div>`,
      )}`
    })}
  `
}

export async function changes() {
  const { log, people } = await team()
  const names = new Map(people.map((p) => [p.id, p.name]))
  return html`${heading('Recent changes', 'The latest 50 recorded actions.', 'Coordination')}
    ${log.map(
      (r) => html`<div class="workspace-line"><div>
      <strong>${r.action.replaceAll('.', ' ')}</strong> · ${names.get(r.actor) || 'System'}
      <br><small>${new Date(r.at).toLocaleString('en-GB')} ${r.target && html`· ${names.get(r.target) || r.target}`}</small>
    </div></div>`,
    )}`
}
