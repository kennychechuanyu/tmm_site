import { readFile } from 'node:fs/promises'
import { getMigrations } from 'better-auth/db/migration'
import { authentication } from '../../members/auth.mjs'
import { installOwnerPolicy } from './network-owner.mjs'

export async function migrate(config) {
  const { pool } = config
  await pool.query('CREATE SCHEMA IF NOT EXISTS tmm; REVOKE ALL ON SCHEMA tmm FROM PUBLIC')
  const auth = authentication(config)
  const plan = await getMigrations(auth.options)
  await plan.runMigrations()
  await pool.query(await readFile(new URL('../../members/schema.sql', import.meta.url), 'utf8'))
  await installOwnerPolicy(pool)
}

export async function grants(pool) {
  await pool.query(await readFile(new URL('../../members/runtime.sql', import.meta.url), 'utf8'))
}
