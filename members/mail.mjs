import { optionalMailLimit } from './mail-budget.mjs'
import { check, MemberError, transaction } from './core.mjs'
import { retryClaimNotices } from './claim-mail.mjs'

// A rolling budget is shared by all instances, including the maintenance CLI.
// Count attempted deliveries to stay within the configured limit on SMTP retries.
export async function reserveDelivery(pool, cap, optional = false) {
  return transaction(pool, async ({ one }) => {
    await one('SELECT pg_advisory_xact_lock(930053)')
    const { used } = await one(
      "SELECT count(*)::int AS used FROM delivery WHERE attempted_at>now()-interval '24 hours'",
    )
    check(
      used < (optional ? optionalMailLimit(cap) : cap),
      'The mail limit has been reached. Try again later.',
      429,
    )
    await one('INSERT INTO delivery DEFAULT VALUES')
  })
}

const subjects = {
  activity: 'Check your activity registration or schedule',
  review: 'Review a change to your TMM contribution',
  board: 'An introduction has been updated',
}
export async function notify(c, person, kind) {
  await c.one(
    `INSERT INTO notification(person,kind) SELECT id,$2 FROM person
    WHERE id=$1 AND updates AND account IS NOT NULL AND status IN ('member','guest')
    ON CONFLICT(person,kind) DO NOTHING`,
    person,
    kind,
  )
}
export async function notifyRegistered(c, activity) {
  await c.one(
    `INSERT INTO notification(person,kind) SELECT p.id,'activity' FROM person p
    JOIN registration r ON r.person=p.id WHERE r.activity=$1 AND p.updates AND p.account IS NOT NULL
    AND p.status='member' AND r.state IN ('registered','waitlist')
    ON CONFLICT(person,kind) DO NOTHING`,
    activity,
  )
}
export async function deliverPending(config, deadline = Infinity) {
  let sent = await retryClaimNotices(config, deadline)
  for (let i = sent; i < 30 && Date.now() < deadline; i++) {
    const next = await transaction(config.pool, async ({ one }) => {
      const row = await one(`SELECT n.person,n.kind,n.created_at::text AS created,u.email FROM notification n
        JOIN person p ON n.person=p.id JOIN "user" u ON u.id=p.account
        WHERE p.updates AND u."emailVerified" AND p.status IN ('member','guest')
        AND n.created_at>now()-interval '7 days' AND n.attempts<3
        AND n.retry_at<=now() ORDER BY n.created_at FOR UPDATE OF n SKIP LOCKED LIMIT 1`)
      if (row)
        await one(
          `UPDATE notification SET retry_at=now()+interval '1 hour',attempts=attempts+1
        WHERE person=$1 AND kind=$2`,
          row.person,
          row.kind,
        )
      return row
    })
    if (!next) break
    const receipt = [next.person, next.kind, next.created]
    try {
      await config.mail(
        next.email,
        subjects[next.kind],
        `Sign in to ${config.origin}/my-tmm/ for details. You can turn off activity updates under Settings.`,
        true,
      )
    } catch (error) {
      if (error instanceof MemberError && error.status === 429) {
        // No send was attempted. Leave this item queued for a later budget window.
        await config.pool.query(
          'UPDATE notification SET attempts=attempts-1 WHERE person=$1 AND kind=$2 AND created_at=$3',
          receipt,
        )
      }
      throw error
    }
    await config.pool.query('DELETE FROM notification WHERE person=$1 AND kind=$2 AND created_at=$3', receipt)
    sent++
  }
  return sent
}
