import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { open, readFile } from 'node:fs/promises'
import { digest, transaction } from '../../members/core.mjs'
import { installationId } from '../../members/domains.mjs'

// Restore data only. Schema and privileges always come from reviewed migrations.
// Credentials for the web service, outstanding challenges and sessions are not portable.
const tables = [
  'user',
  'account',
  'twoFactor',
  'person',
  'membership',
  'staff',
  'membership_reviewer',
  'subscriber',
  'member_delivery',
  'bulletin',
  'mail_draft',
  'mail_signature',
  'activity',
  'session_report',
  'organizer',
  'registration',
  'recognition',
  'post',
  'introduction',
  'blocked',
  'request',
  'audit',
  'delivery',
  'finance_entry',
  'finance_receipt',
  'reminder',
  'request_review',
  'plan_session',
  'member_notice',
  'event_message',
]
const transient = [
  'mail_sender',
  'calendar_feed',
  'event_delivery',
  'mail_wakeup',
  'list_confirmation',
  'bulletin_delivery',
  'session',
  'strong_session',
  'verification',
  'invitation',
  'event_claim',
  'notification',
  'throttle',
  'rateLimit',
]
const label = Buffer.from('TMM backup v1\n')
function keyFor(config) {
  const value = config.backupKey
  if (!/^[A-Za-z0-9_-]{43}$/.test(value) || value === config.secret)
    throw Error('Use an independent 32-byte backup key in base64url format.')
  return Buffer.from(value, 'base64url')
}

