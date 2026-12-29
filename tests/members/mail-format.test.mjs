import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { serve } from '../../scripts/members/http.mjs'
import { account, client, password } from './client.mjs'
import { deliverBulletins } from '../../members/mailing-list.mjs'
import { fromText, visibleText } from '../../members/message-format.mjs'

async function setup(t, browser = false) {
  const c = await serve({ dist: browser ? '.members-dist' : undefined })
  t.after(() => c.stop())
  const person = async (name, staff) => {
    const email = name.toLowerCase() + '@example.test'
    const post = await account(c, email)
    await post.seedMember({ name, institution: 'Research lab' })
    const { me } = await post('state')
    if (staff) await c.pool.query('INSERT INTO staff(person) VALUES ($1)', [me.id])
    return Object.assign(post, { id: me.id, email })
  }
  const ann = await person('Ann', true),
    ben = await person('Ben', true),
    sam = await person('Sam', false)
  await sam('saveList', { mode: 'on', revision: null })
  c.inbox.length = 0
  return { c, ann, ben, sam }
}
const message = [
  { kind: 'heading', runs: [{ text: 'Programme <&>', bold: true, color: 'Blue' }] },
  {
    kind: 'bullet',
    runs: [{ text: 'Discussion', href: 'https://example.test/agenda?x=3&y=4', underline: true }],
  },
  { kind: 'bullet', runs: [{ text: 'Questions', italic: true, strike: true }] },
  { kind: 'number', runs: [{ text: 'Register' }] },
]
const signoff = fromText('Best wishes,\nAnn')
const fields = {
  audience: 'all',
  subject: 'New sessions',
  body: visibleText(message),
  formatting: { message, signoff },
}
const checked = async (post, d, action = 'previewBulletin') => {
  const { key, signature } = await post(action, d)
  return { ...d, agree: true, key, signature }
}

