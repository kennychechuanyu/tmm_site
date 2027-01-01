import { savedSignature } from './mail-content.mjs'
import { linkSession, notice, sessionNotice } from './workspace.mjs'
import { checkReviewRevision } from './coordination.mjs'
import { notify, notifyRegistered } from './mail.mjs'
import { z } from 'zod'
import {
  action,
  check,
  id,
  missing,
  requireMember,
  requireVerifiedSession,
  required,
  requireStaff,
} from './core.mjs'

const meetingUrl = z.union([
  z.literal(''),
  z
    .url({ protocol: /^https$/ })
    .max(2048)
    .refine((value) => {
      const url = new URL(value)
      return /^https:\/\//.test(value) && !url.username && !url.password && !/\s/.test(value)
    }),
])
const eventFields = {
  title: required(180),
  notes: required(2000),
  capacity: z.int().min(1).max(10000),
  kind: z.enum(['event', 'project', 'challenge', 'reading']),
  starts: z.iso.datetime(),
  ends: z.iso.datetime(),
}
const calendar =
  'id,title,notes,starts,ends,capacity,kind,state,inaugural,registration_paused,calendar_revision'
const event = async (c, activity) =>
  missing(await c.one('SELECT * FROM activity WHERE id=$1 FOR UPDATE', activity))
