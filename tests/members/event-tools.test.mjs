import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile, mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { serve } from '../../scripts/members/http.mjs'
import { sandbox } from '../../scripts/members/sandbox.mjs'
import { saveBackup, restoreBackup } from '../../scripts/members/backup.mjs'
import { account, client, password, reviewer } from './client.mjs'
import { reserveDelivery } from '../../members/mail.mjs'
import { deliverEventMail } from '../../members/event-messages.mjs'
import { csv } from '../../src/members/data-export.js'
import { queries } from '../../members/core.mjs'

const createSession = (one, title = 'Psychological measurement') =>
  one(
    `INSERT INTO activity(title,kind,state,starts,ends,capacity,notes,meeting_url)
 VALUES ($1,'reading','open',now()+interval '2 days',now()+interval '2 days 90 minutes',1,'Private test notes','https://meeting.example.test/secret') RETURNING id`,
    title,
  )
async function setup(t) {
  const config = await sandbox({ debug: true })
  const capture = config.mail
  config.mail = async (...args) => {
    if (args[3]) await reserveDelivery(config.runtime, 300, true)
    return capture(...args)
  }
  const c = await serve({ config, dist: '.members-dist' })
  t.after(() => c.stop())
  const { one } = queries(c.pool)
  async function person(name) {
    const email = name.toLowerCase() + '@example.test'
    const post = await account(c, email)
    await post.seedMember({ name, institution: 'Research lab' })
    return Object.assign(post, { id: (await post('state')).me.id, email })
  }
  const staff = await person('Coordinator'),
    host = await person('Organizer'),
    a = await person('Sara'),
    b = await person('Ben')
  await one('INSERT INTO staff(person) VALUES ($1)', staff.id)
  const { id: activity } = await createSession(one)
  await one(
    "INSERT INTO organizer(activity,person,expires) VALUES($1,$2,now()+interval '14 days')",
    activity,
    host.id,
  )
  const register = (post, state = 'registered') => post('register', { activity, state })
  c.inbox.length = 0
  return { c, staff, host, a, b, one, activity, register }
}
const message = (activity, extra = {}) => ({
  activity,
  subject: 'Reading for the session',
  body: 'Please read the introduction.',
  audience: 'registered',
  ...extra,
})
async function prepare(post, fields) {
  const { key, signature, ...preview } = await post('previewEventMessage', fields)
  return { payload: { ...fields, key, signature, agree: true }, preview }
}

test('Personal calendar follows rescheduling, omits unconfirmed sessions and revokes old subscriptions', async (t) => {
  const { c, host, a, b, activity, register, one } = await setup(t)
  await client(c)('createCalendarFeed', {}, 401)
  assert.ok((await host('meeting', { activity })).url)
  const { url } = await a('createCalendarFeed')
  const feed = async (url, status = 200) => {
    const res = await fetch(url)
    assert.equal(res.status, status)
    assert.match(res.headers.get('cache-control'), /no-store/)
    if (status === 200) assert.match(res.headers.get('content-type'), /text\/calendar/)
    return res.text()
  }
  await register(b)
  await register(a)
  assert.doesNotMatch(await feed(url), /VEVENT/)
  await register(b, 'cancelled')
  assert.match(await feed(url), /SUMMARY:Psychological measurement/)
  await register(host)
  const ownerLink = (await host('createCalendarFeed')).url
  assert.match(await feed(ownerLink), /BEGIN:VEVENT/)
  await host('editEvent', {
    activity,
    title: 'Time change',
    starts: '2035-10-28T02:00:00.000Z',
    ends: '2035-10-28T03:00:00.000Z',
    capacity: 3,
    notes: 'Private notes',
    kind: 'event',
  })
  const result = await feed(url)
  assert.match(result, /SEQUENCE:1/)
  assert.match(result, /DTSTART:20351028T020000Z/)
  assert.doesNotMatch(result, /Private notes|secret|Sara|example.test|Ben/)
  assert.equal((await feed(ownerLink)).match(/BEGIN:VEVENT/g).length, 1)
  await feed(url + '&key=abc', 404)
  const replacement = await a('createCalendarFeed')
  await feed(url, 404)
  await a('revokeCalendarFeed')
  await feed(replacement.url, 404)
  const before = await a('createCalendarFeed')
  assert.ok(!JSON.stringify(await a('calendar')).includes(before.url.split('key=')[1]))
  await a('leave', { confirm: 'LEAVE' })
  await feed(before.url, 404)
  await one("UPDATE activity SET state='cancelled' WHERE id=$1", activity)
  assert.doesNotMatch(await feed(ownerLink), /VEVENT/)
})

