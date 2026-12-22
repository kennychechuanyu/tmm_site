import { html, date, text, fold } from './ui.js'
import roles from '../../members/roles.json'

const groups = {
  all: ['All', () => true],
  member: ['Members', (p) => p.status === 'member'],
  linked: ['Connected members', (p) => p.status === 'member' && p.linked],
  unlinked: ['Unclaimed members', (p) => p.status === 'member' && !p.linked],
  guest: ['Guests', (p) => p.status === 'guest'],
  subscribed: ['Subscribed members', (p) => ['each', 'digest'].includes(p.delivery)],
  left: ['Former members', (p) => p.status === 'left'],
  suspended: ['Suspended', (p) => p.status === 'suspended'],
}
const statuses = { member: 'Member', guest: 'Guest', left: 'Former member', suspended: 'Suspended' }
const stages = {
  draft: 'Awaiting review',
  offered: 'Awaiting acceptance',
  issued: 'Issued',
  declined: 'Declined',
  revoked: 'Revoked',
}
const modes = { each: 'Each announcement', digest: 'Daily digest', off: 'Unsubscribed' }
const normalize = (s) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim()
const results = (n) => (n === 1 ? '1 result' : n + ' results')

function record(p) {
  const guest = p.status === 'guest'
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
        ${statuses[p.status]} · ${p.linked ? 'Account connected' : 'No account linked'}
        ${member && p.visibility !== 'private' && html`<br /><a href=${'#person/' + p.id}>View profile →</a>`}
      </div>
    </div>
    ${guest && (entries.length ? entries[0] : html`<p>No contribution or attendance records yet.</p>`)}
    ${guest && entries.length > 1 && fold('More records (' + (entries.length - 1) + ')', entries.slice(1))}
    ${
      !guest &&
      fold(
        'Details · ' + p.records.length + (p.records.length === 1 ? ' record' : ' records'),
        html` ${
          member &&
          html`<p>
            ${p.since && html`Membership since ${date(p.since)} · `}Mailing list ·
            ${p.linked ? modes[p.delivery] || 'Not subscribed at sign-in email' : 'No verified account'}
          </p>`
        }
        ${entries.length ? entries : html`<p>No contribution or attendance records yet.</p>`}`,
      )
    }
  </li>`
}

export function peopleRoster(people, selected) {
  const filter = Object.hasOwn(groups, selected) ? selected : 'all'
  const rows = people.filter(groups[filter][1])
  const guests = people.filter(groups.guest[1])
  const index = rows.map((p) =>
    normalize([p.name, p.institution, ...p.records.flatMap((r) => [r.title, roles[r.role]])].join(' ')),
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
    ${filter === 'subscribed' && html`<p>Only subscriptions matching a verified member sign-in address are shown.</p>`}
    ${text('search', 'Search by name, institution, activity or role', '', { type: 'search', optional: true })}
    <output aria-live="polite">${results(rows.length)}</output>
    <p class="access-empty" ?hidden=${!!rows.length}>
      No matching records. Try another search or <a href="#access">show all people</a>.
    </p>
    <ul class="access-list">
      ${rows.map(record)}
    </ul>
  </section>`
}
