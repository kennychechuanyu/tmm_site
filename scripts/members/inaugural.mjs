import { readFile } from 'node:fs/promises'
import { load } from 'js-yaml'
import { address, check, name, transaction } from '../../members/core.mjs'
import { attendanceDetail, recipientKey, sealName } from '../../members/event-claims.mjs'
import { slugOf } from '../../src/data/people.ts'

async function programme() {
  const source = await readFile(
    new URL('../../src/content/events/interpretability-panel.md', import.meta.url),
    'utf8',
  )
  const event = load(source.split(/^---\s*$/m)[1])
  const entries = new Map()
  for (const role of ['speaker', 'panelist', 'moderator', 'organizer']) {
    for (const person of event[role + 's']) {
      const title = person.organizerRole ?? role
      const session = event.talks.findIndex((t) =>
        role === 'speaker' ? t.speaker === person.name : role === 'panelist' && t.panel.includes(person.name),
      )
      const key = slugOf(person.name) + '/' + title
      check(!entries.has(key))
      entries.set(key, {
        name: person.name,
        session: session + 1,
        affiliation: person.institution,
        detail:
          session < 0
            ? role === 'organizer'
              ? 'Inaugural event organization'
              : 'Symposium moderation'
            : event.talks[session].title,
      })
    }
  }
  check(entries.size === 28)
  return { title: event.title, entries }
}

