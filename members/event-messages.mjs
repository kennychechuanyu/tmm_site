import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { checkContent, emailHtml, formatting } from './mail-content.mjs'
import { messageText } from './message-format.mjs'
import { managed } from './activities.mjs'
import { action, check, digest, id, required, requireVerifiedSession, transaction } from './core.mjs'
import { certificateOrigin } from './domains.mjs'

const fields = {
  activity: id,
  audience: z.enum(['registered', 'waitlist', 'attended', 'selected']),
  selected: z.array(id).max(10000).default([]),
  subject: required(140).regex(/^[^\r\n]+$/),
  body: required(4000),
  formatting,
}
const addressKey = (c, email) => digest(c.secret, 'event-delivery', email)
async function preview(c, d, key) {
  requireVerifiedSession(c)
  const a = await managed(c, d.activity)
  check(['open', 'closed'].includes(a.state), 'This session is unavailable.', 409)
  const selected = d.audience === 'selected'
  check(selected ? d.selected.length > 0 : !d.selected.length, 'Choose recipients before previewing.', 400)
  checkContent(d, 4000, a.meeting_url)
  const rows = await c.all(
    `SELECT p.id,p.account,p.name,p.institution,p.updates,u.email,
    r.state,r.entered::text AS entered,r.attended
    FROM registration r JOIN person p ON r.person=p.id JOIN "user" u ON p.account=u.id
    WHERE r.activity=$1 AND p.status='member' AND u."emailVerified"
    AND r.state IN ('registered','waitlist') AND CASE $2::text
      WHEN 'selected' THEN p.id=ANY($3::uuid[]) WHEN 'attended' THEN r.attended ELSE r.state=$2 END
    ORDER BY p.id`,
    a.id,
    d.audience,
    d.selected,
  )
  check(
    rows.length && (!selected || rows.length === d.selected.length),
    'No matching recipients or a booking changed. Refresh and check your selection.',
    409,
  )
  const signature = digest(
    c.secret,
    'event-message',
    JSON.stringify([
      c.session.id,
      key,
      a.id,
      a.title,
      a.starts,
      a.ends,
      d.audience,
      d.subject,
      d.body,
      d.formatting,
      rows,
    ]),
  )
  return { signature, rows }
}

export const eventMessageActions = {
  previewEventMessage: action(fields, async (c, d) => {
    const key = randomUUID()
    const { signature, rows } = await preview(c, d, key)
    return {
      key,
      signature,
      recipients: rows.map(({ name, institution, state }) => ({ name, institution, state })),
      emails: rows.filter((r) => r.updates).length,
    }
  }),
  sendEventMessage: action(
    { ...fields, key: id, signature: z.string().regex(/^[a-f0-9]{64}$/), agree: z.literal(true) },
    async (c, d) => {
      const { signature, rows } = await preview(c, d, d.key)
      check(signature === d.signature, 'The message or recipient list changed. Preview again.', 409)
      const emails = rows.filter((r) => r.updates).length
      // The activity lock also serializes previews submitted from different browser tabs.
      const recent = await c.one(
        `SELECT count(*)::int AS total,
      coalesce(bool_or(m.subject=$2 AND m.body=$3 AND EXISTS(
        SELECT FROM member_notice n WHERE n.kind='eventMessage' AND n.target=m.id AND n.person=ANY($4::uuid[])
      )),false) AS duplicate FROM event_message m
      WHERE m.activity=$1 AND m.created_at>now()-interval '1 hour'`,
        d.activity,
        d.subject,
        d.body,
        rows.map((r) => r.id),
      )
      check(
        !recent.duplicate,
        'This message was already sent to at least one of these members in the past hour.',
        409,
      )
      check(recent.total < 12, 'This activity has reached its hourly message limit. Try again later.', 429)
      check(
        await c.one(
          `INSERT INTO event_message(id,activity,author,subject,body,audience,recipients,opted_in,formatting)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING RETURNING id`,
          d.key,
          d.activity,
          c.me.id,
          d.subject,
          d.body,
          d.audience,
          rows.length,
          emails,
          d.formatting ? JSON.stringify(d.formatting) : null,
        ),
        'Already sent.',
        409,
      )
      await c.one(
        `WITH chosen AS (
        SELECT * FROM jsonb_to_recordset($2::jsonb) AS x(person uuid, account text,booking text,entered timestamptz, address_key text)
      ), added AS (
        INSERT INTO member_notice(account,person,kind,target) SELECT account,person,'eventMessage',$1 FROM chosen
        RETURNING id,person
      )
      INSERT INTO event_delivery(notice,message,booking,entered,address_key)
      SELECT a.id,$1,x.booking,x.entered,x.address_key FROM added a JOIN chosen x USING(person)
      WHERE x.address_key IS NOT NULL`,
        d.key,
        JSON.stringify(
          rows.map((r) => ({
            person: r.id,
            account: r.account,
            booking: r.state,
            entered: r.entered,
            address_key: r.updates ? addressKey(c, r.email) : null,
          })),
        ),
      )
      await c.audit('event.message.' + d.activity, d.key)
      if (emails)
        c.after.push(async () => {
          try {
            await deliverEventMail(c, Date.now() + 8000, d.key)
          } catch {
            console.error('Event email delivery interrupted. Check the queue.')
          }
        })
      return {
        note:
          'Notified in My TMM · ' +
          rows.length +
          '. Email copies requested · ' +
          emails +
          '. Check message history below.',
      }
    },
  ),
  stopEventMail: action({ activity: id, message: id }, async (c, d) => {
    await managed(c, d.activity)
    check(
      await c.one(
        `UPDATE event_message SET stopped_at=now() WHERE activity=$1 AND id=$2 AND stopped_at IS NULL RETURNING id`,
        d.activity,
        d.message,
      ),
      'Message unavailable or already stopped.',
      409,
    )
    await c.one(
      `UPDATE event_delivery d SET status='skipped' FROM event_message m
      WHERE d.message=m.id AND m.activity=$1 AND m.id=$2 AND d.status='queued'`,
      d.activity,
      d.message,
    )
    await c.audit('event.mail.stop.' + d.activity, d.message)
    return { note: 'Remaining email copies stopped. In-app messages remain available.' }
  }),
}

