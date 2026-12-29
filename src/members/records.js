import { certificateOrigin, verificationUrl } from '../../members/domains.mjs'
import { attestation, certificateText, issuer, privateCheck } from '../../members/certificate-text.mjs'
import { ref } from 'lit-html/directives/ref.js'
import { keyed } from 'lit-html/directives/keyed.js'
import { directoryPhoto, watchPortraits } from './portraits.js'
import { profileDetails, profileFields, profileReminder } from './profile.js'
import { reviewStatus } from './verification.js'
import { attendanceHelp } from './attendance.js'
import roles from '../../members/roles.json'
import {
  html,
  app,
  api,
  btn,
  act,
  form,
  fold,
  select,
  area,
  heading,
  change,
  go,
  note,
  date,
  external,
  eventUrl,
  download,
  render,
  frame,
} from './ui.js'

export { roles }
export const participation = (role) => ['reading', 'challenge', 'attendance'].includes(role)
const year = (r) => new Date(r.starts).getUTCFullYear()
const certificateHost = new URL(certificateOrigin(location.origin)).host
const url = (r) => verificationUrl(location.origin, r.id)
export function series(group) {
  if (group[0].inaugural) return 'Inaugural Event'
  if (group.every((r) => participation(r.role))) return 'Participation'
  return group.some((r) => participation(r.role)) ? 'Service & Participation' : 'Academic Service'
}
const bibliography = (r) =>
  `${r.issued_name} (${year(r)}). ${roles[r.role]}, ${r.title}. Theory, Model, Measurement Network.${r.visible ? ' ' + url(r) : ''}`
const orderedRoles = (keys) => Object.keys(roles).filter((key) => keys.includes(key))
const roleList = new Intl.ListFormat('en', { style: 'short' })
const roleNames = (keys) => roleList.format(orderedRoles(keys).map((role) => roles[role]))
const artRequest = (ids, format) => {
  const [record, ...additional] = ids
  return api('artwork', { record, format, ...(additional.length ? { additional } : {}) })
}
export function badge(records, format = 'seal') {
  const group = Array.isArray(records) ? records : [records]
  const r = group[0]
  const names = roleNames(group.map((item) => item.role))
  return html`<img class=${format} data-art=${group.map((item) => item.id).join(',')} data-format=${format}
    alt=${'TMM ' + series(group) + ' ' + year(r) + ' · ' + names + ' · ' + r.title} />`
}
const loadingArt = new WeakSet()
export function loadArt(root = document) {
  const images = [...root.querySelectorAll('[data-art]:not([src])')].filter(
    (img) => !loadingArt.has(img) && !img.closest('details:not([open])'),
  )
  images.forEach((img) => loadingArt.add(img))
  const assets = new Map()
  async function next() {
    const img = images.shift()
    if (!img || !img.isConnected) return
    try {
      const key = img.dataset.art + img.dataset.format
      if (!assets.has(key))
        assets.set(key, artRequest(img.dataset.art.split(','), img.dataset.format))
      const { image } = await assets.get(key)
      img.src = image
      await img.decode()
    } catch {
      img.alt = 'Badge unavailable'
    } finally {
      loadingArt.delete(img)
    }
    await next()
  }
  return Promise.all([next(), next()])
}
const saveBadge = (group, format) =>
  btn(format === 'seal' ? 'Save square badge' : 'Save horizontal badge', async () => {
    const r = group[0]
    const { image } = await artRequest(group.map((item) => item.id), format)
    const title = r.title
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .slice(0, 48)
      .replace(/^-|-$/g, '')
    download(['TMM', ...orderedRoles(group.map((item) => item.role)), year(r), title, format].join('-') + '.svg', image)
  })
