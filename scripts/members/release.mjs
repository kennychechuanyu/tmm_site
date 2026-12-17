import { fileURLToPath } from 'node:url'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { configuration } from '../../members/config.mjs'
import { queries, verifyRuntime } from '../../members/core.mjs'
import { checkProductionBuild, protectedPages } from './pages.mjs'

export async function preflight(settings) {
  const live = configuration(settings)
  try {
    await verifyRuntime(live.pool)
    const { one } = queries(live.pool)
    const state = await one(`SELECT EXISTS(SELECT 1 FROM activity WHERE inaugural) AS programme,
      EXISTS(SELECT 1 FROM person WHERE legacy_key='kenny-yu') AS lead,
      EXISTS(SELECT 1 FROM person WHERE legacy_key='pilot-reviewer') AS sample,
      (SELECT count(*)::int FROM staff) AS staff`)
    if (!state.programme || !state.lead || state.sample)
      throw Error('Check the roster and remove test data before launch.')
    await live.verifyMail()
    return state
  } finally {
    await live.pool.end()
  }
}

export async function checkArtifacts(output, env) {
  const protectedValues = ['TMM_SECRET', 'TMM_DATABASE_URL', 'TMM_SMTP_PASSWORD', 'CRON_SECRET']
    .map((key) => env[key])
    .filter(Boolean)
  const pages = await Promise.all(
    protectedPages.map((page) => readFile(join(output, page, 'index.html'), 'utf8')),
  )
  if (
    pages.some(
      (body) => !body.includes('id="member-frame"') || !body.includes('http-equiv="Content-Security-Policy"'),
    )
  )
    throw Error('Member pages are missing required markup.')
  for (const entry of await readdir(output, { recursive: true, withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw Error('Unexpected public link.')
    if (!entry.isFile()) continue
    const bytes = await readFile(join(entry.parentPath, entry.name))
    if (protectedValues.some((value) => bytes.includes(value))) throw Error('Check the static output.')
  }
}

// Only run for enabled production builds. Use the same restricted configuration as the function.
// This makes no changes to the database and sends no email.
export async function verifyRelease(env, output = 'dist') {
  checkProductionBuild(env)
  if (env.VERCEL_ENV !== 'production' || env.TMM_ENABLED !== '1') return
  await checkArtifacts(output, env)
  await preflight(env)
  console.log('Checked public files, database permissions and authenticated mail connection.')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  verifyRelease(process.env).catch((error) => {
    const codes = ['EAUTH', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNREFUSED', 'EPROTO', '28P01', '42501', 'ENOENT']
    console.error('Membership release checks failed.', codes.includes(error.code) ? error.code : '')
    process.exitCode = 1
  })
}
