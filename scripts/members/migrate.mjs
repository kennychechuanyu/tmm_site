import { readFile } from 'node:fs/promises'
import { getMigrations } from 'better-auth/db/migration'
import { authentication } from '../../members/auth.mjs'
import { installOwnerPolicy } from './network-owner.mjs'
import { transaction } from '../../members/core.mjs'

export async function installEventClaims(pool) {
  const sql = await readFile(new URL('../../members/event-claims.sql', import.meta.url), 'utf8')
  await transaction(pool, ({ db }) => db.query(sql))
}

export async function installFinance(pool) {
  const sql = await readFile(new URL('../../members/finance.sql', import.meta.url), 'utf8')
  await transaction(pool, ({ db }) => db.query(sql))
}

export async function installReminders(pool) {
  const sql = await readFile(new URL('../../members/reminders.sql', import.meta.url), 'utf8')
  await transaction(pool, ({ db }) => db.query(sql))
}

export async function installRequestReview(pool) {
  const sql = await readFile(new URL('../../members/request-review.sql', import.meta.url), 'utf8')
  await transaction(pool, ({ db }) => db.query(sql))
}

export async function installWorkspace(pool) {
  const sql = await readFile(new URL('../../members/workspace.sql', import.meta.url), 'utf8')
  await transaction(pool, ({ db }) => db.query(sql))
}

export async function migrate(config) {
  const { pool } = config
  await pool.query('CREATE SCHEMA IF NOT EXISTS tmm; REVOKE ALL ON SCHEMA tmm FROM PUBLIC')
  const auth = authentication(config)
  const plan = await getMigrations(auth.options)
  await plan.runMigrations()
  await pool.query(await readFile(new URL('../../members/schema.sql', import.meta.url), 'utf8'))
  await installOwnerPolicy(pool)
  await installEventClaims(pool)
  await installFinance(pool)
  await installReminders(pool)
  await installRequestReview(pool)
  await installWorkspace(pool)
  const list = await readFile(new URL('../../members/mailing-list.sql', import.meta.url), 'utf8')
  const options = await readFile(new URL('../../members/bulletin-options.sql', import.meta.url), 'utf8')
  const tools = await readFile(new URL('../../members/event-tools.sql', import.meta.url), 'utf8')
  const formatting = await readFile(new URL('../../members/mail-format.sql', import.meta.url), 'utf8')
  const report = await readFile(new URL('../../members/session-report.sql', import.meta.url), 'utf8')
  await transaction(pool, ({ db }) => db.query([list, options, tools, formatting, report].join('\n')))
}

export async function grants(pool) {
  await pool.query(await readFile(new URL('../../members/runtime.sql', import.meta.url), 'utf8'))
}