test('Pausing a session preserves places and waitlist order. Reopening promotes once and stale cancellations fail', async (t) => {
  const { host, a, b, activity, register, staff } = await setup(t)
  await register(a)
  await register(b)
  await register(staff)
  const initial = await host('dashboard', { activity })
  assert.deepEqual(
    initial.roster.map((p) => p.position),
    [null, 1, 2],
  )
  assert.equal((await b('calendar')).events.find((e) => e.id === activity).position, 1)
  const gate = { activity, paused: true }
  await a('registrationGate', gate, 403)
  await host('registrationGate', gate)
  await host('registrationGate', gate, 409)
  await host('register', { activity, state: 'registered' }, 409)
  const cancel = { activity, person: a.id, entered: initial.roster[0].entered, state: 'registered' }
  await b('cancelBooking', cancel, 403)
  await host('cancelBooking', cancel)
  assert.equal((await a('notices')).items[0].kind, 'bookingCancelled')
  assert.equal((await host('dashboard', { activity })).roster[0].state, 'waitlist')
  await host('registrationGate', { activity, paused: false })
  assert.equal((await b('notices')).items[0].kind, 'promoted')
  assert.equal((await host('dashboard', { activity })).roster[0].id, b.id)
  await register(b, 'cancelled')
  await register(staff, 'cancelled')
  await register(a)
  await host('cancelBooking', cancel, 409)
  assert.equal((await host('dashboard', { activity })).roster.length, 1)
  assert.match(
    csv([[' =danger', 'line\nbreak', 'Text, "quote"']]),
    /"'=danger","line break","Text, ""quote"""/,
  )
})

test('Event communications are scoped, opt-in and bound to the reviewed bookings. No contact data leaks', async (t) => {
  const { c, staff, host, a, b, activity, register, one } = await setup(t)
  await register(a)
  await register(b)
  await a('updates', { enabled: true })
  const fields = message(activity)
  await a('previewEventMessage', fields, 403)
  await host('previewEventMessage', message((await createSession(one)).id), 403)
  await host('previewEventMessage', { ...fields, body: 'https://meeting.example.test/secret' }, 400)
  await host('previewEventMessage', { ...fields, audience: 'selected', selected: [staff.id] }, 409)
  const { payload, preview } = await prepare(host, fields)
  assert.equal(preview.emails, 1)
  assert.equal(preview.recipients.length, 1)
  assert.ok(!JSON.stringify(preview).includes(a.email))
  await host('sendEventMessage', { ...payload, body: 'Changed' }, 409)
  await host('sendEventMessage', { ...payload, audience: 'waitlist' }, 409)
  await a('updates', { enabled: false })
  await host('sendEventMessage', payload, 409)
  await a('updates', { enabled: true })
  const both = await prepare(host, { ...fields, audience: 'selected', selected: [a.id, b.id] })
  await host('sendEventMessage', both.payload)
  await host('sendEventMessage', both.payload, 409)
  assert.equal(c.inbox.length, 1)
  assert.equal(c.inbox[0].to, a.email)
  assert.ok(c.inbox[0].text.includes(fields.body))
  assert.ok(!c.inbox[0].text.includes(b.email))
  for (const post of [a, b]) {
    const [n] = (await post('notices')).items
    assert.equal(n.body, fields.body)
    assert.equal(n.session, activity)
    assert.equal((await post('export')).eventMessages.length, 1)
  }
  assert.equal((await staff('notices')).items.length, 0)
  assert.equal((await host('dashboard', { activity })).messages[0].sent, 1)
  const backup = join(c.dir, 'communications.tmm-backup')
  await a('createCalendarFeed')
  await saveBackup(c, backup)
  const restored = await sandbox({ empty: true, keys: { secret: c.secret, backupKey: c.backupKey } })
  t.after(() => restored.stop())
  await restoreBackup({ ...restored, origin: c.origin }, backup)
  const count = async (table) =>
    (await restored.pool.query('SELECT count(*)::int AS n FROM ' + table)).rows[0].n
  assert.equal(await count('calendar_feed'), 0)
  assert.equal(await count('event_delivery'), 0)
  assert.equal(await count('event_message'), 1)
})