export async function managed(c, activity) {
  requireMember(c)
  check(c.managementLogin)
  const row = await event(c, activity)
  check(
    c.staff ||
      (await c.one(
        'SELECT 1 FROM organizer WHERE person=$1 AND activity=$2 AND expires>now()',
        c.me.id,
        activity,
      )),
  )
  return row
}
async function promote(c, a, direct) {
  if (a.state !== 'open' || a.registration_paused || a.starts <= new Date()) return
  const { count } = await c.one(
    `SELECT count(*)::int AS count FROM registration WHERE activity=$1 AND state='registered'`,
    a.id,
  )
  if (count < a.capacity) {
    const promoted = await c.all(
      `UPDATE registration SET state='registered' WHERE activity=$1 AND person IN
      (SELECT r.person FROM registration r JOIN person p ON r.person=p.id WHERE r.activity=$1 AND r.state='waitlist'
       AND p.status='member' ORDER BY r.entered,r.person LIMIT $2) RETURNING person`,
      a.id,
      a.capacity - count,
    )
    for (const row of promoted) {
      if (row.person !== direct) await notice(c, row.person, 'promoted', a.id)
      await notify(c, row.person, 'activity')
    }
  }
}
export async function cancelUpcoming(c, person) {
  const events = await c.all(
    `SELECT a.* FROM activity a JOIN registration r ON r.activity=a.id
    WHERE r.person=$1 AND a.starts>now() ORDER BY a.id FOR UPDATE OF a`,
    person,
  )
  for (const a of events) {
    await c.one(`UPDATE registration SET state='cancelled' WHERE activity=$1 AND person=$2`, a.id, person)
    await promote(c, a)
  }
}
function dates(d) {
  check(
    new Date(d.ends) > new Date(d.starts) && new Date(d.starts) > new Date(),
    'Enter a future start and a later end.',
    400,
  )
}
export const activityActions = {
  programme: action({}, async (c) => ({
    events: await c.all(`SELECT id,title,kind,starts,ends FROM activity
      WHERE state='open' AND ends>now() AND NOT inaugural ORDER BY starts,id LIMIT 200`),
  })),
  activity: action({ activity: id }, async (c, { activity }) => ({
    event: missing(
      await c.one(`SELECT ${calendar} FROM activity WHERE id=$1 AND state IN ('open','closed')`, activity),
    ),
  })),
  calendar: action({}, async (c) => {
    requireMember(c)
    const events = await c.all(
      `SELECT a.id,a.title,a.notes,a.starts,a.ends,a.capacity,a.kind,a.state,a.inaugural,a.registration_paused,a.calendar_revision,
      r.state AS booking,r.attended,t.registered AS report_registered,t.reported AS report_attendance,
      CASE WHEN r.state='waitlist' THEN (SELECT count(*)::int FROM registration q JOIN person pq ON pq.id=q.person
        WHERE q.activity=a.id AND q.state='waitlist' AND pq.status='member'
          AND (q.entered,q.person)<=(r.entered,r.person)) END AS position,
      (a.meeting_url IS NOT NULL AND a.state='open' AND a.ends>now() AND (r.state='registered' OR (o.person IS NOT NULL AND $3))) AS joining,
      EXISTS(SELECT 1 FROM recognition x WHERE x.activity=a.id AND x.person=$1 AND x.state='issued') AS recognized,
      (a.proposer=$1) AS mine, (o.person IS NOT NULL) AS assigned,
      (SELECT count(*)::int FROM registration WHERE activity=a.id AND state='registered') AS seats
      FROM activity a LEFT JOIN registration r ON r.activity=a.id AND r.person=$1
      LEFT JOIN organizer o ON o.activity=a.id AND o.person=$1 AND o.expires>now()
      LEFT JOIN session_report t ON t.activity=a.id AND a.inaugural AND a.state='closed'
        AND $3 AND ($2 OR o.person IS NOT NULL)
      WHERE a.state IN ('open','closed') OR a.proposer=$1 OR o.person IS NOT NULL OR r.person IS NOT NULL OR $2
      ORDER BY a.starts DESC`,
      c.me.id,
      c.staff,
      c.managementLogin,
    )
    const subscription = await c.one(
      `SELECT f.created_at FROM calendar_feed f JOIN membership m ON m.id=f.term
      WHERE f.person=$1 AND f.account=$2 AND m.person=f.person AND m.ended IS NULL`,
      c.me.id,
      c.user.id,
    )
    return { events, subscription }
  }),
  meeting: action({ activity: id }, async (c, { activity }) => {
    requireMember(c)
    return missing(
      await c.one(
        `SELECT a.meeting_url AS url FROM activity a
      WHERE a.id=$1 AND (EXISTS(SELECT FROM registration r WHERE r.activity=a.id AND r.person=$2 AND r.state='registered')
      OR ($3 AND EXISTS(SELECT FROM organizer o WHERE o.activity=a.id AND o.person=$2 AND o.expires>now())))
      AND a.state='open'
      AND a.ends>now() AND a.meeting_url IS NOT NULL`,
        activity,
        c.me.id,
        c.managementLogin,
      ),
    )
  }),
  setMeeting: action({ activity: id, url: meetingUrl }, async (c, { activity, url }) => {
    const a = await managed(c, activity)
    check(a.state === 'open' && a.ends > new Date(), 'This activity is not open.', 409)
    await c.one("UPDATE activity SET meeting_url=NULLIF($2,'') WHERE id=$1", activity, url)
    await notifyRegistered(c, activity)
    await c.audit(url ? 'meeting.set' : 'meeting.clear', activity)
    return { note: url ? 'Joining link saved for confirmed registrations.' : 'Joining link removed.' }
  }),
  propose: action({ ...eventFields, ticket: id.optional() }, async (c, d) => {
    requireMember(c)
    dates(d)
    const row = await c.one(
      `INSERT INTO activity(title,notes,kind,capacity,starts,ends,proposer)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      d.title,
      d.notes,
      d.kind,
      d.capacity,
      d.starts,
      d.ends,
      c.me.id,
    )
    if (d.ticket) await linkSession(c, d.ticket, row.id, true, true)
    await c.audit('propose', row.id)
    return { note: 'Proposal submitted for review.', activity: row.id }
  }),
  editEvent: action({ activity: id, ...eventFields }, async (c, d) => {
    const a = await managed(c, d.activity)
    dates(d)
    check(!a.inaugural && ['open', 'proposed'].includes(a.state) && a.starts > new Date())
    const { seats } = await c.one(
      `SELECT count(*)::int AS seats FROM registration WHERE activity=$1 AND state='registered'`,
      a.id,
    )
    check(d.capacity >= seats, 'Capacity is below the number of registered members.', 409)
    await c.one(
      `UPDATE activity SET title=$2,notes=$3,kind=$4,capacity=$5,starts=$6,ends=$7,calendar_revision=calendar_revision+1 WHERE id=$1`,
      a.id,
      d.title,
      d.notes,
      d.kind,
      d.capacity,
      d.starts,
      d.ends,
    )
    if (+a.starts !== Date.parse(d.starts) || +a.ends !== Date.parse(d.ends))
      await sessionNotice(c, a.id, 'rescheduled')
    await promote(c, { ...a, capacity: d.capacity })
    await notifyRegistered(c, a.id)
    await c.audit('edit', a.id)
    return { note: 'Activity saved. Review the updated date and capacity.' }
  }),
  decideEvent: action(
    { activity: id, state: z.enum(['open', 'cancelled', 'closed']) },
    async (c, { activity, state }) => {
      const a = await managed(c, activity)
      check(!a.inaugural && ['proposed', 'open'].includes(a.state))
      if (state === 'open') {
        requireStaff(c)
        check(a.proposer !== c.me.id && a.state === 'proposed' && a.starts > new Date())
      } else if (state === 'closed') check(a.state === 'open' && a.ends <= new Date())
      else check(a.starts > new Date() || a.state === 'proposed')
      await c.one(
        'UPDATE activity SET state=$2,calendar_revision=calendar_revision+1 WHERE id=$1',
        activity,
        state,
      )
      if (state !== 'open') {
        await c.one('UPDATE activity SET meeting_url=NULL WHERE id=$1', activity)
        await c.one(
          "UPDATE request SET resolved_at=now() WHERE target=$1 AND kind='organizer application' AND resolved_at IS NULL",
          activity,
        )
      }
      if (state === 'open' && a.proposer) await notice(c, a.proposer, 'opened', activity)
      if (state === 'cancelled') await sessionNotice(c, activity, 'cancelled')
      if (state === 'cancelled') await notifyRegistered(c, activity)
      if (state === 'cancelled')
        await c.one(`UPDATE registration SET state='cancelled' WHERE activity=$1`, activity)
      await c.audit('event.' + state, activity)
      return {}
    },
  ),
  grant: action(
    {
      activity: id,
      person: id,
      expires: z.iso.datetime(),
      ticket: id.optional(),
      revision: z.int().nonnegative().default(0),
    },
    async (c, d) => {
      requireStaff(c)
      requireVerifiedSession(c)
      const a = await event(c, d.activity)
      const until = new Date(d.expires)
      check(
        d.person !== c.me.id &&
          a.state !== 'cancelled' &&
          until > new Date() &&
          until - new Date() <= 366 * 86400000,
        'Choose another member and an expiry within a year.',
        400,
      )
      check(
        await c.one(
          `SELECT p.id FROM person p JOIN "user" u ON p.account=u.id WHERE p.id=$1 AND
      p.status='member' AND u."emailVerified" FOR UPDATE OF p`,
          d.person,
        ),
        'Choose an active member with a verified account.',
        409,
      )
      if (d.ticket) {
        check(a.state === 'open' && a.starts > new Date(), 'Applications have closed.', 409)
        missing(
          await c.one(
            `SELECT id FROM request WHERE id=$1 AND person=$2 AND target=$3
        AND kind='organizer application' AND resolved_at IS NULL FOR UPDATE`,
            d.ticket,
            d.person,
            d.activity,
          ),
        )
        await checkReviewRevision(c, d.ticket, d.revision)
      }
      await c.one(
        `INSERT INTO organizer(activity,person,expires) VALUES($1,$2,$3)
      ON CONFLICT(activity,person) DO UPDATE SET expires=excluded.expires`,
        a.id,
        d.person,
        d.expires,
      )
      await c.one(
        `UPDATE request SET resolved_at=now() WHERE kind='organizer application' AND person=$1
      AND target=$2 AND resolved_at IS NULL`,
        d.person,
        a.id,
      )
      await notice(c, d.person, 'assigned', a.id)
      await c.audit('grant.' + a.id, d.person)
      return { note: 'Organizer access assigned in My activities. No email sent.' }
    },
  ),
  unassign: action({ activity: id, person: id }, async (c, d) => {
    requireStaff(c)
    await event(c, d.activity)
    if (
      await c.one(
        'DELETE FROM organizer WHERE activity=$1 AND person=$2 RETURNING person',
        d.activity,
        d.person,
      )
    )
      await notice(c, d.person, 'unassigned', d.activity)
    await c.audit('unassign.' + d.activity, d.person)
    return {}
  }),
  register: action(
    { activity: id, state: z.enum(['interested', 'registered', 'cancelled']) },
    async (c, d) => {
      requireMember(c)
      const a = await event(c, d.activity)
      check(a.state === 'open' && a.starts > new Date(), 'Registration is closed.', 409)
      const row = await c.one('SELECT state FROM registration WHERE activity=$1 AND person=$2', a.id, c.me.id)
      if (['registered', 'waitlist'].includes(row?.state) && d.state !== 'cancelled')
        return { state: row.state }
      check(
        !a.registration_paused || d.state === 'cancelled',
        'Registration is paused. Please check back later.',
        409,
      )
      // All changes to the queue and capacity share the activity lock.
      await c.one(
        `INSERT INTO registration(activity,person,state) VALUES($1,$2,$3)
      ON CONFLICT(activity,person) DO UPDATE SET state=excluded.state, entered=clock_timestamp()`,
        a.id,
        c.me.id,
        d.state === 'registered' ? 'waitlist' : d.state,
      )
      await promote(c, a, c.me.id)
      return c.one('SELECT state FROM registration WHERE activity=$1 AND person=$2', a.id, c.me.id)
    },
  ),
  registrationGate: action({ activity: id, paused: z.boolean() }, async (c, d) => {
    const a = await managed(c, d.activity)
    check(
      a.state === 'open' && a.starts > new Date() && d.paused !== a.registration_paused,
      'Registration has changed or already ended. Refresh the activity.',
      409,
    )
    await c.one('UPDATE activity SET registration_paused=$2 WHERE id=$1', a.id, d.paused)
    if (!d.paused) await promote(c, { ...a, registration_paused: false })
    await c.audit(d.paused ? 'registration.pause' : 'registration.resume', a.id)
    return {
      note: d.paused
        ? 'Registration paused. Existing places are kept.'
        : 'Registration resumed. Available places have been allocated in waitlist order.',
    }
  }),
  cancelBooking: action(
    { activity: id, person: id, state: z.enum(['registered', 'waitlist']), entered: z.iso.datetime() },
    async (c, d) => {
      const a = await managed(c, d.activity)
      check(a.state === 'open' && a.starts > new Date(), 'Registration has ended.', 409)
      check(
        await c.one(
          `UPDATE registration SET state='cancelled' WHERE activity=$1 AND person=$2
      AND state=$3 AND entered=$4::timestamptz AND NOT attended RETURNING person`,
          a.id,
          d.person,
          d.state,
          d.entered,
        ),
        'This booking has changed. Refresh the activity.',
        409,
      )
      await notice(c, d.person, 'bookingCancelled', a.id)
      await notify(c, d.person, 'activity')
      await promote(c, a)
      await c.audit('registration.cancel.' + a.id, d.person)
      return { note: 'Booking cancelled. The member has been notified in My TMM.' }
    },
  ),
  dashboard: action({ activity: id }, async (c, { activity, preferReport }) => {
    const event = await managed(c, activity)
    if (event.ends <= new Date() || event.state !== 'open') delete event.meeting_url
    const report = event.inaugural && event.state === 'closed'
      ? await c.one(
          `SELECT registered,cancelled,reported,unidentified,listed,during,connections,linked,multiple
            FROM session_report WHERE activity=$1`,
          activity,
        )
      : null
    if (preferReport && report) {
      // The totals view does not need the directory, recognition records or mail settings.
      const { id, title, starts, ends, state } = event
      return { event: { id, title, starts, ends, state }, report }
    }
    const roster = await c.all(
      `SELECT p.id,p.name,p.institution,r.state,r.attended,
        to_char(r.entered,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS entered,
        CASE WHEN r.state='waitlist' THEN row_number() OVER (PARTITION BY r.state ORDER BY r.entered,r.person)::int END AS position
        FROM registration r
      JOIN person p ON p.id=r.person WHERE r.activity=$1 AND r.state IN ('registered','waitlist') ORDER BY r.state,r.entered,r.person`,
      activity,
    )
    const team = await c.all(
      `SELECT p.id,p.name,o.expires FROM organizer o JOIN person p ON p.id=o.person
      WHERE o.activity=$1 AND o.expires>now()`,
      activity,
    )
    const duties = await c.all(
      `SELECT r.id,r.person,r.role,r.state,r.detail,r.affiliation,p.name,r.issued_name,
      coalesce(r.approved_by=r.person,false) AS self_approved,EXISTS(SELECT 1 FROM recognition n WHERE n.replaces=r.id) AS superseded
      FROM recognition r JOIN person p ON p.id=r.person WHERE activity=$1
      AND (r.state<>'revoked' OR r.approved_by IS NOT NULL) ORDER BY p.name,r.role`,
      activity,
    )
    const candidates = c.staff
      ? await c.all(`SELECT p.id,p.name,p.institution,p.status,coalesce(u."emailVerified",false) AS eligible
      FROM person p LEFT JOIN "user" u ON u.id=p.account
      WHERE p.status IN ('guest','member') ORDER BY p.name`)
      : null
    const messages = await c.all(
      `SELECT m.id,m.subject,m.body,m.formatting,m.audience,m.created_at,m.recipients,m.opted_in,p.name,
      count(d.notice) FILTER(WHERE d.status='sent')::int AS sent,
      count(d.notice) FILTER(WHERE d.status='queued')::int AS queued,
      count(d.notice) FILTER(WHERE d.status IN ('sending','uncertain'))::int AS uncertain,
      count(d.notice) FILTER(WHERE d.status='skipped')::int AS skipped
      FROM event_message m JOIN person p ON p.id=m.author LEFT JOIN event_delivery d ON d.message=m.id
      WHERE m.activity=$1 GROUP BY m.id,p.name ORDER BY m.created_at DESC`,
      activity,
    )
    return { event, report, roster, team, duties, candidates, messages, mailSignature: await savedSignature(c) }
  }),
  attendance: action(
    { activity: id, person: id, attended: z.boolean(), entered: z.iso.datetime().optional() },
    async (c, d) => {
      const a = await managed(c, d.activity)
      check(a.starts <= new Date() && d.person !== c.me.id && ['open', 'closed'].includes(a.state))
      missing(
        await c.one(
          `UPDATE registration SET attended=$3 WHERE activity=$1 AND person=$2 AND state='registered'
         AND ($4::timestamptz IS NULL OR (entered=$4::timestamptz AND attended<>$3)) RETURNING person`,
          a.id,
          d.person,
          d.attended,
          d.entered,
        ),
      )
      await c.audit('attendance.' + a.id, d.person)
      return {}
    },
  ),
}
