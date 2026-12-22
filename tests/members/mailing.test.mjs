import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { serve } from '../../scripts/members/http.mjs'
import { account, client, password } from './client.mjs'
import { appointOwner } from '../../scripts/members/network-owner.mjs'
import { deliverBulletins } from '../../members/mailing-list.mjs'
import { reserveDelivery } from '../../members/mail.mjs'

const email = 'owner@example.test'
async function setup(t) {
  const c = await serve({ dist: '.members-dist', debug: true })
  t.after(() => c.stop())
  const owner = await account(c, email)
  await owner.seedMember({ name: 'Ann Example', institution: 'Example' })
  const { me } = await owner('state')
  await c.pool.query('INSERT INTO staff(person) VALUES ($1)', [me.id])
  await appointOwner(c.pool, me.id, email, true)
  await owner('logout')
  await owner('login', { email, password })
  return { c, owner, visitor: client(c) }
}
async function preview(owner, subject) {
  const message = { subject, body: 'Network announcements' }
  const { key, signature } = await owner('previewBulletin', message)
  return { ...message, key, signature, agree: true }
}
test('Public preference links require confirmation, expire, are single use and never join members', async (t) => {
  const { c, owner, visitor } = await setup(t)
  const email = 'reader@example.test'
  const link = async () => {
    await visitor('sendListLink', { email })
    return c.inbox.at(-1).text.split('/confirm/')[1].split('\n')[0]
  }
  const code = await link()
  assert.equal((await owner('mailingAdmin')).subscribers.length, 0)
  await visitor('confirmList', { code, mode: 'digest' })
  await visitor('confirmList', { code, mode: 'each' }, 409)
  const reader = await account(c, email)
  assert.equal((await reader('state')).me, undefined)
  await reader('mailingAdmin', {}, 403)
  const { revision, mode } = await reader('listPreference')
  assert.equal(mode, 'digest')
  const stale = await link()
  await reader('saveList', { revision, mode: 'off' })
  await visitor('confirmList', { code: stale, mode: 'each' }, 409)
  await reader('saveList', { revision, mode: 'each' }, 409)
  const expired = await link()
  await c.pool.query("UPDATE list_confirmation SET expires=now()-interval '1 minute'")
  await visitor('confirmList', { code: expired, mode: 'each' }, 409)
  await visitor('sendListLink', { email }, 429)
  assert.equal((await owner('mailingAdmin')).subscribers.length, 0)
})

test('Audience checks, cancellations, opt-outs, daily digest, mail budget and delivery isolation', async (t) => {
  const { c, owner, visitor } = await setup(t)
  await c.pool.query(`INSERT INTO subscriber(email,mode,source) VALUES
 ('reader@example.test','digest','groups'),('other@example.test','each','groups'),('silent@example.test','off','groups')`)
  const old = await preview(owner, 'First')
  await owner('saveList', { mode: 'each', revision: null })
  await owner('queueBulletin', old, 409)
  const data = await owner('mailingAdmin')
  assert.equal(data.subscribers.filter((s) => s.name).length, 1)
  const { id: subscriber, revision } = data.subscribers.find((x) => x.email.startsWith('other'))
  const first = await preview(owner, 'First')
  await owner('queueBulletin', { ...first, body: 'Changed' }, 409)
  await owner('queueBulletin', first)
  await owner('queueBulletin', first, 409)
  await owner('queueBulletin', await preview(owner, 'Second'))
  const cancelled = await preview(owner, 'Cancelled')
  await owner('queueBulletin', cancelled)
  await owner('cancelBulletin', { bulletin: cancelled.key })
  await owner('removeSubscriber', { subscriber, revision })
  c.inbox.length = 0
  const limited = { ...c, pool: c.runtime, mail: async () => reserveDelivery(c.runtime, 1, true) }
  await deliverBulletins(limited)
  assert.equal(
    (await owner('mailingAdmin')).history.reduce((s, x) => s + x.queued, 0),
    4,
  )
  await reserveDelivery(c.runtime, 1, false)
  const job = { ...c, pool: c.runtime }
  await Promise.all([deliverBulletins(job), deliverBulletins(job)])
  assert.equal(c.inbox.length, 3)
  const summary = c.inbox.find((x) => x.to === 'reader@example.test')
  assert.match(summary.text, /First[\s\S]*Second/)
  assert.ok(
    c.inbox.every((x) => !x.text.includes('Cancelled') && [email, 'reader@example.test'].includes(x.to)),
  )
  const [who, code] = summary.text.split('/stop/')[1].split('\n')[0].split('/')
  await visitor('stopList', { subscriber: who, code })
  assert.equal((await owner('mailingAdmin')).subscribers.length, 1)
  await owner('queueBulletin', await preview(owner, 'Third'))
  let attempts = 0
  const uncertain = {
    ...job,
    mail: async () => {
      attempts++
      throw Error('SMTP disconnected')
    },
  }
  await deliverBulletins(uncertain)
  await deliverBulletins(uncertain)
  assert.equal(attempts, 1)
  assert.equal((await owner('mailingAdmin')).history[0].uncertain, 1)
})

