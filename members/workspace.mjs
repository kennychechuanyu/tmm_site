import { z } from 'zod'
import { action, check, id, missing, requireStaff, requireVerifiedSession } from './core.mjs'
import { ideaKind, volunteerKind } from './open-call.mjs'

// A notification belongs to the account that held the profile at delivery.
// Keep correspondence, addresses, meeting links and review notes out of the feed.
export async function notice(c, person, kind, target) {
  await c.one(
    `INSERT INTO member_notice(account,person,kind,target)
    SELECT account,id,$2,$3 FROM person WHERE id=$1 AND account IS NOT NULL AND status IN ('guest','member')`,
    person,
    kind,
    target,
  )
}

export async function connected(c, person) {
  await notice(c, person, 'connected', person)
  await c.one(
    `INSERT INTO member_notice(account,person,kind,target)
    SELECT p.account,p.id,'offer',r.id FROM person p JOIN recognition r ON r.person=p.id
    WHERE p.id=$1 AND p.account IS NOT NULL AND r.state='offered'
    AND NOT EXISTS (SELECT 1 FROM member_notice n WHERE n.account=p.account AND n.person=p.id AND n.target=r.id AND n.kind='offer')`,
    person,
  )
}

export async function sessionNotice(c, activity, kind) {
  await c.one(
    `INSERT INTO member_notice(account,person,kind,target)
    SELECT account,id,$2,$1 FROM person WHERE status='member' AND account IS NOT NULL AND id IN (
    SELECT person FROM registration WHERE activity=$1 AND state IN ('registered','waitlist','interested')
    UNION SELECT person FROM organizer WHERE activity=$1 AND expires>now()
    UNION SELECT proposer FROM activity WHERE id=$1)`,
    activity,
    kind,
  )
}

export async function linkSession(c, ticket, activity, active, own = false) {
  const request = missing(
    await c.one(
      `SELECT r.person,r.account FROM request r
    JOIN request_review w ON w.ticket=r.id JOIN person p ON p.id=r.person
    WHERE r.id=$1 AND r.kind IN ($2,$3) AND r.resolved_at IS NOT NULL AND w.decision='approved'
    AND p.account=r.account AND p.status='member' FOR UPDATE OF r`,
      ticket,
      ideaKind,
      volunteerKind,
    ),
  )
  if (own) check(request.person === c.me.id && request.account === c.user.id)
  await c.one(
    `INSERT INTO plan_session(ticket,activity,active,changed_by) VALUES($1,$2,$3,$4)
    ON CONFLICT(ticket,activity) DO UPDATE SET active=$3,changed_by=$4,changed_at=clock_timestamp()`,
    ticket,
    activity,
    active,
    c.me.id,
  )
  await c.audit((active ? 'plan.link.' : 'plan.unlink.') + activity, ticket)
}

function recipient(c) {
  check(['guest', 'member'].includes(c.me?.status))
  return [c.user.id, c.me.id]
}
export const workspaceActions = {
  linkSession: action({ ticket: id, activity: id, active: z.boolean() }, async (c, d) => {
    requireStaff(c)
    requireVerifiedSession(c)
    missing(await c.one('SELECT id FROM activity WHERE id=$1 FOR UPDATE', d.activity))
    await linkSession(c, d.ticket, d.activity, d.active)
    return {
      note: d.active
        ? 'Session linked. Organizer access is assigned separately.'
        : 'Session unlinked. Access is unchanged.',
    }
  }),
  notices: action({ page: z.int().min(0).max(100000).default(0) }, async (c, { page }) => {
    const rows = await c.all(
      `SELECT n.id,n.kind,n.target,n.created_at,n.read_at,
      m.subject,m.body,m.formatting,m.activity AS session,(SELECT name FROM person WHERE id=m.author) AS sender,
      CASE WHEN n.kind='eventMessage' THEN (SELECT title FROM activity WHERE id=m.activity)
      WHEN n.kind='offer' THEN (SELECT e.title FROM recognition x JOIN activity e ON e.id=x.activity
        WHERE x.id=n.target AND x.person=n.person)
      WHEN n.kind IN ('approved','declined') THEN (SELECT split_part(r.detail,chr(10),1) FROM request r
        WHERE r.id=n.target AND r.person=n.person AND r.account=n.account)
      WHEN a.state IN ('open','closed') OR a.proposer=n.person OR EXISTS
      (SELECT 1 FROM registration r WHERE r.activity=a.id AND r.person=n.person)
      OR EXISTS (SELECT 1 FROM organizer o WHERE o.activity=a.id AND o.person=n.person AND o.expires>now())
      THEN a.title END AS title
      FROM member_notice n LEFT JOIN event_message m ON n.kind='eventMessage' AND m.id=n.target
      LEFT JOIN activity a ON a.id=n.target AND n.kind IN ('bookingCancelled','assigned','unassigned','promoted','opened','rescheduled','cancelled','applicationClosed')
      WHERE n.account=$1 AND n.person=$2 ORDER BY n.created_at DESC,n.id LIMIT 51 OFFSET $3`,
      ...recipient(c),
      page * 50,
    )
    return { items: rows.slice(0, 50), more: rows.length > 50 }
  }),
  readNotices: action({ ids: z.array(id).min(1).max(50) }, async (c, { ids }) => {
    await c.one(
      `UPDATE member_notice SET read_at=now() WHERE account=$1 AND person=$2
      AND id=ANY($3::uuid[]) AND read_at IS NULL`,
      ...recipient(c),
      ids,
    )
    return {}
  }),
}
