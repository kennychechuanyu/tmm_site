import test from 'node:test'
import assert from 'node:assert/strict'
import { serve } from '../../scripts/members/http.mjs'
import { account, client, code, password, totp } from './client.mjs'

test('Verified account, sign-in choices, password reset and authenticator enforcement', async (t) => {
  const config = await serve({ debug: true })
  t.after(() => config.stop())
  const email = 'alice@example.test'
  const anon = client(config)
  await anon('sendCode', { email })
  assert.equal(config.inbox.length, 0)
  await anon('queue', {}, 401)
  await anon('state', {}, 403, { origin: 'https://example.test' })
  const alice = await account(config, email)
  await alice('join', { name: 'Alice Tester', institution: 'Test', agree: true })
  await alice('queue', {}, 403)
  await anon('sendCode', { email })
  const otp = code(config, email)
  await anon('codeLogin', { email, otp })
  assert.equal((await anon('state')).me.name, 'Alice Tester')
  await client(config)('codeLogin', { email, otp }, 400)
  const { view, expiresIn } = await alice('state')
  assert.ok(expiresIn > 0 && expiresIn <= 86400000)
  await alice('sessionStatus', {}, 200, { 'x-tmm-view': view })
  await anon('updates', { enabled: true }, 401, { 'x-tmm-view': view })
  assert.equal((await anon('state')).me.updates, false)
  const setup = await alice('enroll', { password })
  await alice('challenge', { code: totp(setup.key), recovery: false })
  assert.equal((await alice('state')).strong, true)
  assert.equal((await anon('state')).me, undefined)
  const count = config.inbox.length
  await anon('sendCode', { email })
  assert.equal(config.inbox.length, count)
  await anon('codeLogin', { email, otp }, 400)
  const newPassword = password + 'changed'
  await anon('start', { email, create: false })
  await anon('setPassword', { email, otp: code(config, email), password: newPassword })
  assert.equal((await alice('state')).me, undefined)
  assert.equal((await anon('login', { email, password: newPassword })).challenge, true)
  assert.equal((await anon('state')).me, undefined)
  await anon('challenge', { code: setup.backupCodes[0], recovery: true })
  assert.equal((await anon('state')).recovery, true)
  assert.equal((await anon('state')).strong, false)
  await anon('logout')
  assert.equal((await anon('login', { email, password: newPassword })).challenge, true)
  await anon('challenge', { code: totp(setup.key), recovery: false })
  assert.equal((await anon('state')).strong, true)
})
