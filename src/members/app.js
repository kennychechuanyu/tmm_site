import { html, app, api, act, heading, frame, render, nothing, note, date } from './ui.js'
import { login, connect, settings, privacy } from './account.js'
import { profile } from './profile.js'
import {
  records,
  directory,
  certificate,
  loadArt,
  roles,
  statement,
  badge,
  events as groupEvents,
  series,
  status,
  awaitingReview,
} from './records.js'
import { verificationHome, publicId } from './verification.js'
import { activities, activity, manage } from './events.js'
import { board, queue } from './community.js'
import { organize, interest } from './open-call.js'

function portrait(me) {
  const initials = me.name
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0])
    .join('')
    .toUpperCase()
  return html`<div class="portrait-frame" aria-hidden="true">
    ${me.photo ? html`<img class="portrait" src=${me.photo} alt="">` : html`<span class="portrait initials">${initials}</span>`}
  </div>`
}
async function overview() {
  const { me, reminder } = app.state
  const [recognition, { events }] = await Promise.all([api('records'), api('calendar')])
  const { records } = recognition
  const offers = records.filter((r) => r.state === 'offered')
  const issued = records.filter((r) => r.state === 'issued')
  const listed = issued.filter((r) => r.visible).length
  const limited = issued.filter((r) => r.link_expires).length
  const active = events.filter((e) => new Date(e.ends) > new Date() && e.state === 'open').reverse()
  const mine = active.filter(
    (e) => e.assigned || ['waitlist', 'registered', 'interested'].includes(e.booking),
  )
  const upcoming = mine.length ? mine : active
  return html`<section class="overview">
    <div class="member-copy">
      <p class="eyebrow">Theory, Model, Measurement · ${app.state.owner ? 'Network owner' : 'Member'}</p>
      <h1>${me.name}</h1>
      <p>${[me.profile.position, me.institution].filter(Boolean).join(' · ')}</p>
      <div class="actions"><a href="#profile">Edit your profile →</a><a href="/community/">How TMM works →</a></div>
    </div>
    ${portrait(me)}
  </section>
  ${app.state.staff && html`<div class="actions"><a href="#queue">Coordination →</a><a href="#reminders">Team reminders →</a><a href="#finance">Finances →</a></div>`}
  ${reminder?.due > 0 && html`<a class="attention" href="#reminders">
    <span>${reminder.title} · Follow up ${date(reminder.followUp)}</span>
    <b>${reminder.due === 1 ? 'Review reminder' : 'Review ' + reminder.due + ' reminders'} →</b></a>`}
  ${app.state.claimCount > 0 && html`<a class="attention" href="#queue">
    <span>${app.state.claimCount === 1 ? 'One profile claim needs your review.' : app.state.claimCount + ' profile claims need your review.'}</span>
    <b>Review profile claims →</b></a>`}
  ${
    offers.length > 0 &&
    html`<a href="#records" class="attention">
    <span>${offers.length === 1 ? 'One role needs your review.' : offers.length + ' roles need your review.'} Check the details before accepting.</span>
    <b>Review now →</b></a>`
  }
  <div class="home-columns">
    <section>
      <div class="section-top">
        <h2>Certificates &amp; service record</h2>
        <a href="#records">View certificates →</a>
      </div>
      ${awaitingReview(recognition)}
      ${
        issued.length
          ? html`<div class="highlights">
                ${groupEvents(issued).slice(0, 4).map((group) => html`<article class="brief">
                  <a class="stamp" href=${group.length > 1 ? '#records' : '#certificate/' + group[0].id}
                    aria-label=${'View certificates for ' + group[0].title}>${badge(group)}</a>
                  <div>
                    <p class="eyebrow">${series(group)} · ${date(group[0].starts)}</p>
                    <h3>${group[0].title}</h3>
                    ${group.map((r) => html`<div class="brief-role">
                      <a href=${'#certificate/' + r.id}>${roles[r.role]} →</a>
                      <span class=${'scope-label ' + (r.visible ? 'published' : '')}>${status(r)}</span>
                    </div>`)}
                  </div>
                </article>`)}
              </div>
              <a class="line" href="#statement">Prepare service record →</a>`
          : !offers.length &&
            !recognition.pending?.length &&
            html`<p>
              No certificates yet. A coordinator checks your contribution first. Once you accept the offer,
              you can download a certificate or prepare a service record.
            </p>`
      }
      ${
        !issued.length &&
        html`<section class="next-links">
          <h2>Take part in TMM</h2>
          <a href="#directory">Find researchers by interest or method <span>→</span></a>
          <a href="#board/post">Share a question or find a collaborator <span>→</span></a>
          <a href="#activities/propose">Propose an activity <span>→</span></a>
        </section>`
      }
    </section>
    <section class="member-aside">
      <h2>What others can see</h2>
      <dl class="facts">
        <div><dt>Directory profile</dt><dd>${{ private: 'Only me', members: 'Members', public: 'Everyone' }[me.visibility]}</dd></div>
        <div><dt>Public certificates</dt><dd>${listed || 'None'}</dd></div>
        <div><dt>Active review links</dt><dd>${limited || 'None'}</dd></div>
      </dl>
      <div class="actions">
        <a href=${'/people/#person/' + me.id}>View in People →</a>
        ${
          (!!listed || !!limited) &&
          act(
            'Stop sharing certificates',
            'hideCertificates',
            { person: me.id },
            'link',
            'Disable all public and temporary certificate links? Your profile, event programs and downloaded copies will remain.',
          )
        }</div>
      <h2>${mine.length ? 'My next activities' : 'Activities'}</h2>
      ${
        upcoming.length
          ? upcoming
              .slice(0, 3)
              .map(
                (e) =>
                  html`<article class="row"><p class="eyebrow">${date(e.starts)} · ${e.assigned ? 'Organizer' : e.booking || 'Open'}</p><a href=${'#activities/' + e.id}>${e.title}</a></article>`,
              )
          : html`<p>No sessions scheduled yet. <a href="/activities/">Explore activities seeking organizers →</a></p>`
      }
      <div class="actions"><a href="#activities">My activities →</a><a href="#board">Community board →</a></div>
    </section>
  </div>`
}
const views = {
  overview,
  settings,
  profile,
  records,
  activities,
  manage,
  board,
  queue,
  reminders: async () => (await import('./reminders.js')).reminders(),
  finance: async () => (await import('./finance.js')).finance(),
  directory,
  organize,
  interest,
}
function nav(route) {
  const { email, me, staff } = app.state
  if (app.directory || !email) return nothing
  const tabs =
    me?.status === 'member'
      ? {
          overview: 'My TMM',
          profile: 'Profile',
          records: 'Certificates',
          activities: 'My activities',
          directory: 'Directory',
          board: 'Board',
        }
      : me
        ? { records: 'Certificates' }
        : { claim: 'Connect a record' }
  if (staff) tabs.queue = 'Coordination'
  tabs.settings = 'Settings'
  return html`<nav class="tabs" aria-label="Member area">
    ${Object.entries(tabs).map(([k, v]) => html`<a href=${'#' + k} aria-current=${route === k ? 'page' : nothing}>${v}</a>`)}
    ${act('Sign out', 'logout', {}, 'link')}
  </nav>`
}
let revision = 0,
  reviewKey = '',
  expiryTimer,
  sessionTimer
