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
  const message = { audience: 'all', subject, body: 'Network announcements' }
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
  await frame.locator('.recipient-options input').first().check()
  await field('subject').fill('Next event')
  await field('body').fill('A private preview')
  await field('timing').selectOption('scheduled')
  await field('when').fill('2035-02-01T10:00')
  await frame
    .locator('input[type=file]')
    .setInputFiles({ name: 'File.pdf', mimeType: 'application/pdf', buffer: pdf })
  await frame.getByText('File.pdf (1 KB)', { exact: false }).first().waitFor()
  await click('Save draft')
  await frame.getByRole('link', { name: 'Next event' }).click()
  await frame.getByText('File.pdf (1 KB)', { exact: false }).first().waitFor()
  await click('Preview announcement')
  await frame.getByText('Schedule announcement').waitFor()
  await click('Remove')
  assert.equal(await frame.locator('#mail-files p').count(), 0)
  assert.equal(await frame.getByText('Schedule announcement').count(), 0)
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
  await frame.getByRole('link', { name: 'Write email' }).click()
  const picker = frame.locator('.recipient-picker')
  await picker.getByText('1 selected · 2 shown').waitFor()
  assert.ok(await picker.getByRole('checkbox', { name: /listonly/ }).isChecked())
  await picker.getByRole('searchbox').fill('Ann Example')
  await picker.getByRole('checkbox', { name: /Ann Example/ }).check()
  await picker.getByText('2 selected · 1 shown').waitFor()
  await field('subject').fill('Private note')
  await field('body').fill('For two subscribers')
  await click('Preview announcement')
  await frame.locator('#bulletin-preview').getByText('2 recipients').waitFor()
  await field('audience').selectOption('members')
  assert.equal(await frame.locator('#bulletin-preview li').count(), 0)
  await click('Preview announcement')
  await frame.locator('#bulletin-preview').getByText('1 recipient').waitFor()
  assert.equal(await frame.locator('#bulletin-preview li').count(), 1)
  page.once('dialog', (dialog) => dialog.accept())
  await open('access/only')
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
  await reviewer('previewBulletin', { audience: 'all', subject: 'Test', body: 'Test' }, 403)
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
    ...c,
    pool: c.runtime,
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

test('A targeted announcement never expands to the whole list and checks membership and opt-outs', async (t) => {
  const { c, owner } = await setup(t)
  await owner('saveList', { mode: 'on', revision: null })
  await c.pool.query(`INSERT INTO subscriber(email,mode,source) VALUES
    ('one@example.test','each','groups'),('two@example.test','each','groups'),('silent@example.test','off','groups')`)
  const { subscribers } = await owner('mailingAdmin')
  const ids = subscribers.filter((r) => !r.name).map((r) => r.id)
  const base = { subject: 'Invitation to discuss', body: 'A note for you.', audience: 'selected' }
  await owner('previewBulletin', base, 400)
  await owner('previewBulletin', { ...base, selected: [ids[0], ids[0]] }, 400)
  const silent = (await c.pool.query("SELECT id FROM subscriber WHERE mode='off'")).rows[0]
  await owner('previewBulletin', { ...base, selected: [silent.id] }, 409)
  for (const [audience, n] of [
    ['members', 1],
    ['only', 2],
    ['all', 3],
  ]) {
    assert.equal((await owner('previewBulletin', { ...base, audience })).recipients.length, n)
  }
  const task = async (selected) => {
    const params = { ...base, selected }
    const { recipients, key, signature } = await owner('previewBulletin', params)
    assert.equal(recipients.length, selected.length)
    return { ...params, key, signature, agree: true }
  }
  const both = await task(ids)
  const first = await task([ids[0]])
  await owner('queueBulletin', { ...first, audience: 'all', selected: [] }, 409)
  await owner('queueBulletin', { ...first, selected: [ids[1]] }, 409)
  await owner('queueBulletin', first)
  await owner('queueBulletin', both, 409)
  const other = await task([ids[1]])
  const { id: subscriber, revision } = subscribers.find((r) => r.id === ids[1])
  await owner('removeSubscriber', { subscriber, revision })
  await owner('queueBulletin', other, 409)
  c.inbox.length = 0
  await deliverBulletins({ ...c, pool: c.runtime })
  assert.deepEqual(
    c.inbox.map((m) => m.to),
    ['one@example.test'],
  )
  assert.ok(!c.inbox[0].text.includes('two@example.test'))
})

const pdf = Buffer.from('%PDF-1.7\nstartxref\n12\n%%EOF')
test('Private drafts, signed attachments, scheduling and immediate delivery', async (t) => {
  const { c, owner, visitor } = await setup(t)
  await c.pool.query(
    "INSERT INTO subscriber(email,mode,source) VALUES('reader@example.test','each','account')",
  )
  const file = { name: 'Programme.pdf', data: pdf.toString('base64') }
  const base = {
    subject: 'Conference',
    body: 'Programme enclosed',
    audience: 'all',
    attachments: [file],
    timing: 'now',
  }
  await visitor('saveMailDraft', base, 401)
  await owner('saveMailDraft', { ...base, attachments: [{ ...file, name: '../test.pdf' }] }, 400)
  await owner('previewBulletin', { ...base, attachments: [{ ...file, data: 'YQ==' }] }, 400)
  const large = Buffer.from('%PDF-1.7\n' + ' '.repeat(1400000) + '\nstartxref\n12\n%%EOF').toString('base64')
  await owner(
    'saveMailDraft',
    {
      ...base,
      attachments: [
        { ...file, data: large },
        { name: 'two.pdf', data: large },
      ],
    },
    413,
  )
  const { draft } = await owner('saveMailDraft', { ...base, subject: '' })
  const saved = await owner('readMailDraft', { id: draft.id })
  assert.deepEqual(saved.attachments, [file])
  const updated = await owner('saveMailDraft', { ...base, draft })
  await owner('deleteMailDraft', { draft }, 409)
  const schedule = {
    ...base,
    draft: updated.draft,
    timing: 'scheduled',
    when: '2035-01-02T18:00',
    zone: 'Europe/Brussels',
  }
  for (const when of ['2020-01-01T10:00', '2030-03-31T02:30', '2030-10-27T02:30', '2030-02-31T12:50'])
    await owner('previewBulletin', { ...schedule, when }, 400)
  const { key, signature, sendAt } = await owner('previewBulletin', schedule)
  assert.equal(sendAt, '2035-01-02T17:00:00.000Z')
  const payload = { ...schedule, key, signature, agree: true }
  await owner('queueBulletin', { ...payload, attachments: [] }, 409)
  await owner('queueBulletin', { ...payload, timing: 'now' }, 409)
  await owner('queueBulletin', payload)
  assert.equal((await owner('mailingAdmin')).drafts.length, 0)
  c.inbox.length = 0
  await deliverBulletins({ ...c, pool: c.runtime })
  assert.equal(c.inbox.length, 0)
  const next = await owner('previewBulletin', base)
  await owner('cancelBulletin', { bulletin: key })
  await owner('queueBulletin', { ...base, key: next.key, signature: next.signature, agree: true })
  assert.equal(c.inbox.length, 1)
  assert.deepEqual(c.inbox[0].attachments[0].content, pdf)
  assert.equal(c.inbox[0].attachments[0].filename, file.name)
})
