import { html, app, api, heading, frame, render, nothing, note } from './ui.js'
import { login, connect, settings, privacy } from './account.js'
import { profile, profileReminder } from './profile.js'
import {
  records,
  directory,
  certificate,
  loadArt,
  statement,
} from './records.js'
import { verificationHome, publicId } from './verification.js'
import { activities, activity, manage } from './events.js'
import { overview } from './home.js'
import { updates } from './updates.js'
import { nav } from './workspaces.js'
import { board } from './community.js'
import { organize, interest } from './open-call.js'

const coordination =
  (view) =>
  async (...args) =>
    (await import('./coordination.js'))[view](...args)
const views = {
  overview,
  settings,
  profile,
  records,
  activities,
  manage,
  board,
  queue: coordination('inbox'),
  access: coordination('access'),
  planning: coordination('planning'),
  changes: coordination('changes'),
  reminders: async () => (await import('./reminders.js')).reminders(),
  finance: async () => (await import('./finance.js')).finance(),
  directory,
  organize,
  interest,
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
    const previousPane = frame.querySelector('.review-pane')
    if (previousPane) previousPane.inert = true
    const listTop = frame.querySelector('.review-list')?.scrollTop || 0
    const state = app.directory || reviewing || verifying ? {} : await api('state')
    if (current !== revision) return
    if (app.state.view !== state.view) app.lastReview = app.enroll = app.newAddress = app.reviewLater = null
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
        ${profileReminder(true) || html`<a href="#profile">Edit your profile →</a>`}
        <p><a href="#records">View certificates →</a></p>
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
    else if (tab === 'records' && id) content = await records(id)
    else if (tab === 'updates' && ['guest', 'member'].includes(state.me.status)) content = await updates(id)
    else if (tab === 'statement') content = await statement(id)
    else if (tab === 'certificate') content = await certificate(id, false)
    else if (state.me.status !== 'member') {
      tab = 'records'
      content = await records()
    } else if (tab === 'person') content = await directory(id)
    else {
      if (!Object.hasOwn(views, tab)) tab = 'overview'
      const withId = ['manage', 'activities', 'board', 'organize', 'interest', 'queue', 'planning'].includes(tab)
      content = await views[tab](withId ? id : undefined, selected)
    }
    if (current !== revision) return
    render(nothing, frame)
    render(
      html` ${state.local && html`<div class="sample">Local preview · Mail is captured locally · Records are samples</div>`}
      ${nav(tab)}${content}`,
      frame,
    )
    loadArt()

    const selectedReview = frame.querySelector('.review-entry[aria-current="true"]')
    if (tab==='queue' && selectedReview && matchMedia('(min-width:781px)').matches) {
      const list = frame.querySelector('.review-list')
      list.scrollTop = listTop
      if (id && selectedReview.id === 'request-'+id) {
        const rect = selectedReview.getBoundingClientRect()
        const bounds = list.getBoundingClientRect()
        if (rect.top < bounds.top || rect.bottom > bounds.bottom) list.scrollTop += rect.top - bounds.top
      }
    }
    const selectedRecord =
      tab === 'records' &&
      id &&
      [...frame.querySelectorAll('[data-record]')].find((el) => el.dataset.record === id)
    const previous = tab === 'directory' && app.peopleSearch?.returnTo
    const card = previous && document.getElementById(previous.id)
    if (tab !== 'person' && app.peopleSearch) delete app.peopleSearch.returnTo
    if (card && !card.hidden && (!route || route === 'directory')) {
      const top = window.scrollY + card.getBoundingClientRect().top - previous.top
      window.scrollTo({ top, behavior: 'instant' })
      card.querySelector('h3 a')?.focus({ preventScroll: true })
    } else if (selectedRecord) {
      selectedRecord.closest('.record-group').open = true
      selectedRecord.scrollIntoView({ block: 'center' })
    } else if (tab === 'queue' && id && document.querySelector('.focused .review-pane')) {
      const pane = document.querySelector('.review-pane')
      pane.focus({ preventScroll: true })
      if (matchMedia('(max-width: 780px)').matches) pane.scrollIntoView({ block: 'start' })
      else if (pane.getBoundingClientRect().top < 0) document.querySelector('.inbox-grid').scrollIntoView()
    } else if (tab === 'queue' && !id && app.lastReview && document.getElementById(app.lastReview)) {
      const row = document.getElementById(app.lastReview)
      if (row.closest('details')) row.closest('details').open = true
      row.focus({ preventScroll: true })
      row.scrollIntoView({ block: 'nearest' })
      app.lastReview = null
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