const resetView = () => {
  clearTimeout(expiryTimer)
  document.querySelectorAll('dialog.review-link').forEach((el) => el.remove())
}
app.expire = () => {
  revision++
  clearTimeout(sessionTimer)
  resetView()
  app.dirty = false
  app.state = {}
  app.peopleSearch = null
  app.auth = app.enroll = app.newAddress = null
  app.invitation = reviewKey = ''
  note()
  render(html`<a href="/my-tmm/">Your session has ended. Sign in again.</a>`, frame)
}
function endReview() {
  reviewKey = ''
  app.fileProof = undefined
  render(html`<p class="aside">This review link has expired. Ask the recipient for a new one.</p>`, frame)
}
app.load = async (proof) => {
  const current = ++revision
  app.fileProof = proof
  note()
  resetView()
  const raw = location.hash.slice(1)
  if (!app.verifier && raw.startsWith('review=')) {
    reviewKey = raw.slice(7)
    history.replaceState(null, '', location.pathname + '#review')
  } else if (raw !== 'review') reviewKey = ''
  if (!app.verifier && raw.startsWith('claim=')) {
    app.invitation = raw.slice(6)
    history.replaceState(null, '', location.pathname + '#claim')
  }
  const [route, id, selected] = location.hash.slice(1).split('/')
  let tab = app.verifier ? 'verify' : route
  if (tab !== 'settings') {
    app.enroll = null
    app.newAddress = null
  }
  if (app.directory) tab = route === 'person' ? 'person' : 'directory'
  try {
    const reviewing = tab === 'review'
    const verifying = tab === 'verify'
    if (verifying || reviewing) render(nothing, frame)
    const state = app.directory || reviewing || verifying ? {} : await api('state')
    if (current !== revision) return
    if (app.state.view !== state.view) app.enroll = app.newAddress = null
    app.state = state
    clearTimeout(sessionTimer)
    if (state.view) sessionTimer = setTimeout(app.expire, state.expiresIn)
    let content
    if (reviewing) {
      if (!reviewKey) throw Error('Open the original link to review this certificate.')
      const access = await api('verifyLink', { key: reviewKey, proof })
      if (current !== revision) return
      state.local = access.local
      if (access.remaining <= 0) {
        endReview()
        return
      }
      const end = Date.now() + access.remaining
      const expire = () => {
        if (current !== revision) return
        const delay = end - Date.now()
        if (delay <= 0) endReview()
        else expiryTimer = setTimeout(expire, Math.min(delay, 86400000))
      }
      expire()
      content = await certificate(null, true, access)
    } else if (tab === 'privacy') content = privacy()
    else if (verifying) {
      const value = app.verifier ? raw : raw.slice('verify/'.length)
      content = value ? await certificate(publicId(value), true, null, proof) : verificationHome()
    } else if (tab === 'activity') content = await activity(id)
    else if (app.directory) content = await directory(tab === 'person' ? id : null)
    else if (!state.email) {
      app.next = location.hash.slice(1)
      content = login()
    } else if (tab === 'settings') content = settings()
    else if (tab === 'attendance' && state.me) {
      tab = 'records'
      content = await records()
    }
    else if (tab === 'claim' && state.me?.status === 'member') {
      content = html`${heading('Your profile is connected', state.me.name)}
        <p>Use this account to manage your details and review your contributions.</p>
        <div class="actions"><a href="#profile">Edit your profile →</a><a href="#records">View certificates →</a></div>
        <p>Need help with another record? <a href="#settings">Request a review in Settings</a>.</p>`
    }
    else if (!state.me) {
      tab = 'claim'
      content = await connect()
    } else if (
      ['guest', 'left'].includes(state.me.status) &&
      (['join', 'board', 'organize', 'interest'].includes(tab) ||
        (tab === 'activities' && ['propose', 'schedule'].includes(id)))
    )
      content = await connect()
    else if (tab === 'statement') content = await statement()
    else if (tab === 'certificate') content = await certificate(id, false)
    else if (state.me.status !== 'member') {
      tab = 'records'
      content = await records()
    } else if (tab === 'person') content = await directory(id)
    else {
      if (!Object.hasOwn(views, tab)) tab = 'overview'
      const withId = ['manage', 'activities', 'board', 'organize', 'interest'].includes(tab)
      content = await views[tab](withId ? id : undefined, selected)
      if (tab === 'finance' || tab === 'reminders') tab = 'queue'
      if (['organize', 'interest'].includes(tab)) tab = 'activities'
    }
    if (current !== revision) return
    render(nothing, frame)
    render(
      html` ${state.local && html`<div class="sample">Local preview · Mail is captured locally · Records are samples</div>`}
      ${nav(['statement', 'certificate'].includes(tab) ? 'records' : tab)}${content}`,
      frame,
    )
    loadArt()

    const previous = tab === 'directory' && app.peopleSearch?.returnTo
    const card = previous && document.getElementById(previous.id)
    if (tab !== 'person' && app.peopleSearch) delete app.peopleSearch.returnTo
    if (card && !card.hidden && (!route || route === 'directory')) {
      const top = window.scrollY + card.getBoundingClientRect().top - previous.top
      window.scrollTo({ top, behavior: 'instant' })
      card.querySelector('h3 a')?.focus({ preventScroll: true })
    } else if (tab === 'manage' && selected && document.getElementById('duty-' + selected))
      document.getElementById('duty-' + selected).scrollIntoView()
    else if (app.directory && route && !['directory', 'person'].includes(route))
      document.getElementById(route)?.scrollIntoView()
    else window.scrollTo({ top: 0, behavior: 'instant' })
  } catch (err) {
    if (current !== revision) return
    if (tab === 'verify') {
      render(verificationHome(err.message), frame)
      window.scrollTo({ top: 0, behavior: 'instant' })
      return
    }
    render(
      html`${nav(tab)}
        <p class="aside">${err.message}</p>
        <a href="/my-tmm/">Return to My TMM</a> · <a href="/contact/">Contact us</a>`,
      frame,
    )
  }
}
if (frame) {
  frame.replaceChildren()
  render(
    html`<p role="status">
      ${app.directory ? 'Loading the directory…' : app.verifier ? 'Checking TMM records…' : 'Loading My TMM…'}
    </p>`,
    frame,
  )
  if (!app.directory && !app.verifier && location.protocol !== 'file:' && 'BroadcastChannel' in window) {
    app.channel = new BroadcastChannel('tmm-account')
    app.channel.onmessage = ({ data }) => {
      if (!app.state.email || data !== 'signed-out') return
      app.expire()
      history.replaceState(null, '', '/my-tmm/')
      location.reload()
    }
  }
  window.addEventListener('beforeunload', (event) => {
    if (app.dirty) {
      event.preventDefault()
      event.returnValue = true
    }
  })
  window.addEventListener('hashchange', (event) => {
    if (app.dirty && !confirm('Leave the profile editor and discard your unsaved changes?')) {
      history.replaceState(null, '', event.oldURL)
      return
    }
    app.dirty = false
    app.load()
  })
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) app.load()
  })
  window.addEventListener('pagehide', () => {
    revision++
    resetView()
    app.fileProof = undefined
    reviewKey = ''
    render(nothing, frame)
  })
  document.addEventListener('visibilitychange', async () => {
    if (
      (location.hash === '#review' && reviewKey) ||
      location.hash.startsWith('#verify/') ||
      (app.verifier && location.hash)
    ) {
      if (document.hidden) {
        revision++
        render(nothing, frame)
      } else app.load(app.fileProof)
      return
    }
    if (!app.state.view || document.hidden) return
    const current = revision
    try {
      const latest = await api('sessionStatus')
      if (
        current === revision &&
        (latest.status !== app.state.me?.status || latest.staff !== app.state.staff || latest.owner !== app.state.owner)
      )
        await app.load()
    } catch {
      if (current === revision) app.expire()
    }
  })
  app.load()
}