const roleLabel = (role) => ({ reading: 'Reading Group', challenge: 'Challenge' })[role] || roles[role]
const roleFigure = (role) => html`<svg aria-hidden="true" width="30" height="24">
  <use href=${'#role-' + role}></use>
</svg>`
const roleMark = (role) => html`<span class="role-mark">${roleFigure(role)}${roleLabel(role)}</span>`
// Match only the original programme key. A later account with the same display name cannot inherit a role.
async function inauguralProgramme() {
  try {
    // The historical programme is published with the page. No member data is embedded.
    if (frame.dataset.programmeRoles) return JSON.parse(frame.dataset.programmeRoles)
    const response = await fetch('/events/inaugural-roles.json', { credentials: 'omit' })
    return response.ok ? await response.json() : null
  } catch {
    return null
  }
}
function programmeFor(person, programme) {
  const key = person.legacy_key
  if (!key || !programme?.entries || !Object.hasOwn(programme.entries, key)) return null
  const anchors = programme.entries[key]
  return {
    roles: Object.keys(anchors),
    link: (role) => programme.url + '#' + anchors[role],
    title: programme.title,
    starts: programme.date,
    href: programme.url,
  }
}
// Programme roles are public independently of each certificate's visibility.
function publicEvents(records, programme) {
  const groups = events(records).map((rows) => ({
    ...rows[0], records: rows, roles: orderedRoles(rows.map((r) => r.role)),
  }))
  if (programme) {
    let first = groups.find((event) => event.inaugural)
    if (!first) {
      first = { ...programme, inaugural: true, records: [] }
      groups.push(first)
    }
    first.programme = programme
    first.href = programme.href
    first.roles = orderedRoles([...first.roles, ...programme.roles])
  }
  return groups.sort((a, b) => Date.parse(b.starts) - Date.parse(a.starts))
}
function publicEntry(event) {
  const { programme, records } = event
  const links = records.map((r) => html`<div class="public-role">
    <strong>${roles[r.role]}</strong>
    <p>${r.issued_name}${r.affiliation ? ' · ' + r.affiliation : ''}</p>
    <p class="detail">${r.detail}</p>
    <div class="actions">
      <a href=${eventUrl(r)}>${r.session_no ? 'View session' : 'View activity'} ↗</a>
      <a href=${url(r)}>Verify record →</a>
    </div>
  </div>`)
  if (programme) {
    const keys = programme.roles
    const names = roleNames(event.roles)
    const href = keys.length === 1 ? programme.link(keys[0]) : programme.href
    return html`<div class="programme-history">
      ${event.roles.length === keys.length
        ? html`<a class="programme-badge" href=${href}>
            <img class="inaugural-mark" width="810" height=${keys.length > 1 ? 256 : 244} loading="lazy"
              decoding="async" alt=${names + ' · ' + event.title + ' · ' + year(event)}
              src=${'/images/inaugural/' + keys.join('-') + '.svg'}>
          </a>`
        : directoryBadge(event)}
      ${links}
    </div>`
  }
  return html`<div class="record">
    <div class="record-art">${badge(records)}</div>
    <div>${links}</div>
  </div>`
}
function publicYears(groups) {
  return displayYear(groups).map((y) => html`<section class="service-year">
    <h2 class="year">${y}</h2>
    <div>${groups.filter((event) => year(event) === y).map((event) => html`
      ${!event.programme && html`<div class="event-heading">
        <p class="eyebrow">${date(event.starts)}</p>
        <h3><a href=${eventUrl({ ...event, session_no: null })}>${event.title} ↗</a></h3>
      </div>`}
      ${publicEntry(event)}`)}
    </div>
  </section>`)
}
const normalize = (value) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
function personEvents(person, programme) {
  const events = (person.events || []).map((e) => ({
    ...e,
    key: e.inaugural ? 'inaugural' : e.activity,
    href: eventUrl(e),
  }))
  const first = programmeFor(person, programme)
  if (first) {
    let event = events.find((e) => e.key === 'inaugural')
    if (!event) {
      event = { key: 'inaugural', starts: first.starts, title: first.title, href: first.href, roles: [] }
      events.push(event)
    }
    event.programme = first
    event.roles = [...new Set([...first.roles, ...event.roles])]
  }
  for (const e of events) {
    e.index = normalize([e.title, year(e), ...e.roles.map((role) => roles[role])].join(' '))
  }
  return events.sort((a, b) => Date.parse(b.starts) - Date.parse(a.starts))
}
function directoryBadge(event, selected) {
  const [primary] = orderedRoles(event.roles)
  const role = event.roles.includes(selected) ? selected : primary
  const href = event.programme?.roles.includes(role) ? event.programme.link(role) : event.href
  return html`<a class="directory-badge" href=${href}>
    ${roleFigure(primary)}
    <span class="badge-text">
      <span><strong>${roleNames(event.roles)}</strong> <span class="badge-year">· ${year(event)}</span></span>
      <span class="badge-event">${event.title}</span>
    </span>
  </a>`
}
function roleSummary(person, event, selected) {
  if (!event) return null
  const more = person.events.length - 1
  return html`
    ${directoryBadge(event, selected)}
    ${more > 0 && html`<small>${more} more ${more === 1 ? 'event' : 'events'}</small>`}
  `
}
function directoryRank(p) {
  if (p.legacy_key === 'kenny-yu') return 0
  if (p.team) return 1
  if (p.roles.some((role) => !participation(role))) return 2
  return p.roles.length ? 3 : 4
}
const sortKey = (p) =>
  p.name
    .replace(/\s*\(.*?\)\s*/g, ' ')
    .trim()
    .split(' ')
    .pop()
