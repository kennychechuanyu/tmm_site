import { databaseConfiguration } from '../../members/config.mjs'
import { digest, queries, transaction, verifyRuntime } from '../../members/core.mjs'
import { grants, migrate } from './migrate.mjs'
import { seed } from './seed.mjs'
import { installationId } from '../../members/domains.mjs'

export function projectDatabase(hostname, project, password, role = 'postgres') {
  if (!/^[a-z]{20}$/.test(project) || !password || !['postgres', 'tmm_web'].includes(role))
    throw Error('Invalid project or credential.')
  const pooler = /^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(hostname)
  if (!pooler && hostname !== 'db.' + project + '.supabase.co')
    throw Error('Check the database hostname in Connect.')
  return (
    'postgresql://' +
    role +
    (pooler ? '.' + project : '') +
    ':' +
    encodeURIComponent(password) +
    '@' +
    hostname +
    ':5432/postgres'
  )
}

// A fixed list keeps migration credentials, operator secrets and unrelated environment values off the host.
export function webEnvironment(settings) {
  const keys = [
    'TMM_ORIGIN',
    'TMM_DATABASE_URL',
    'TMM_DATABASE_CA',
    'TMM_SECRET',
    'TMM_SMTP_HOST',
    'TMM_SMTP_USER',
    'TMM_SMTP_PASSWORD',
    'TMM_SMTP_PORT',
    'TMM_FROM',
    'TMM_MAIL_LIMIT',
    'CRON_SECRET',
  ]
  const result = Object.fromEntries(keys.filter((key) => settings[key]).map((key) => [key, settings[key]]))
  if (!/^tmm_web(?:\.[a-z]{20})?$/.test(new URL(result.TMM_DATABASE_URL).username))
    throw Error('Use the web login.')
  return result
}

async function claimSchema(owner) {
  const marker = 'TMM ' + digest(owner.secret, 'database', installationId(owner.origin))
  return transaction(owner.pool, async ({ one }) => {
    await one('SELECT pg_advisory_xact_lock(930054)')
    const { schema, existing, comment, owned } =
      await one(`SELECT to_regnamespace('tmm') IS NOT NULL AS schema,
       to_regrole('tmm_web') IS NOT NULL AS existing,
       obj_description(to_regnamespace('tmm'),'pg_namespace') AS comment,
       EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='tmm' AND pg_get_userbyid(nspowner)=current_user) AS owned`)
    if (schema) {
      if (!owned || comment !== marker)
        throw Error('This schema is not managed by the selected TMM installation.')
      return existing
    }
    if (existing) throw Error('An unrelated web role exists.')
    await one('CREATE SCHEMA tmm')
    await one('REVOKE ALL ON SCHEMA tmm FROM PUBLIC')
    const { sql } = await one("SELECT format('COMMENT ON SCHEMA tmm IS %L',$1::text) AS sql", marker)
    await one(sql)
    return false
  })
}
async function createWebLogin(pool, webPassword) {
  if (!/^[\w-]{43}$/.test(webPassword)) throw Error('Use the generated web password.')
  await transaction(pool, async ({ one }) => {
    await one("SET LOCAL password_encryption='scram-sha-256'")
    // Bind the new password for this transaction only. Never include it in the command line.
    await one("SELECT set_config('tmm.web_password',$1,true)", webPassword)
    await one(`DO $role$
      BEGIN
        EXECUTE format('CREATE ROLE tmm_web LOGIN NOINHERIT PASSWORD %L',current_setting('tmm.web_password'));
      END $role$`)
  })
}

export async function provision(settings) {
  const { TMM_OWNER_URL: ownerUrl, TMM_ORIGIN: origin, TMM_DATABASE_URL: publicUrl } = settings
  if (!origin || origin !== settings.TMM_ADMIN_ORIGIN) throw Error('Check the operator origin.')
  const web = new URL(publicUrl)
  const admin = new URL(ownerUrl)
  if (
    web.host !== admin.host ||
    web.pathname !== admin.pathname ||
    !/^postgres(?:\.[a-z]{20})?$/.test(admin.username) ||
    web.username !== admin.username.replace(/^postgres/, 'tmm_web') ||
    admin.password === web.password
  )
    throw Error('Use separate database credentials for the same project.')
  const owner = databaseConfiguration({ ...settings, TMM_DATABASE_URL: ownerUrl })
  const runtime = databaseConfiguration(settings)
  try {
    const exists = await claimSchema(owner)
    if (exists) {
      // Authenticate before changing existing privileges. Never reset a password on a retry.
      const user = await queries(runtime.pool).one('SELECT current_user AS login')
      if (user.login !== 'tmm_web') throw Error('Unexpected database login.')
    }
    await migrate(owner)
    if (!exists) await createWebLogin(owner.pool, decodeURIComponent(web.password))
    await grants(owner.pool)
    await verifyRuntime(runtime.pool)
    const imported = await seed(owner.pool)
    const counts = await queries(runtime.pool).one(`SELECT
      (SELECT count(*)::int FROM person) AS people,
      (SELECT count(*)::int FROM recognition WHERE state='draft') AS drafts,
      (SELECT count(*)::int FROM "user") AS accounts`)
    if (imported && (counts.drafts !== 28 || counts.accounts !== 0))
      throw Error('Review the inaugural import.')
    return { imported, ...counts }
  } finally {
    await Promise.all([owner.pool.end(), runtime.pool.end()])
  }
}
export { preflight } from './release.mjs'
