import { profile } from './profile.js'
import { records, directory } from './records.js'
import { activities, manage } from './events.js'
import { overview } from './home.js'
import { settings } from './account.js'
import { board } from './community.js'
import { organize, interest } from './open-call.js'

export { login, connect, privacy } from './account.js'
export { activity } from './events.js'
export { updates } from './updates.js'

const coordination =
  (view) =>
  async (...args) =>
    (await import('./coordination.js'))[view](...args)
export const views = {
  overview,
  calendar: async () => (await import('./my-calendar.js')).myCalendar(),
  network: async () => (await import('./network.js')).network(),
  settings,
  profile,
  records,
  activities,
  manage,
  board,
  subscribers: async (id, selected) => (await import('./mailing.js')).subscribers(id, selected),
  membership: async () => (await import('./membership.js')).membership(),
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