test('Deferred email copies recheck bookings and grants and never retry ambiguous attempts', async (t) => {
  const { c, host, a, b, activity, register, one } = await setup(t)
  await register(a)
  await register(b)
  for (const p of [a, b]) await p('updates', { enabled: true })
  const config = { ...c, pool: c.runtime }
  async function deferred(subject) {
    const { payload } = await prepare(host, message(activity, { subject }))
    await one('INSERT INTO delivery(attempted_at) SELECT now() FROM generate_series(1,210)')
    await host('sendEventMessage', payload)
    await one('DELETE FROM delivery')
    return payload.key
  }
  const first = await deferred('First')
  await register(a, 'cancelled')
  await deliverEventMail(config)
  assert.equal(c.inbox.length, 0)
  const second = await deferred('Second')
  await Promise.all(
    [1, 2].map(() =>
      deliverEventMail({
        ...config,
        mail: async () => {
          throw Error('SMTP')
        },
      }),
    ),
  )
  await deliverEventMail(config)
  assert.equal(c.inbox.length, 0)
  const stopped = await deferred('Stop')
  await host('stopEventMail', { activity, message: stopped })
  await deliverEventMail(config)
  const optedOut = await deferred('Opt out')
  await b('updates', { enabled: false })
  await b('updates', { enabled: true })
  await deliverEventMail(config)
  assert.equal(c.inbox.length, 0)
  const success = await deferred('Concurrent')
  await Promise.all([deliverEventMail(config), deliverEventMail(config)])
  assert.equal(c.inbox.length, 1)
  assert.equal(c.inbox[0].to, b.email)
  const third = await deferred('Third')
  await one("UPDATE organizer SET expires=now()-interval '1 minute' WHERE activity=$1", activity)
  await deliverEventMail(config)
  const state = async (key) => (await one('SELECT status FROM event_delivery WHERE message=$1', key)).status
  assert.equal(await state(first), 'skipped')
  assert.equal(await state(second), 'uncertain')
  assert.equal(await state(third), 'skipped')
  assert.equal(await state(stopped), 'skipped')
  assert.equal(await state(optedOut), 'skipped')
  assert.equal(await state(success), 'sent')
})

async function serviceRows({ one, staff, a, activity }) {
  await one(
    "UPDATE activity SET state='closed', starts=now()-interval '3 days', ends=now()-interval '2 days' WHERE id=$1",
    activity,
  )
  const list = []
  for (const role of ['organizer', 'speaker', 'attendance']) {
    const row = await one(
      `INSERT INTO recognition(person,activity,role,detail,affiliation,approved_by,issued_name,issued_at,state,visible)
    VALUES($1,$2,$3,'Session detail','Research lab',$4,'Sara',now(),'issued',$5) RETURNING id`,
      a.id,
      activity,
      role,
      staff.id,
      role === 'speaker',
    )
    list.push(row.id)
  }
  return list
}
test('Only coordinators see aggregate network figures. One event with two roles and one attendance is counted correctly', async (t) => {
  const data = await setup(t)
  const { c, host, staff, a, b, one, register, activity } = data
  await register(a)
  await register(b)
  await client(c)('networkOverview', {}, 401)
  await host('networkOverview', {}, 403)
  const limited = await reviewer(c)
  await limited('networkOverview', {}, 403)
  await one(
    "INSERT INTO subscriber(email,mode,source) VALUES($1,'each','account'),('list@example.test','digest','groups'),($2,'off','groups')",
    a.email,
    b.email,
  )
  await one(
    `UPDATE person SET profile=profile || '{"interests":"Measurement, measurement; Modeling"}'::jsonb
      WHERE id=ANY($1::uuid[])`,
    [a.id, b.id, host.id],
  )
  const before = await staff('networkOverview')
  assert.equal(
    before.groups.find((g) => g.kind === 'interest' && g.label.toLowerCase() === 'measurement').members,
    3,
  )
  assert.equal(before.snapshot.subscribers, 2)
  assert.equal(before.snapshot.subscribed_members, 1)
  assert.equal(before.snapshot.list_only, 1)
  assert.equal(before.snapshot.organizers, 1)
  assert.equal(before.snapshot.members, before.growth.at(-1).members)
  assert.doesNotMatch(JSON.stringify(before), /example.test|Sara|Private test notes|secret/)
  const ids = await serviceRows(data)
  const { entered } = (await host('dashboard', { activity })).roster.find((r) => r.id === a.id)
  await host('attendance', { activity, person: a.id, entered, attended: true })
  await host('attendance', { activity, person: a.id, entered, attended: true }, 404)
  const attended = await host('previewEventMessage', message(activity, { audience: 'attended' }))
  assert.equal(attended.recipients.length, 1)
  const after = await staff('networkOverview')
  const event = after.sessions.find((r) => r.id === activity)
  assert.equal(after.snapshot.organizers, 0)
  assert.equal(event.registered, 1)
  assert.equal(event.attendance, 1)
  assert.equal(event.waiting, 1)
  assert.equal(event.contributions, 2)
  assert.equal(event.issued, 2)
  assert.equal(after.contributors.find((r) => r.year === null).contributors, 1)
  const combined = await a('artwork', { record: ids[0], additional: ids.slice(1), format: 'seal' })
  assert.match(combined.image, /^data:image/)
  const { pdf } = await a('servicePdf', { records: ids.slice(0, 2) })
  const source = Buffer.from(pdf, 'base64').toString('latin1')
  assert.ok(source.startsWith('%PDF-'))
  assert.match(source, /Academic service record/)
  assert.ok(source.includes(ids[1]))
  assert.ok(!source.includes(ids[0]) && !source.includes('TMMProof'))
  await b('servicePdf', { records: ids }, 409)
  await a('servicePdf', { records: [ids[0], ids[0]] }, 409)
  await one("UPDATE recognition SET state='revoked' WHERE id=$1", ids[0])
  await a('servicePdf', { records: ids }, 409)
})

