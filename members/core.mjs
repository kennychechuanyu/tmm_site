import { createHmac, randomBytes } from 'node:crypto'
import { z } from 'zod'
import pg from 'pg'

export class MemberError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}
export function check(value, message = 'You do not have access to this action.', status = 403) {
  if (!value) throw new MemberError(status, message)
}
export const missing = (row) => {
  check(row, 'This item is unavailable.', 404)
  return row
}
export const id = z.uuid()
export const address = z.email().max(254).toLowerCase()
export const short = (limit) =>
  z
    .string()
    .trim()
    .max(limit)
    .regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/)
export const required = (limit) => short(limit).min(1)
export const name = required(120).regex(/^[^\r\n<>]+$/)
export const token = () => randomBytes(32).toString('base64url')
export const digest = (secret, purpose, value) =>
  createHmac('sha256', secret)
    .update(purpose + '\0' + value)
    .digest('hex')

export function database(options) {
  const pool = new pg.Pool({
    ...options,
    max: 5,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 8000,
    // Session poolers need not forward PostgreSQL startup options. Configure each connection before use.
    onConnect: async (client) => {
      await client.query(
        "SET search_path=tmm; SET statement_timeout=12000; SET idle_in_transaction_session_timeout=15000; SET TIME ZONE 'UTC'",
      )
    },
  })
  pool.on('error', () => console.error('Membership database connection closed.'))
  return pool
}
export function queries(db) {
  const all = async (sql, ...args) => (await db.query(sql, args)).rows
  const one = async (...args) => (await all(...args))[0]
  return { all, one, db }
}
export async function transaction(pool, fn) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await fn(queries(client))
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
export async function limit(pool, secret, type, value, max, seconds) {
  const key = digest(secret, type, value)
  const { hits } = await queries(pool).one(
    `
    INSERT INTO throttle AS t (key,hits,expires) VALUES($1,1,now()+$2*interval '1 second')
    ON CONFLICT(key) DO UPDATE SET
      hits=CASE WHEN t.expires<now() THEN 1 ELSE t.hits+1 END,
      expires=CASE WHEN t.expires<now() THEN excluded.expires ELSE t.expires END
    RETURNING hits`,
    key,
    seconds,
  )
  check(hits <= max, 'Please wait before trying again.', 429)
}

export function requireMember(ctx) {
  check(ctx.me?.status === 'member')
}
export function requireStaff(ctx) {
  requireMember(ctx)
  check(ctx.staff)
}
export function requireVerifiedSession(ctx) {
  check(
    ctx.user?.emailVerified && new Date(ctx.session.expiresAt).getTime() > Date.now() && !ctx.recovery,
    'A recovery session cannot make this change.',
  )
}
export function action(fields, handle) {
  return { schema: z.strictObject(fields), handle }
}

