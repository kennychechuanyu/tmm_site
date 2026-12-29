import { html as template, nothing, render } from 'lit-html'
export { nothing, render }
export const html = (strings, ...values) =>
  template(strings, ...values.map((v) => (v === false ? nothing : v)))
export const app = {
  directory: document.querySelector('.portal')?.dataset.directory === 'yes',
  verifier: !!document.querySelector('.portal[data-verifier]'),
  state: {},
}
export const frame = document.querySelector('#member-frame')
const message = document.querySelector('#member-message')
let busy = false
export const note = (text = '', error = false) => {
  message.textContent = text
  message.className = error ? 'error' : ''
  if (text) message.focus()
}
export async function api(action, values = {}) {
  const anonymous = app.directory || app.verifier || action === 'verify' || action === 'verifyLink'
  const initial = document.getElementById(app.directory ? 'people-start' : 'workspace-start')
  const samePage = app.directory
    ? values.publicOnly && !values.portraits && (action === 'directory' || action === 'person') && initial?.person === values.person
    : action === 'workspace' && values.section === 'overview' && !app.state.view
  const pending = samePage && initial?.pending
  initial?.remove()
  const response = pending ? await pending : await fetch('/api/members', {
    method: 'POST',
    credentials: anonymous ? 'omit' : 'same-origin',
    cache: 'no-store',
    signal: app.directory ? AbortSignal.timeout?.(12000) : undefined,
    redirect: 'error',
    headers: {
      'Content-Type': 'application/json',
      ...(!anonymous && app.state.view && action !== 'state' ? { 'X-TMM-View': app.state.view } : {}),
    },
    body: JSON.stringify({ action, ...values }),
  }).catch((error) => {
    if (!app.directory) throw error
    return null
  })
  if (!response) throw Error(app.directory
    ? 'The directory could not be loaded. Check your connection and try again.'
    : 'My TMM could not be loaded. Check your connection and try again.')
  const data = await response.json().catch(() => ({}))
  if (app.directory && response.ok) {
    if (action === 'directory' && !Array.isArray(values.portraits ? data?.portraits : data?.people))
      throw Error('The directory could not be loaded. Please try again.')
    if (action === 'person' && (!data?.person || !Array.isArray(data.records)))
      throw Error('The profile could not be loaded. Please try again.')
  }
  if (!app.directory && response.status === 401) {
    app.expire()
  }
  if (!response.ok) throw Error(data.error || 'My TMM is currently unavailable. Try again later.')
  return data
}
export async function run(fn) {
  if (busy) return
  busy = true
  note()
  frame.setAttribute('aria-busy', 'true')
  try {
    await fn()
  } catch (error) {
    note(error.message, true)
  } finally {
    busy = false
    frame.removeAttribute('aria-busy')
  }
}
export const go = async (route) => {
  if (route !== undefined) history.pushState(null, '', '#' + route)
  await app.load()
}
export async function change(action, values = {}, route) {
  if (app.dirty === 'message' && action !== 'sendEventMessage' && !confirm('Discard the unsent session message?')) return
  if (app.dirty === 'announcement' && !['saveMailDraft','queueBulletin'].includes(action) &&
    !confirm('Discard the unsaved announcement?')) return
  const result = await api(action, values)
  if (['announcement','message'].includes(app.dirty)) app.dirty = false
  if (result.signedOut) {
    app.dirty = false
    app.channel?.postMessage('signed-out')
    if (result.warning) window.alert(result.warning)
    app.invitation = ''
    app.auth = null
    history.replaceState(null, '', '/my-tmm/')
    location.reload()
    return
  }
  await go(route)
  note(result.note)
}
export const btn = (label, fn, style = 'line') =>
  html`<button type="button" class=${style} @click=${() => run(fn)}>${label}</button>`
export const act = (label, action, values = {}, style = 'line', confirmText) =>
  btn(
    label,
    () => {
      if (!confirmText || confirm(confirmText)) return change(action, values)
    },
    style,
  )
export const text = (key, label, value = '', options = {}) => html`
  <label><span>${label}</span>
    <input name=${key} type=${options.type || 'text'} .value=${String(value ?? '')}
      ?required=${!options.optional} autocomplete=${options.auto || 'off'}
      maxlength=${options.max || 180} minlength=${options.min || 1} pattern=${options.pattern || nothing}
      inputmode=${options.mode || nothing} placeholder=${options.hint || nothing} />
  </label>`
export const email = (key = 'email', label = 'Sign-in email', value = '', optional = false) =>
  text(key, label, value, { type: 'email', auto: key === 'email' ? 'username' : 'off', optional, max: 254 })
export const area = (key, label, value = '', max = 1000, optional = false) => html`
  <label><span>${label}</span><textarea rows="4" name=${key} .value=${value ?? ''} maxlength=${max} ?required=${!optional}></textarea></label>`
export const select = (key, label, options, value) => html`
  <label><span>${label}</span><select name=${key} required>
    ${Object.entries(options).map(([k, v]) => html`<option value=${k} ?selected=${k === value}>${v}</option>`)}
  </select></label>`
export const agree = (label) =>
  html`<label class="agree"><input type="checkbox" required name="agree" /> <span>${label}</span></label>`
export const form = (submit, fields, handler, style = 'primary') => html`
  <form method="post" @submit=${(e) => {
    e.preventDefault()
    const data = Object.fromEntries(new FormData(e.currentTarget))
    if (data.agree) data.agree = true
    run(() => handler(data))
  }}>${fields}<button type="submit" class=${style}>${submit}</button></form>`
export const fold = (label, content, expanded = false) =>
  html`<details ?open=${expanded}><summary>${label}</summary>${content}</details>`
export const heading = (title, subtitle = '', tag = 'My TMM') => html`
  <div class="portal-head"><p class="eyebrow">${tag}</p><h1>${title}</h1>${subtitle && html`<p>${subtitle}</p>`}</div>`
export const date = (value) =>
  new Date(value).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
export const eventUrl = (r) =>
  r.inaugural
    ? '/events/interpretability-panel/' + (r.session_no ? '#session-' + r.session_no : '')
    : '/my-tmm/#activity/' + (r.activity || r.id)
export const external = (url, label) => {
  if (!url || !/^https?:\/\//i.test(url)) return nothing
  return html`<a target="_blank" rel="noopener noreferrer" href=${url}>${label}</a>`
}
export const download = (name, data) => {
  const a = document.createElement('a')
  a.href = data
  a.download = name
  a.click()
}