export async function directory(person, page) {
  const publicOnly = app.directory
  if (person) {
    const [{ person: profile, records }, programme] = await Promise.all([
      page ?? api('person', { person, publicOnly }),
      inauguralProgramme(),
    ])
    const groups = publicEvents(records, programmeFor(profile, programme))
    return html`<div class="profile-actions"><a href="#directory">← All people</a>
      ${publicOnly && profile.claimable === true && html`<a href=${'/my-tmm/#claim/' + profile.id}>Claim this profile →</a>`}</div>
      ${profileDetails(profile)}
      ${groups.length > 0 && html`<h2>Contributions to TMM</h2>
        ${groups.length > 3 ? publicHistory(groups) : publicYears(groups)}`}`
  }
  const [{ people }, programme] = await Promise.all([page ?? api('directory', { publicOnly }), inauguralProgramme()])
  const catalog = new Map()
  for (const p of people) {
    p.events = personEvents(p, programme)
    p.roles = [...new Set(p.events.flatMap((e) => e.roles))]
    for (const event of p.events) catalog.set(event.key, event)
  }
  const activities = [...catalog.values()].sort((a, b) => Date.parse(b.starts) - Date.parse(a.starts))
  const filters = Object.keys(roles).filter((role) => people.some((p) => p.roles.includes(role)))
  const results = (count) => (count === 1 ? '1 result' : count + ' results')
  // A direct link from a programme must remain reachable after a filtered search.
  const target = publicOnly && location.hash.slice(1)
  if (target && people.some((p) => (p.legacy_key || p.id) === target)) app.peopleSearch = null
  const search = (app.peopleSearch ||= { value: '', team: false, role: '', event: '', open: false })
  if (!catalog.has(search.event)) search.event = ''
  if (search.role && search.role !== 'any' && !filters.includes(search.role)) search.role = ''
  people.sort(
    (a, b) =>
      directoryRank(a) - directoryRank(b) ||
      sortKey(a).localeCompare(sortKey(b)) ||
      a.name.localeCompare(b.name),
  )
  const entries = people.map((p) => {
    const key = normalize([p.name, p.institution, p.group].filter(Boolean).join(' '))
    const details = profileFields(p).map(([label, value]) => ({ label, value, key: normalize(value) }))
    return { person: p, key, details }
  })
  const words = () => normalize(search.value).trim().split(/\s+/).filter(Boolean)
  const active = () => Boolean(search.value.trim() || search.role || search.event || search.team)
  const matches = (entry, terms) => {
    const p = entry.person
    const remaining = terms.filter((word) => !entry.key.includes(word))
    entry.notes = entry.details.filter((field) => remaining.some((word) => field.key.includes(word)))
    const extra = remaining.filter((word) => !entry.notes.some((field) => field.key.includes(word)))
    // The title, year and role must all describe the same activity.
    entry.event = p.events.find(
      (e) =>
        (!search.event || e.key === search.event) &&
        (!search.role || search.role === 'any' || e.roles.includes(search.role)) &&
        extra.every((word) => e.index.includes(word)),
    )
    return (
      (!search.team || p.team) && Boolean(entry.event || (!search.role && !search.event && !extra.length))
    )
  }
  const matchNotes = (entry) =>
    entry.notes.map(({ label, value }) => html`<p><strong>${label}</strong> · ${value}</p>`)
  const applied = () =>
    [
      search.role === 'any' ? 'Any badge' : roles[search.role],
      catalog.get(search.event)?.title,
      search.team && 'Coordinating team',
    ]
      .filter(Boolean)
      .join(' · ')
  const find = () => {
    const terms = words()
    let count = 0
    for (const entry of entries) {
      entry.visible = matches(entry, terms)
      if (entry.visible) count++
    }
    return count
  }
  const initial = find()
  const filter = () => {
    const count = find()
    for (const entry of entries) {
      entry.card.hidden = !entry.visible
      if (!entry.visible) continue
      if (entry.context) render(matchNotes(entry), entry.context)
      if (entry.summary) render(roleSummary(entry.person, entry.event, search.role), entry.summary)
    }
    const grid = document.querySelector('.people-grid')
    grid.classList.toggle('filtered', active())
    document.querySelector('.directory-summary').hidden = !active()
    document.querySelector('#member-count').textContent = results(count)
    document.querySelector('#directory-applied').textContent = applied()
    document.querySelector('#directory-empty').hidden = !!count
  }
  const clear = () => {
    search.value = ''
    search.team = false
    search.role = ''
    search.event = ''
    document.querySelector('#directory-event').value = ''
    document.querySelector('#directory-role').value = ''
    const input = document.querySelector('.directory-query input')
    input.value = ''
    document.querySelector('#directory-team').checked = false
    filter()
    input.focus()
  }
  const toggle = () => {
    search.open = !search.open
    const button = document.querySelector('#directory-toggle')
    button.setAttribute('aria-expanded', String(search.open))
    document.querySelector('#directory-filters').hidden = !search.open
    if (!search.open) button.focus()
  }
  const card = (entry) => {
    const p = entry.person
    const id = p.legacy_key || p.id
    const remember = (e) => {
      if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey)
        search.returnTo = { id: entry.card.id, top: entry.card.getBoundingClientRect().top }
    }
    const summary = ref((node) => {
      entry.summary = node
      if (node) render(roleSummary(p, entry.event, search.role), node)
    })
    return html`
      <article id=${id} aria-current=${id === target ? 'location' : 'false'} ${ref((node) => {
        entry.card = node
      })} ?hidden=${!entry.visible}>
        ${directoryPhoto(p)}
        <div class="directory-person">
          <div class="directory-name">
            <h3><a href=${'#person/' + p.id} @click=${remember}>${p.name}</a></h3>
            ${p.photo && p.credit && html`<small class="photo-credit">Photo by ${p.creditUrl ? external(p.creditUrl, p.credit) : p.credit}</small>`}
          </div>
          <div class="directory-affiliation">
            ${p.institution && html`<p>${p.institution}</p>`}
            ${p.group && p.group !== p.institution && html`<p class="directory-unit">${p.group}</p>`}
          </div>
        </div>
        ${p.roles.length > 0 && html`<div class="role-summary" ${summary}></div>`}
        ${
          entry.details.length > 0 &&
          html`<div class="directory-match" ${ref((node) => {
            entry.context = node
            if (node) render(matchNotes(entry), node)
          })}></div>`
        }
      </article>`
  }
  const group = (title, team) => {
    const rows = entries.filter(({ person }) => Boolean(person.team) === team)
    return (
      rows.length > 0 &&
      html`<section class=${team ? 'directory-group team' : 'directory-group'}>
      <h2>${title}</h2>
      <div class="directory-list">${rows.map(card)}</div>
    </section>`
    )
  }
  return html`${!publicOnly && heading('Find members', 'Search by research interest, institution or activity.')}
    <div class="directory-tools" @keydown=${(e) => {
      if (e.key === 'Escape' && search.open && e.target.type !== 'search') toggle()
    }}>
      <div class="directory-bar">
        <label class="directory-query">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" aria-hidden="true">
            <circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 6 6"/>
          </svg>
          <span class="sr-only">Search by name, institution, research interests, collaboration interests, role, event or time zone</span>
          <input type="search" autocomplete="off" .value=${search.value} placeholder="Name, field or event"
            @input=${(e) => {
              search.value = e.currentTarget.value
              filter()
            }} />
        </label>
        <button type="button" id="directory-toggle" aria-expanded=${String(search.open)} aria-controls="directory-filters" @click=${toggle}>
          <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" aria-hidden="true">
            <path d="M1 6h3m5 0h10M1 14h10m5 0h3"/><circle cx="6.5" cy="6" r="2.4"/><circle cx="13.5" cy="14" r="2.4"/>
          </svg>
          Filters
        </button>
      </div>
      <div id="directory-filters" ?hidden=${!search.open}>
        <label><span class="sr-only">Event role or badge</span>
          <select id="directory-role" @change=${(e) => {
            search.role = e.currentTarget.value
            filter()
          }}>
            <option value="" ?selected=${!search.role}>All roles</option>
            <option value="any" ?selected=${search.role === 'any'}>Any badge</option>
            ${filters.map((role) => html`<option value=${role} ?selected=${search.role === role}>${roles[role]}</option>`)}
          </select>
        </label>
        <label><span class="sr-only">Event</span>
          <select id="directory-event" @change=${(e) => {
            search.event = e.currentTarget.value
            filter()
          }}>
            <option value="" ?selected=${!search.event}>All events</option>
            ${activities.map((e) => html`<option value=${e.key} ?selected=${search.event === e.key}>${e.title} · ${date(e.starts)}</option>`)}
          </select>
        </label>
        <label class="agree"><input id="directory-team" type="checkbox" .checked=${search.team} @change=${(
          e,
        ) => {
          search.team = e.currentTarget.checked
          filter()
        }} /> Coordinating team only</label>
      </div>
    </div>
    <div class="directory-summary" ?hidden=${!active()}>
      <p aria-live="polite"><span id="member-count">${results(initial)}</span><span id="directory-applied">${applied()}</span></p>
      <button type="button" class="link" @click=${clear}>Clear filters</button>
    </div>
    <p id="directory-empty" ?hidden=${initial > 0}>No matching profiles. Try a different name, institution or research topic.</p>
    <div class=${active() ? 'people-grid filtered' : 'people-grid'} ${watchPortraits(publicOnly)}>
      ${group('Coordinating team', true)}
      ${group('Network members', false)}
      <div class="directory-end">
        <button type="button" class="link" @click=${() => {
          const field = document.querySelector('.directory-query input')
          field.focus({ preventScroll: true })
          field.scrollIntoView({ block: 'center', behavior: 'instant' })
        }}>Back to search <span aria-hidden="true">↑</span></button>
      </div>
    </div>`
}
// Keep long public histories scannable. Only an opened record needs full seal artwork.
function publicHistory(rows) {
  const pageSize = 6
  const years = displayYear(rows)
  const counts = new Map()
  for (const event of rows) {
    for (const role of event.roles) counts.set(role, (counts.get(role) || 0) + 1)
  }
  const grouped = [...counts.keys()]
  const countText = (shown, total) =>
    total === 0
      ? 'No events match these filters.'
      : (shown < total ? shown + ' of ' : '') + total + (total === 1 ? ' event' : ' events')
  let selected = ''
  let limit = pageSize
  const update = (event, more = false) => {
    const history = event.currentTarget.closest('.public-history')
    const period = history.querySelector('select')?.value || ''
    if (!more) limit = pageSize
    else limit += pageSize
    const entries = history.querySelectorAll('details')
    let count = 0
    let next
    for (const entry of entries) {
      const match =
        (!selected || entry.dataset.role.split(' ').includes(selected)) && (!period || entry.dataset.year === period)
      if (match) count++
      const hide = !match || count > limit
      if (more && entry.hidden && !hide && !next) next = entry.querySelector('summary')
      if (hide) entry.open = false
      entry.hidden = hide
    }
    for (const button of history.querySelectorAll('button[data-role]'))
      button.setAttribute('aria-pressed', String(button.dataset.role === selected))
    history.querySelector('output').textContent = countText(limit, count)
    history.querySelector('.more-records').hidden = limit >= count
    next?.focus()
  }
  const choose = (event) => {
    const role = event.currentTarget.dataset.role
    selected = selected === role ? '' : role
    update(event)
  }
  const roleGroup = (group, title) =>
    group.length > 0 &&
    html`<div class="history-roles" role="group" aria-label=${title}>
      <h3>${title}</h3>
      ${group.map(
        (role) => html`<button type="button" data-role=${role} aria-pressed="false" @click=${choose}>
        ${roleMark(role)} <span>(${counts.get(role)})</span></button>`,
      )}
    </div>`
  return html`<section class="public-history" aria-label="Public contribution history">
    <p>Choose a role or year to filter events. Each event shows all public roles.</p>
    ${roleGroup(
      grouped.filter((role) => !participation(role)),
      'Academic service',
    )}
    ${roleGroup(grouped.filter(participation), 'Participation')}
    <div class="history-tools">
      <button type="button" class="link" data-role="" aria-pressed="true" @click=${choose}>All roles</button>
      ${
        years.length > 1 &&
        html`<select aria-label="Filter by year" @change=${(event) => update(event)}>
        <option value="">All years</option>${years.map((y) => html`<option value=${y}>${y}</option>`)}
      </select>`
      }
      <output>${countText(pageSize, rows.length)}</output>
    </div>
    ${rows.map(
      (r, i) => html`<details class="history-line" data-year=${year(r)} data-role=${r.roles.join(' ')}
      ?hidden=${i >= pageSize} @toggle=${(event) => {
        if (event.currentTarget.open) loadArt(event.currentTarget)
      }}>
      <summary>
        <time datetime=${new Date(r.starts).toISOString()}>${date(r.starts)}</time>
        <span>${r.title}</span><span class="role-mark">${roleFigure(r.roles[0])}${roleNames(r.roles)}</span>
      </summary>
      ${publicEntry(r)}
    </details>`,
    )}
    <button type="button" class="more-records link" ?hidden=${rows.length <= pageSize}
      @click=${(event) => update(event, true)}>Show more events</button>
  </section>`
}
const timestamp = (value) =>
  new Date(value).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' })
