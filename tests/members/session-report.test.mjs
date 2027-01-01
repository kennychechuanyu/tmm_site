import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright'
import { queries, transaction } from '../../members/core.mjs'
import { saveBackup, restoreBackup } from '../../scripts/members/backup.mjs'
import { serve } from '../../scripts/members/http.mjs'
import { sandbox } from '../../scripts/members/sandbox.mjs'
import { readInauguralReports, importInauguralReport } from '../../scripts/members/teams-report.mjs'
import { account, client, password } from './client.mjs'

const summary = {
  registered: 3,
  cancelled: 1,
  reported: 5,
  unidentified: 1,
  listed: 4,
  during: 2,
  connections: 5,
  linked: 2,
  multiple: 1,
}

test('Final Teams exports reconcile registration, repeat connections and programme boundaries without identifiers', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'tmm-reports-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const header = [
    'Registration First Name',
    'Registration Last Name',
    'Registration Email',
    'Registration Time',
    'Registration Status',
    'Question',
  ]
  const rows = ['One', 'Two', 'Three', 'Four'].map((name, i) => [
    name,
    'Private',
    name + '@example.test',
    'October',
    i === 3 ? 'Canceled' : 'Registered',
    'Private answer',
  ])
  const intro = [
    ['1. Summary'],
    ['Meeting title', 'Interpretability in Psychological Models'],
    ['Registered participants', 3],
    ['Canceled registrations', 1],
  ]
  const section = ['2. Participants']
  const save = (file, data) =>
    writeFile(file, '\ufeff' + data.map((row) => row.join('\t')).join('\r\n'), 'utf16le')
  const reg = join(dir, 'registrations.csv'),
    att = join(dir, 'attendance.csv')
  await save(reg, [...intro, section, header, ...rows])
  const empty = Array(header.length).fill('')
  const time = (h) => '10/15/26, ' + h + ':00 PM'
  const participant = (name, start, end, reg) => [
    name,
    time(start),
    time(end),
    '',
    '',
    '',
    'Attendee',
    ...reg,
  ]
  const log = (name, start, end) => [name, time(start), time(end), '', '', 'Attendee']
  const data = [
    ...intro,
    ['Attended participants', 5],
    ['Unidentified participants', 1],
    section,
    [
      'Name',
      'First Join',
      'Last Leave',
      'In-Meeting Duration',
      'Email',
      'Participant ID (UPN)',
      'Role',
      ...header,
    ],
    participant('Alias', '3:00', '7:45', rows[0]),
    participant('Alias', '4:00', '4:30', rows[0]),
    participant('Other', '7:29', '7:40', rows[1]),
    participant('Unlinked', '3:00', '3:30', empty),
    ...rows.slice(2).map((row) => [...Array(7).fill(''), ...row]),
    ['3. In-Meeting Activities'],
    ['Name', 'Join Time', 'Leave Time', 'Duration', 'Email', 'Role'],
    log('Alias', '3:00', '3:30'),
    log('Alias', '7:30', '7:45'),
    log('Alias', '4:00', '4:30'),
    log('Other', '7:29', '7:40'),
    log('Unlinked', '3:00', '3:30'),
  ]
  await save(att, data)
  assert.deepEqual(await readInauguralReports(reg, att), { summary })
  await save(att, data.slice(0, -1))
  await assert.rejects(readInauguralReports(reg, att), /participant time ranges/)
  await save(att, [...data, log('Unknown', '4:00', '4:45')])
  await assert.rejects(readInauguralReports(reg, att), /unmatched/)
  await save(
    att,
    data.map((row) => (row[0] === 'Attended participants' ? [row[0], 6] : row)),
  )
  await assert.rejects(readInauguralReports(reg, att), /summary/)
})

