import { ref } from 'lit-html/directives/ref.js'
import { app, api, html, btn, fold, select, heading, date, render } from './ui.js'
import { saveCsv } from './data-export.js'

const stats = (items) =>
  html`<dl class="network-stats">
    ${items.map(
      ([name, value, href]) =>
        html`<div>
          <dt>${href ? html`<a href=${href}>${name} →</a>` : name}</dt>
          <dd>${value}</dd>
        </div>`,
    )}
  </dl>`
const sum = (list, key) => list.reduce((n, r) => n + r[key], 0)
const monthLabel = (month) =>
  new Date(month + '-01T00:00:00Z').toLocaleDateString('en-GB', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
export async function network(page) {
  const { snapshot: s, growth, sessions, contributors, groups } = page ?? await api('networkOverview')
  const now = Date.parse(s.as_of)
  const years = [
    ...new Set(
      [s.as_of, ...sessions.map((a) => a.starts), ...growth.map((m) => m.month)].map((t) => t.slice(0, 4)),
    ),
  ]
    .sort()
    .reverse()
  const current = [
    ['Members', s.members, '#access'],
    ['Linked accounts', s.linked, '#access'],
    ['Affiliations', s.affiliations],
    ['Subscribers', s.subscribers, '#subscribers'],
  ]
  const pending = [
    ['Review inbox', app.state.inboxCount, '#queue'],
    ['Membership applications', app.state.membershipCount, '#membership'],
    ['Reminders due', app.state.reminder?.due, '#reminders'],
  ].filter(([, n]) => n > 0)
  const upcoming = sessions.filter((a) => Date.parse(a.ends) > now).reverse()
  let target
  function report(period) {
    const data = sessions.filter((a) => a.starts.startsWith(period))
    const ended = data.filter((a) => Date.parse(a.ends) <= now)
    const trend = growth.filter((m) => m.month.startsWith(period))
    const scale = Math.max(...trend.map((m) => m.members), 1)
    const unique = contributors.find((r) => String(r.year ?? '') === period)
    const imported = data.some((r) => r.imported)
    const metrics = [
      ['Sessions ended', ended.length],
      ['Attendance', sum(data, 'attendance')],
      ['Registrations', sum(data, 'registered')],
      ['Distinct organizers', unique?.organizers || 0],
      ['Contributors', unique?.contributors || 0],
      ['Approved service roles', sum(data, 'contributions')],
      ['Issued service certificates', sum(data, 'issued')],
      ['Net membership change', sum(trend, 'joined') - sum(trend, 'exited')],
    ]
    const csv = () =>
      saveCsv('TMM-network-' + (period || 'all'), [
        ['Snapshot (UTC)', s.as_of],
        ...current.map(([name, n]) => [name, n]),
        ['Members subscribed', s.subscribed_members],
        ['List only', s.list_only],
        ['Active organizers', s.organizers],
        [],
        ['Session start year (UTC)', period || 'All years'],
        ...metrics,
        [],
        ['Month (UTC)', 'Terms started', 'Terms ended', 'Members at last change'],
        ...trend.map((r) => [r.month, r.joined, r.exited, r.members]),
        [],
        [
          'Session',
          'Start (UTC)',
          'End (UTC)',
          'Capacity',
          'Confirmed',
          'Waitlisted',
          'Attendance',
          'Organizers',
          'Approved service roles',
          'Issued service certificates',
          'Registration and attendance source',
          'Teams cancellations',
          'Teams unidentified',
          'Teams participant records',
          'During programme',
          'Outside programme only',
          'Teams connections',
          'Registrations with participant records',
          'Registrations with multiple records',
        ],
        ...data.map((r) => [
          r.title,
          r.starts,
          r.ends,
          r.capacity,
          r.registered,
          r.waiting,
          r.attendance,
          r.organizers,
          r.contributions,
          r.issued,
          r.imported ? 'Microsoft Teams' : 'My TMM',
          r.cancelled,
          r.unidentified,
          r.listed,
          r.during,
          r.imported ? r.listed - r.during : null,
          r.connections,
          r.linked,
          r.multiple,
        ]),
      ])
    return html`${stats(metrics)}
      ${imported && html`<p>Registration and attendance include the final Teams counts for the inaugural webinar.
        Open its session record for the breakdown.</p>`}
      <div class="actions">
        ${btn('Download overview (.csv)', csv)}<small
          >Current snapshot and selected period · no personal records</small
        >
      </div>
      ${fold(
        'How these figures are counted',
        html`<p>
            Sessions use the UTC start year. Cancelled and proposed sessions are excluded. Registrations
            include confirmed places at future sessions. For sessions run through My TMM, each person
            counts once per session if marked present or approved for attendance. Missing attendance is unknown.
          </p>
          <p>
            Approved service roles include offers awaiting acceptance and issued certificates. Organizers and
            contributors are distinct people across the selected sessions. Participation and attendance are
            separate from academic service.
          </p>
          <p>
            Membership change counts terms started minus terms ended. Imported members appear when their terms
            were recorded in My TMM.
          </p>`,
      )}
      <h3>Membership history</h3>
      ${
        !trend.length
          ? html`<p>No membership changes recorded in this period.</p>`
          : html`<p>Months with changes · starts / ends · members after the last change</p>
              ${trend.map(
                (m) =>
                  html`<div class="network-trend">
                    <span>${monthLabel(m.month)}</span><span>+${m.joined} / −${m.exited}</span>
                    <meter
                      min="0"
                      max=${scale}
                      value=${m.members}
                      aria-label=${monthLabel(m.month) + ' members'}
                    ></meter
                    ><strong>${m.members}</strong>
                  </div>`,
              )}`
      }
      <h3>Session records</h3>
      ${!data.length && html`<p>No published sessions in this period.</p>`}
      ${data.map(
        (r) =>
          html`<div class="workspace-line">
            <div>
              <a href=${'#manage/' + r.id}>${r.title} →</a>
              <small
                >${date(r.starts)} · ${r.registered} registered · ${r.imported ? r.attendance + ' attended (Teams)' : r.attendance + ' marked present'} · ${r.contributions} approved service
                ${r.contributions === 1 ? 'role' : 'roles'}</small
              >
            </div>
          </div>`,
      )}`
  }
  return html`${heading('Network overview', 'Current figures as of ' + new Date(s.as_of).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC.', 'Coordination')}
    ${stats(current)}
    <p>
      ${s.subscribed_members} subscribed members · ${s.list_only} mailing list only ·
      ${s.subscribers - s.list_only - s.subscribed_members} other linked subscribers. Affiliations count
      distinct names, excluding blank and independent entries.
    </p>
    ${fold(
      'Shared affiliations and research interests',
      html` <p>
          Up to ten entries per category shared by at least three public member profiles. Interest phrases are
          split at commas or semicolons and matched without regard to case. Members can appear in more than
          one group.
        </p>
        ${['affiliation', 'interest'].map((kind) => {
          const list = groups.filter((g) => g.kind === kind)
          return html`<h3>${kind === 'affiliation' ? 'Affiliations' : 'Research interests'}</h3>
            ${list.length ? list.map((g) => html`<div class="workspace-line"><span>${g.label}</span><strong>${g.members}</strong></div>`) : html`<p>No shared entries yet.</p>`}`
        })}`,
    )}
    <div class="network-work">
      <section>
        <h2>Needs attention</h2>
        ${pending.length ? pending.map(([label, count, href]) => html`<a class="workspace-link" href=${href}>${label} (${count}) →</a>`) : html`<p>Your review queues and reminders are up to date.</p>`}
        <a href="#reminders">All team reminders →</a>
      </section>
      <section>
        <h2>On the calendar</h2>
        <p>Upcoming or live sessions · ${upcoming.length}<br />Active organizers · ${s.organizers}</p>
        ${upcoming.slice(0, 4).map(
          (r) =>
            html`<p>
              <a href=${'#manage/' + r.id + '/roster'}>${r.title} →</a><br />
              ${date(r.starts)} · ${r.registered} / ${r.capacity} booked · ${r.waiting}
              waiting${r.registration_paused ? ' · Paused' : ''}
            </p>`,
        )}
        <a href="#planning">Manage sessions →</a>
      </section>
    </div>
    <div class="network-period">
      <h2>Activity and membership</h2>
      <div @change=${(e) => render(report(e.target.value), target)}>
        ${select('reportYear', 'Reporting period', { '': 'All years', ...Object.fromEntries(years.map((y) => [y, y])) }, '')}
      </div>
    </div>
    <div
      ${ref((el) => {
        target = el
        if (el) render(report(''), el)
      })}
    ></div>`
}
