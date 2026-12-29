import { certificateOrigin } from './domains.mjs'
import { notice } from './workspace.mjs'
import { notify } from './mail.mjs'
import { checked, fileProof, originalPdf, verificationQr } from './certificate.mjs'
import { z } from 'zod'
import {
  action,
  check,
  digest,
  id,
  missing,
  name,
  required,
  requireVerifiedSession,
  requireStaff,
  short,
  token,
} from './core.mjs'
import { managed } from './activities.mjs'

const roles = z.enum([
  'speaker',
  'panelist',
  'moderator',
  'organizer',
  'contributor',
  'discussant',
  'challenge',
  'reading',
])
const profileColumns = `r.id,r.role,r.detail,r.affiliation,r.state,r.issued_name,r.issued_at,r.visible,r.session_no,
  a.id AS activity,a.inaugural,a.title,a.starts,a.ends,a.kind`
const columns = `${profileColumns},coalesce(r.approved_by=r.person,false) AS self_approved`
const source = ' FROM recognition r JOIN activity a ON a.id=r.activity '
export const records = (c, person, sharedOnly = false) =>
  c.all(
    `SELECT ${sharedOnly ? profileColumns : columns + ', CASE WHEN r.link_expires > now() THEN r.link_expires END AS link_expires'} ${source}
  WHERE r.person=$1 AND ((r.visible AND r.state='issued') OR (NOT $2 AND r.state<>'draft'
    AND (r.state<>'revoked' OR r.approved_by IS NOT NULL)))
  ORDER BY a.starts DESC,r.role`,
    person,
    sharedOnly,
  )

const cache = new Map()
const completion = (role) => ['challenge', 'reading', 'attendance'].includes(role)
async function artwork(row, format, keys = [row.role]) {
  const series = row.inaugural ? 'first' : keys.every(completion) ? 'completion' : keys.some(completion) ? 'mixed' : 'service'
  const year = row.starts.getUTCFullYear()
  const key = JSON.stringify([row.activity, row.title, series, keys, year, format])
  if (!cache.has(key)) {
    const { default: makeBadge } = await import('./art/badges.cjs')
    if (cache.size >= 80) cache.clear()
    cache.set(key, Buffer.from(makeBadge(series, keys, year, format, row.title)).toString('base64'))
  }
  return { image: 'data:image/svg+xml;base64,' + cache.get(key) }
}

