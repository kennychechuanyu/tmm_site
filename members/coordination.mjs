import { notice } from './workspace.mjs'
import { z } from 'zod'
import { action, check, id, missing, requireStaff, short } from './core.mjs'
import { ideaKind, volunteerKind, interestKind } from './open-call.mjs'

// Shared by the inbox, its count and every handoff. Claims have their own owner-only policy.
export const reviewable = `r.kind NOT IN ('profile claim','membership') AND r.resolved_at IS NULL
  AND r.account IS DISTINCT FROM $1 AND r.person IS DISTINCT FROM $2
  AND NOT EXISTS (SELECT 1 FROM post t WHERE t.id=r.target AND t.person=$2 AND r.kind='post report')`

const board = (actor) => `b.state='pending' AND b.expires>now() AND b.person<>${actor}`
const sessions = (actor) => `a.state='proposed' AND a.proposer IS DISTINCT FROM ${actor}`
const drafts = (actor) => `x.state='draft' AND x.person<>${actor}`
const activeStaff = `FROM staff f JOIN person p ON p.id=f.person
  JOIN "user" u ON u.id=p.account WHERE p.status='member' AND u."emailVerified"`

export async function reviewCounts(c) {
  requireStaff(c)
  return c.one(
    `SELECT
      (SELECT count(*)::int FROM request r LEFT JOIN request_review w ON w.ticket=r.id
        WHERE ${reviewable} AND r.kind<>$3 AND NOT coalesce(w.waiting,false))
      + (SELECT count(*)::int FROM post b WHERE ${board('$2')})
      + (SELECT count(*)::int FROM activity a WHERE ${sessions('$2')})
      + (SELECT count(*)::int FROM recognition x WHERE ${drafts('$2')}) AS other,
      CASE WHEN $4 THEN (SELECT count(*)::int FROM request r
        JOIN "user" u ON u.id=r.account JOIN person p ON p.id=r.target
        WHERE r.resolved_at IS NULL AND r.account<>$1 AND p.id<>$2
          AND CASE WHEN r.kind='profile claim' THEN r.detail::jsonb->>'status' END IN ('pending','replied')) END AS claims`,
    c.user.id,
    c.me.id,
    interestKind,
    c.owner,
  )
}

export async function workQueue(c, section) {
  requireStaff(c)
  const coordinators = section === 'plans' ? undefined : await c.all(`SELECT p.id,p.name ${activeStaff} ORDER BY p.name`)
  const reviews = section === 'plans' ? undefined : await c.all(
    `SELECT 'post' AS type,b.id,b.title,b.details,b.commitment,p.name,NULL::uuid AS activity,
        b.expires AS stamp,NULL::text AS role FROM post b JOIN person p ON p.id=b.person WHERE ${board('$1')}
      UNION ALL SELECT 'session',a.id,a.title,a.notes,NULL,p.name,a.id,a.starts,NULL
        FROM activity a LEFT JOIN person p ON p.id=a.proposer WHERE ${sessions('$1')}
      UNION ALL SELECT 'service',x.id,a.title,x.detail,x.affiliation,p.name,a.id,a.starts,x.role
        FROM recognition x JOIN person p ON p.id=x.person JOIN activity a ON a.id=x.activity
        WHERE ${drafts('$1')} ORDER BY stamp,id`,
    c.me.id,
  )
  const decisions = section === 'queue' ? undefined : await c.all(
    `SELECT r.id,ARRAY(SELECT activity FROM plan_session WHERE ticket=r.id AND active) AS session_ids,
      r.kind,r.target,r.person,p.name,w.decision,w.changed_at,
      split_part(r.detail,chr(10),1) AS title
      FROM request_review w JOIN request r ON w.ticket=r.id JOIN person p ON p.id=r.person
      WHERE w.decision IS NOT NULL AND r.resolved_at IS NOT NULL AND p.status='member'
      AND r.account=p.account AND r.kind IN ($1,$2) ORDER BY w.changed_at DESC`,
    ideaKind,
    volunteerKind,
  )
  const deadlines = section === 'plans' ? undefined : await c.all(`SELECT title,deadline::text,provisional FROM reminder
    WHERE NOT done AND deadline IS NOT NULL ORDER BY deadline,title LIMIT 3`)
  return { coordinators, reviews, decisions, deadlines }
}

