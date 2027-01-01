import { html, app, api, heading, frame, render, nothing, note } from './ui.js'
import { profileReminder } from './profile.js'
import { records, directory, certificate, loadArt, statement } from './records.js'
import { verificationHome, publicId } from './verification.js'
import { nav } from './workspaces.js'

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
// Only request the data for this navigation. Never pass a claim, private link
// or other unrecognized fragment to the server as a page identifier.
async function pageData(tab, id, selected) {
  const section = tab || 'overview'
  if (['person', 'manage'].includes(section) && /^[a-f0-9-]{36}$/i.test(id)) {
    const record = section === 'manage' && (!selected || ['roster', 'messages'].includes(selected))
    return api('workspace', { section: record ? 'sessionRecord' : section, id })
  }
  if (section === 'updates')
    return api('workspace', { section, index: /^\d{1,5}$/.test(id) ? Number(id) : 0 })
  if (['statement', 'certificate', 'attendance'].includes(section))
    return api('workspace', { section: 'records' })
  if (section === 'planning' && id) return api('workspace', { section: 'plans' })
  if (['overview', 'calendar', 'records', 'profile', 'board', 'directory', 'queue', 'planning', 'access',
    'membership', 'network', 'subscribers', 'reminders', 'finance', 'changes'].includes(section)
    || (section === 'activities' && !['schedule', 'propose'].includes(id)))
    return api('workspace', { section })
  return { state: await api('state') }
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
  if (app.directory) {
    tab = route === 'person' ? 'person' : 'directory'
  }
  try {
    const reviewing = tab === 'review'
    const verifying = tab === 'verify'
    if (verifying || reviewing) {
      document.getElementById('workspace-start')?.remove()
      render(nothing, frame)
    }
    // A rapid second tap must not open the menu of a workspace being replaced.
    const previousNav = frame.querySelector('.workspace-nav')
    if (previousNav) previousNav.inert = true
    const previousPane = frame.querySelector('.review-pane')
    if (previousPane) previousPane.inert = true
    const listTop = frame.querySelector('.review-list')?.scrollTop || 0
    // People and certificate verification do not need the account, activity or board screens.
    const [{ state, page }, pages] = app.directory || reviewing || verifying
      ? [{ state: {} }, null]
      : await Promise.all([pageData(tab, id, selected), import('./member-pages.js').then((mod) => mod.prepare(tab))])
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
    } else if (tab === 'privacy') content = pages.privacy()
    else if (verifying) {
      const value = app.verifier ? raw : raw.slice('verify/'.length)
      content = value ? await certificate(publicId(value), true, null, proof) : verificationHome()
    } else if (tab === 'activity') content = await pages.activity(id)
    else if (app.directory) content = await directory(tab === 'person' ? id : null)
    else if (tab === 'mailing') content = await (await import('./mailing.js')).mailing(raw.split('/').slice(1))
    else if (!state.email) {
      app.next = location.hash.slice(1)
      content = pages.login()
    } else if (tab === 'settings') content = pages.settings()
    else if (tab === 'attendance' && state.me) {
      tab = 'records'
      content = await records(undefined, page)
    }
    else if (tab === 'claim' && state.me?.status === 'member') {
      content = html`${heading('Your profile is connected', state.me.name)}
        ${profileReminder(true) || html`<a href="#profile">Edit your profile →</a>`}
        <p><a href="#records">View certificates →</a></p>
        <p>Need help with another record? <a href="#settings">Request a review in Settings</a>.</p>`
    }
    else if (!state.me) {
      tab = 'claim'
      content = await pages.connect()
    } else if (
      ['guest', 'left'].includes(state.me.status) &&
      ['join', 'board', 'organize', 'interest', 'calendar', 'activities'].includes(tab)
    ) {
      tab = 'join'
      content = await pages.connect()
    } else if (tab === 'records' && id) content = await records(id, page)
    else if (tab === 'updates' && ['guest', 'member'].includes(state.me.status)) content = await pages.updates(id, page)
    else if (tab === 'statement') content = await statement(id, page)
    else if (tab === 'certificate') content = await certificate(id, false, null, null, page)
    else if (state.me.status !== 'member') {
      tab = 'records'
      content = await records(undefined, page)
    } else if (tab === 'person') content = await directory(id, page)
    else {
      const { views } = pages
      if (!Object.hasOwn(views, tab)) tab = 'overview'
      content = await views[tab]({ id, selected, page })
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
    if (app.directory) {
      render(html`<p class="aside" role="alert">${err.message}</p>
        <div class="actions">
          <button type="button" class="line" @click=${() => app.load()}>Try again</button>
          ${tab === 'person' && html`<a href="#directory">All people</a>`}
          <a href="/contact/">Contact us</a>
        </div>`, frame)
      return
    }
    if (tab === 'verify') {
      render(verificationHome(err.message), frame)
      window.scrollTo({ top: 0, behavior: 'instant' })
      return
    }
    render(nothing, frame)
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
    const discard = app.dirty === 'message'
      ? 'Leave this session and discard the unsent message?'
      : app.dirty === 'announcement' ? 'Discard the unsaved announcement?'
      : app.dirty === 'signature' ? 'Discard your unsaved signature?'
      : 'Leave the profile editor and discard your unsaved changes?'
    if (app.dirty && !confirm(discard)) {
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
    document.getElementById('people-start')?.remove()
    document.getElementById('workspace-start')?.remove()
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
        (latest.status !== app.state.me?.status || latest.staff !== app.state.staff || latest.mailSender !== app.state.mailSender || latest.owner !== app.state.owner)
      )
        await app.load()
    } catch {
      if (current === revision) app.expire()
    }
  })
  app.load()
}