export const recognitionActions = {
  records: action({}, async (c) => {
    check(c.me)
    const result = { records: await records(c, c.me.id) }
    // Staff already see these drafts on the event dashboard. Never expose unreviewed
    // drafts to other recipients, directory visitors or public certificate lookups.
    if (c.staff) {
      result.pending = await c.all(
        `SELECT r.id,r.role,r.detail,r.affiliation,a.id AS activity,a.inaugural,a.title,a.starts ${source}
          WHERE r.person=$1 AND r.state='draft' ORDER BY a.starts DESC,r.role`,
        c.me.id,
      )
      if (c.owner) result.ownerReady = c.ownerReady
      else if (result.pending.length)
        result.needsReviewer = !(await c.one('SELECT 1 FROM staff WHERE person<>$1', c.me.id))
    }
    return result
  }),
  approveOwnRecord: action({ record: id, profileVersion: z.int().nonnegative() }, async (c, d) => {
    requireStaff(c)
    check(c.owner)
    requireVerifiedSession(c)
    check(c.ownerReady, 'Sign out and sign in again to approve this role.')
    check(c.me.profile_version === d.profileVersion, 'Your profile changed. Reload and review your name.', 409)
    // The trigger independently checks this session against the active owner grant.
    await c.one("SELECT set_config('tmm.approval_session',$1,true)", c.session.id)
    missing(
      await c.one(
        `UPDATE recognition r SET approved_by=r.person, issued_name=$3, issued_at=now(),
           state='issued', visible=false, link_digest=NULL, link_expires=NULL
         FROM activity a WHERE a.id=r.activity AND a.ends<=now() AND a.state IN ('open','closed')
         AND r.id=$1 AND r.person=$2 AND r.state='draft' AND r.approved_by IS NULL
         AND r.recorded_by IS DISTINCT FROM r.person RETURNING r.id`,
        d.record,
        c.me.id,
        c.me.name,
      ),
    )
    await c.audit('owner.self-approve', d.record)
    await c.audit('issue', d.record)
    return { note: 'Your certificate is private. You can now download the original PDF.' }
  }),
  servicePdf:action({records:z.array(id).min(1).max(500)},async(c,d)=>{
    check(c.me)
    const rows=await c.all(`SELECT ${profileColumns} ${source}
      WHERE r.person=$1 AND r.state='issued' AND r.id=ANY($2::uuid[]) ORDER BY a.starts DESC,a.id,r.role`,c.me.id,d.records)
    check(rows.length===d.records.length,'A record is no longer available. Review your certificates again.',409)
    return {rows}
  }),
  certificatePdf: action({ record: id }, async (c, { record }) => {
    check(c.me)
    const row = missing(
      await c.one(
        `SELECT ${columns} ${source} WHERE r.id=$1 AND r.person=$2 AND r.state='issued'`,
        record,
        c.me.id,
      ),
    )
    return { pdf: await originalPdf(c, row) }
  }),
  verify: action({ record: id, proof: fileProof }, async (c, { record, proof }) => {
    const row = missing(
      await c.one(`SELECT ${columns} ${source} WHERE r.id=$1 AND r.state='issued' AND r.visible`, record),
    )
    const qr = await verificationQr(c.publicOrigin ?? c.origin, row.id)
    return { record: row, local: c.local, qr, ...checked(c, row, proof) }
  }),
  issueLink: action(
    { record: id, days: z.union([z.literal(1), z.literal(7), z.literal(30)]) },
    async (c, d) => {
      check(['guest', 'member'].includes(c.me?.status))
      requireVerifiedSession(c)
      const key = token()
      const { link_expires } = missing(
        await c.one(
          `UPDATE recognition SET link_digest=$3,
      link_expires=now()+$4 * interval '24 hours'
      WHERE id=$1 AND person=$2 AND state='issued' AND NOT visible RETURNING link_expires`,
          d.record,
          c.me.id,
          digest(c.secret, 'review', key),
          d.days,
        ),
      )
      await c.audit('link.create', d.record)
      return { url: certificateOrigin(c.publicOrigin ?? c.origin) + '/my-tmm/#review=' + key, expires: link_expires }
    },
  ),
  expireLink: action({ record: id }, async (c, { record }) => {
    check(c.me)
    missing(
      await c.one(
        `UPDATE recognition SET link_digest=NULL,link_expires=NULL WHERE id=$1 AND person=$2
      AND state='issued' AND NOT visible RETURNING id`,
        record,
        c.me.id,
      ),
    )
    await c.audit('link.end', record)
    return { note: 'The review link is no longer active.' }
  }),
  verifyLink: action(
    { key: z.string().regex(/^[A-Za-z0-9_-]{43}$/), proof: fileProof },
    async (c, { key, proof }) => {
      const row = missing(
        await c.one(
          `SELECT ${columns},r.link_expires,
      EXTRACT(epoch FROM r.link_expires-clock_timestamp())*1000 AS remaining
      ${source} WHERE r.link_digest=$1 AND NOT r.visible AND r.state='issued'
      AND r.link_expires>clock_timestamp()`,
          digest(c.secret, 'review', key),
        ),
      )
      const { id: recordId, remaining, link_expires, ...record } = row
      return {
        record,
        expires: link_expires,
        remaining: Number(remaining),
        ...checked(c, row, proof),
        ...await artwork(row, 'seal'),
        local: c.local,
      }
    },
  ),
  artwork: action(
    { record: id, additional: z.array(id).max(10).optional(), format: z.enum(['seal', 'plate']) },
    async (c, { record, additional = [], format }) => {
      // Include only the selected records. A public badge must never reveal a private role.
      const ids = [record, ...additional]
      const rows = await c.all(
        `SELECT r.person,r.role,a.id AS activity,a.inaugural,a.title,a.starts ${source}
          WHERE r.id=ANY($1::uuid[]) AND r.state='issued' AND (r.visible OR r.person=$2)
          ORDER BY r.role`,
        ids, c.me?.id,
      )
      const first = missing(rows[0])
      missing(rows.length === ids.length && rows.every((r) => r.person === first.person && r.activity === first.activity))
      return artwork(first, format, rows.map((r) => r.role))
    },
  ),
  draft: action({ activity: id, person: id, role: roles, detail: required(600) }, async (c, d) => {
    const a = await managed(c, d.activity)
    check(
      !a.inaugural && a.ends <= new Date() && ['open', 'closed'].includes(a.state) && d.person !== c.me.id,
    )
    if (completion(d.role)) check(a.kind === d.role, 'This completion does not match the activity.', 400)
    if (!c.staff)
      check(
        await c.one(
          `SELECT person FROM registration WHERE activity=$1 AND person=$2 AND state='registered'`,
          a.id,
          d.person,
        ),
      )
    const row = missing(
      await c.one(
        `INSERT INTO recognition(person,activity,role,detail,affiliation,recorded_by)
      SELECT id,$1,$3,$4,institution,$5 FROM person WHERE id=$2 AND status IN ('guest','member') RETURNING id`,
        a.id,
        d.person,
        d.role,
        d.detail,
        c.me.id,
      ),
    )
    await c.audit('draft', row.id)
    return {}
  }),
  revise: action({ record: id, name, affiliation: short(180), detail: required(600) }, async (c, d) => {
    requireStaff(c)
    requireVerifiedSession(c)
    const row = missing(await c.one('SELECT * FROM recognition WHERE id=$1 FOR UPDATE', d.record))
    check(row.person !== c.me.id)
    check(row.state !== 'revoked' || row.approved_by, 'A discarded draft cannot be reissued.', 409)
    check(
      !(await c.one('SELECT id FROM recognition WHERE replaces=$1', row.id)),
      'This record already has a replacement.',
      409,
    )
    await c.one(
      "UPDATE recognition SET state='revoked',visible=false,link_digest=NULL,link_expires=NULL WHERE id=$1",
      row.id,
    )
    const next = await c.one(
      `INSERT INTO recognition(person,activity,role,session_no,detail,affiliation,recorded_by,
      approved_by,issued_name,state,replaces) VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,'offered',$9) RETURNING id`,
      row.person,
      row.activity,
      row.role,
      row.session_no,
      d.detail,
      d.affiliation,
      c.me.id,
      d.name,
      row.id,
    )
    // New assignments appear in My TMM. Only changes to an issued certificate
    // can trigger the recipient’s optional certificate email.
    if (row.issued_at) await notify(c, row.person, 'review')
    await c.one(
      `UPDATE request SET resolved_at=now() WHERE kind='record correction' AND target=$1 AND resolved_at IS NULL`,
      row.id,
    )
    await c.audit('superseded', row.id)
    await notice(c, row.person, 'offer', next.id)
    await c.audit('corrected', next.id)
    return { note: 'The old record was revoked. Its replacement needs recipient approval.' }
  }),
  review: action({ record: id, decision: z.enum(['offer', 'revoke']) }, async (c, d) => {
    requireStaff(c)
    const r = missing(
      await c.one(
        `SELECT r.person,r.state,p.name FROM recognition r
      JOIN person p ON r.person=p.id WHERE r.id=$1 FOR UPDATE OF r,p`,
        d.record,
      ),
    )
    check(r.person !== c.me.id)
    if (d.decision === 'offer') {
      check(r.state === 'draft', 'This record has already been reviewed.', 409)
      await c.one(
        `UPDATE recognition SET state='offered',approved_by=$2,issued_name=$3 WHERE id=$1`,
        d.record,
        c.me.id,
        r.name,
      )
    } else {
      check(r.state !== 'revoked')
      await c.one(
        `UPDATE recognition SET state='revoked',visible=false,link_digest=NULL,link_expires=NULL WHERE id=$1`,
        d.record,
      )
    }
    if (d.decision === 'offer') await notice(c, r.person, 'offer', d.record)
    if (d.decision === 'revoke' && r.state === 'issued') await notify(c, r.person, 'review')
    await c.audit(d.decision, d.record)
    return d.decision === 'offer'
      ? { note: 'Assigned to the profile. The recipient can review it in Certificates. No email sent.' }
      : {}
  }),
  respond: action({ record: id, accept: z.boolean() }, async (c, d) => {
    check(c.me && c.me.status !== 'suspended')
    missing(
      await c.one(
        `UPDATE recognition SET state=CASE WHEN $3 THEN 'issued' ELSE 'declined' END,
      issued_at=CASE WHEN $3 THEN now() END,visible=false WHERE id=$1 AND person=$2 AND state='offered' RETURNING id`,
        d.record,
        c.me.id,
        d.accept,
      ),
    )
    await c.one(
      `UPDATE member_notice SET read_at=now() WHERE account=$1 AND person=$2
      AND target=$3 AND kind='offer' AND read_at IS NULL`,
      c.user.id,
      c.me.id,
      d.record,
    )
    await c.audit(d.accept ? 'issue' : 'decline', d.record)
    return { note: d.accept ? 'Private certificate issued. Share only if you choose.' : 'Offer declined.' }
  }),
  share: action({ record: id, visible: z.boolean() }, async (c, d) => {
    check(c.me && (!d.visible || ['guest', 'member'].includes(c.me.status)))
    missing(
      await c.one(
        `UPDATE recognition SET visible=$3,link_digest=NULL,link_expires=NULL WHERE id=$1 AND person=$2 AND state='issued' RETURNING id`,
        d.record,
        c.me.id,
        d.visible,
      ),
    )
    await c.audit(d.visible ? 'publish' : 'hide', d.record)
    return {}
  }),
}