test('Each coordinator can send, with private draft and signature revisions, preview binding and independent delivery', async (t) => {
  const { c, ann, ben, sam } = await setup(t)
  const save = { revision: null, enabled: true, content: signoff }
  await client(c)('mailSignature', {}, 401)
  await sam('saveMailSignature', save, 403)
  await sam('previewBulletin', fields, 403)
  const sig = await ann('saveMailSignature', save)
  await ann('saveMailSignature', save, 409)
  assert.deepEqual((await ann('mailSignature')).content, signoff)
  assert.equal((await ben('mailSignature')).revision, null)
  await ben('removeMailSignature', sig, 409)
  const { draft } = await ann('saveMailDraft', fields)
  assert.equal((await ben('mailingAdmin')).drafts.length, 0)
  await ben('readMailDraft', { id: draft.id }, 409)
  await ben('deleteMailDraft', { draft }, 409)
  const saved = await ann('readMailDraft', { id: draft.id })
  assert.deepEqual(saved.formatting, fields.formatting)
  const payload = await checked(ann, saved)
  await ann('queueBulletin', { ...payload, formatting: { message } }, 409)
  const recolored = structuredClone(payload)
  recolored.formatting.message[0].runs[0].color = 'Red'
  await ann('queueBulletin', recolored, 409)
  await ann('queueBulletin', payload)
  await ben('cancelBulletin', { bulletin: payload.key }, 403)
  await ann('saveMailSignature', { ...sig, enabled: false, content: fromText('Later signature') })
  const history = (await ben('mailingAdmin')).history[0]
  assert.equal(history.sender, 'Ann')
  assert.deepEqual(history.formatting, fields.formatting)
  await deliverBulletins({ ...c, pool: c.runtime })
  assert.equal(c.inbox.length, 1)
  const mail = c.inbox[0]
  assert.equal(mail.to, sam.email)
  assert.match(mail.html, /<strong>Programme &lt;&amp;&gt;<\/strong>/)
  assert.match(mail.html, /#1657a5/)
  assert.match(mail.html, /<ul .*<li>.*<u>Discussion<\/u>.*<li>.*<s><em>Questions<\/em><\/s>.*<\/ul><ol /)
  assert.match(mail.html, /agenda\?x=3&amp;y=4/)
  assert.ok(mail.text.includes('• Discussion (https://example.test/agenda?x=3&y=4)'))
  assert.match(mail.text, /1\. Register\n\nBest wishes,\nAnn/)
  assert.equal(mail.html.split('Best wishes,').length, 2)
  assert.ok(mail.html.includes(mail.text.split('Unsubscribe: ')[1].split('\n')[0]))
  assert.ok(!mail.html.includes('Later signature'))
  assert.equal((await ann('mailingAdmin')).drafts.length, 0)
  await ben('queueBulletin', await checked(ben, { ...fields, subject: 'Other news', timing: 'now' }))
  assert.equal(c.inbox.length, 2)
  const pending = await checked(ben, { ...fields, subject: 'Later' })
  await ben('queueBulletin', pending)
  await c.pool.query('DELETE FROM staff WHERE person=$1', [ben.id])
  await ben('mailingAdmin', {}, 403)
  await ben('previewBulletin', fields, 403)
  await deliverBulletins({ ...c, pool: c.runtime })
  assert.equal(c.inbox.length, 2)
  assert.equal((await ann('mailingAdmin')).history.find((r) => r.id === pending.key).skipped, 1)
})

test('Message formatting rejects unrecognized data and private meeting URLs, including links inside signatures', async (t) => {
  const { c, ann, ben, sam } = await setup(t)
  const invalid = [
    { href: 'javascript:void(0)' },
    { href: 'https://me:password@example.test/' },
    { href: 'data:text/html,test' },
    { color: 'white' },
    { color: 'constructor' },
    { style: 'display:none' },
    { html: '<img>' },
    { href: 'http://example.test/' },
  ]
  for (const attrs of invalid) {
    await ann(
      'previewBulletin',
      { ...fields, formatting: { message, signoff: [{ kind: 'p', runs: [{ text: 'Test', ...attrs }] }] } },
      400,
    )
  }
  await ann('previewBulletin', { ...fields, body: 'Different' }, 400)
  const url = 'https://meeting.example.test/room'
  const {
    rows: [{ id: activity }],
  } = await c.pool.query(
    `INSERT INTO activity(title,kind,state,starts,ends,capacity,notes,meeting_url)
      VALUES ('Discussion','reading','open',now()+interval '1 day',now()+interval '25 hours',3,'Notes',$1) RETURNING id`,
    [url],
  )
  await c.pool.query('DELETE FROM staff WHERE person=$1', [ben.id])
  await c.pool.query("INSERT INTO organizer(activity,person,expires) VALUES($1,$2,now()+interval '2 days')", [
    activity,
    ben.id,
  ])
  await ben('saveMailSignature', { revision: null, enabled: true, content: signoff })
  await ben('previewBulletin', fields, 403)
  await sam('updates', { enabled: true })
  await sam('register', { activity, state: 'registered' })
  c.inbox.length = 0
  const d = { ...fields, activity, audience: 'registered' }
  await ben(
    'previewEventMessage',
    { ...d, formatting: { message, signoff: [{ kind: 'p', runs: [{ text: 'Join', href: url }] }] } },
    400,
  )
  const payload = await checked(ben, d, 'previewEventMessage')
  await ben('sendEventMessage', { ...payload, formatting: { message } }, 409)
  await ben('sendEventMessage', payload)
  assert.equal(c.inbox.length, 1)
  assert.equal(c.inbox[0].to, sam.email)
  assert.ok(c.inbox[0].html.includes('Session details'))
  assert.ok(c.inbox[0].html.includes('Best wishes,'))
  assert.ok(!c.inbox[0].html.includes(url))
  assert.deepEqual((await sam('notices')).items[0].formatting, fields.formatting)
  assert.deepEqual((await ben('dashboard', { activity })).messages[0].formatting, fields.formatting)
})

test('Digest delivery escapes plain entries and preserves formatted links and the individual opt-out', async (t) => {
  const { c, ann, sam } = await setup(t)
  await c.pool.query("UPDATE subscriber SET mode='digest' WHERE email=$1", [sam.email])
  await ann('queueBulletin', await checked(ann, fields))
  await ann(
    'queueBulletin',
    await checked(ann, { audience: 'all', subject: '<Event>', body: '<script>Example</script>' }),
  )
  await deliverBulletins({ ...c, pool: c.runtime })
  assert.equal(c.inbox.length, 1)
  assert.ok(c.inbox[0].html.includes('&lt;Event&gt;'))
  assert.ok(c.inbox[0].html.includes('&lt;script&gt;Example&lt;/script&gt;'))
  assert.ok(c.inbox[0].html.includes('agenda?x=3&amp;y=4'))
  assert.equal(c.inbox[0].html.split('Unsubscribe').length, 2)
})

test('Coordinators format on mobile, reuse personal signatures and review the exact message before delivery', async (t) => {
  const { c, ann, sam } = await setup(t, true)
  await c.pool.query('DELETE FROM staff WHERE person=$1', [ann.id])
  for (const table of ['membership_reviewer', 'mail_sender'])
    await c.pool.query(
      'INSERT INTO ' +
        table +
        '(term,account) SELECT m.id,p.account FROM membership m JOIN person p ON m.person=p.id WHERE p.id=$1',
      [ann.id],
    )
  await ann('logout')
  await ann('login', { email: ann.email, password })
  const b = await chromium.launch()
  t.after(() => b.close())
  const p = await b.newPage({ viewport: { width: 375, height: 844 }, reducedMotion: 'reduce' })
  const errors = []
  p.on('pageerror', (err) => errors.push(err.message))
  p.setDefaultTimeout(5800)
  await p.route('**/*', (r) => (new URL(r.request().url()).origin === c.origin ? r.continue() : r.abort()))
  const frame = p.locator('#member-frame')
  const button = (root, name) => root.getByRole('button', { name, exact: true }).click()
  const go = (tab) => p.goto(c.origin + '/my-tmm/#' + tab)
  await go('settings')
  await frame.locator('[name=email]').fill(ann.email)
  await frame.locator('[name=password]').fill(password)
  await button(frame, 'Sign in')
  await frame.getByRole('link', { name: /edit your signature/ }).click()
  await button(frame, 'Use my TMM details')
  await button(frame, 'Save my signature')
  await frame.getByText('Signature saved for new messages.').waitFor()
  await button(frame, 'My TMM menu')
  await frame.getByRole('link', { name: 'Mailing list', exact: true }).click()
  assert.equal(await frame.locator('a[href="#access"]').count(), 0)
  await frame.getByText('New announcement', { exact: true }).click()
  const src = frame.locator('#bulletin-source')
  const preview = frame.locator('#bulletin-preview')
  const field = src.locator('[data-field=body]')
  const box = field.getByRole('textbox', { name: 'Message' })
  await src.locator('[name=audience]').selectOption('all')
  await src.locator('[name=subject]').fill('First meeting')
  await box.focus()
  await box.evaluate((el) => {
    const data = new DataTransfer()
    data.setData('text/html', '<p>Paste <strong>this</strong> <a href="data:text/html,test">text</a></p>')
    data.setData('text/plain', 'Paste this text')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, cancelable: true, bubbles: true }))
  })
  await box.locator('strong').waitFor()
  assert.equal(await box.locator('a').count(), 0)
  await button(field, 'Undo')
  assert.equal(await box.textContent(), '')
  await button(field, 'Redo')
  await box.locator('strong').waitFor()
  await box.fill('心理學 · Reading group')
  const select = async () => {
    await box.focus()
    await box.press('ControlOrMeta+a')
  }
  await select()
  await button(field, 'Bold')
  await field.getByLabel('Text color').selectOption('Red')
  await button(field, 'Italic')
  await button(field, 'Underline')
  await button(field, 'Bulleted list')
  await button(field, 'Insert link')
  await field.locator('[data-address]').fill('https://tmmpsych.org/activities/')
  await button(field, 'Apply link')
  await box.locator('a[href="https://tmmpsych.org/activities/"] strong').waitFor()
  assert.equal(await src.locator('[data-include]').isChecked(), true)
  await button(src, 'Save draft')
  await frame.getByRole('link', { name: 'First meeting' }).click()
  await box.locator('a strong').waitFor()
  assert.ok(await box.locator('span[data-ink="Red"]').count())
  await button(src, 'Preview announcement')
  await preview.locator('ul a strong').waitFor()
  await preview.locator('ul a em').waitFor()
  await preview.locator('ul a u').waitFor()
  await preview.locator('.mail-signoff').getByText('Best wishes,').waitFor()
  await preview.getByText('Plain text version').click()
  assert.match(
    await preview.locator('.prose-text').innerText(),
    /Reading group \(https:\/\/tmmpsych.org\/activities\/\)/,
  )
  await select()
  await field.getByLabel('Text color').selectOption('Teal')
  assert.equal(await preview.locator('form').count(), 0)
  await button(src, 'Preview announcement')
  await preview.locator('form').waitFor()
  await src.locator('[data-include]').uncheck()
  assert.equal(await preview.locator('form').count(), 0)
  await button(src, 'Preview announcement')
  await preview.locator('form').waitFor()
  assert.equal(await preview.locator('.mail-signoff').count(), 0)
  await src.locator('[data-include]').check()
  await src.getByText('Edit signature', { exact: true }).click()
  await src.locator('[name=signoff]').fill('Only this time')
  await button(src, 'Preview announcement')
  await preview.getByText('Only this time', { exact: true }).first().waitFor()
  for (const width of [320, 375, 1280]) {
    await p.setViewportSize({ width, height: 844 })
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  }
  await preview.locator('[name=agree]').check()
  await button(preview, 'Send now')
  await frame.getByText('View announcement', { exact: true }).waitFor()
  const mail = c.inbox.find((m) => m.to === sam.email)
  assert.ok(mail.html.includes('#006961'))
  assert.ok(mail.text.includes('Only this time'))
  assert.equal(mail.html.split('Only this time').length, 2)
  assert.ok(!mail.html.includes('Best wishes,'))
  assert.equal((await ann('mailSignature')).content[0].runs[0].text, 'Best wishes,')
  await frame.getByText('New announcement', { exact: true }).click()
  await src.locator('[data-review]').getByText('Best wishes,').waitFor()
  assert.deepEqual(errors, [])
})

