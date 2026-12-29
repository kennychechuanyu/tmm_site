import { html, app, act, nothing } from './ui.js'

const memberTabs = {
  overview: 'Home',
  calendar: 'My calendar',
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
  network: 'Network overview',
  reminders: 'Reminders',
  finance: 'Finances',
  changes: 'Recent changes',
}

function links(tabs, route) {
  return Object.entries(tabs).map(
    ([k, v]) => html`<a href=${'#' + k} aria-current=${route === k ? 'page' : nothing}>${v}</a>`,
  )
}

export function sections(label, tabs, active) {
  return html`<nav class="workspace-sections" aria-label=${label}>${links(tabs, active)}</nav>`
}

function toggleMenu(button, expanded) {
  button.setAttribute('aria-expanded', String(expanded))
  button.closest('nav').classList.toggle('expanded', expanded)
}

function closeMenu(event) {
  const button = event.currentTarget.querySelector('.workspace-menu')
  if (event.key === 'Escape' && button.getAttribute('aria-expanded') === 'true') {
    toggleMenu(button, false)
    button.focus()
  }
}

export function nav(route) {
  const { email, me, staff, membershipReviewer, membershipCount, unread } = app.state
  if (app.directory || !email) return null
  const member = me?.status === 'member'
  const team = staff && (Object.hasOwn(teamTabs, route) || route === 'manage' || route === 'membership')
  const inboxCount = (app.state.inboxCount || 0) + (membershipCount || 0)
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
      activity: 'activities',
      organize: 'activities',
      interest: 'activities',
      membership: team ? 'queue' : 'membership',
    }[route] || route
  const menu = {
    ...tabs,
    ...(app.state.mailSender && { subscribers: 'Mailing list' }),
    ...(membershipReviewer && !staff && { membership: 'Membership (' + membershipCount + ')' }),
    ...(['guest', 'left'].includes(me?.status) && { join: 'Membership' }),
  }
  const switchTo =
    staff &&
    html`<a class="workspace-switch" href=${team ? '#overview' : '#queue'}>
      ${team ? '← My TMM' : 'Coordination' + (inboxCount ? ' (' + inboxCount + ')' : '') + ' →'}</a
    >`
  return html`
    <nav class="tabs workspace-nav" aria-label=${team ? 'Coordination' : 'Member area'} @keydown=${closeMenu}>
      <div class="workspace-tools">
        <span class="workspace-name">${team ? 'Coordination' : 'My TMM'}</span>
        ${switchTo}
        ${['guest', 'member'].includes(me?.status) && !team && html`<a class="workspace-notices" href="#updates" aria-current=${route === 'updates' ? 'page' : nothing}>Notifications${unread ? ' (' + unread + ')' : ''}</a>`}
        <button
          type="button"
          class="link workspace-menu"
          aria-label="My TMM menu"
          aria-expanded="false"
          aria-controls="workspace-pages"
          @click=${({ currentTarget: button }) => toggleMenu(button, button.getAttribute('aria-expanded') !== 'true')}
        >
          Menu
        </button>
      </div>
      <div class="workspace-pages" id="workspace-pages">
        <div class="workspace-primary">${links(menu, current)}</div>
        <div class="workspace-account">
          <a href="#settings" aria-current=${route === 'settings' ? 'page' : nothing}>Settings</a>
          ${act('Sign out', 'logout', {}, 'link')}
        </div>
      </div>
    </nav>
    ${
      team &&
      current === 'queue' &&
      sections(
        'Review queues',
        {
          queue: 'Requests (' + app.state.inboxCount + ')',
          membership: 'Membership (' + membershipCount + ')',
        },
        route,
      )
    }
    ${
      member &&
      current === 'board' &&
      sections(
        'Community',
        {
          board: 'Community board',
          directory: 'Find people',
          'board/introductions': 'Introductions',
        },
        route === 'person' || route === 'directory'
          ? 'directory'
          : location.hash === '#board/introductions'
            ? 'board/introductions'
            : 'board',
      )
    }
  `
}
