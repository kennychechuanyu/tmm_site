import { connected, notice } from './workspace.mjs'
import { checkReviewRevision } from './coordination.mjs'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { action, check, digest, id, missing, name, requireVerifiedSession, requireStaff } from './core.mjs'
import { z } from 'zod'
import { checkNoClaim, closeClaims } from './profile-claims.mjs'

export const recipientKey = (secret, email) => digest(secret, 'event-recipient-v1', email.toLowerCase())
const nameKey = (secret, email) => Buffer.from(digest(secret, 'event-name-v1', email.toLowerCase()), 'hex')

export function sealName(secret, email, value, activity) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', nameKey(secret, email), nonce)
  cipher.setAAD(Buffer.from(activity))
  const data = Buffer.concat([cipher.update(name.parse(value), 'utf8'), cipher.final()])
  return Buffer.concat([nonce, cipher.getAuthTag(), data])
}

function openName(c, row) {
  const data = row.guest_name
  const cipher = createDecipheriv('aes-256-gcm', nameKey(c.secret, c.user.email), data.subarray(0, 12))
  cipher.setAAD(Buffer.from(row.activity))
  cipher.setAuthTag(data.subarray(12, 28))
  return name.parse(Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8'))
}

export const attendanceDetail = 'Attended the online event on 15 October 2026.'
async function match(c, lock = false) {
  // The endpoint has already locked this account and verified the current email.
  check(c.user && !c.me)
  const row = await c.one(
    `SELECT m.id,m.person,m.guest_name,m.activity,m.approved_by,a.title,a.starts
       FROM event_claim m JOIN activity a ON a.id=m.activity
      WHERE m.recipient=$1 AND m.expires>now() AND a.inaugural AND a.state='closed'
        AND a.ends<=now()`,
    recipientKey(c.secret, c.user.email),
  )
  if (!row) return null
  const event = { id: row.id, title: row.title, starts: row.starts }
  if (!row.person)
    return {
      row,
      preview: {
        ...event,
        name: openName(c, row),
        status: 'guest',
        visibility: 'private',
        roles: ['attendance'],
      },
    }
  const person = await c.one(
    `SELECT name,institution,status,visibility FROM person
      WHERE id=$1 AND account IS NULL AND status IN ('member','guest')
        AND NOT EXISTS (SELECT 1 FROM staff WHERE person=$1)
        AND NOT EXISTS (SELECT 1 FROM invitation WHERE person=$1 AND used IS NULL AND expires>now()
          AND recipient<>$2) ${lock ? 'FOR UPDATE' : ''}`,
    row.person,
    digest(c.secret, 'recipient', c.user.email),
  )
  if (!person) return null
  const offers = await c.all(
    `SELECT role FROM recognition WHERE person=$1 AND activity=$2 AND state='offered'
      AND approved_by=$3 ORDER BY role ${lock ? 'FOR UPDATE' : ''}`,
    row.person,
    row.activity,
    row.approved_by,
  )
  if (!offers.length) return null
  return { row, preview: { ...event, ...person, person: row.person, roles: offers.map((r) => r.role) } }
}

export async function offerAttendance(c, person, activity, approver, recipient) {
  const result = await c.one(
    `INSERT INTO recognition(person,activity,role,detail,affiliation,approved_by,issued_name,state)
      VALUES($1,$2,'attendance',$3,'',$4,$5,'offered') ON CONFLICT DO NOTHING RETURNING id`,
    person,
    activity,
    attendanceDetail,
    approver,
    name.parse(recipient),
  )
  check(result, 'This attendance record already exists.', 409)
  await notice(c, person, 'offer', result.id)
  return result.id
}

export const eventClaims = {
  eventMatch: action({}, async (c) => ({ match: (await match(c))?.preview || null })),
  connectEvent: action(
    {
      match: id,
      agree: z.literal(true),
      visibility: z.literal('public').optional(),
    },
    async (c, d) => {
      requireVerifiedSession(c)
      const { row, preview } = missing(await match(c, true))
      check(row.id === d.match)
      // Consume in this transaction without allowing the web role to edit eligibility.
      missing(
        await c.one(
          'DELETE FROM event_claim WHERE id=$1 AND recipient=$2 AND expires>now() RETURNING id',
          row.id,
          recipientKey(c.secret, c.user.email),
        ),
      )
      let person = row.person
      if (person) {
        const linked = await c.one(
          `UPDATE person SET account=$1,visibility=$2,agreed_at=now() WHERE id=$3 AND account IS NULL RETURNING id`,
          c.user.id,
          preview.status === 'member' ? 'public' : 'private',
          person,
        )
        missing(linked)
        await c.one('UPDATE invitation SET used=now() WHERE person=$1 AND used IS NULL', person)
      } else {
        const guest = await c.one(
          'INSERT INTO person(name,account,agreed_at) VALUES($1,$2,now()) RETURNING id',
          preview.name,
          c.user.id,
        )
        person = guest.id
        const record = await offerAttendance(c, person, row.activity, row.approved_by, preview.name)
        await c.audit('attendance.connect', record)
      }
      await c.one(
        "UPDATE request SET resolved_at=now() WHERE account=$1 AND kind IN ('claim','possible duplicate','attendance review') AND resolved_at IS NULL",
        c.user.id,
      )
      await closeClaims(c, c.user.id, person)
      await connected(c, person)
      await c.audit('event.connect', person)
      return { note: 'Record connected. Review each certificate before accepting it.' }
    },
  ),
  attendanceReview: action({ ticket: id, revision: z.int().nonnegative().default(0), verified: z.literal(true), name }, async (c, d) => {
    requireStaff(c)
    requireVerifiedSession(c)
    const request = missing(
      await c.one(
        `SELECT r.account,p.id AS person,p.name,u.email,a.id AS activity
       FROM request r JOIN "user" u ON u.id=r.account
       JOIN activity a ON a.inaugural AND a.state='closed' AND a.ends<=now()
       LEFT JOIN person p ON p.account=u.id
       WHERE r.kind='attendance review' AND r.id=$1 AND r.resolved_at IS NULL
         AND u."emailVerified" AND r.account<>$2 AND (p.id IS NULL OR p.status IN ('member','guest'))
       FOR UPDATE OF r,u`,
        d.ticket,
        c.user.id,
      ),
    )
    await checkReviewRevision(c, d.ticket, d.revision)
    check(!request.person || request.name === d.name, 'Check the name against the linked profile.', 409)
    let person = request.person
    if (!person) {
      await checkNoClaim(c, request.account)
      check(
        !(await c.one(
          'SELECT 1 FROM event_claim WHERE recipient=$1 AND expires>now()',
          recipientKey(c.secret, request.email),
        )),
        'An email match is available. Ask the recipient to review their record.',
        409,
      )
      check(
        !(await c.one('SELECT 1 FROM person WHERE lower(name)=lower($1)', d.name)),
        'Check the existing profile and arrange a verified connection first.',
        409,
      )
      const guest = await c.one(
        'INSERT INTO person(name,account,agreed_at) VALUES($1,$2,now()) RETURNING id',
        d.name,
        request.account,
      )
      person = guest.id
      // An attendance review can create a guest while a membership application is pending.
      await c.one(`UPDATE request SET person=$2,
        detail=jsonb_set(detail::jsonb,'{revision}',to_jsonb(gen_random_uuid()))::text
        WHERE account=$1 AND kind='membership' AND resolved_at IS NULL`, request.account, person)
    }
    const record = await offerAttendance(c, person, request.activity, c.me.id, d.name)
    await c.one('UPDATE request SET resolved_at=now() WHERE id=$1', d.ticket)
    await c.audit('attendance.review', record)
    return { note: 'Attendance confirmed. The recipient can review the offer in Certificates.' }
  }),
}
