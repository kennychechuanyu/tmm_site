import test from 'node:test'
import assert from 'node:assert/strict'
import { hashPassword } from 'better-auth/crypto'
import { serve } from '../../scripts/members/http.mjs'
import { account, client, code, password, totp } from './client.mjs'

test('New passwords accept 6 to 15 characters at signup, change and reset', async (t) => {
  const config = await serve()
  t.after(() => config.stop())
  const email = 'password-length@example.test'
  const user = client(config)
  const maximum = '六'.repeat(14) + '🌿'
  const tooLong = 'x'.repeat(16)
  await user('start', { email, create: true })
  const otp = code(config, email)
  await user('setPassword', { email, otp, password: 'abcde' }, 400)
  await user('setPassword', { email, otp, password: 'abcd🌿' }, 400)
  await user('setPassword', { email, otp, password: tooLong }, 400)
  await user('setPassword', { email, otp, password: 'abcde🌿' })
  await user('login', { email, password: 'abcde🌿' })
  await user('changePassword', { currentPassword: 'abcde🌿', newPassword: 'short' }, 400)
  await user('changePassword', { currentPassword: 'abcde🌿', newPassword: tooLong }, 400)
  await user('changePassword', { currentPassword: 'abcde🌿', newPassword: maximum })
  await user('login', { email, password: maximum })
  await user('logout')
  await user('start', { email, create: false })
  const reset = code(config, email)
  await user('setPassword', { email, otp: reset, password: 'short' }, 400)
  await user('setPassword', { email, otp: reset, password: tooLong }, 400)
  await user('setPassword', { email, otp: reset, password: 'abcdef' })
  await user('login', { email, password: 'abcdef' })
  assert.equal((await user('state')).email, email)
})

test('Existing long passwords still work for sign-in, authenticator setup and password changes', async (t) => {
  const config = await serve()
  t.after(() => config.stop())
  const email = 'long-passphrase@example.test'
  const user = await account(config, email)
  await user('logout')
  const previous = 'a'.repeat(127) + 'b'
  await config.pool.query(
    `UPDATE "account" SET password=$1 WHERE "providerId"='credential'
      AND "userId"=(SELECT id FROM "user" WHERE email=$2)`,
    [await hashPassword(previous), email],
  )
  await user('login', { email, password: previous.slice(0, 15) }, 400)
  await user('login', { email, password: previous })
  const setup = await user('enroll', { password: previous })
  await user('challenge', { code: totp(setup.key), recovery: false })
  assert.equal((await user('state')).strong, true)
  await user('changePassword', { currentPassword: previous, newPassword: password })
  assert.equal((await user('state')).email, undefined)
})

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
  const newPassword = password + 'new'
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
