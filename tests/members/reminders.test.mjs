import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { serve } from '../../scripts/members/http.mjs'
import { account, client, password } from './client.mjs'
import { saveBackup, restoreBackup } from '../../scripts/members/backup.mjs'
import { sandbox } from '../../scripts/members/sandbox.mjs'
import { reminderCalendar } from '../../src/members/calendar.js'

async function member(c, name, staff = false) {
  const post = await account(c, name.toLowerCase() + '@example.test')
  await post.seedMember({ name, institution: 'Example', agree: true })
  const { me } = await post('state')
  if (staff) await c.pool.query('INSERT INTO staff(person) VALUES ($1)', [me.id])
  return { post, id: me.id }
}

test('Coordinators share reminders with conflict detection, access checks and offline recovery', async (t) => {
  const c = await serve({ dist: '.members-dist' })
  t.after(() => c.stop())
  const { post: first } = await member(c, 'First', true)
  const { post: second, id } = await member(c, 'Second', true)
  const { post: ordinary, id: other } = await member(c, 'Other')
  const mail = c.inbox.length
  await client(c)('reminders', {}, 401)
  const { today, people } = await first('reminders')
  assert.equal(people.length, 2)
  const row = {
    id: randomUUID(), revision: 0, title: 'Review workshop call', category: 'funding', assignee: id,
    source: 'https://example.test/grant', followUp: today, deadline: '2099-02-01', provisional: true,
    notes: 'Internal notes',
  }
  await ordinary('reminders', {}, 403)
  await ordinary('saveReminder', row, 403)
  await first('saveReminder', { ...row, assignee: other }, 400)
  await first('saveReminder', { ...row, source: 'javascript:alert(1)' }, 400)
  await first('saveReminder', { ...row, source: 'https://abc@example.test' }, 400)
  await first('saveReminder', { ...row, deadline: '2000-01-01' }, 400)
  await first('saveReminder', { ...row, deadline: null }, 400)
  await first('saveReminder', row)
  await first('saveReminder', row, 409)
  await second('saveReminder', { ...row, id: randomUUID(), followUp: '2099-01-01', deadline: null, provisional: false })
  assert.equal((await ordinary('state')).reminder, undefined)
  assert.deepEqual((await second('state')).reminder, { title: row.title, followUp: today, due: 1 })
  const items = (await second('reminders')).items
  assert.equal(items[0].assignee, id)
  assert.equal(items[0].provisional, true)
  assert.equal(items[0].editor, 'First')
  await second('saveReminder', { ...row, revision: 1, title: 'Updated' })
  await first('saveReminder', { ...row, revision: 1 }, 409)
  const complete = { id: row.id, revision: 2, done: true }
  await ordinary('setReminderDone', complete, 403)
  await first('setReminderDone', complete)
  assert.equal((await second('state')).reminder.due, 0)
  await second('setReminderDone', { ...complete, revision: 3, done: false })
  assert.equal((await first('state')).reminder.title, 'Updated')
  await c.pool.query('DELETE FROM staff WHERE person=$1', [id])
  await second('reminders', {}, 403)
  assert.equal((await second('state')).reminder, undefined)
  await assert.rejects(c.runtime.query('DELETE FROM reminder'), { code: '42501' })
  assert.equal(c.inbox.length, mail)
  const path = join(c.dir, 'reminders.tmm-backup')
  await saveBackup(c, path)
  const empty = await sandbox({ empty: true, keys: { secret: c.secret, backupKey: c.backupKey } })
  t.after(() => empty.stop())
  await restoreBackup({ ...empty, origin: c.origin }, path)
  assert.equal((await empty.pool.query('SELECT * FROM reminder')).rowCount, 2)
})

test('A calendar copy includes the private follow-up date without team notes or source links', () => {
  const data = reminderCalendar({
    id: randomUUID(), revision: 1, title: 'Workshop\r\nATTENDEE:x', followUp: '2027-01-04',
    notes: 'Internal', source: 'https://example.test',
  })
  assert.match(data, /DTSTART;VALUE=DATE:20270104/)
  assert.match(data, /CLASS:PRIVATE/)
  assert.match(data, /BEGIN:VALARM/)
  assert.doesNotMatch(data, /Internal|example\.test|\r\nATTENDEE:/)
})

test('On mobile a coordinator can add, follow up, edit, complete and reopen a reminder', async (t) => {
  const c = await serve({ dist: '.members-dist' })
  t.after(() => c.stop())
  const { post } = await member(c, 'Coordinator', true)
  await post('logout')
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } })
  page.setDefaultTimeout(7500)
  await page.route('**/*', (r) => new URL(r.request().url()).origin === c.origin ? r.continue() : r.abort())
  await page.goto(c.origin + '/my-tmm/')
  await page.locator('input[name=email]').fill('coordinator@example.test')
  await page.locator('input[name=password]').fill(password)
  const click = (name) => page.getByText(name, { exact: true }).click()
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.locator('a[href="#reminders"]').first().click()
  await page.getByLabel('What needs attention?').fill('Review new funding')
  await page.getByLabel('Responsible coordinator').selectOption({ label: 'Coordinator' })
  await click('Add reminder')
  await page.getByText('Needs attention', { exact: true }).waitFor()
  await page.locator('a[href="#overview"]').click()
  await page.locator('a.attention[href="#reminders"]').click()
  await click('Edit reminder')
  await page.locator('article input[name=title]').fill('Check eligibility')
  await click('Save changes')
  await page.getByRole('heading', { name: 'Check eligibility' }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await click('Mark complete')
  await click('Completed (1)')
  await click('Reopen')
  await page.getByText('Needs attention', { exact: true }).waitFor()
})
