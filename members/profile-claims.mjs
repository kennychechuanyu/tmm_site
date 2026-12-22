import { connected } from './workspace.mjs'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { action, check, digest, id, limit, missing, required, requireVerifiedSession, requireStaff } from './core.mjs'
import { notifyApplicant } from './claim-mail.mjs'

// Claim details are structured JSON. Closing a claim removes the private conversation
// and its profile binding. Only the decision and any pending delivery metadata remain.
const kind = 'profile claim'
const stale = 'This request changed. Refresh My TMM and check its status.'
const unavailable =
  'This profile cannot be claimed here. If you have an account, sign in with it or request help in Settings.'
const publicMember = "p.status='member' AND p.visibility='public'"
export const profileClaimEligible = `${publicMember} AND p.account IS NULL
  AND NOT EXISTS (SELECT 1 FROM staff f WHERE f.person=p.id)
  AND NOT EXISTS (SELECT 1 FROM organizer o WHERE o.person=p.id AND o.expires>now())`

// A change of verified email, account, profile or affiliation invalidates a prior selection.
function binding(c, account, email, p) {
  return digest(
    c.secret,
    'profile-claim-v1',
    JSON.stringify([account, email, p.id, p.name, p.institution, p.profile_version]),
  )
}

async function candidate(c, person) {
  return c.one(
    `SELECT p.id,p.name,p.institution,p.profile_version FROM person p
    WHERE p.id=$1 AND ${profileClaimEligible} FOR UPDATE OF p`,
    person,
  )
}

function requireOwner(c) {
  requireStaff(c)
  check(c.owner)
  requireVerifiedSession(c)
  check(c.ownerReady, 'Sign out and sign in again before reviewing claims.')
}

export async function checkNoClaim(c, account) {
  check(
    !(await c.one(
      'SELECT 1 FROM request WHERE kind=$1 AND account=$2 AND resolved_at IS NULL',
      kind,
      account,
    )),
    'A profile claim is pending. Review or withdraw it in My TMM before creating a new profile.',
    409,
  )
}

// Also called when another connection route wins the race for the same person.
export async function closeClaims(c, account, person = null) {
  await c.one(`UPDATE request SET detail='{"status":"closed"}',resolved_at=now()
    WHERE kind='membership' AND account=$1 AND resolved_at IS NULL`,account)
  const closed = await c.all(
    `UPDATE request SET detail='{"status":"closed"}',resolved_at=now()
    WHERE kind=$1 AND resolved_at IS NULL AND (account=$2 OR target=$3) RETURNING id`,
    kind,
    account,
    person,
  )
  for (const row of closed) await c.audit('profile.claim.closed', row.id)
}

async function finish(c, ticket, status) {
  missing(
    await c.one(
      `UPDATE request SET resolved_at=now(),detail=$2 WHERE id=$1
    AND kind=$3 AND resolved_at IS NULL RETURNING id`,
      ticket,
      JSON.stringify({ status }),
      kind,
    ),
  )
  await c.audit('profile.claim.' + status, ticket)
}

async function update(c, ticket, detail) {
  delete detail.notice
  detail.revision = randomUUID()
  await c.one('UPDATE request SET detail=$1 WHERE id=$2', JSON.stringify(detail), ticket)
  await c.audit('profile.claim.' + detail.status, ticket)
}

export async function profileClaimQueue(c) {
  if (!c.owner) return {}
  const rows = await c.all(
    `SELECT r.id AS ticket,r.created_at,r.account,r.detail,u.email,u."emailVerified" AS verified,
      p.id,p.name,p.institution,p.profile_version,
      (${profileClaimEligible} AND NOT EXISTS (SELECT 1 FROM person a WHERE a.account=u.id)) AS available,
      ARRAY(SELECT DISTINCT x.role FROM recognition x WHERE x.person=p.id AND x.state IN ('offered','issued') ORDER BY x.role) AS roles
    FROM request r JOIN "user" u ON u.id=r.account JOIN person p ON p.id=r.target
    WHERE r.kind=$1 AND r.resolved_at IS NULL AND r.account<>$2 AND p.id<>$3 ORDER BY r.created_at`,
    kind,
    c.user.id,
    c.me.id,
  )
  const claims = rows.map((row) => {
    const { stamp, notice, ...data } = JSON.parse(row.detail)
    const valid = row.available && row.verified && stamp === binding(c, row.account, row.email, row)
    return {
      ticket: row.ticket,
      created_at: row.created_at,
      name: row.name,
      institution: row.institution,
      person: row.id,
      valid,
      revision: data.revision,
      ...(valid && { ...data, email: row.email, roles: row.roles }),
    }
  })
  const matches = await c.all(`SELECT p.id,p.name,p.institution,m.id AS match FROM person p
    JOIN event_claim m ON m.person=p.id WHERE ${profileClaimEligible} AND m.expires>now() ORDER BY p.name`)
  return { claims, matches, ownerReady: c.ownerReady }
}

