import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { action, check, digest, id, limit, missing, required, requireVerifiedSession } from './core.mjs'
import { notifyApplicant } from './claim-mail.mjs'
import { checkNoClaim } from './profile-claims.mjs'
import { subscribeOnApproval } from './mailing-list.mjs'
import { recipientKey } from './event-claims.mjs'

const open = "kind='membership' AND resolved_at IS NULL"
const version = { ticket: id, revision: id }
const stale = 'This application has changed. Refresh My TMM before continuing.'
const stamp = (c, user) => digest(c.secret, 'membership', JSON.stringify([user.id, user.email]))

async function reviewer(c) {
  if (c.me?.status !== 'member' || !c.managementLogin) return false
  return (
    c.staff ||
    !!(await c.one(
      `SELECT 1 FROM membership_reviewer r JOIN membership m ON m.id=r.term
   WHERE r.account=$1 AND m.person=$2 AND m.ended IS NULL`,
      c.user.id,
      c.me.id,
    ))
  )
}

export async function membershipState(c) {
  if (await reviewer(c))
    return {
      membershipReviewer: true,
      membershipCount: (
        await c.one(
          `SELECT count(*)::int AS n FROM request WHERE ${open} AND detail::jsonb->>'status'<>'clarification'`,
        )
      ).n,
    }
  if (c.me && !['guest', 'left'].includes(c.me.status)) return {}
  const row = await c.one(
    `SELECT id AS ticket,detail::jsonb->>'stamp' AS binding,detail::jsonb-'stamp'-'notice' AS data FROM request
    WHERE kind='membership' AND account=$1 ORDER BY created_at DESC LIMIT 1`,
    c.user.id,
  )
  const preference = await c.one('SELECT mode,revision FROM subscriber WHERE email=$1', c.user.email)
  const subscribed = ['each', 'digest'].includes(preference?.mode)
  if (!row) return { subscribed }
  if (row.data.announcements) {
    row.data.announcements = !subscribed && row.data.announcementRevision === (preference?.revision ?? null)
    delete row.data.announcementRevision
  }
  return {
    subscribed,
    application: {
      ticket: row.ticket,
      ...row.data,
      addressChanged: !!row.binding && row.binding !== stamp(c, c.user),
    },
  }
}

async function eligible(c, user, person) {
  check(!person || ['guest', 'left'].includes(person.status))
  await checkNoClaim(c, user.id)
  if (!person)
    check(
      !(await c.one(
        'SELECT 1 FROM event_claim WHERE recipient=$1 AND expires>now()',
        recipientKey(c.secret, user.email),
      )),
      'Review your existing event record in My TMM before joining.',
      409,
    )
}

export async function submitMembership(
  c,
  { name, institution, group, interests, website, orcid, announcements },
) {
  requireVerifiedSession(c)
  await eligible(c, c.user, c.me)
  check(!c.me || c.me.name === name, 'Use your existing profile name.', 409)
  check(
    !(await c.one(`SELECT 1 FROM request WHERE account=$1 AND ${open}`, c.user.id)),
    'You already have an application in My TMM.',
    409,
  )
  await limit(c.db, c.secret, 'membership', c.user.id, 5, 86400)
  const data = {
    name,
    institution,
    group,
    interests,
    website,
    orcid,
    status: 'pending',
    revision: randomUUID(),
    stamp: stamp(c, c.user),
  }
  if (announcements) {
    const preference = await c.one('SELECT mode,revision FROM subscriber WHERE email=$1', c.user.email)
    if (!preference || preference.mode === 'off') {
      data.announcements = true
      data.announcementRevision = preference?.revision ?? null
    }
  }
  const row = await c.one(
    `INSERT INTO request(account,person,kind,detail) VALUES($1,$2,'membership',$3) RETURNING id`,
    c.user.id,
    c.me?.id,
    JSON.stringify(data),
  )
  await c.audit('membership.submitted', row.id)
  return { note: 'Application received. We’ll email you after review.' }
}

async function current(c, d, account) {
  const row = await c.one(
    `SELECT person,detail::jsonb AS data FROM request WHERE id=$1 AND account=$2 AND ${open} FOR UPDATE`,
    d.ticket,
    account,
  )
  check(row?.data.revision === d.revision, stale, 409)
  return row
}

async function save(c, ticket, status, data, person) {
  const detail = data ? { ...data, status, revision: randomUUID() } : { status }
  delete detail.notice
  await c.one(
    `UPDATE request SET detail=$2,person=coalesce($3,person),resolved_at=CASE WHEN $4 THEN now() END WHERE id=$1`,
    ticket,
    JSON.stringify(detail),
    person,
    !data,
  )
  await c.audit('membership.' + status, ticket)
}

