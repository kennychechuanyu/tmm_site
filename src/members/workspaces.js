import { html, app, act, nothing } from './ui.js'

const memberTabs = {
  overview: 'Home',
  activities: 'Activities',
  records: 'Certificates',
  board: 'Community',
  profile: 'Profile',
}
const teamTabs = {
  queue: 'Inbox',
  planning: 'Activities',
  access: 'People',
  subscribers: 'Mailing list',
  reminders: 'Reminders',
  finance: 'Finances',
  changes: 'Recent changes',
}
const community = {
  board: 'Community board',
  directory: 'Find people',
  'board/introductions': 'Introductions',
}

function links(tabs, route) {
  return Object.entries(tabs).map(
    ([k, v]) => html`<a href=${'#' + k} aria-current=${route === k ? 'page' : nothing}>${v}</a>`,
  )
}
export function nav(route) {
  const { email, me, staff } = app.state
  const inboxCount = (app.state.inboxCount || 0) + (app.state.membershipCount || 0)
  if (app.directory || !email) return null
  const member = me?.status === 'member'
  const team = staff && (Object.hasOwn(teamTabs, route) || route === 'manage' || route === 'membership')
  const tabs = team
    ? teamTabs
    : member
      ? memberTabs
      : me
        ? { records: 'Certificates' }
        : { claim: 'Connect a record' }
  const current =
    {
      statement: 'records',
      certificate: 'records',
      person: 'board',
      directory: 'board',
      manage: team ? 'planning' : 'activities',
      organize: 'activities',
      interest: 'activities',
    }[route] || route
  return html`
    <nav class="tabs workspace-nav" aria-label=${team ? 'Coordination' : 'Member area'}>
      ${
        staff &&
        html`<a class="workspace-switch" href=${team ? '#overview' : '#queue'}>
        ${team ? '← My TMM' : 'Coordination' + (inboxCount ? ' (' + inboxCount + ')' : '') + ' →'}</a>`
      }
      ${links(tabs, current)}
      ${app.state.membershipReviewer && (team || !staff) && links({membership:'Membership ('+app.state.membershipCount+')'},current)}
      ${['guest','left'].includes(me?.status) && links({join:'Membership'},current)}
      <div class="workspace-account">
        ${['guest', 'member'].includes(me?.status) && !team && html`<a href="#updates" aria-current=${route === 'updates' ? 'page' : nothing}>Notifications${app.state.unread ? ' (' + app.state.unread + ')' : ''}</a>`}
        <a href="#settings" aria-current=${route === 'settings' ? 'page' : nothing}>Settings</a>
        ${act('Sign out', 'logout', {}, 'link')}
      </div>
    </nav>
    ${
      member &&
      current === 'board' &&
      html`<nav class="community-nav" aria-label="Community">
      ${links(community, route === 'person' || route === 'directory' ? 'directory' : location.hash === '#board/introductions' ? 'board/introductions' : 'board')}
    </nav>`
    }`
}