export async function verifyRuntime(pool) {
  const role = await queries(pool).one(`
    SELECT 1 FROM pg_roles WHERE rolname=current_user AND current_user='tmm_web'
    AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication)
    AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member=pg_roles.oid)
    AND NOT EXISTS (
      SELECT 1 FROM pg_namespace n, LATERAL aclexplode(n.nspacl) p
      WHERE n.nspname='tmm' AND p.grantee=0
    )
    AND NOT EXISTS (
      SELECT 1 FROM pg_roles client WHERE client.rolname IN ('anon','authenticated')
      AND has_schema_privilege(client.oid,'tmm','USAGE,CREATE')
    )
    AND current_schema()='tmm'
    AND NOT has_schema_privilege('tmm','CREATE')
    AND has_function_privilege('tmm.expire_membership_data()','EXECUTE')
    AND NOT has_table_privilege('tmm.staff','INSERT,UPDATE,TRUNCATE')
    AND NOT has_any_column_privilege('tmm.staff','INSERT,UPDATE')
    AND has_table_privilege('tmm.event_claim','SELECT')
    AND has_table_privilege('tmm.event_claim','DELETE')
    AND NOT has_any_column_privilege('tmm.event_claim','INSERT,UPDATE')
    AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='tmm.recognition'::regclass
                AND tgname='guard_recognition_approval' AND tgenabled IN ('O','A'))
    AND (SELECT count(*) FROM information_schema.columns WHERE table_schema='tmm' AND table_name='staff'
         AND column_name IN ('owner_account','owner_since','owner_password_since'))=3
    AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='tmm' AND table_name='session'
                AND column_name='owner_password' AND is_nullable='NO')
    AND NOT has_table_privilege('tmm.audit','UPDATE,DELETE,TRUNCATE')
    AND has_table_privilege('tmm.session_report','SELECT')
    AND NOT has_any_column_privilege('tmm.session_report','INSERT,UPDATE')
    AND NOT has_table_privilege('tmm.session_report','DELETE,TRUNCATE')
    AND has_table_privilege('tmm.member_delivery','SELECT')
    AND NOT has_table_privilege('tmm.member_delivery','INSERT,UPDATE,DELETE,TRUNCATE')
    AND has_table_privilege('tmm.subscriber','SELECT')
    AND has_table_privilege('tmm.subscriber','UPDATE')
    AND NOT has_table_privilege('tmm.subscriber','DELETE,TRUNCATE')
    AND has_table_privilege('tmm.bulletin_delivery','INSERT')
    AND has_table_privilege('tmm.mail_draft','INSERT')
    AND has_table_privilege('tmm.mail_sender','SELECT')
    AND NOT has_any_column_privilege('tmm.mail_sender','INSERT,UPDATE')
    AND NOT has_table_privilege('tmm.mail_sender','DELETE,TRUNCATE')
    AND has_table_privilege('tmm.mail_signature','INSERT')
    AND has_column_privilege('tmm.mail_draft','account','SELECT')
    AND has_column_privilege('tmm.bulletin','sender_account','INSERT')
    AND has_column_privilege('tmm.bulletin','formatting','SELECT')
    AND NOT has_column_privilege('tmm.bulletin','formatting','UPDATE')
    AND has_column_privilege('tmm.event_message','formatting','SELECT')
    AND NOT has_column_privilege('tmm.event_message','formatting','UPDATE')
    AND has_table_privilege('tmm.mail_wakeup','DELETE')
    AND NOT has_table_privilege('tmm.mail_wakeup','INSERT,UPDATE,TRUNCATE')
    AND NOT has_column_privilege('tmm.bulletin','attachments','UPDATE')
    AND NOT has_column_privilege('tmm.bulletin','body','UPDATE')
    AND has_table_privilege('tmm.membership_reviewer','SELECT')
    AND NOT has_any_column_privilege('tmm.membership_reviewer','INSERT,UPDATE')
    AND NOT has_table_privilege('tmm.membership_reviewer','DELETE,TRUNCATE')
    AND has_table_privilege('tmm.request_review','SELECT')
    AND has_table_privilege('tmm.request_review','INSERT')
    AND has_table_privilege('tmm.request_review','UPDATE')
    AND NOT has_table_privilege('tmm.request_review','DELETE,TRUNCATE')
    AND has_table_privilege('tmm.plan_session','SELECT')
    AND has_table_privilege('tmm.plan_session','INSERT')
    AND has_table_privilege('tmm.plan_session','UPDATE')
    AND NOT has_table_privilege('tmm.plan_session','DELETE,TRUNCATE')
    AND has_table_privilege('tmm.calendar_feed','DELETE')
    AND has_table_privilege('tmm.event_message','INSERT')
    AND NOT has_column_privilege('tmm.event_message','body','UPDATE')
    AND has_column_privilege('tmm.event_message','stopped_at','UPDATE')
    AND has_column_privilege('tmm.event_delivery','status','UPDATE')
    AND NOT has_column_privilege('tmm.event_delivery','message','UPDATE')
    AND has_table_privilege('tmm.member_notice','SELECT')
    AND has_table_privilege('tmm.member_notice','INSERT')
    AND has_table_privilege('tmm.member_notice','UPDATE')
    AND NOT has_table_privilege('tmm.member_notice','DELETE,TRUNCATE')
    AND has_table_privilege('tmm.reminder','SELECT')
    AND has_table_privilege('tmm.reminder','INSERT')
    AND has_table_privilege('tmm.reminder','UPDATE')
    AND NOT has_table_privilege('tmm.reminder','DELETE,TRUNCATE')
    AND has_table_privilege('tmm.finance_entry','SELECT')
    AND has_table_privilege('tmm.finance_entry','INSERT')
    AND NOT has_table_privilege('tmm.finance_entry','UPDATE,DELETE,TRUNCATE')
    AND NOT has_any_column_privilege('tmm.finance_entry','UPDATE')
    AND has_table_privilege('tmm.finance_receipt','SELECT')
    AND has_table_privilege('tmm.finance_receipt','INSERT')
    AND NOT has_table_privilege('tmm.finance_receipt','UPDATE,DELETE,TRUNCATE')
    AND NOT has_any_column_privilege('tmm.finance_receipt','UPDATE')
    AND has_table_privilege('tmm.person','SELECT')
    AND has_table_privilege('tmm.recognition','UPDATE')
    AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='tmm' AND table_name='activity' AND column_name='meeting_url')
    AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='tmm' AND table_name='person' AND column_name='profile_version')
    AND (SELECT count(*) FROM information_schema.columns WHERE table_schema='tmm' AND table_name='recognition' AND column_name IN ('link_digest','link_expires'))=2`)
  check(role, 'Invalid service role.', 503)
}