const ticketFields = { ticket: id, revision: id }
export const profileClaims = {
  claimOptions: action({}, async (c) => {
    check(!c.me)
    const latest = await c.one(
      `SELECT r.id AS ticket,r.detail,r.resolved_at,p.id,p.name,p.institution,p.profile_version
       FROM request r LEFT JOIN person p ON p.id=r.target AND ${publicMember}
       WHERE r.kind=$1 AND r.account=$2 ORDER BY r.resolved_at DESC NULLS FIRST, r.created_at DESC LIMIT 1`,
      kind,
      c.user.id,
    )
    const data = latest && JSON.parse(latest.detail)
    if (latest && !latest.resolved_at) {
      const current = latest.id && data.stamp === binding(c, c.user.id, c.user.email, latest)
      return {
        pending: {
          ticket: latest.ticket,
          revision: data.revision,
          status: current ? data.status : 'outdated',
          ...(current && {
            name: latest.name,
            institution: latest.institution,
            question: data.question,
            answer: data.answer,
            visibility: data.visibility,
          }),
        },
      }
    }
    // Return the same public fields whether or not a profile already has an account.
    const people = await c.all(`SELECT p.id,p.name,p.institution,p.profile_version FROM person p
      WHERE ${publicMember} ORDER BY p.name,p.institution`)
    return {
      previous: data?.status,
      people: people.map((p) => ({
        id: p.id,
        name: p.name,
        institution: p.institution,
        stamp: binding(c, c.user.id, c.user.email, p),
      })),
    }
  }),
  requestProfile: action(
    {
      person: id,
      stamp: z.string().regex(/^[a-f0-9]{64}$/),
      agree: z.literal(true),
      visibility: z.literal('public').default('public'),
    },
    async (c, d) => {
      check(!c.me)
      requireVerifiedSession(c)
      check(!(await c.one("SELECT 1 FROM request WHERE kind='membership' AND account=$1 AND resolved_at IS NULL",c.user.id)), 'Withdraw your membership application before requesting a profile.',409)
      await checkNoClaim(c, c.user.id)
      await limit(c.db, c.secret, 'profile-claims', c.user.id, 5, 86400)
      const profile = await candidate(c, d.person)
      check(profile && d.stamp === binding(c, c.user.id, c.user.email, profile), unavailable, 409)
      const detail = { stamp: d.stamp, visibility: d.visibility, status: 'pending', revision: randomUUID() }
      const row = await c.one(
        `INSERT INTO request(account,target,kind,detail)
      VALUES($1,$2,$3,$4) RETURNING id`,
        c.user.id,
        d.person,
        kind,
        JSON.stringify(detail),
      )
      await c.audit('profile.claim.request', row.id)
      return { note: 'Request received. We’ll email you when there’s an update.' }
    },
  ),
  respondProfile: action(
    {
      ...ticketFields,
      response: z.discriminatedUnion('type', [
        z.strictObject({ type: z.literal('withdraw') }),
        z.strictObject({ type: z.literal('reply'), message: required(600) }),
      ]),
    },
    async (c, d) => {
      check(!c.me && !c.recovery)
      const row = missing(
        await c.one(
          `SELECT detail,target FROM request
      WHERE id=$1 AND account=$2 AND kind=$3 AND resolved_at IS NULL FOR UPDATE`,
          d.ticket,
          c.user.id,
          kind,
        ),
      )
      const data = JSON.parse(row.detail)
      check(data.revision === d.revision, stale, 409)
      if (d.response.type === 'withdraw') {
        await finish(c, d.ticket, 'withdrawn')
        return { note: 'Request withdrawn. The profile is unchanged.' }
      }
      const p = await c.one(
        `SELECT p.id,p.name,p.institution,p.profile_version FROM person p WHERE p.id=$1 AND ${profileClaimEligible}`,
        row.target,
      )
      check(
        data.status === 'clarification' && p && data.stamp === binding(c, c.user.id, c.user.email, p),
        stale,
        409,
      )
      await update(c, d.ticket, { ...data, status: 'replied', answer: d.response.message })
      return { note: 'Reply sent to the network owner in My TMM.' }
    },
  ),
  reviewProfile: action(
    {
      ...ticketFields,
      decision: z.discriminatedUnion('type', [
        z.strictObject({ type: z.literal('approve'), verified: z.literal(true) }),
        z.strictObject({ type: z.literal('clarify'), message: required(400) }),
        z.strictObject({ type: z.literal('decline') }),
      ]),
    },
    async (c, d) => {
      requireOwner(c)
      // Match the lock order of sign-in, joining and direct claims. Never accept
      // applicant, destination, address or audience from the reviewer's browser.
      const row = missing(
        await c.one(
          `SELECT u.id,u.email,u."emailVerified" AS verified,r.target
      FROM request r JOIN "user" u ON u.id=r.account WHERE r.id=$1 AND r.kind=$2
      AND r.resolved_at IS NULL AND r.account<>$3 AND r.target<>$4 FOR UPDATE OF u`,
          d.ticket,
          kind,
          c.user.id,
          c.me.id,
        ),
      )
      const p = await candidate(c, row.target)
      const ticket = missing(
        await c.one(
          `SELECT detail FROM request WHERE id=$1 AND kind=$2
      AND target=$3 AND account=$4 AND resolved_at IS NULL FOR UPDATE`,
          d.ticket,
          kind,
          row.target,
          row.id,
        ),
      )
      const data = JSON.parse(ticket.detail)
      check(data.revision === d.revision, stale, 409)
      const current = p && row.verified && data.stamp === binding(c, row.id, row.email, p)
      if (d.decision.type === 'decline') {
        await finish(c, d.ticket, 'declined')
        const note = 'Request declined. No profile was changed.'
        if (!current) return { note: note + ' Email skipped because the account or profile changed.' }
        return notifyApplicant(c, d.ticket, row, note)
      }
      check(
        current && !(await c.one('SELECT 1 FROM person WHERE account=$1', row.id)),
        stale,
        409,
      )
      check(['pending', 'replied'].includes(data.status), stale, 409)
      if (d.decision.type === 'clarify') {
        await update(c, d.ticket, {
          ...data,
          status: 'clarification',
          question: d.decision.message,
          answer: undefined,
        })
        return notifyApplicant(c, d.ticket, row, 'Question saved in My TMM.', p.profile_version)
      }
      missing(
        await c.one(
          `UPDATE person SET account=$1,visibility=$2,agreed_at=now(),profile_version=profile_version+1
      WHERE id=$3 AND account IS NULL AND status='member' AND visibility='public' RETURNING id`,
          row.id,
          data.visibility,
          p.id,
        ),
      )
      await c.one('DELETE FROM event_claim WHERE person=$1', p.id)
      await c.one('UPDATE invitation SET used=now() WHERE person=$1 AND used IS NULL', p.id)
      await finish(c, d.ticket, 'approved')
      await closeClaims(c, row.id, p.id)
      await c.one(
        `UPDATE request SET resolved_at=now() WHERE account=$1
      AND kind IN ('claim','possible duplicate') AND resolved_at IS NULL`,
        row.id,
      )
      await connected(c, p.id)
      await c.audit('profile.connect', p.id)
      return notifyApplicant(c, d.ticket, row, 'Profile connected. Existing records are preserved.')
    },
  ),
  retireProfileMatch: action({ person: id, match: id, verified: z.literal(true) }, async (c, d) => {
    requireOwner(c)
    missing(await candidate(c, d.person))
    missing(await c.one('DELETE FROM event_claim WHERE person=$1 AND id=$2 RETURNING id', d.person, d.match))
    await c.one('UPDATE invitation SET used=now() WHERE person=$1 AND used IS NULL', d.person)
    await c.audit('profile.retire-match', d.person)
    return {
      note: 'Automatic matching and outstanding invitations disabled for this profile. Its records remain available for manual review.',
    }
  }),
}