export function membershipActions(duplicate) {
  return {
    withdrawMembership: action(version, async (c, d) => {
      requireVerifiedSession(c)
      await current(c, d, c.user.id)
      await save(c, d.ticket, 'withdrawn')
      return { note: 'Application withdrawn.' }
    }),
    replyMembership: action({ ...version, answer: required(1000) }, async (c, d) => {
      requireVerifiedSession(c)
      const { data } = await current(c, d, c.user.id)
      check(data.status === 'clarification', stale, 409)
      await save(c, d.ticket, 'replied', { ...data, answer: d.answer })
      return { note: 'Your reply has been submitted.' }
    }),
    membershipQueue: action({}, async (c) => {
      requireVerifiedSession(c)
      check(await reviewer(c))
      const rows =
        await c.all(`SELECT r.id AS ticket,r.person,r.created_at,u.email,r.detail::jsonb-'stamp'-'notice'-'announcements'-'announcementRevision' AS data
        FROM request r JOIN "user" u ON u.id=r.account WHERE r.kind='membership' AND r.resolved_at IS NULL
        ORDER BY (r.detail::jsonb->>'status'='clarification'),r.created_at`)
      const people = rows.length ? await c.all('SELECT id,name FROM person') : []
      return {
        applications: rows.map(({ ticket, person, created_at, email, data }) => ({
          ticket,
          created_at,
          email,
          ...data,
          duplicate: duplicate(people, data.name, person),
        })),
      }
    }),
    reviewMembership: action(
      {
        ...version,
        decision: z.enum(['approved', 'clarification', 'declined']),
        question: required(600).optional(),
        distinct: z.literal(true).optional(),
      },
      async (c, d) => {
        requireVerifiedSession(c)
        check(await reviewer(c))
        const user = missing(
          await c.one(
            `SELECT u.id,u.email FROM request r JOIN "user" u ON u.id=r.account
        WHERE r.id=$1 AND r.kind='membership' AND u."emailVerified" AND u.id<>$2 FOR UPDATE OF u`,
            d.ticket,
            c.user.id,
          ),
        )
        const person = await c.one('SELECT id,name,status FROM person WHERE account=$1 FOR UPDATE', user.id)
        const row = await current(c, d, user.id)
        const a = row.data
        check(row.person === (person?.id ?? null), stale, 409)
        check(a.stamp === stamp(c, user), 'The applicant changed their email and must reapply.', 409)
        if (d.decision === 'clarification') {
          check(
            d.question && a.status !== 'clarification',
            'Enter a question or wait for the applicant to reply.',
            400,
          )
          await save(c, d.ticket, d.decision, { ...a, question: d.question, answer: undefined })
        } else if (d.decision === 'approved') {
          await eligible(c, user, person)
          check(
            !person || person.name === a.name,
            'The connected name differs. Ask the applicant to withdraw and apply with their connected name.',
            409,
          )
          await c.one('SELECT pg_advisory_xact_lock(930052)')
          check(
            d.distinct || !duplicate(await c.all('SELECT id,name FROM person'), a.name, row.person),
            'Check for an existing profile with the same name first.',
            409,
          )
          const profile = JSON.stringify({
            group: a.group,
            interests: a.interests,
            website: a.website,
            orcid: a.orcid,
          })
          const member = person
            ? await c.one(
                `UPDATE person SET status='member',visibility='public',institution=$2,
          profile=profile||$3::jsonb,profile_version=profile_version+1,agreed_at=now() WHERE id=$1 RETURNING id`,
                person.id,
                a.institution,
                profile,
              )
            : await c.one(
                `INSERT INTO person(name,institution,profile,account,status,visibility,agreed_at)
             VALUES($1,$2,$3,$4,'member','public',now()) RETURNING id`,
                a.name,
                a.institution,
                profile,
                user.id,
              )
          await c.one('INSERT INTO membership(person) VALUES ($1)', member.id)
          if (a.announcements) await subscribeOnApproval(c, user.email, member.id, a.announcementRevision)
          await c.audit('membership.started', member.id)
          await save(c, d.ticket, d.decision, null, member.id)
        } else await save(c, d.ticket, d.decision)
        return notifyApplicant(
          c,
          d.ticket,
          user,
          d.decision === 'clarification' ? 'Question saved.' : 'Application ' + d.decision + '.',
        )
      },
    ),
  }
}