test('Imported session totals replace portal counts only for authorized session managers and survive backup', async (t) => {
  const c = await serve({ dist: '.members-dist' })
  t.after(() => c.stop())
  const { one } = queries(c.pool)
  const { id: activity } = await one('SELECT id FROM activity WHERE inaugural')
  const email = 'local-coordinator@example.test'
  const staff = await account(c, email),
    member = await account(c, 'local-attendee@example.test')
  await staff.seedMember({ name: 'Coordinator', institution: 'Example' })
  await member.seedMember({ name: 'Attendee', institution: 'Example' })
  const staffId = (await staff('state')).me.id,
    memberId = (await member('state')).me.id
  await one('INSERT INTO staff(person) VALUES ($1)', staffId)
  await one(
    `INSERT INTO recognition(person,activity,role,detail,affiliation,approved_by,issued_name,issued_at,state,visible)
    VALUES($1,$2,'attendance','Past attendance','Example',$3,'Attendee',now(),'issued',false)`,
    memberId,
    activity,
    staffId,
  )
  c.inbox.length = 0
  const overview = async () => (await staff('networkOverview')).sessions.find((r) => r.id === activity)
  assert.equal((await overview()).attendance, 1)
  const counts = () =>
    one(`SELECT (SELECT count(*) FROM registration) AS registrations,
    (SELECT count(*) FROM recognition) AS records,(SELECT count(*) FROM person) AS people,
    (SELECT count(*) FROM event_claim) AS claims,(SELECT count(*) FROM subscriber) AS subscriptions`)
  const before = await counts()
  const apply = (s = summary, id = activity) =>
    transaction(c.pool, (q) => importInauguralReport(q, id, { summary: s }))
  await assert.rejects(apply(summary, memberId), /Unexpected inaugural session/)
  assert.equal(await apply(), true)
  assert.equal(await apply(), false)
  await assert.rejects(apply({ ...summary, registered: 4 }), /existing session report/)
  assert.equal((await one("SELECT count(*)::int AS n FROM audit WHERE action='session.report.import'")).n, 1)
  assert.deepEqual(await counts(), before)
  assert.equal(c.inbox.length, 0)
  await assert.rejects(c.runtime.query('UPDATE session_report SET registered=4'), { code: '42501' })
  await client(c)('dashboard', { activity }, 401)
  await member('dashboard', { activity }, 403)
  await member('networkOverview', {}, 403)
  const event = async (post) => (await post('calendar')).events.find((a) => a.id === activity)
  assert.equal((await event(member)).report_registered, null)
  assert.equal((await event(staff)).report_registered, summary.registered)
  assert.equal((await event(staff)).report_attendance, summary.reported)
  const view = { section: 'sessionRecord', id: activity }
  await member('workspace', view, 403)
  const { page: record } = await staff('workspace', view)
  assert.deepEqual(Object.keys(record).sort(), ['event', 'report'])
  assert.deepEqual(Object.keys(record.event).sort(), ['ends', 'id', 'starts', 'state', 'title'])
  assert.deepEqual(record.report, summary)
  const result = await staff('dashboard', { activity })
  assert.deepEqual(result.report, summary)
  assert.deepEqual(result.roster, [])
  const row = await overview()
  assert.equal(row.attendance, summary.reported)
  assert.equal(row.registered, summary.registered)
  assert.equal(row.capacity, null)
  assert.equal(row.waiting, null)
  assert.equal(row.imported, true)
  const backup = join(c.dir, 'report.tmm-backup')
  await saveBackup(c, backup)
  const restored = await sandbox({ empty: true, keys: { secret: c.secret, backupKey: c.backupKey } })
  t.after(() => restored.stop())
  await restoreBackup({ ...restored, origin: c.origin }, backup)
  assert.equal(
    (await queries(restored.pool).one('SELECT reported FROM session_report WHERE activity=$1', activity))
      .reported,
    summary.reported,
  )

  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 360, height: 850 }, timezoneId: 'Europe/Brussels' })
  const errors = []
  page.setDefaultTimeout(7500)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (r) => (new URL(r.request().url()).origin === c.origin ? r.continue() : r.abort()))
  const open = (hash) => page.goto(c.origin + '/my-tmm/#' + hash)
  await open('manage/' + activity)
  await page.locator('[name=email]').fill(email)
  await page.locator('[name=password]').fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  const panel = page.locator('#session-report')
  await panel.waitFor()
  assert.deepEqual(await panel.locator('dd').allTextContents(), ['3', '1', '5', '2'])
  assert.match(await panel.innerText(), /15:30–19:30/)
  assert.equal(await page.locator('#roster, #messages, [href$="/messages"]').count(), 0)
  await panel.locator('summary').click()
  assert.match(await panel.innerText(), /5 connections/)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.getByRole('link', { name: 'Recognition', exact: true }).click()
  await page.locator('.duty-filters').waitFor()
  await page.setViewportSize({ width: 1280, height: 900 })
  await open('planning')
  await page.getByText(/3 registered · 5 attended/).waitFor()
  assert.doesNotMatch(await page.locator('body').innerText(), /0 \/ 10000/)
  await open('network')
  const link = page.locator('a[href="#manage/' + activity + '"]')
  await link.waitFor()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download overview (.csv)' }).click()
  const csv = await readFile(await (await download).path(), 'utf8')
  assert.match(csv, /"Microsoft Teams","1","1","4","2","2","5","2","1"/)
  assert.doesNotMatch(csv, /example.test|10000|Private answer/)
  await link.click()
  await panel.waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(errors, [])
})
