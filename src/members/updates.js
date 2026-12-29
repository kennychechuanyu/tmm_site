import { html, app, api, act, heading, date, change, run } from './ui.js'

const messages = {
  connected: ['Your profile is connected', 'profile'],
  approved: ['Approved for planning', 'activities/applications'],
  declined: ['Your application or proposal was declined', 'activities/applications'],
  applicationClosed: ['Your session organizer application was closed', 'activities'],
  assigned: ['You have organizer access', 'activities'],
  unassigned: ['Your organizer access has ended', 'activities'],
  opened: ['Registration opened for your session', 'activities'],
  rescheduled: ['The session time changed', 'activities'],
  cancelled: ['The session was cancelled', 'activities'],
  bookingCancelled: ['The organizing team cancelled your booking', 'activities'],
  eventMessage: ['Session message', 'activities'],
  promoted: ['You moved from the waitlist to a confirmed place', 'activities'],
  offer: ['A certificate was offered for your review', 'records'],
  intro: ['You received an introduction request', 'board/introductions'],
  reply: ['Your introduction request received a reply', 'board/introductions'],
}
export async function updates(value, data) {
  const page = /^\d{1,5}$/.test(value) ? Number(value) : 0
  const { items, more } = data ?? await api('notices', { page })
  const unread = items.filter((n) => !n.read_at).map((n) => n.id)
  return html`${heading('Notifications', 'Only you can see these updates. Marking one as read leaves the request or record unchanged.')}
    ${unread.length > 0 && act('Mark this page as read', 'readNotices', { ids: unread })}
    ${items.length === 0 && html`<p>No updates yet.</p>`}
    ${items.map((n) => {
      const [message, route] = messages[n.kind] || ['Your TMM record changed', 'overview']
      const path = app.state.me.status === 'guest' ? 'records' : route
      const session = n.title && path === 'activities' && !['approved', 'declined'].includes(n.kind)
      const href = '#' + path + (session || n.kind === 'offer' ? '/' + (n.session || n.target) : '')
      const open = (e) => {
        if (n.read_at || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
        e.preventDefault()
        run(() => change('readNotices', { ids: [n.id] }, href.slice(1)))
      }
      return html`<div class="workspace-line">
        <div>
          <small>${!n.read_at && html`<strong>Unread · </strong>`}${date(n.created_at)}</small>
          <h3>
            <a href=${href} @click=${open}>${n.subject || message}${n.title ? ' · ' + n.title : ''} →</a>
          </h3>
          ${
            n.body &&
            html`<small>From ${n.sender}</small>
              <p class="prose-text">${n.body}</p>`
          }
        </div>
        ${!n.read_at && act('Mark as read', 'readNotices', { ids: [n.id] }, 'link')}
      </div>`
    })}
    <div class="actions">
      ${page > 0 && html`<a href=${'#updates/' + (page - 1)}>← Newer</a>`}
      ${more && html`<a href=${'#updates/' + (page + 1)}>Older →</a>`}
    </div>`
}