// Run once, only from the operator environment. The caller supplies privately
// checked contacts and eligible attendees. No mail or account creation occurs.
export async function prepareInaugural(config, input, apply = false) {
  const { title, entries } = await programme()
  const contacts = new Map(input.contacts.map((entry) => [entry.name, address.parse(entry.email)]))
  check(contacts.size === input.contacts.length)
  return transaction(config.pool, async ({ one, all }) => {
    if (!apply) await one('SET TRANSACTION READ ONLY')
    check(
      await one("SELECT 1 FROM pg_namespace WHERE nspname='tmm' AND pg_get_userbyid(nspowner)=current_user"),
    )
    if (apply) await one('SELECT pg_advisory_xact_lock(930055)')
    const activity = await one(
      `SELECT id FROM activity WHERE inaugural AND title=$1 AND state='closed'
        AND starts='2026-10-15T13:30Z' AND ends='2026-10-15T17:30Z' AND ends<now()`,
      title,
    )
    check(activity, 'Unexpected programme')
    const owner = await one(
      `SELECT p.id FROM staff f JOIN person p ON f.person=p.id AND p.account=f.owner_account
      JOIN "user" u ON u.id=p.account WHERE p.status='member' AND p.legacy_key='kenny-yu'
       AND u.email=$1 AND u."emailVerified" AND u."twoFactorEnabled" ${apply ? 'FOR UPDATE OF f,p,u' : ''}`,
      address.parse(input.ownerEmail),
    )
    check(owner, 'Check the authorizing network owner')
    check(
      !(await one("SELECT 1 FROM audit WHERE action='inaugural.prepare' AND target=$1", activity.id)),
      'Already processed',
    )
    const current = await all(
      `SELECT r.id,r.person,r.role,r.state,r.session_no,r.affiliation,r.detail,r.approved_by,r.recorded_by,
            p.name,p.legacy_key,p.account,p.status
      FROM recognition r JOIN person p ON p.id=r.person
      WHERE r.activity=$1 AND r.state <> 'revoked' ${apply ? 'FOR UPDATE OF p,r' : ''}`,
      activity.id,
    )
    const claims = new Map(),
      people = new Set(),
      roles = []
    const match = (email, person, guest) => {
      const key = recipientKey(config.secret, email)
      if (claims.has(key)) {
        check(person && claims.get(key).person === person, 'Conflicting addresses')
        return
      }
      check(!person || !people.has(person), 'Conflicting identities')
      if (person) people.add(person)
      claims.set(key, {
        recipient: key,
        person,
        guest: guest ? sealName(config.secret, email, guest, activity.id).toString('hex') : null,
      })
    }
    for (const r of current) {
      const key = r.legacy_key + '/' + r.role
      const expected = entries.get(key)
      check(
        expected &&
          expected.name === r.name &&
          expected.session === (r.session_no ?? 0) &&
          expected.affiliation === r.affiliation &&
          expected.detail === r.detail,
        'Review the final programme against the records',
      )
      entries.delete(key)
      if (r.person === owner.id) {
        check(
          r.state === 'issued' && r.approved_by === owner.id,
          'Owner service requires separate confirmation',
        )
        continue
      }
      check(
        !r.account &&
          ['guest', 'member'].includes(r.status) &&
          r.state === 'draft' &&
          !r.approved_by &&
          !r.recorded_by,
      )
      const email = contacts.get(r.name)
      check(email && email !== input.ownerEmail, 'Missing service contact')
      match(email, r.person, null)
      roles.push(r.id)
    }
    check(!entries.size && roles.length === 26 && claims.size === 25, 'Review the service totals')
    const roster = await all(
      `SELECT id,name,legacy_key,status,account FROM person ${apply ? 'FOR UPDATE' : ''}`,
    )
    const existing = new Map(roster.map((p) => [p.legacy_key, p]))
    const attendance = []
    for (const item of input.attendees) {
      const email = address.parse(item.email),
        label = name.parse(item.name)
      const hit = existing.get(slugOf(label))
      check(
        email !== input.ownerEmail &&
          typeof item.roster === 'boolean' &&
          !claims.has(recipientKey(config.secret, email)),
      )
      if (item.roster) {
        check(
          hit && hit.name === label && !hit.account && hit.status === 'member' && hit.id !== owner.id,
          'Review attendee membership',
        )
        match(email, hit.id, null)
        attendance.push(hit.id)
      } else {
        check(
          !hit && !roster.some((r) => slugOf(r.name) === slugOf(label)),
          'Resolve an existing attendee name',
        )
        match(email, null, label)
      }
    }
    const result = {
      service: roles.length,
      contributors: 25,
      attendance: input.attendees.length,
      existing: attendance.length,
      privateGuests: input.attendees.length - attendance.length,
      matches: claims.size,
    }
    if (!apply) return result
    check(!(await one('SELECT 1 FROM event_claim LIMIT 1')))
    check(
      !(await one(
        'SELECT 1 FROM invitation WHERE person=ANY($1::uuid[]) AND used IS NULL AND expires>now()',
        [...people],
      )),
    )
    const placed = await all(
      `INSERT INTO event_claim(activity,approved_by,recipient,person,guest_name)
        SELECT $1,$2,x.recipient,x.person,decode(x.guest,'hex') FROM jsonb_to_recordset($3) x(recipient text,person uuid,guest text) RETURNING id`,
      activity.id,
      owner.id,
      JSON.stringify([...claims.values()]),
    )
    check(placed.length === claims.size)
    const service = await all(
      `UPDATE recognition r SET state='offered',approved_by=$1,issued_name=p.name,visible=false
      FROM person p WHERE p.id=r.person AND r.person<>$1 AND r.activity=$2 AND r.id=ANY($3::uuid[])
        AND r.state='draft' AND r.approved_by IS NULL AND r.issued_at IS NULL AND NOT r.visible RETURNING r.id`,
      owner.id,
      activity.id,
      roles,
    )
    check(service.length === roles.length)
    const attending = await all(
      `INSERT INTO recognition(person,activity,role,detail,affiliation,state,approved_by,issued_name)
      SELECT id,$1,'attendance',$2,'','offered',$3,name FROM person WHERE id=ANY($4::uuid[]) AND id<>$3 RETURNING id`,
      activity.id,
      attendanceDetail,
      owner.id,
      attendance,
    )
    check(attending.length === attendance.length)
    // An operator batch is distinguishable from a coordinator's interactive review.
    await one(
      `INSERT INTO audit(action,target) SELECT 'inaugural.offer',x FROM unnest($1::uuid[]) x`,
      [...service, ...attending].map((r) => r.id),
    )
    await one("INSERT INTO audit(action,target) VALUES('inaugural.prepare',$1)", activity.id)
    return result
  })
}