test('Long service summaries continue across pages without publishing private certificate identifiers', async () => {
  const { renderServiceRecord } = await import('../../members/render-certificate.mjs')
  const rows = Array.from({ length: 35 }, (_, i) => ({
    activity: Math.floor(i / 2),
    title: 'Measurements, models and formal theories ' + i,
    affiliation: 'Institute for measurement',
    role: i % 2 ? 'speaker' : 'organizer',
    detail: 'Notes for the session. '.repeat(15),
    issued_name: 'Ádám Szűcs',
    starts: new Date(),
    issued_at: new Date(),
    id: 'private-reference-' + i,
    visible: false,
  }))
  const file = await renderServiceRecord(rows, 'https://tmmpsych.org', false)
  const text = file.toString('latin1')
  assert.ok(text.match(/\/Type\s*\/Page\b/g).length > 3)
  assert.ok(!text.includes('private-reference'))
})

test('Member and organizer tools work across mobile and desktop with actual calendar, PDF and CSV downloads', async (t) => {
  const data = await setup(t)
  const { c, a, b, host, staff, register, activity } = data
  await register(a)
  await register(b)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const errors = []
  async function login(person, route, width = 360) {
    await c.pool.query('DELETE FROM "rateLimit"')
    const page = await browser.newPage({ viewport: { width, height: 865 }, timezoneId: 'Europe/Brussels' })
    page.on('pageerror', (err) => errors.push(err.message))
    await page.route('**/*', (r) =>
      new URL(r.request().url()).origin === c.origin ? r.continue() : r.abort(),
    )
    page.setDefaultTimeout(6500)
    await page.goto(c.origin + '/my-tmm/#' + route)
    await page.locator('[name=email]').fill(person.email)
    await page.locator('[name=password]').fill(password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    return page
  }
  async function shot(page, name) {
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      name + ' overflow',
    )
    if (process.env.TMM_SAMPLE_OUTPUT) {
      await mkdir(process.env.TMM_SAMPLE_OUTPUT, { recursive: true })
      await page.screenshot({ path: join(process.env.TMM_SAMPLE_OUTPUT, name + '.png'), fullPage: true })
    }
  }
  async function download(page, name) {
    const ready = page.waitForEvent('download')
    await page.getByRole('button', { name, exact: true }).click()
    return readFile(await (await ready).path())
  }
  const member = await login(a, 'calendar')
  await member.locator('.agenda-row').waitFor()
  const menu = member.locator('button.workspace-menu')
  assert.equal(await menu.getAttribute('aria-expanded'), 'false')
  await menu.click()
  assert.equal(await member.locator('.workspace-primary [aria-current=page]').innerText(), 'My calendar')
  assert.equal(await member.locator('.workspace-nav a[href="#network"]').count(), 0)
  await shot(member, 'calendar-menu')
  await member.keyboard.press('Escape')
  assert.equal(await menu.getAttribute('aria-expanded'), 'false')
  await member.locator('[name=displayZone]').selectOption('Asia/Taipei')
  await shot(member, 'calendar')
  await member.getByText('Subscribe or download').click()
  const file = await download(member, 'Download upcoming sessions (.ics)')
  assert.match(file.toString(), /BEGIN:VEVENT/)
  await member.getByRole('button', { name: 'Create private link' }).click()
  await member.getByText('Private link active').waitFor()
  await member.locator('.month-days .has-session').first().click()
  await member.locator('.agenda-row').waitFor()
  const owner = await login(host, 'manage/' + activity + '/roster')
  await owner.locator('#roster input[type=search]').fill('Ben')
  assert.equal(await owner.locator('#messages').count(), 0)
  assert.equal(await owner.locator('[data-duty]').count(), 0)
  await owner.getByText('1 of 2 bookings').waitFor()
  await shot(owner, 'roster')
  owner.once('dialog', (d) => d.accept())
  const roster = await download(owner, 'Export matching bookings (.csv)')
  assert.match(roster.toString(), /Ben/)
  assert.doesNotMatch(roster.toString(), /Sara|@example|secret/)
  await owner.getByText('Event communications', { exact: true }).click()
  await owner.locator('#messages [name=audience]').selectOption('selected')
  assert.equal(await owner.locator('#roster').count(), 0)
  await owner.locator('#messages label.agree').filter({ hasText: 'Sara' }).locator('input').check()
  await owner.locator('#messages [name=subject]').fill('Agenda for tomorrow')
  await owner.locator('#messages [name=body]').fill('Read the paper.')
  owner.once('dialog', (dialog) => dialog.dismiss())
  await owner.getByRole('link', { name: 'Registrations', exact: true }).click()
  await owner.waitForURL('**/#manage/' + activity + '/messages')
  assert.equal(await owner.locator('#messages [name=body]').innerText(), 'Read the paper.')
  assert.equal(await owner.locator('#messages .recipient-picker label.agree input:checked').count(), 1)
  await owner.getByRole('button', { name: 'Preview session message' }).click()
  await owner.getByText('1 in My TMM · 0 email copies').waitFor()
  await owner.locator('#messages [name=body]').fill('Read the paper first.')
  assert.equal(await owner.getByText('1 in My TMM · 0 email copies').count(), 0)
  await owner.getByRole('button', { name: 'Preview session message' }).click()
  await owner.locator('#messages [name=agree]').check()
  await owner.getByRole('button', { name: 'Send session message' }).click()
  await owner.getByText('Message history', { exact: true }).waitFor()
  await member.getByRole('link', { name: /Notifications/ }).click()
  await member.getByText('Read the paper first.').waitFor()
  await member.getByRole('link', { name: /Agenda for tomorrow/ }).click()
  await member.locator('.current-activity h1').waitFor()
  assert.equal(await member.locator('article.row').count(), 1)
  assert.equal(await member.locator('[href="#activities/hosting"]').count(), 0)
  await owner.getByRole('link', { name: /Sessions you organize/ }).click()
  await owner.getByRole('heading', { name: 'Sessions you organize' }).waitFor()
  await owner.getByRole('link', { name: 'Registrations', exact: true }).click()
  await owner.locator('#roster input[type=search]').waitFor()
  await serviceRows(data)
  await member.goto(c.origin + '/my-tmm/#statement')
  await member.locator('.statement .entry').waitFor()
  assert.equal(await member.locator('.statement [data-entry]').count(), 2)
  await member.getByRole('button', { name: 'Clear selection' }).click()
  assert.equal(await member.locator('.exports button:disabled').count(), 3)
  await member.getByRole('button', { name: 'Select all', exact: true }).click()
  assert.equal(await member.locator('.statement [data-entry]').count(), 3)
  await member.getByRole('button', { name: 'Academic service only' }).click()
  const pdf = await download(member, 'Download record (PDF)')
  assert.match(pdf.toString('latin1'), /Academic service record/)
  await shot(member, 'service')
  const coord = await login(staff, 'network', 1280)
  await coord.locator('.network-stats').first().waitFor()
  await shot(coord, 'network')
  await coord.setViewportSize({ width: 320, height: 800 })
  await coord.locator('[name=reportYear]').selectOption({ index: 0 })
  await shot(coord, 'network-mobile')
  await coord.locator('button.workspace-menu').click()
  await shot(coord, 'network-menu')
  await coord.keyboard.press('Escape')
  const report = await download(coord, 'Download overview (.csv)')
  assert.ok(!report.toString().includes('example.test'))
  assert.deepEqual(errors, [])
})