export const status = (r) =>
  ({
    offered: 'Awaiting your review',
    issued: r.visible ? 'Public' : r.link_expires ? 'Limited access' : 'Private',
    declined: 'Declined',
    revoked: 'Revoked',
  })[r.state]
const displayYear = (rows) => [...new Set(rows.map(year))]
export function events(rows) {
  const grouped = new Map()
  for (const row of rows) {
    if (!grouped.has(row.activity)) grouped.set(row.activity, [])
    grouped.get(row.activity).push(row)
  }
  return [...grouped.values()]
}
function linkDialog(r, result) {
  const dialog = document.createElement('dialog')
  dialog.className = 'review-link'
  dialog.setAttribute('aria-labelledby', 'share-heading')
  document.querySelector('.portal').append(dialog)
  dialog.addEventListener(
    'close',
    () => {
      dialog.remove()
      document.querySelector('[data-record="' + r.id + '"] summary')?.focus()
    },
    { once: true },
  )
  render(
    html`<p class="eyebrow">${roles[r.role]} · ${year(r)}</p>
    <h2 id="share-heading">Review link created</h2>
    <p>Anyone with this link can see this certificate until ${timestamp(result.expires)}. Copy it now. You can replace or revoke it later.</p>
    <label>Temporary link<input readonly .value=${result.url} @click=${(e) => e.target.select()} /></label>
    <div class="actions">
      ${btn(
        'Copy link',
        async () => {
          try {
            await navigator.clipboard.writeText(result.url)
            dialog.querySelector('[role=status]').textContent = 'Link copied.'
          } catch {
            dialog.querySelector('input').select()
            dialog.querySelector('[role=status]').textContent = 'Press ⌘C or Ctrl+C to copy.'
          }
        },
        'primary',
      )}
      <button type="button" class="line" @click=${() => dialog.close()}>Done</button>
    </div><span role="status"></span>`,
    dialog,
  )
  dialog.showModal()
  dialog.querySelector('input').select()
}

