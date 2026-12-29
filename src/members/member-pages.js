import { profile } from './profile.js'
import { records, directory } from './records.js'
import { activity, activities, manage } from './events.js'
import { overview } from './home.js'
import { board } from './community.js'
import { organize, interest } from './open-call.js'
import { login, connect, privacy, settings } from './account.js'
import { updates } from './updates.js'

const coordination = () => import('./coordination.js')
const chunks = {
  signature: () => import('./mail-compose.js'),
  calendar: () => import('./my-calendar.js'),
  network: () => import('./network.js'),
  subscribers: () => import('./mailing.js'),
  membership: () => import('./membership.js'),
  reminders: () => import('./reminders.js'),
  finance: () => import('./finance.js'),
  queue: coordination,
  access: coordination,
  planning: coordination,
  changes: coordination,
}

// Fetch just the requested module alongside its page data. No member data is
// kept in these modules or reused by the next navigation.
export async function prepare(tab) {
  const section = tab === 'mailing' ? 'subscribers' : tab
  const extra = Object.hasOwn(chunks, section) ? await chunks[section]() : null
  return {
    login,
    connect,
    privacy,
    settings,
    activity,
    updates,
    views: {
      signature: () => extra.signatureSettings(),
      overview: ({ page }) => overview(page),
      calendar: ({ page }) => extra.myCalendar(page),
      network: ({ page }) => extra.network(page),
      profile: ({ page }) => profile(page),
      records: ({ id, page }) => records(id, page),
      activities: ({ id, selected, page }) => activities(id, selected, page),
      manage: ({ id, selected, page }) => manage(id, selected, page),
      board: ({ id, page }) => board(id, page),
      subscribers: ({ id, selected, page }) => extra.subscribers(id, selected, page),
      membership: ({ page }) => extra.membership(page),
      queue: ({ id, selected, page }) => extra.inbox(id, selected, page),
      access: ({ id, page }) => extra.access(id, page),
      planning: ({ id, page }) => extra.planning(id, page),
      changes: ({ page }) => extra.changes(page),
      reminders: ({ page }) => extra.reminders(page),
      finance: ({ page }) => extra.finance(page),
      directory: ({ page }) => directory(undefined, page),
      organize: ({ id }) => organize(id),
      interest: ({ id }) => interest(id),
    },
  }
}
