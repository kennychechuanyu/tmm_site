import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serve } from '../../scripts/members/http.mjs'
import { sandbox, pilotKeys } from '../../scripts/members/sandbox.mjs'
import { sample, sampleAddress } from '../../scripts/members/sample.mjs'
import { checkRestore, pilotBackup, recoverCopy } from '../../scripts/members/pilot.mjs'
import { saveBackup, restoreBackup } from '../../scripts/members/backup.mjs'
import { queries, token } from '../../members/core.mjs'
import { account, client, password, totp } from './client.mjs'

test('Persistent pilot survives a restart and an encrypted offline recovery with a verified account', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'tmm-restart-'))
  let current, restore
  t.after(async () => {
    if (restore) await restore.stop()
    if (current) await current.stop()
    await rm(home, { recursive: true, force: true })
  })
  current = await serve({ home, debug: true })
  const webPort = Number(new URL(current.origin).port)
  const code = (await sample(current)).split('#claim=')[1]
  const user = await account(current, sampleAddress)
  await user('claim', { code, agree: true })
  const me = (await user('state')).me
  const [lead, moderator] = (await user('records')).records
  await user('respond', { record: lead.id, accept: true })
  await user('respond', { record: moderator.id, accept: true })
  await user('share', { record: lead.id, visible: true })
  const key = (await user('issueLink', { record: moderator.id, days: 1 })).url.split('#review=')[1]
  const { key: authKey } = await user('enroll', { password })
  await user('challenge', { code: totp(authKey), recovery: false })
  await current.pool.query('INSERT INTO staff(person) VALUES ($1)', [me.id])
  const credentials = await pilotKeys(home)
  assert.equal((await stat(join(home, 'local-keys.json'))).mode & 0o077, 0)
  await current.stop()
  current = null
  current = await serve({ home, webPort, debug: true })
  assert.equal(await sample(current), null)
  assert.equal(current.secret, credentials.secret)
  const authenticated = async (config) => {
    const post = client(config)
    assert.equal((await post('login', { email: sampleAddress, password })).challenge, true)
    await post('challenge', { code: totp(authKey), recovery: false })
    assert.equal((await post('state')).me.id, me.id)
    return post
  }
  const member = await authenticated(current)
  assert.equal((await member('state')).staff, true)
  await member('verify', { record: lead.id })
  await member('verifyLink', { key })
  await current.pool.query(
    `INSERT INTO request(kind,detail,resolved_at) VALUES
      ('profile claim','{"status":"declined","notice":{"retryAt":0}}',now()),
      ('appeal','Plain text',now())`,
  )
  const path = await pilotBackup(current, home)
  const bytes = await readFile(path)
  assert.equal((await stat(path)).mode & 0o077, 0)
  for (const text of ['Kenny Yu', sampleAddress, authKey, key]) assert.equal(bytes.includes(text), false)
  await assert.rejects(saveBackup(current, path), { code: 'EEXIST' })
  await assert.rejects(restoreBackup(current, path), /empty/)
  assert.deepEqual(await checkRestore(current, path), { people: 90, records: 28, staff: 0, sessions: 0, exposed: 0 })
  restore = await sandbox({ empty: true, keys: credentials })
  const target = { ...restore, origin: current.origin }
  await assert.rejects(restoreBackup({ ...target, backupKey: token() }, path))
  const damaged = join(home, 'damaged.tmm-backup')
  bytes[bytes.length - 1] ^= 1
  await writeFile(damaged, bytes)
  await assert.rejects(restoreBackup(target, damaged))
  assert.equal((await queries(restore.pool).one('SELECT count(*)::int AS n FROM person')).n, 0)
  await restoreBackup(target, path)
  const restoredDB = queries(restore.pool)
  const claim = await restoredDB.one("SELECT detail FROM request WHERE kind='profile claim'")
  assert.deepEqual(JSON.parse(claim.detail), { status: 'declined' })
  assert.equal((await restoredDB.one("SELECT detail FROM request WHERE kind='appeal'")).detail, 'Plain text')
  for (const table of [
    'staff',
    'organizer',
    'session',
    'verification',
    'invitation',
    'notification',
    'strong_session',
  ]) {
    assert.equal((await restoredDB.one('SELECT count(*)::int AS n FROM ' + table)).n, 0)
  }
  restore = await serve({ config: restore })
  const resumed = await authenticated(restore)
  assert.equal((await resumed('state')).staff, false)
  assert.equal((await resumed('records')).records.length, 2)
  await resumed('verify', { record: lead.id }, 404)
  await resumed('verifyLink', { key }, 404)
  await resumed('queue', {}, 403)
  const copy = join(home, 'recovery-copy')
  await recoverCopy(home, copy, path, webPort)
  await assert.rejects(recoverCopy(home, copy, path, webPort), { code: 'EEXIST' })
  await restore.stop()
  restore = null
  restore = await serve({ home: copy })
  const restoredPilot = await authenticated(restore)
  assert.equal((await restoredPilot('records')).records.length, 2)
  assert.equal((await restoredPilot('state')).staff, false)
  assert.equal((await member('state')).staff, true)
})
