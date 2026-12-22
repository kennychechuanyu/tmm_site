import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { serve } from '../../scripts/members/http.mjs'
import { client, account } from './client.mjs'
import { reserveDelivery, notify, deliverPending } from '../../members/mail.mjs'
import { queries, verifyRuntime } from '../../members/core.mjs'
import { configuration } from '../../members/config.mjs'
import handler from '../../api/members.js'

test('No public function without activation, no member data in the static build', async () => {
  assert.throws(() => configuration({}))
  const res = { setHeader() {}, end() {} }
  await handler({ headers: {} }, res)
  assert.equal(res.statusCode, 404)
  const portal = await readFile('.members-dist/my-tmm/index.html', 'utf8')
  const directory = await readFile('.members-dist/people/index.html', 'utf8')
  const community = await readFile('.members-dist/community/index.html', 'utf8')
  const verifier = await readFile('.members-dist/verify/index.html', 'utf8')
  assert.match(verifier, /noindex/)
  for (const shell of [portal, directory, verifier]) {
    assert.match(shell, /http-equiv="Content-Security-Policy"/)
    assert.match(shell, /script-src 'self' 'wasm-unsafe-eval' 'sha256-/)
    assert.doesNotMatch(shell, /script-src[^;]*'unsafe-inline'/)
  }
  assert.match(portal, /noindex/)
  assert.match(portal, /data-pagefind-ignore/)
  assert.doesNotMatch(
    portal + directory + verifier,
    /kenny@example\.test|#claim=|Kenny Yu|@kuleuven|TMM_SECRET|fonts\.googleapis/i,
  )
  assert.doesNotMatch(community, /membership-form|data-site-form="project"/)
})
test('Same-origin, body limits, no sessions on unverified signup, rate limits and mail budget', async (t) => {
  const c = await serve()
  t.after(() => c.stop())
  await assert.rejects(verifyRuntime(c.pool), { status: 503 })
  await verifyRuntime(c.runtime)
  await c.pool.query('GRANT USAGE ON SCHEMA tmm TO PUBLIC')
  await assert.rejects(verifyRuntime(c.runtime), { status: 503 })
  await c.pool.query('REVOKE ALL ON SCHEMA tmm FROM PUBLIC')
  await c.pool.query('CREATE ROLE anon NOLOGIN; GRANT USAGE ON SCHEMA tmm TO anon')
  await assert.rejects(verifyRuntime(c.runtime), { status: 503 })
  await c.pool.query('REVOKE ALL ON SCHEMA tmm FROM anon')
  await verifyRuntime(c.runtime)
  await assert.rejects(c.runtime.query('INSERT INTO staff(person) VALUES(gen_random_uuid())'), {
    code: '42501',
  })
  await assert.rejects(c.runtime.query("UPDATE audit SET action='changed' WHERE false"), { code: '42501' })
  const endpoint = c.origin + '/api/members'
  assert.equal((await fetch(endpoint)).status, 405)
  const post = client(c)
  await post('state', {}, 403, { 'sec-fetch-site': 'cross-site' })
  await post('state', {}, 415, { 'content-type': 'text/plain' })
  await post('state', { extra: 'a' }, 400)
  await post('constructor', {}, 400)
  await post('verify', { record: randomUUID() }, 404)
  const email = 'limit@example.test'
  await post('start', { email, create: true })
  assert.equal((await post('state')).email, undefined)
  await post('sendCode', { email })
  assert.equal(c.inbox.length, 1)
  await post('sendCode', { email })
  await post('sendCode', { email })
  await post('sendCode', { email })
  await post('sendCode', { email }, 429)
  const deliveries = await Promise.allSettled(Array.from({ length: 6 }, () => reserveDelivery(c.pool, 4)))
  assert.equal(deliveries.filter((r) => r.status === 'fulfilled').length, 4)
  assert.equal(deliveries.filter((r) => r.reason?.status === 429).length, 2)
  await assert.rejects(reserveDelivery(c.pool, 5, true), { status: 429 })
  await reserveDelivery(c.pool, 5, false)
})
test('Only opted-in recipients can receive updates and they can cancel undelivered messages', async (t) => {
  const c = await serve()
  t.after(() => c.stop())
  const post = await account(c, 'notices@example.test')
  await post.seedMember({ name: 'Updates Test', institution: 'Lab', agree: true })
  const db = queries(c.pool)
  const person = (await post('state')).me.id
  await notify(db, person, 'board')
  assert.equal(await deliverPending(c), 0)
  await post('updates', { enabled: true })
  await notify(db, person, 'activity')
  await notify(db, person, 'activity')
  await assert.rejects(deliverPending({ ...c, mail: () => reserveDelivery(c.pool, 1, true) }), {
    status: 429,
  })
  assert.equal((await db.one('SELECT attempts FROM notification WHERE person=$1', person)).attempts, 0)
  await db.one('UPDATE notification SET retry_at=now() WHERE person=$1', person)
  assert.equal(await deliverPending(c), 1)
  await notify(db, person, 'review')
  await post('updates', { enabled: false })
  assert.equal(await deliverPending(c), 0)
  const bad = 'data:image/png;base64,' + Buffer.from('not a picture').toString('base64')
  const save = {
    person,
    version: 0,
    name: 'Updates Test',
    institution: 'Lab',
    visibility: 'public',
    profile: {
      position: '',
      group: 'Assessment team',
      bio: '',
      website: '',
      website2: '',
      orcid: '',
      contact: '',
      interests: 'Educational measurement',
      methods: '',
      looking: '',
      languages: '',
      timezone: '',
    },
  }
  assert.equal((await post('state')).profileGuide, 'new')
  for (const blank of ['', '   ']) {
    for (const field of ['name', 'institution'])
      await post('saveProfile', { ...save, [field]: blank }, 400)
    for (const field of ['group', 'interests'])
      await post('saveProfile', { ...save, profile: { ...save.profile, [field]: blank } }, 400)
  }
  assert.equal((await post('state')).profileGuide, 'new')
  await post('saveProfile', { ...save, profile: { ...save.profile, timezone: 'Not/A_City' } }, 400)
  await post('saveProfile', { ...save, image: bad }, 400)
  assert.equal((await post('state')).me.visibility, 'public')
  const source = await readFile('public/images/people/yu-kenny.jpg')
  await post('saveProfile', { ...save, image: 'data:image/jpeg;base64,' + source.toString('base64') })
  assert.match((await post('state')).me.photo, /^data:image\/webp;base64,/)
  await post('saveProfile', { ...save, version: 1, image: '' })
  assert.equal((await post('state')).profileGuide, undefined)
  assert.equal((await post('state')).me.photo, null)
})
test('Hosted request contract checks HTTPS origin, proxy IP, session cookies and disabled access', async (t) => {
  const { endpoint } = await import('../../members/server.mjs')
  const { code, password } = await import('./client.mjs')
  const config = await serve()
  t.after(() => config.stop())
  const host = 'members.example.test'
  const origin = 'https://' + host
  const serveHosted = endpoint({ ...config, local: false, origin, pool: config.runtime })
  const request = async (body, headers = {}, status = 200) => {
    const req = {
      method: 'POST',
      headers: {
        host,
        origin,
        'x-vercel-forwarded-for': '192.0.2.1',
        'content-type': 'application/json',
        ...headers,
      },
      body,
    }
    const result = {
      statusCode: 200,
      headers: {},
      setHeader(k, v) {
        this.headers[k.toLowerCase()] = v
      },
      end(raw) {
        this.value = JSON.parse(raw)
      },
    }
    await serveHosted(req, result)
    assert.equal(result.statusCode, status, body.action)
    assert.match(result.headers['cache-control'], /no-store/)
    return result
  }
  for (const headers of [
    { host: 'another.example.test' },
    { origin: 'http://' + host },
    { 'x-vercel-forwarded-for': undefined },
    { 'sec-fetch-site': 'cross-site' },
  ]) {
    await request({ action: 'state' }, headers, 403)
    await request({ action: 'directory', publicOnly: true }, headers, 403)
  }
  await request({ action: 'directory', publicOnly: true }, { 'x-tmm-view': 'expired' }, 401)
  await request({ action: 'directory', publicOnly: true, extra: true }, {}, 400)
  await request({ action: 'directory', publicOnly: true })
  const email = 'local-simulation@example.test'
  await request({ action: 'start', email, create: true })
  await request({ action: 'setPassword', email, otp: code(config, email), password })
  const response = await request({ action: 'login', email, password })
  assert.deepEqual(response.value, { challenge: false })
  const cookies = response.headers['set-cookie']
  assert.ok(cookies.length > 0)
  for (const item of cookies) {
    for (const pattern of [/;\s*Secure/i, /;\s*HttpOnly/i, /;\s*SameSite=Lax/i]) assert.match(item, pattern)
    assert.doesNotMatch(item, /;\s*Domain=/i)
  }
  const cookie = cookies.map((c) => c.split(';')[0]).join('; ')
  const { value } = await request({ action: 'state' }, { cookie })
  assert.equal(value.email, email)
  assert.equal(value.local, false)
  await request({ action: 'logoutAll' }, { cookie })
  await request({ action: 'sessionStatus' }, { cookie }, 401)
})
test('Calendar files use UTC, keep multibyte titles intact and exclude private meeting data', async () => {
  const { eventCalendar } = await import('../../src/members/calendar.js')
  const event = {
    id: randomUUID(),
    starts: '2026-10-15T15:30:00+02:00',
    ends: '2026-10-15T19:30:00+02:00',
    title: 'Theory, Model; ' + '討論'.repeat(31) + '\r\nLOCATION:private',
    meeting_url: 'https://meeting.example.test/room?code=secret',
  }
  const attachment = eventCalendar(event, 'https://tmm.example.test/my-tmm/#activity/' + event.id)
  assert.match(attachment, /DTSTART:20261015T133000Z\r\nDTEND:20261015T173000Z/)
  assert.ok(
    attachment
      .replace(/\r\n /g, '')
      .includes('Theory\\, Model\\; ' + '討論'.repeat(31) + '\\nLOCATION:private'),
  )
  assert.doesNotMatch(attachment, /meeting\.example\.test|\r\nLOCATION:/)
  for (const line of attachment.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75)
})
