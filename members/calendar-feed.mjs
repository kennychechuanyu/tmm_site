import { action, check, digest, requireMember, requireVerifiedSession, token } from './core.mjs'
import { certificateOrigin } from './domains.mjs'
import { agendaCalendar } from '../src/members/calendar.js'

const fingerprint = (secret, key) => digest(secret, 'calendar-feed', key)
export const calendarActions = {
  createCalendarFeed: action({}, async (c) => {
    requireMember(c)
    requireVerifiedSession(c)
    const key = token()
    const active = await c.one(
      `INSERT INTO calendar_feed(person,account,term,fingerprint)
      SELECT person,$2,id,$3 FROM membership WHERE person=$1 AND ended IS NULL
      ON CONFLICT(person) DO UPDATE SET account=excluded.account,term=excluded.term,
        fingerprint=excluded.fingerprint,created_at=clock_timestamp() RETURNING created_at`,
      c.me.id,
      c.user.id,
      fingerprint(c.secret, key),
    )
    check(active, 'An active membership is required.', 409)
    await c.audit('calendar.create', c.me.id)
    return { url: certificateOrigin(c.origin) + '/api/calendar?key=' + key }
  }),
  revokeCalendarFeed: action({}, async (c) => {
    requireMember(c)
    requireVerifiedSession(c)
    await c.one('DELETE FROM calendar_feed WHERE person=$1 AND account=$2', c.me.id, c.user.id)
    await c.audit('calendar.revoke', c.me.id)
    return { note: 'Calendar link revoked. Remove any saved copies from your calendar app.' }
  }),
}

// Resolve the subscription and its entire permitted set in one database snapshot.
// Never return the account, membership, attendee list, private notes or meeting address.
export async function calendarFeed(config, req, res) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Robots-Tag', 'noindex, noarchive')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  const keys = new URL(req.url, config.origin).searchParams.getAll('key')
  if (['GET', 'HEAD'].includes(req.method) && keys.length === 1 && /^[A-Za-z0-9_-]{43}$/.test(keys[0])) {
    const {
      rows: [result],
    } = await config.pool.query(
      `SELECT (
      SELECT json_agg(allowed ORDER BY starts,id) FROM (
        SELECT a.id,a.starts,a.ends,a.title,a.calendar_revision
        FROM activity a WHERE a.state IN ('open','closed') AND a.ends>now()-interval '90 days'
        AND (EXISTS (SELECT FROM registration r WHERE r.activity=a.id AND r.person=f.person AND r.state='registered')
        OR EXISTS (SELECT FROM organizer o WHERE o.activity=a.id AND o.person=f.person AND o.expires>now()))
      ) allowed) AS events
      FROM calendar_feed f JOIN person p ON p.id=f.person AND p.account=f.account
      JOIN membership m ON m.id=f.term AND m.person=f.person
      JOIN "user" u ON u.id=f.account WHERE f.fingerprint=$1 AND m.ended IS NULL
        AND p.status='member' AND u."emailVerified"`,
      [fingerprint(config.secret, keys[0])],
    )
    if (result) {
      res.setHeader('Content-Type', 'text/calendar; charset=utf-8')
      res.setHeader('Content-Disposition', 'attachment; filename="My-TMM.ics"')
      const origin = certificateOrigin(config.origin)
      return res.end(
        req.method === 'HEAD'
          ? undefined
          : agendaCalendar(result.events || [], (id) => origin + '/my-tmm/#activities/' + id),
      )
    }
  }
  res.statusCode = 404
  res.end()
}