test('Mobile mailing links, owner preview and searchable membership records', async (t) => {
  const { c } = await setup(t)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 375, height: 844 } })
  page.setDefaultTimeout(5500)
  await page.route('**/*', (r) => (new URL(r.request().url()).origin === c.origin ? r.continue() : r.abort()))
  const open = (path) => page.goto(c.origin + '/my-tmm/#' + path)
  const frame = page.locator('#member-frame')
  const field = (name) => frame.locator('[name="' + name + '"]').first()
  const click = (name) => frame.getByRole('button', { name, exact: true }).click()
  await open('mailing')
  await field('email').fill(email)
  await click('Email me a private link')
  await page.getByText(/Check your inbox or junk folder/).waitFor()
  await page.goto(c.inbox.at(-1).text.split('\n')[2])
  await click('Subscribe')
  await page.getByText('Your mailing list preference is saved.').waitFor()
  await open('subscribers')
  await field('password').waitFor()
  await field('email').fill(email)
  await field('password').fill(password)
  await click('Sign in')
  await frame.getByText('New announcement', { exact: true }).click()
  await field('subject').fill('Next event')
  await field('body').fill('A private preview')
  await click('Preview announcement')
  await frame.getByText('Schedule announcement').waitFor()
  await field('body').fill('A revised preview')
  assert.equal(await frame.getByText('Schedule announcement').count(), 0)
  await click('Preview announcement')
  await frame.locator('#bulletin-preview [name=agree]').check()
  await click('Schedule announcement')
  await frame.getByText('Cancel remaining deliveries').waitFor()
  await c.pool.query(
    "INSERT INTO subscriber(email,mode,source) VALUES('listonly@example.test','each','groups')",
  )
  await open('access')
  await frame.getByRole('link', { name: 'Mailing list only (1)' }).click()
  await frame.locator('a[href="#access/only"][aria-current="page"]').waitFor()
  await frame.locator('.access-list').getByText('listonly@example.test').waitFor()
  assert.equal(await frame.locator('.access-list > li').count(), 1)
  await frame.getByRole('link', { name: 'All subscribers (2)' }).click()
  await frame.locator('.access-list').getByText('Ann Example').waitFor()
  assert.equal(await frame.locator('.access-list > li').count(), 2)
  await frame.getByRole('link', { name: /^Guests \(\d+\)$/ }).click()
  const guests = frame.locator('.access-list')
  await guests.getByText('Jennifer Trueblood', { exact: true }).waitFor()
  const guest = guests.locator('li').filter({ hasText: 'Jennifer Trueblood' })
  assert.match(await guest.innerText(), /Indiana University/)
  assert.match(await guest.innerText(), /Guest · No account linked/)
  assert.match(await guest.innerText(), /Panelist/)
  assert.match(await guest.innerText(), /Interpretability in Psychological Models/)
  assert.equal(await guest.getByRole('link').count(), 0)
  await field('search').fill('indiana panelist')
  await frame.getByText('1 result', { exact: true }).waitFor()
  await field('search').fill('No such guest')
  await frame.getByText(/No matching records/).waitFor()
  await frame.getByRole('link', { name: /^All \(\d+\)$/ }).click()
  await guests.getByText('Ann Example', { exact: true }).waitFor()
  await field('search').fill('Ann Example')
  await frame.getByText('1 result', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
})