async function schema(db) {
  const info = await db.all(`SELECT table_name,column_name,udt_name FROM information_schema.columns
    WHERE table_schema='tmm' ORDER BY table_name,ordinal_position`)
  const names = new Set(info.map((r) => r.table_name))
  const known = [...tables, ...transient]
  if (known.some((t) => !names.has(t)) || names.size !== known.length)
    throw Error('Review the backup table list for this schema.')
  return info
}
function encode(data, key) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(label)
  const content = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()])
  return Buffer.concat([label, nonce, cipher.getAuthTag(), content])
}
export async function saveBackup(config, path) {
  const key = keyFor(config)
  const data = await transaction(config.pool, async (db) => {
    await db.one('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
    const rows = {}
    const columns = await schema(db)
    for (const table of tables) {
      const expression =
        table === 'recognition'
          ? "to_jsonb(x)-'link_digest'-'link_expires'"
          : table === 'activity'
            ? "to_jsonb(x)-'meeting_url'"
          : table === 'request'
            ? `CASE WHEN x.kind IN ('profile claim','membership') THEN
                jsonb_set(to_jsonb(x),'{detail}',to_jsonb((x.detail::jsonb-'notice')::text))
              ELSE to_jsonb(x) END`
            : 'to_jsonb(x)'
      // Use JSON strings so timestamps and int8 values keep their original precision.
      const { items } = await db.one(
        `SELECT coalesce(jsonb_agg(${expression}),'[]'::jsonb)::text AS items FROM tmm."${table}" x`,
      )
      rows[table] = items
    }
    return {
      columns,
      rows,
      origin: installationId(config.origin),
      secretId: digest(config.secret, 'backup', 'v1'),
      created: new Date().toISOString(),
    }
  })
  const encrypted = encode(data, key)
  const file = await open(path, 'wx', 0o600)
  try {
    await file.writeFile(encrypted)
    await file.sync()
  } finally {
    await file.close()
  }
  return { created: data.created, bytes: encrypted.length }
}

async function readBackup(config, path) {
  const contents = await readFile(path)
  if (!contents.subarray(0, label.length).equals(label)) throw Error('Unrecognized backup.')
  const encrypted = contents.subarray(label.length)
  const decipher = createDecipheriv('aes-256-gcm', keyFor(config), encrypted.subarray(0, 12))
  decipher.setAAD(label)
  decipher.setAuthTag(encrypted.subarray(12, 28))
  const data = JSON.parse(
    Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]).toString(),
  )
  if (data.origin !== installationId(config.origin) || data.secretId !== digest(config.secret, 'backup', 'v1'))
    throw Error('Check origin and authentication secret.')
  return data
}
export async function restoreBackup(config, path) {
  const data = await readBackup(config, path)
  return transaction(config.pool, async (db) => {
    const columns = await schema(db)
    // Older backups have no owner grant. Both fields restore as NULL.
    const beforeReports = columns.filter((c) => c.table_name !== 'session_report')
    const beforeFormatting = beforeReports.filter((c) =>
      !['mail_signature','mail_sender'].includes(c.table_name) &&
      !(c.table_name === 'mail_draft' && c.column_name === 'account') &&
      !(c.table_name === 'bulletin' && ['formatting','sender_account'].includes(c.column_name)) &&
      !(c.table_name === 'event_message' && c.column_name === 'formatting'))
    const beforeTools = beforeFormatting.filter((c) =>
      !['event_message','calendar_feed','event_delivery'].includes(c.table_name) &&
      !(c.table_name === 'activity' && ['registration_paused','calendar_revision'].includes(c.column_name)))
    const beforeSchedule = beforeTools.filter((c) =>
      !['mail_draft','mail_wakeup'].includes(c.table_name) &&
      !(c.table_name === 'bulletin' && ['send_at','zone','attachments'].includes(c.column_name)))
    const beforeDelivery = beforeSchedule.filter(c => c.table_name !== 'member_delivery')
    const beforeList = beforeDelivery.filter((c) => !['subscriber','bulletin','list_confirmation','bulletin_delivery'].includes(c.table_name))
    const beforeMembershipReview = beforeList.filter((c) => c.table_name !== 'membership_reviewer')
    const beforeWorkspace = beforeMembershipReview.filter((c) => !['plan_session', 'member_notice'].includes(c.table_name))
    const beforeReview = beforeWorkspace.filter((c) => c.table_name !== 'request_review')
    const beforeReminders = beforeReview.filter((c) => c.table_name !== 'reminder')
    const beforeReceipts = beforeReminders.filter((c) => c.table_name !== 'finance_receipt')
    const beforePassword = beforeReceipts.filter(
      (c) =>
        !(c.table_name === 'staff' && c.column_name === 'owner_password_since') &&
        !(c.table_name === 'session' && c.column_name === 'owner_password'),
    )
    const beforeFinance = beforePassword.filter((c) => c.table_name !== 'finance_entry')
    const beforeClaims = beforeFinance.filter((c) => c.table_name !== 'event_claim')
    const previous = beforeClaims.filter(
      (c) => c.table_name !== 'staff' || !['owner_account', 'owner_since'].includes(c.column_name),
    )
    if (
      ![
        columns,
        beforeReports,
        beforeFormatting,
        beforeTools,
        beforeSchedule,
        beforeDelivery,
        beforeList,
        beforeMembershipReview,
        beforeWorkspace,
        beforeReview,
        beforeReminders,
        beforeReceipts,
        beforePassword,
        beforeFinance,
        beforeClaims,
        previous,
      ].some((shape) => JSON.stringify(data.columns) === JSON.stringify(shape))
    )
      throw Error('Backup schema mismatch.')
    for (const table of [...tables, ...transient]) {
      await db.one(`LOCK TABLE tmm."${table}" IN ACCESS EXCLUSIVE MODE NOWAIT`)
      if (await db.one(`SELECT 1 FROM tmm."${table}" LIMIT 1`))
        throw Error('Restore requires an empty database.')
    }
    for (const table of tables) {
      if (
        [
          'finance_entry',
          'finance_receipt',
          'reminder',
          'subscriber',
          'member_delivery',
          'bulletin',
          'mail_draft',
          'mail_signature',
          'session_report',
          'membership_reviewer',
          'request_review',
          'plan_session',
          'member_notice',
          'event_message',
        ].includes(table) &&
        !data.columns.some((c) => c.table_name === table)
      )
        continue
      if (typeof data.rows[table] !== 'string') throw Error('Missing backup table.')
      if (table === 'activity' && !data.columns.some(c => c.table_name === table && c.column_name === 'registration_paused'))
        data.rows[table] = JSON.stringify(JSON.parse(data.rows[table]).map(row => ({
          ...row, registration_paused: false, calendar_revision: 0
        })))
      if (table === 'bulletin' && !data.columns.some(c => c.table_name === table && c.column_name === 'send_at'))
        data.rows[table] = JSON.stringify(JSON.parse(data.rows[table]).map(row => ({
          ...row, send_at: row.created_at, zone: 'UTC', attachments: []
        })))
      await db.one(
        `INSERT INTO tmm."${table}" OVERRIDING SYSTEM VALUE SELECT * FROM jsonb_populate_recordset(NULL::tmm."${table}",$1::jsonb)`,
        data.rows[table],
      )
    }
    await db.one(`SELECT setval('tmm.audit_id_seq',COALESCE(max(id),0)+1,false) FROM tmm.audit`)
    // Keep restored information offline until the operator reconciles privacy changes and access.
    await db.one(`UPDATE person SET visibility='private',updates=false,profile=profile-'methods',profile_version=profile_version+1`)
    await db.one(`UPDATE recognition SET visible=false,link_digest=NULL,link_expires=NULL`)
    if (!data.columns.some(c => c.table_name === 'mail_draft' && c.column_name === 'account'))
      await db.one('UPDATE mail_draft d SET account=p.account FROM person p WHERE d.author=p.id')
    await db.one("UPDATE bulletin SET cancelled_at=coalesce(cancelled_at,now())")
    await db.one("UPDATE subscriber SET mode='off',revision=gen_random_uuid()")
    await db.one('DELETE FROM membership_reviewer')
    await db.one('DELETE FROM staff')
    await db.one('DELETE FROM organizer')
    await db.one(`INSERT INTO audit(action) VALUES('restore')`)
    return { created: data.created }
  })
}
