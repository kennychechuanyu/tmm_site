import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { client, password, totp } from './client.mjs'
import { sampleAddress } from '../../scripts/members/sample.mjs'

test('Pilot command supports sign-up, private local mail, recovery rehearsal and graceful exit', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'tmm-command-'))
  const child = spawn(process.execPath, ['scripts/members/pilot.mjs'], {
    env: { ...process.env, HOME: home, TMM_PILOT_PORT: '0' },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.setEncoding('utf8').on('data', (data) => {
    output += data
  })
  child.stderr.setEncoding('utf8').on('data', (data) => {
    output += data
  })
  const done = once(child, 'exit')
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) child.kill('SIGTERM')
    await done
    await rm(home, { recursive: true, force: true })
  })
  const wait = async (pattern) => {
    for (let i = 0; i < 500; i++) {
      const match = output.match(pattern)
      if (match) return match
      if (child.exitCode !== null) break
      await delay(50)
    }
    throw Error('Pilot did not reach ' + pattern.source)
  }
  const [, origin, code] = await wait(/(http:\/\/127\.0\.0\.1:\d+)\/my-tmm\/#claim=([\w-]+)/)
  assert.ok(output.includes(home))
  assert.equal((await fetch(origin + '/my-tmm/')).status, 200)
  const post = client({ origin })
  const email = sampleAddress
  await post('start', { email, create: true })
  const [, otp] = await wait(/Use (\d{8}) to set your password/)
  await post('setPassword', { email, otp, password })
  await post('login', { email, password })
  child.stdin.write('staff\n')
  await wait(/管理權需要先認領/)
  await post('claim', { code, agree: true })
  assert.equal((await post('records')).records.length, 2)
  assert.equal((await post('state')).staff, false)
  child.stdin.write('reviewer\n')
  const [, invite] = await wait(/Open http:\/\/127\.0\.0\.1:\d+\/my-tmm\/#claim=([\w-]+)/)
  const reviewer = client({ origin })
  const address = 'reviewer@example.test'
  await reviewer('start', { email: address, create: true })
  const [, second] = await wait(/reviewer@example\.test · Your TMM verification code\s+Use (\d{8})/)
  await reviewer('setPassword', { email: address, otp: second, password })
  await reviewer('login', { email: address, password })
  await reviewer('claim', { code: invite, agree: true })
  const { key } = await reviewer('enroll', { password })
  await reviewer('challenge', { code: totp(key), recovery: false })
  child.stdin.write('staff reviewer\n')
  await wait(/管理權已啟用/)
  assert.equal((await reviewer('state')).email, undefined)
  await reviewer('login', { email: address, password })
  await reviewer('challenge', { code: totp(key), recovery: false })
  assert.equal((await reviewer('state')).staff, true)
  const proposal = await post('propose', {
    title: 'Sample activity',
    capacity: 8,
    notes: 'Online',
    kind: 'event',
    starts: new Date(Date.now() + 3600000).toISOString(),
    ends: new Date(Date.now() + 7200000).toISOString(),
  })
  await reviewer('decideEvent', { activity: proposal.activity, state: 'open' })
  child.stdin.write('remove reviewer\n')
  await wait(/已撤除協調及活動管理權/)
  await reviewer('queue', {}, 401)
  child.stdin.write('check\n')
  await wait(/已從加密備份還原至隔離資料庫/)
  child.stdin.write('stop\n')
  await wait(/備份已儲存/)
  const timeout = AbortSignal.timeout(15000)
  const [exit] = await Promise.race([
    done,
    once(timeout, 'abort').then(() => {
      throw Error('Pilot failed to stop')
    }),
  ])
  assert.equal(exit, 0)
  const root = join(
    home,
    process.platform === 'darwin' ? 'Library/Application Support' : '.local/share',
    'TMM',
    'Pilot',
  )
  assert.equal((await readdir(join(root, 'snapshots'))).length, 2)
  assert.ok(!(await readdir(join(root, 'database'))).includes('postmaster.pid'))
})
