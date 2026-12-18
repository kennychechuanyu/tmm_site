import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { serve } from '../../scripts/members/http.mjs'
import { firstCoordinator } from '../../scripts/members/first-coordinator.mjs'
import { queries } from '../../members/core.mjs'
import { account, password, totp } from './client.mjs'

test('First coordinator requires local owner, verified identity, claim and a password sign-in without sending invites', async (t) => {
  const c = await serve()
  t.after(() => c.stop())
  const { one } = queries(c.pool)
  const legacy = 'kenny-yu'
  const { id: person } = await one('SELECT id FROM person WHERE legacy_key=$1', legacy)
  const email = 'local-lead@example.test'
  const binding = { person, email, legacy }
  const action = (intent) => firstCoordinator(c, binding, intent)
  const step = async (intent) => (await action(intent)).step
  await assert.rejects(firstCoordinator({ ...c, pool: c.runtime }, binding))
  await assert.rejects(firstCoordinator(c, { ...binding, person: randomUUID() }))
  assert.equal(await step('grant'), 'account')
  const browser = await account(c, email)
  assert.equal(await step(), 'connect')
  const mfa = await browser('enroll', { password })
  await browser('challenge', { code: totp(mfa.key), recovery: false })
  assert.match(c.inbox.at(-1).subject, /turned on/)
  const messages = c.inbox.length
  assert.equal(await step(), 'connect')
  await assert.rejects(action('grant'))
  assert.equal((await one('SELECT count(*)::int AS n FROM invitation')).n, 0)
  const { code } = await action('connect')
  assert.equal(c.inbox.length, messages)
  assert.ok((await one("SELECT expires<=now()+interval '10 minutes' AS short FROM invitation")).short)
  await browser('claim', { code, agree: true })
  const linked = await browser('state')
  assert.equal(linked.me.id, person)
  assert.equal(linked.staff, false)
  assert.equal(linked.me.visibility, 'public')
  await browser('logout')
  assert.equal(await step('grant'), 'login')
  await browser('login', { email, password })
  await browser('challenge', { code: mfa.backupCodes[0], recovery: true })
  assert.equal(await step('grant'), 'login')
  await browser('logout')
  await browser('login', { email, password })
  await browser('challenge', { code: totp(mfa.key), recovery: false })
  assert.equal(await step(), 'grant')
  const outcomes = await Promise.all([step('grant'), step('grant')])
  assert.deepEqual(outcomes.sort(), ['closed', 'complete'])
  assert.equal((await browser('state')).email, undefined)
  // Simulate the end of the password sign-in throttle after three quick test sign-ins.
  await c.pool.query('UPDATE "rateLimit" SET "lastRequest" = "lastRequest" - 120000')
  await browser('login', { email, password })
  await browser('challenge', { code: totp(mfa.key), recovery: false })
  assert.equal((await browser('state')).staff, true)
  await c.pool.query('DELETE FROM staff')
  assert.equal(await step('grant'), 'closed')
  assert.equal(c.inbox.length, messages)
})