function sharing(r) {
  if (!['member', 'guest'].includes(app.state.me.status)) return null
  return html`<details class="share-options">
    <summary>${r.visible ? 'Public verification' : 'Sharing options'}</summary>
    ${
      r.visible
        ? html`
      <p>Anyone can verify this role, even if your directory entry is private.</p>
      <div class="actions">
        <a href=${url(r)}>Verification page</a>
        ${btn('Copy verification link', async () => {
          await navigator.clipboard.writeText(url(r))
          note('Verification link copied.')
        })}
        ${act('Make private', 'share', { record: r.id, visible: false }, 'line', 'Disable public verification? Saved copies will remain.')}
      </div>`
        : html`
      <section><h3>For a reviewer</h3>
      <p>Give someone time to check this certificate without listing it on your profile. Anyone with the link can open it or forward it.</p>
      ${
        r.link_expires &&
        html`<p>Link active until ${timestamp(r.link_expires)} ·
        ${act('Revoke link', 'expireLink', { record: r.id }, 'link', 'End access for everyone with this link?')}</p>`
      }
      ${form(
        r.link_expires ? 'Replace link' : 'Create review link',
        select('days', 'Link duration', { 1: '24 hours', 7: '7 days', 30: '30 days' }, '7'),
        async (d) => {
          if (r.link_expires && !confirm('This will disable the previous link. Continue?')) return
          const issued = await api('issueLink', { record: r.id, days: Number(d.days) })
          await go()
          linkDialog(r, issued)
        },
        'line',
      )}
      </section>
      <section><h3>For your CV or website</h3>
        <p>Publish a stable verification page with your name, role and affiliation. This also adds the certificate to any visible directory entry.</p>
        ${act('Share publicly', 'share', { record: r.id, visible: true }, 'line', 'Publish your name, role and affiliation on this certificate? Any temporary link will end.')}
      </section>`
    }
    </details>`
}

const pdfButton = (r, style = 'primary') =>
  btn(
    'Download certificate (PDF)',
    async () => {
      const { pdf } = await api('certificatePdf', { record: r.id })
      download('TMM-' + r.role + '-' + year(r) + '.pdf', 'data:application/pdf;base64,' + pdf)
    },
    style,
  )