test('Imported preferences keep all 51 addresses separate from membership and private from application reviewers', async (t) => {
  const { c, owner, visitor } = await setup(t)
  const reviewer = await account(c, 'reviewer@example.test')
  await reviewer.seedMember({ name: 'Reviewer', institution: 'Example' })
  await c.pool.query(
    `INSERT INTO membership_reviewer(term,account) SELECT m.id,p.account FROM membership m
    JOIN person p ON p.id=m.person WHERE p.id=$1 AND m.ended IS NULL`,
    [(await reviewer('state')).me.id],
  )
  await c.pool.query(`INSERT INTO subscriber(email,mode,source)
    SELECT 'recipient'||i||'@example.test', CASE WHEN i<=39 THEN 'each' WHEN i<=49 THEN 'digest' ELSE 'off' END,'groups'
    FROM generate_series(1,51) i`)
  await visitor('mailingAdmin', {}, 401)
  await reviewer('mailingAdmin', {}, 403)
  await reviewer('peopleAccess', {}, 403)
  await visitor('peopleAccess', {}, 401)
  const { people } = await owner('peopleAccess')
  assert.ok(people.every((p) => !('email' in p) && !('account' in p)))
  assert.ok(people.find((p) => p.name === 'Jennifer Trueblood').records.some((r) => r.role === 'panelist'))
  await reviewer('previewBulletin', { subject: 'Test', body: 'Test' }, 403)
  const data = await owner('mailingAdmin')
  assert.equal(data.subscribers.length, 49)
  assert.deepEqual(data.budget, { cap: 300, used: 0, available: 210 })
  assert.ok(
    !JSON.stringify(await visitor('directory', { publicOnly: true })).includes('recipient1@example.test'),
  )
  const task = await preview(owner, 'News')
  await owner('queueBulletin', task)
  c.inbox.length = 0
  await deliverBulletins({ ...c, pool: c.runtime })
  assert.equal(c.inbox.length, 49)
  assert.equal(c.inbox.filter((x) => x.subject === 'TMM daily digest').length, 10)
  assert.equal(new Set(c.inbox.map((x) => x.to)).size, 49)
  assert.ok(!c.inbox.some((x) => x.to.match(/recipient5[01]@/)))
  assert.equal((await owner('mailingAdmin')).history[0].sent, 49)
})

test('An imported member appears once across alternate addresses and can stop announcements', async (t) => {
  const { c, owner } = await setup(t)
  const { me } = await owner('state')
  const {
    rows: [row],
  } = await c.pool.query(
    "INSERT INTO subscriber(email,mode,source) VALUES('original@example.test','digest','groups') RETURNING id",
  )
  await c.pool.query(
    'INSERT INTO member_delivery(term,subscriber,inherited) SELECT id,$1,false FROM membership WHERE person=$2',
    [row.id, me.id],
  )
  const pref = await owner('listPreference')
  assert.equal(pref.alternate, true)
  assert.equal(pref.mode, 'digest')
  assert.equal((await owner('peopleAccess')).subscriptions[0].person, me.id)
  await owner('saveList', { mode: 'off', revision: pref.revision })
  assert.equal((await owner('mailingAdmin')).subscribers.length, 0)
  await c.pool.query("UPDATE subscriber SET mode='digest'")
  await c.pool.query("INSERT INTO subscriber(email,mode,source) VALUES($1,'each','account')", [email])
  assert.equal((await owner('mailingAdmin')).subscribers.length, 1)
  await owner('queueBulletin', await preview(owner, 'Merged'))
  c.inbox.length = 0
  await deliverBulletins({ ...c, pool: c.runtime })
  assert.equal(c.inbox.length, 1)
  assert.equal(c.inbox[0].to, 'original@example.test')
  const current = await owner('listPreference')
  await owner('saveList', { mode: 'off', revision: current.revision })
  assert.equal((await owner('mailingAdmin')).subscribers.length, 0)
})

test('A full 210-address run leaves 90 essential sends and resumes the remainder without duplicates', async (t) => {
  const { c, owner } = await setup(t)
  await c.pool.query(`INSERT INTO subscriber(email,mode,source)
    SELECT 'recipient'||i||'@example.test','each','account' FROM generate_series(1,211) i`)
  await owner('queueBulletin', await preview(owner, 'Growing network'))
  const recipients = []
  const job = {
    ...c, pool: c.runtime,
    mail: async (to, subject, body, optional) => {
      await reserveDelivery(c.runtime, 300, optional)
      recipients.push(to)
    },
  }
  await deliverBulletins(job)
  const { budget, history } = await owner('mailingAdmin')
  assert.deepEqual(budget, { cap: 300, used: 210, available: 0 })
  assert.equal(history[0].queued, 1)
  assert.equal(recipients.length, 210)
  await c.pool.query('INSERT INTO delivery SELECT FROM generate_series(1,89)')
  await reserveDelivery(c.runtime, 300)
  await assert.rejects(reserveDelivery(c.runtime, 300), { status: 429 })
  await c.pool.query("UPDATE delivery SET attempted_at=now()-interval '25 hours'")
  await deliverBulletins(job)
  assert.equal(recipients.length, 211)
  assert.equal(new Set(recipients).size, 211)
  assert.equal((await owner('mailingAdmin')).history[0].queued, 0)
})