async function current(c, ticket, revision) {
  requireStaff(c)
  const r = missing(
    await c.one(
      `SELECT r.kind,r.person,r.account,r.target FROM request r WHERE ${reviewable} AND r.id=$3 FOR UPDATE`,
      c.user.id,
      c.me.id,
      ticket,
    ),
  )
  await checkReviewRevision(c, ticket, revision)
  return r
}

// Call only after locking the request row, so a handoff and a decision cannot race.
export async function checkReviewRevision(c, ticket, revision) {
  const row = await c.one('SELECT revision FROM request_review WHERE ticket=$1', ticket)
  check((row?.revision ?? 0) === revision, 'This request changed. Reload to review the latest version.', 409)
}

const revision = z.int().nonnegative()
export const coordinationActions = {
  handoff: action(
    { ticket: id, revision, assignee: id.nullable(), waiting: z.boolean(), note: short(600) },
    async (c, d) => {
      const r = await current(c, d.ticket, d.revision)
      check(r.kind !== interestKind)
      if (d.assignee) {
        check(
          d.assignee !== r.person &&
            (await c.one(
              `SELECT 1 ${activeStaff} AND p.id=$1 AND p.account IS DISTINCT FROM $2
           AND NOT EXISTS (SELECT 1 FROM post WHERE id=$3 AND person=p.id AND $4='post report')`,
              d.assignee,
              r.account,
              r.target,
              r.kind,
            )),
          'Choose a coordinator who can review this item.',
          400,
        )
      }
      await c.one(
        `INSERT INTO request_review(ticket,assignee,waiting,note,revision,changed_by)
         VALUES($1,$2,$3,$4,1,$5) ON CONFLICT(ticket) DO UPDATE SET assignee=$2,waiting=$3,
         note=$4,revision=request_review.revision+1,changed_by=$5,changed_at=clock_timestamp()`,
        d.ticket,
        d.assignee,
        d.waiting,
        d.note,
        c.me.id,
      )
      await c.audit(d.waiting ? 'review.waiting' : 'review.assigned', d.ticket)
      return { note: 'Follow-up saved. No email sent.' }
    },
  ),
  decideRequest: action(
    { ticket: id, revision, decision: z.enum(['approved', 'declined']) },
    async (c, d) => {
      const r = await current(c, d.ticket, d.revision)
      check([ideaKind, volunteerKind].includes(r.kind))
      check(
        await c.one(
          "SELECT 1 FROM person WHERE id=$1 AND account=$2 AND status='member'",
          r.person,
          r.account,
        ),
        'This application is no longer active.',
        409,
      )
      await c.one(
        `INSERT INTO request_review(ticket,assignee,decision,revision,changed_by)
       VALUES($1,$2,$3,1,$2) ON CONFLICT(ticket) DO UPDATE SET decision=$3,waiting=false,
       revision=request_review.revision+1,changed_by=$2,changed_at=clock_timestamp()`,
        d.ticket,
        c.me.id,
        d.decision,
      )
      await c.one('UPDATE request SET resolved_at=now() WHERE id=$1', d.ticket)
      await notice(c, r.person, d.decision, d.ticket)
      await c.audit('review.' + d.decision, d.ticket)
      return { note: 'Decision visible in My activities. No email sent or management access granted.' }
    },
  ),
  resolve: action({ ticket: id, revision: revision.default(0) }, async (c, d) => {
    const r = await current(c, d.ticket, d.revision)
    if (r.kind === 'organizer application') await notice(c, r.person, 'applicationClosed', r.target)
    await c.one('UPDATE request SET resolved_at=now() WHERE id=$1', d.ticket)
    await c.audit('resolve', d.ticket)
    return {}
  }),
}
