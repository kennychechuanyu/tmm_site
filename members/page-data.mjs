import { z } from 'zod'
import { action, check, id, requireStaff } from './core.mjs'
import { peopleActions } from './people.mjs'
import { activityActions } from './activities.mjs'
import { recognitionActions } from './recognition.mjs'
import { communityActions } from './community.mjs'
import { networkActions } from './network.mjs'
import { workspaceActions } from './workspace.mjs'
import { mailingActions } from './mailing-list.mjs'
import { reminderActions } from './reminders.mjs'
import { financeActions } from './finance.mjs'

// A single authenticated navigation. Each view is a fixed read, never a list of
// operations supplied by the browser. The original handlers enforce their grants.
const reads = {
  overview: async (c) => ({
    recognition: await recognitionActions.records.handle(c),
    calendar: await activityActions.calendar.handle(c),
  }),
  records: (c) => recognitionActions.records.handle(c),
  profile: (c) => recognitionActions.records.handle(c),
  calendar: (c) => activityActions.calendar.handle(c),
  activities: (c) => activityActions.calendar.handle(c),
  board: (c) => communityActions.board.handle(c),
  directory: (c) => peopleActions.directory.handle(c, { publicOnly: false }),
  person: (c, d) => peopleActions.person.handle(c, { person: d.id, publicOnly: false }),
  updates: (c, d) => workspaceActions.notices.handle(c, { page: d.index ?? 0 }),
  manage: (c, d) => activityActions.dashboard.handle(c, { activity: d.id }),
  sessionRecord: (c, d) => activityActions.dashboard.handle(c, { activity: d.id, preferReport: true }),
  planning: (c) => {
    requireStaff(c)
    return activityActions.calendar.handle(c)
  },
  plans: async (c) => ({
    queue: await peopleActions.queue.handle(c, { section: 'plans' }),
    calendar: await activityActions.calendar.handle(c),
  }),
  queue: (c) => peopleActions.queue.handle(c, { section: 'queue' }),
  changes: (c) => peopleActions.queue.handle(c, { section: 'changes' }),
  access: (c) => peopleActions.peopleAccess.handle(c),
  membership: (c) => peopleActions.membershipQueue.handle(c),
  network: (c) => networkActions.networkOverview.handle(c),
  subscribers: (c) => mailingActions.mailingAdmin.handle(c),
  reminders: (c) => reminderActions.reminders.handle(c),
  finance: (c) => financeActions.finance.handle(c),
}

export const workspace = action(
  { section: z.enum(Object.keys(reads)), id: id.optional(), index: z.int().min(0).max(100000).optional() },
  async (c, d) => {
    check(
      ['person', 'manage', 'sessionRecord'].includes(d.section) === !!d.id &&
        (d.index === undefined || d.section === 'updates'),
      'Check the requested page.',
      400,
    )
    const state = await peopleActions.state.handle(c, d)
    if (!c.me) return { state }
    if (
      c.me.status !== 'member' &&
      d.section !== 'records' &&
      !(d.section === 'updates' && c.me.status === 'guest')
    )
      return { state }
    return { state, page: await reads[d.section](c, d) }
  },
)