function tools(r) {
  const pending = app.state.requests.some(
    (t) => t.target === r.id && t.kind === 'record correction' && !t.resolved_at,
  )
  return html`
    ${
      r.state === 'offered' &&
      html`<p>${r.role === 'attendance' ? 'Check your name and the event. This confirms attendance only.' : 'Check your name, affiliation and role.'} Your certificate stays private unless you choose to share it.</p>
      <div class="actions">${act('Accept certificate', 'respond', { record: r.id, accept: true }, 'primary')}
      ${act('Decline', 'respond', { record: r.id, accept: false }, 'line', 'Decline this record?')}</div>`
    }
    ${
      r.state === 'issued' &&
      html`<div class="actions">
        ${pdfButton(r)}
        <a href=${'#certificate/' + r.id}>View certificate</a>
        ${btn(
          'Copy CV entry',
          async () => {
            await navigator.clipboard.writeText(bibliography(r))
            note('CV entry copied.')
          },
          'link',
        )}
      </div>
      ${sharing(r)}
      ${fold('CV entry', html`<p>${bibliography(r)}</p>`)}`
    }
    ${
      ['offered', 'issued'].includes(r.state) &&
      (pending
        ? html`<p>Correction under review</p>`
        : fold(
            'Request a correction',
            form(
              'Send correction',
              area('detail', 'What should change on this ' + roles[r.role] + ' record?'),
              (d) => change('correctRecord', { record: r.id, ...d }),
              'line',
            ),
          ))
    }
  `
}
function certificateGroup(group) {
  const first = group[0]
  const issued = group.filter((r) => r.state === 'issued')
  return html`<div class="event-heading">
      <a href=${eventUrl({ ...first, session_no: null })}>${first.inaugural ? 'Inaugural event programme' : 'Activity page'} ↗</a>
    </div>
    <div class="record">
      <div class="record-art">
        ${issued.length
          ? badge(issued)
          : html`<div class="unissued">${first.state === 'offered' ? 'For review' : status(first)}</div>`}
      </div>
      <div>
        ${group.map((r) => html`<article class="record-role" data-record=${r.id}>
          <div class="record-heading">
            <h3>${roles[r.role]}</h3>
            <span class=${'scope-label ' + (r.visible ? 'published' : '')}>${status(r)}</span>
          </div>
          <p>${r.issued_name}${r.affiliation ? ' · ' + r.affiliation : ''}</p>
          <p class="detail">${r.session_no ? html`<a href=${eventUrl(r)}>${r.detail} ↗</a>` : r.detail}</p>
          ${tools(r)}
        </article>`)}
        ${issued.length > 0 && html`<details class="event-downloads" @toggle=${(e) => {
          if (e.currentTarget.open) loadArt(e.currentTarget)
        }}>
          <summary>Badge downloads</summary>
          ${issued.length > 1 && html`<p>This badge includes all your issued roles for this event, including any you’ve kept private.</p>`}
          ${badge(issued, 'plate')}
          <div class="actions">${saveBadge(issued, 'seal')}${saveBadge(issued, 'plate')}</div>
        </details>`}
      </div>
    </div>`
}
function years(rows, active = false) {
  const multiple = events(rows).length > 1
  return displayYear(rows).map((y) => {
    const groups = events(rows.filter((r) => year(r) === y))
    return html`<section class="service-year">
      <div><h2 class="year">${y}</h2>
      ${active && groups.some((g) => g.some((r) => r.state === 'issued')) && html`<a class="year-export" href=${'#statement/' + y}>Export ${y} →</a>`}</div>
      <div>${groups.map((group) => {
        const review = group.some((r) => r.state === 'offered')
        return html`<details class="record-group" data-event=${group[0].activity} ?open=${!multiple || review}
          @toggle=${(e) => {
            if (e.currentTarget.open) loadArt(e.currentTarget)
          }}>
          <summary>${group[0].title}
            <small>${date(group[0].starts)} · ${roleNames(group.map((r) => r.role))}${review ? ' · For review' : ''}</small>
          </summary>
          ${certificateGroup(group)}
        </details>`
      })}</div>
    </section>`
  })
}
function archive(rows) {
  const grouped = events(rows)
  if (grouped.length < 2) return years(rows, true)
  const types = {
    reading: 'Reading group',
    event: 'Event',
    challenge: 'Challenge',
    project: 'Research project',
  }
  function filter(e) {
    const root = e.currentTarget.closest('.certificate-archive')
    const values = Object.fromEntries(
      [...root.querySelectorAll('.archive-filters select')].map((el) => [el.name, el.value]),
    )
    const matches = grouped.filter((group) =>
      group.some(
        (r) =>
          (!values.period || Number(values.period) === year(r)) &&
          (!values.role || r.role === values.role) &&
          (!values.kind || r.kind === values.kind) &&
          (!values.category || (participation(r.role) ? 'participation' : 'service') === values.category),
      ),
    )
    const ids = new Set(matches.map((group) => group[0].activity))
    for (const entry of root.querySelectorAll('.record-group')) entry.hidden = !ids.has(entry.dataset.event)
    for (const section of root.querySelectorAll('.service-year'))
      section.hidden = !section.querySelector('.record-group:not([hidden])')
    root.querySelector('output').textContent = ids.size + ' of ' + grouped.length + ' activities'
  }
  return html`<div class="certificate-archive">
    <div class="archive-filters" @change=${filter}>
      ${select('period', 'Year', { '': 'All years', ...Object.fromEntries(displayYear(rows).map((y) => [y, y])) }, '')}
      ${select('category', 'Record', { '': 'All records', service: 'Academic service', participation: 'Participation' })}
      ${select('role', 'Role', { '': 'All roles', ...Object.fromEntries(orderedRoles(rows.map((r) => r.role)).map((k) => [k, roles[k]])) })}
      ${select('kind', 'Activity type', { '': 'All types', ...Object.fromEntries(rows.map((r) => [r.kind, types[r.kind]])) })}
    </div>
    <p><output>${grouped.length} activities</output> · Matching activities show all roles together. Choose which roles to export on the next page.</p>
    ${years(rows, true)}
  </div>`
}

function combinedCitation(group) {
  const first = group[0]
  if (group.length === 1 || group.some((r) => r.issued_name !== first.issued_name))
    return group.map(bibliography).join('\n')
  const links = group.filter((r) => r.visible).map(url)
  return [
    first.issued_name +
      ' (' +
      year(first) +
      '). ' +
      roleNames(group.map((r) => r.role)) +
      ', ' +
      first.title +
      '. Theory, Model, Measurement Network.',
    ...links,
  ].join(' ')
}

export function awaitingReview({ pending, needsReviewer, ownerReady }, showActions = false) {
  if (!pending?.length) return null
  if (app.state.owner) {
    const { me } = app.state
    return html`<section class="pending-roles">
      <h3>Review your own service</h3>
      <p>You can approve each role yourself or leave it for another coordinator.
        TMM keeps an internal approval log. The verification page indicates when a second approval was not required.</p>
      ${!ownerReady && html`<p><strong>Sign in once after your appointment as network owner to approve your roles.</strong></p>`}
      ${events(pending).map((group) => html`<div class="owner-event">
        <p><a href=${eventUrl(group[0])}>${group[0].title}</a> · ${date(group[0].starts)}</p>
        ${group.map((r) => html`<div class="owner-role">
          <div>
            <strong>${roles[r.role]}</strong>
            ${showActions && html`<p>${me.name}${r.affiliation ? ' · ' + r.affiliation : ''}<br />${r.detail}</p>`}
          </div>
          ${showActions && ownerReady && act('Approve and issue privately', 'approveOwnRecord',
            { record: r.id, profileVersion: me.profile_version }, 'line',
            'Approve your own ' + roles[r.role] + ' role for ' + r.title + '? Your approval will be logged. The certificate will stay private until you share it.')}
        </div>`)}
      </div>`)}
      ${!showActions && html`<a href="#records">Review roles →</a>`}
    </section>`
  }
  return html`<section class="pending-roles">
    <h3>Awaiting independent review</h3>
    ${events(pending).map(
      (group) =>
        html`<p>
          <strong>${group.map((r) => roles[r.role]).join(' · ')}</strong><br />
          <a href=${eventUrl(group[0])}>${group[0].title}</a> · ${date(group[0].starts)}
        </p>`,
    )}
    <p>
      ${
        needsReviewer
          ? 'TMM needs a second coordinator to review your roles. You cannot approve your own service.'
          : 'Another coordinator must confirm your roles before you can accept them.'
      }
      You can download each certificate after you accept it.
    </p>
  </section>`
}