test('A mail-only coordinator needs a current grant and a new sign-in, without acquiring other staff powers', async (t) => {
  const { c, ann, sam } = await setup(t)
  const grant = () =>
    c.pool.query(
      `INSERT INTO mail_sender(term,account)
    SELECT m.id,p.account FROM membership m JOIN person p ON m.person=p.id WHERE p.id=$1 AND m.ended IS NULL`,
      [sam.id],
    )
  await grant()
  await sam('mailingAdmin', {}, 403)
  await sam('logout')
  await sam('login', { email: sam.email, password })
  const state = await sam('state')
  assert.equal(state.mailSender, true)
  assert.equal(state.staff, false)
  const page = (await sam('workspace', { section: 'subscribers' })).page
  assert.ok(page.canSend)
  const { id: subscriber, revision } = page.subscribers[0]
  await sam('removeSubscriber', { subscriber, revision }, 403)
  for (const name of ['finance', 'peopleAccess', 'membershipQueue', 'queue', 'networkOverview'])
    await sam(name, {}, 403)
  await sam('saveMailSignature', { revision: null, enabled: true, content: signoff })
  const settings = await sam('mailSignature')
  await sam('removeMailSignature', { revision: settings.revision })
  assert.equal((await sam('mailSignature')).revision, null)
  await ann('queueBulletin', await checked(ann, { ...fields, subject: 'Other sender' }))
  assert.equal((await sam('mailingAdmin')).history.length, 0)
  const d = await checked(sam, { ...fields, timing: 'scheduled', when: '2035-02-01T10:00', zone: 'UTC' })
  await sam('queueBulletin', d)
  await c.pool.query('UPDATE bulletin SET send_at=now() WHERE id=$1', [d.key])
  await deliverBulletins({ ...c, pool: c.runtime })
  assert.ok(c.inbox.some((r) => r.to === sam.email && r.subject === '[TMM] New sessions'))
  await sam('queueBulletin', await checked(sam, { ...fields, subject: 'Pending' }))
  await c.pool.query('DELETE FROM mail_sender')
  await sam('mailingAdmin', {}, 403)
  await sam('previewBulletin', fields, 403)
  await grant()
  await deliverBulletins({ ...c, pool: c.runtime })
  assert.equal(c.inbox.filter((r) => r.subject.includes('Pending')).length, 0)
  await assert.rejects(c.runtime.query('DELETE FROM mail_sender'), { code: '42501' })
})
