import { html, date, text, fold, act, app } from './ui.js'
import roles from '../../members/roles.json'

const groups = {
  all: ['All', () => true],
  member: ['Members', (p) => p.status === 'member'],
  guest: ['Guests', (p) => p.status === 'guest'],
  only: ['Mailing list only', (p) => p.status === 'subscriber'],
  subscribed: ['All subscribers', (p) => !!p.subscription],
  linked: ['Connected members', (p) => p.status === 'member' && p.linked],
  unlinked: ['Unclaimed members', (p) => p.status === 'member' && !p.linked],
  left: ['Former members', (p) => p.status === 'left'],
  suspended: ['Suspended', (p) => p.status === 'suspended'],
}
const statuses = {
  subscriber: 'Mailing list only',
  member: 'Member',
  guest: 'Guest',
  left: 'Former member',
  suspended: 'Suspended',
}
const stages = {
  draft: 'Awaiting review',
  offered: 'Awaiting acceptance',
  issued: 'Issued',
  declined: 'Declined',
  revoked: 'Revoked',
}
const normalize = (s) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim()
const results = (n) => (n === 1 ? '1 result' : n + ' results')

function record(p) {
  const sub = p.subscription
  const guest = p.status === 'guest'
  const only = p.status === 'subscriber'
  const mail =
    sub &&
    html`<p>
      ${!only && html`Announcements · ${sub.email} · `}
      ${app.state.owner && html`<a href=${'#subscribers/' + sub.id}>Write email</a> · `}
      ${act('Unsubscribe', 'removeSubscriber', { subscriber: sub.id, revision: sub.revision }, 'link', 'Stop TMM announcements for ' + sub.email + '?')}
    </p>`
  const member = p.status === 'member'
  const entries = p.records.map(
    (r) =>
      html`<p>
        <strong>${roles[r.role] || r.role}</strong> · ${r.title} <br /><small
          >${date(r.starts)} · ${stages[r.state]}</small
        >
      </p>`,
  )
  return html`<li>
    <div class="access-summary">
      <div><strong>${p.name}</strong>${p.institution && html`<br />${p.institution}`}</div>
      <div>
        ${statuses[p.status]}${!only && html` · ${p.linked ? 'Account connected' : 'No account linked'}`}
        ${!only && html`<br /><small>${sub ? 'Subscribed' : 'Not subscribed'}</small>`}
        ${member && p.visibility !== 'private' && html`<br /><a href=${'#person/' + p.id}>View profile →</a>`}
      </div>
    </div>
    ${(guest || only) && mail}
    ${guest && (entries.length ? entries[0] : html`<p>No contribution or attendance records yet.</p>`)}
    ${guest && entries.length > 1 && fold('More records (' + (entries.length - 1) + ')', entries.slice(1))}
    ${
      !guest &&
      !only &&
      fold(
        'Details · ' + p.records.length + (p.records.length === 1 ? ' record' : ' records'),
        html`${member && p.since && html`<p>Membership since ${date(p.since)}</p>`}${mail}
        ${entries.length ? entries : html`<p>No contribution or attendance records yet.</p>`}`,
      )
    }
  </li>`
}

export function peopleRoster(profiles, subscriptions, selected) {
  const matched = new Map(subscriptions.filter((s) => s.person).map((s) => [s.person, s]))
  const people = [
    ...profiles.map((p) => ({ ...p, subscription: matched.get(p.id) })),
    ...subscriptions
      .filter((s) => !s.person)
      .map((s) => ({ status: 'subscriber', name: s.email, records: [], subscription: s })),
  ]
  const filter = Object.hasOwn(groups, selected) ? selected : 'all'
  const rows = people.filter(groups[filter][1])
  const guests = people.filter(groups.guest[1])
  const index = rows.map((p) =>
    normalize(
      [
        p.name,
        p.institution,
        p.subscription?.email,
        ...p.records.flatMap((r) => [r.title, roles[r.role]]),
      ].join(' '),
    ),
  )
  function search(event) {
    const root = event.currentTarget
    const terms = normalize(event.target.value).split(/\s+/)
    let count = 0
    root.querySelectorAll('.access-list > li').forEach((el, i) => {
      el.hidden = !terms.every((term) => index[i].includes(term))
      if (!el.hidden) count++
    })
    root.querySelector('output').textContent = results(count)
    root.querySelector('.access-empty').hidden = !!count
    root.querySelector('.access-list').scrollTop = 0
  }
  return html`<section class="access-roster" @input=${search}>
    <nav class="hub-filters" aria-label="Filter people">
      ${Object.entries(groups).map(([key, [label, test]]) => {
        const count = people.filter(test).length
        if (!count && ['left', 'suspended'].includes(key) && filter !== key) return null
        return html`<a
          href=${key === 'all' ? '#access' : '#access/' + key}
          aria-current=${key === filter ? 'page' : 'false'}
          >${label} (${count})</a
        >`
      })}
    </nav>
    ${filter === 'all' && guests.length === 1 && html`<p>Guest · <a href="#access/guest">${guests[0].name} →</a></p>`}
    ${filter === 'guest' && html`<p>Guests can collect certificates without joining TMM. Their guest profiles stay out of the public directory.</p>`}
    ${filter === 'only' && html`<p>These addresses receive announcements and have no matching member or guest profile. They do not count towards membership.</p>`}
    ${filter === 'subscribed' && html`<p>Each matched member appears once. Addresses without a linked profile appear at the end.</p>`}
    ${text('search', 'Search by name, email, institution, activity or role', '', { type: 'search', optional: true })}
    <output aria-live="polite">${results(rows.length)}</output>
    <p class="access-empty" ?hidden=${!!rows.length}>
      No matching records. Try another search or <a href="#access">show all people</a>.
    </p>
    <ul class="access-list">
      ${rows.map(record)}
    </ul>
  </section>`
}