// Take one delivery at a time. Never expand a previously approved audience.
// Recheck sender assignment, account, address, opt-in and booking before SMTP.
async function claim(c, key) {
  return transaction(c.pool, async ({ one }) => {
    const row = await one(
      `SELECT d.notice,d.address_key,m.subject,m.body,m.formatting,m.activity,a.title,u.email,sender.name AS author,
      (m.stopped_at IS NULL AND a.state IN ('open','closed') AND m.created_at>now()-interval '24 hours'
        AND sender.status='member' AND (EXISTS(SELECT FROM staff WHERE person=m.author)
          OR EXISTS(SELECT FROM organizer WHERE person=m.author AND activity=m.activity AND expires>now()))
        AND p.account=n.account AND p.status='member' AND p.updates AND u."emailVerified"
        AND r.state=d.booking AND r.entered=d.entered AND (m.audience<>'attended' OR r.attended)) AS eligible
      FROM event_delivery d JOIN event_message m ON m.id=d.message JOIN activity a ON a.id=m.activity
      JOIN person sender ON sender.id=m.author JOIN member_notice n ON n.id=d.notice AND n.target=m.id
      JOIN person p ON p.id=n.person JOIN "user" u ON u.id=n.account
      LEFT JOIN registration r ON r.person=p.id AND r.activity=a.id
      WHERE d.status='queued' AND ($1::uuid IS NULL OR d.message=$1)
      ORDER BY m.created_at,d.notice LIMIT 1 FOR UPDATE OF d SKIP LOCKED`,
      key,
    )
    if (!row) return
    const send = row.eligible && row.address_key === addressKey(c, row.email)
    await one('UPDATE event_delivery SET status=$2 WHERE notice=$1', row.notice, send ? 'sending' : 'skipped')
    return send ? row : false
  })
}
export async function deliverEventMail(c, deadline = Infinity, key = null) {
  if (!key)
    await c.pool.query(`UPDATE event_delivery d SET status='skipped' FROM event_message m
    WHERE d.message=m.id AND d.status='queued' AND (m.stopped_at IS NOT NULL OR m.created_at<=now()-interval '24 hours')`)
  let full = false
  async function worker() {
    while (!full && Date.now() < deadline) {
      const row = await claim(c, key)
      if (row === undefined) return
      if (!row) continue
      const root = certificateOrigin(c.origin) + '/my-tmm/'
      const body = [
        row.title + ' · Message from ' + row.author,
        messageText(row),
        'Session details: ' + root + '#activities/' + row.activity,
        'TMM Network · You enabled activity emails. Manage updates: ' + root + '#settings',
      ].join('\n\n')
      let status = 'sent'
      try {
        const html = row.formatting
          ? emailHtml([row], {
              home: certificateOrigin(c.origin) + '/',
              manage: root + '#settings',
              event: { title: row.title, author: row.author, url: root + '#activities/' + row.activity },
            })
          : undefined
        await c.mail(row.email, '[TMM] ' + row.subject, body, true, [], html)
      } catch (error) {
        if (error.status === 429) {
          full = true
          status = 'queued'
        } else status = 'uncertain'
      }
      await c.pool.query(
        `UPDATE event_delivery d SET status=CASE WHEN $2='queued' AND
        (m.stopped_at IS NOT NULL OR NOT p.updates) THEN 'skipped' ELSE $2 END
        FROM event_message m,member_notice n,person p
        WHERE d.notice=$1 AND d.status='sending' AND d.message=m.id AND n.id=d.notice AND n.person=p.id`,
        [row.notice, status],
      )
    }
  }
  await Promise.all([worker(), worker()])
}