export async function records(selected, page) {
  const recognition = page ?? await api('records')
  const { records: rows } = recognition
  const active = rows.filter((r) => r.state === 'issued' || r.state === 'offered')
  const history = rows.filter((r) => !active.includes(r))
  return html`<div class="title-row">
      ${heading('Certificates', html`Download proof of academic service or participation. <a href="/community/recognition/#downloads">Guide to badges and downloads →</a>`)}
      ${active.some((r) => r.state === 'issued') && html`<a href="#statement" class="line">Prepare service record →</a>`}
    </div>
    ${app.state.profileGuide === 'linked' && profileReminder()}
    ${awaitingReview(recognition, true)}
    ${
      active.length
        ? archive(active)
        : !recognition.pending?.length &&
          html`<section class="aside">
            <h2>No certificates ready yet</h2>
            <p>
              The event program or a badge can show your role. A coordinator checks the contribution before
              offering you a certificate. Accept it here to unlock your PDF and service record.
            </p>
            <a href="/contact/">Ask about a missing contribution →</a>
          </section>`
    }
    ${active.some(r => r.visible || r.link_expires) && fold('Manage certificate sharing',html`
      <p>${active.filter(r=>r.visible).length} public certificates · ${active.filter(r=>r.link_expires).length} active review links</p>
      ${act('Stop sharing certificates','hideCertificates',{person:app.state.me.id},'link',
        'Disable all public and temporary certificate links? Your profile, event programs and downloaded copies will remain.')}`)}
    ${history.length > 0 && fold('Declined and revoked records', years(history),history.some(r=>r.id===selected))}
    ${!rows.some((r) => r.inaugural) && ['member', 'guest'].includes(app.state.me.status) && attendanceHelp()}
    ${app.state.me.status === 'guest' && html`<p>You can keep these records as a guest. To take part in member activities, <a href="#join">join TMM for free</a>.</p>`}
    <p class="separated">
      Checking a certificate you received? <a href="/verify/">Verify a certificate →</a>
    </p>`
}
const print = async (root) => {
  await document.fonts.ready
  const images = [...document.querySelectorAll(root + ' img')]
  if (images.some((img) => !img.src)) throw Error('Wait for the artwork to load.')
  await Promise.all(images.map((img) => img.decode()))
  window.print()
}
export async function statement(period, page) {
  const { records } = page ?? await api('records')
  const issued = records.filter((r) => r.state === 'issued' && (!period || String(year(r))===period))
  let combine=true
  if (!issued.length) return html`${heading('Academic service record','Accept an offered certificate before preparing your record.')}<a href="#records">Go to Certificates →</a>`
  const service = issued.filter(r=>!participation(r.role))
  const selected = new Set((service.length?service:issued).map((r) => r.id))
  const rows = () => issued.filter((r) => selected.has(r.id))
  let entries
  const entry = (group) => {
    const first = group[0]
    return html`<section class="entry">
      ${badge(group)}
      <div>
        <p class="eyebrow">${series(group)} · ${date(first.starts)}</p>
        <h3><a href=${eventUrl({ ...first, session_no: null })}>${first.title}</a></h3>
        ${group.map((r) => html`<div data-entry=${r.id}>
          <strong>${roles[r.role]}</strong>
          <p>${r.detail}</p>
          <p>${r.issued_name}${r.affiliation ? ' · ' + r.affiliation : ''} · Issued ${date(r.issued_at)}</p>
          ${r.visible && html`<a class="reference" href=${url(r)}>${url(r)}</a>`}
        </div>`)}
      </div>
    </section>`
  }
  // A changed selection needs new artwork, including in the printed copy.
  const drawEntries = () => render(
    events(rows()).map((group) => keyed(group.map((r) => r.id).join(','), entry(group))),
    entries,
  )
  const summary=()=>{
    const chosen=rows()
    const n=chosen.filter(r=>!participation(r.role)).length
    const text=n===chosen.length?'Academic service record':n?'Service and participation record':'Participation record'
    return text+(period?' · '+period:'')
  }
  const tally=()=>{
    const size=events(rows()).length
    return size+(size===1?' activity':' activities')+' · '+selected.size+(selected.size===1?' entry':' entries')+' selected'
  }
  function bulk(filter){
    selected.clear()
    const inputs=document.querySelectorAll('.statement-tools fieldset input')
    issued.forEach((r,i)=>{
      inputs[i].checked=filter(r)
      if(inputs[i].checked)selected.add(r.id)
    })
    update()
  }
  function update(e, r) {
    if(r){
      if (e.target.checked) selected.add(r.id)
      else selected.delete(r.id)
    }
    document.querySelector('.statement h2').textContent=summary()
    document.querySelector('.statement-tools output').textContent=tally()
    drawEntries()
    loadArt(entries)
    document
      .querySelectorAll('.statement-tools .exports button')
      .forEach((button) => (button.disabled = !selected.size))
    document.querySelector('.statement-empty').hidden = !!selected.size
  }
  return html`<a href="#records">← Certificates</a>
    ${heading('Academic service record', 'Choose entries for your CV or PDF. This selection does not change what is public.')}
    ${period && html`<p>${period} · <a href="#statement">Include other years →</a></p>`}
    ${!period && displayYear(issued).length>1&&html`<div class="actions">Export a year ${displayYear(issued).map(y=>html`<a href=${'#statement/'+y}>${y}</a>`)}</div>`}
    <div class="statement-tools">
      <fieldset><legend>Include in this copy</legend>
      <div class="actions">
        ${service.length>0&&service.length<issued.length&&btn('Academic service only',()=>bulk(r=>!participation(r.role)),'link')}
        ${btn('Select all',()=>bulk(()=>true),'link')}${btn('Clear selection',()=>bulk(()=>false),'link')}
      </div>
      ${issued.map(
        (r) => html`<label class="agree">
        <input type="checkbox" ?checked=${selected.has(r.id)} @change=${(e) => update(e, r)} /><span>${roles[r.role]} · ${r.title} (${year(r)})</span></label>`,
      )}
      </fieldset>
      <div><output aria-live="polite">${tally()}</output>
        <p>Only public certificates include a verification link. Private entries will be visible to anyone who receives your copy.</p>
        ${events(issued).some(g=>g.length>1) && html`<label class="agree"><input type="checkbox" checked @change=${e=>{combine=e.target.checked}}><span>Combine roles at the same activity in copied CV entries</span></label>`}
        <p>This summary groups issued roles by session. For independently verifiable proof, also send the original certificates.</p>
        <div class="actions exports">
          ${btn('Download record (PDF)',async()=>{
            if(selected.size>500)throw Error('Choose a year, select up to 500 entries or print a copy.')
            const {pdf}=await api('servicePdf',{records:[...selected]})
            const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(pdf),c=>c.charCodeAt(0))],{type:'application/pdf'}))
            download('TMM-record'+(period?'-'+period:'')+'.pdf',url)
            setTimeout(()=>URL.revokeObjectURL(url),30000)
          },'primary')}
          ${btn('Print or save PDF', () => print('.statement .entry:not([hidden])'),'link')}
          ${btn('Copy CV entries', async () => {
            await navigator.clipboard.writeText((combine?events(rows()).map(combinedCitation):rows().map(bibliography)).join('\n\n'))
            note('Selected CV entries copied.')
          })}
        </div></div>
    </div>
    <article class="statement">
      <p class="eyebrow">${app.state.local ? 'Local sample · ' : ''}Theory, Model, Measurement Network</p>
      <h2>${summary()}</h2>
      <p>Selected by the recipient. Check each public entry online or ask for a temporary link for a private entry.</p>
      <p class="statement-empty" hidden>Select at least one role to continue.</p>
      <div ${ref((el) => { if (el) { entries = el; drawEntries() } })}></div>
    </article>`
}
export async function certificate(id, publicOnly, access, proof, page) {
  let r, qr, result
  if (publicOnly) {
    result = access || (await api('verify', { record: id, proof }))
    r = result.record
    qr = result.qr
  } else {
    r = (page ?? await api('records')).records.find((r) => r.id === id && r.state === 'issued')
    if (r?.visible) ({ qr } = await api('verify', { record: id }))
  }
  if (!r) throw Error('This certificate is unavailable.')
  const copy = certificateText(r)
  const sample = result?.local || app.state.local
  const length = r.issued_name.length + r.affiliation.length + copy.title.length + copy.detail.length
  const density = length > 480 ? ' dense' : length > 155 ? ' compact' : ''
  const programme =
    r.inaugural && !r.session_no
      ? eventUrl(r) +
        (r.role === 'moderator' ? '#moderators' : ['lead', 'co'].includes(r.role) ? '#organizers' : '')
      : eventUrl(r)
  return html`${publicOnly && reviewStatus(result, !!access, roles[r.role])}
    <div class="actions">
      ${!publicOnly && html`<a href="#records">← Certificates</a>${pdfButton(r)}`}
      ${!access && result?.fileMatch !== false && btn('Print a copy', () => print('.certificate'), 'line')}
      <a href=${programme}>Event program ↗</a>
    </div>
    ${
      !publicOnly &&
      html`<p>
        Share the original PDF with
        ${
          r.visible
            ? html`<a href=${url(r)}>its verification page</a>`
            : html`a temporary review link from <a href="#records">Certificates → Sharing options</a>`
        }.
        Printing or resaving creates a copy that cannot pass the original file check.
      </p>`
    }
    ${access && html`<p class="aside">Shared for review until ${timestamp(access.expires)}. This certificate is not listed publicly.</p>`}
    <article class=${'certificate' + density}>
      <div class="cert-brand">
        <img class="seal" src="/images/identity/wordmark.svg" alt="TMM" width="137" height="42" />
        <span>${issuer}</span>
        ${sample && html`<b>Sample</b>`}
      </div>
      <div class="cert-title">
        <h1>Certificate of <strong>${copy.purpose}</strong></h1>
        <img src="/images/identity/engraving.svg" alt="" width="140" height="140" />
      </div>
      <div class="cert-body">
        <p>${attestation}</p>
        <h2>${r.issued_name}</h2>
        ${r.affiliation && html`<p class="cert-affiliation">${r.affiliation}</p>`}
        <p>${copy.verb}</p>
        <p class="cert-event">${copy.title}${r.inaugural ? ',' : ''}</p>
        <p>${copy.when}</p>
        ${copy.detail && html`<p class="cert-detail">${copy.detail}</p>`}
      </div>
      <div class="cert-issuer">
        <div><b>Issued by</b><strong>${issuer}</strong><span>contact@tmmpsych.org</span></div>
        <div><b>Date of issue</b>${copy.issued}</div>
      </div>
      <div class="cert-foot">
        ${qr && r.visible
          ? html`<div><b>Public verification</b>Certificate ID · ${r.id}
              <a href=${url(r)}>Check the original PDF at ${certificateHost}/verify/</a></div>
              <img class="qr" src=${qr} alt="Scan to verify this record at TMM" />`
          : html`<div><b>Private verification</b>${privateCheck}</div>`}
      </div>
      <div class="cert-copy">
        <span>${sample ? 'Local sample · Not a credential' : 'Copy · Verify the original PDF'}</span>
        <span>${certificateHost}</span>
      </div>
    </article>`
}
