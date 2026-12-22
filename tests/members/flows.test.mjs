import test from 'node:test'
import assert from 'node:assert/strict'
import { serve } from '../../scripts/members/http.mjs'
import { sample, sampleAddress } from '../../scripts/members/sample.mjs'
import { seed } from '../../scripts/members/seed.mjs'
import { migrate } from '../../scripts/members/migrate.mjs'
import { account, client, code, password, totp } from './client.mjs'
import { queries } from '../../members/core.mjs'

const member = async (c, slug) => {
  const post = await account(c, slug + '@example.test')
  await post.seedMember({ name: 'Test ' + slug, institution: 'Research lab', agree: true })
  return post
}
const enroll = async (post) => {
  const setup = await post('enroll', { password })
  await post('challenge', { code: totp(setup.key), recovery: false })
}
const coordinator = async (c) => {
  const staff = await member(c, 'coordinator')
  await enroll(staff)
  await c.pool.query('INSERT INTO staff(person) VALUES ($1)', [(await staff('state')).me.id])
  return staff
}
const profile = {
  position: 'Researcher',
  group: 'Lab',
  bio: 'Profile',
  website: 'https://example.test/',
  website2: '',
  orcid: '0000-0002-1825-0097',
  contact: 'contact@example.test',
  interests: 'Measurement',
  methods: 'Modelling',
  looking: 'Collaborations',
  languages: 'English',
  timezone: 'UTC',
}

test('The inaugural program, verified claims, guests, opt-in records and withdrawal', async (t) => {
  const c = await serve({ debug: true })
  t.after(() => c.stop())
  const { one, all } = queries(c.pool)
  await migrate(c)
  assert.equal(await seed(c.pool), false)
  assert.equal((await all('SELECT id FROM "user"')).length, 0)
  assert.equal((await all('SELECT id FROM person')).length, 89)
  assert.equal((await all("SELECT id FROM recognition WHERE state='draft'")).length, 28)
  assert.deepEqual(
    (
      await all(
        "SELECT name,role FROM recognition JOIN person ON person.id=recognition.person WHERE recognition.role IN ('lead','co') ORDER BY name",
      )
    ).map((r) => [r.name, r.role]),
    [
      ['Kenny Yu', 'lead'],
      ['Maria Robinson', 'co'],
      ['Niels Vanhasbroeck', 'co'],
    ],
  )
  const moderators = await all(
    "SELECT name FROM recognition JOIN person ON person.id=recognition.person WHERE role='moderator' ORDER BY name",
  )
  assert.deepEqual(
    moderators.map((r) => r.name),
    ['Kenny Yu', 'Niels Vanhasbroeck'],
  )
  const staff = await coordinator(c)
  const { id: person } = await one("SELECT id FROM person WHERE legacy_key='kenny-yu'")
  const { id: activity } = await one('SELECT id FROM activity WHERE inaugural')
  const rows = (await staff('dashboard', { activity })).duties.filter((d) => d.person === person)
  assert.deepEqual(
    rows.map((d) => d.role),
    ['lead', 'moderator'],
  )
  const email = 'kenny@example.test'
  const kenny = await account(c, email)
  const other = await account(c, 'other@example.test')
  const anon = client(c)
  const reg = { name: 'Kenny Yu', institution: 'KU Leuven', agree: true }
  // Legacy duplicate tickets can still be resolved after the migration.
  await c.pool.query(`INSERT INTO request(account,kind,detail) SELECT id,'possible duplicate',$1 FROM "user" WHERE email='other@example.test'`,[reg.name])
  assert.equal((await other('state')).requests.length, 1)
  assert.equal((await other('state')).me, undefined)
  await kenny('invite', { person, email, verified: true }, 403)
  await staff('invite', { person, email, verified: true })
  const getCode = () => c.inbox.at(-1).text.split('#claim=')[1].split(' ')[0]
  const first = getCode()
  await staff('invite', { person, email, verified: true })
  await kenny('previewInvite', { code: first }, 404)
  const invitation = { code: getCode(), agree: true }
  await other('claim', invitation, 404)
  const ticket = (await staff('queue')).requests.find((r) => r.kind === 'possible duplicate').id
  await staff('separateProfile', {
    ticket,
    name: 'Kenny Yu',
    institution: 'Different institution',
    verified: true,
  })
  const separate = (await other('state')).me
  assert.notEqual(separate.id, person)
  assert.equal(separate.visibility, 'public')
  assert.equal((await other('records')).records.length, 0)
  assert.equal((await kenny('previewInvite', { code: invitation.code })).name, 'Kenny Yu')
  await kenny('claim', invitation)
  await kenny('claim', invitation, 403)
  const me = (await kenny('state')).me
  assert.equal(me.name, 'Kenny Yu')
  assert.equal(me.visibility, 'public')
  assert.equal((await anon('person', { person, publicOnly: false })).records.length, 0)
  const save = {
    person,
    version: me.profile_version,
    name: me.name,
    institution: me.institution,
    profile,
    visibility: 'public',
  }
  await kenny('saveProfile', { ...save, profile: { ...profile, website: 'javascript:alert(1)' } }, 400)
  await kenny('saveProfile', { ...save, profile: { ...profile, orcid: '0000-0002-1825-0098' } }, 400)
  await kenny('saveProfile', { ...save, profile: { ...profile, openTo: ['invalid'] } }, 400)
  await kenny('saveProfile', { ...save, staff: true }, 400)
  await kenny('saveProfile', save)
  assert.equal((await one("SELECT profile ? 'methods' AS stored FROM person WHERE id=$1", person)).stored, false)
  assert.equal((await anon('person', { person, publicOnly: false })).records.length, 0)
  const view = (await staff('person', { person, publicOnly: false })).person
  assert.equal(view.profile.methods, undefined)
  assert.equal(view.profile.looking, 'Collaborations')
  assert.equal(JSON.stringify(view).includes(email), false)
  assert.equal(view.account, undefined)
  assert.equal((await kenny('records')).records.length, 0)
  const discarded = await one(
    "INSERT INTO recognition(person,activity,role,detail,affiliation) VALUES($1,$2,'discussant','Incorrect role','') RETURNING id",
    person,
    activity,
  )
  await kenny('updates', { enabled: true })
  await staff('review', { record: discarded.id, decision: 'revoke' })
  assert.equal(
    (await all("SELECT kind FROM notification WHERE person=$1 AND kind='review'", person)).length,
    0,
  )
  assert.equal((await kenny('records')).records.length, 0)
  assert.ok(!(await staff('dashboard', { activity })).duties.some((r) => r.id === discarded.id))
  await staff('review', { record: discarded.id, decision: 'offer' }, 409)
  await staff(
    'revise',
    { record: discarded.id, name: 'Kenny Yu', affiliation: 'KU Leuven', detail: 'Test' },
    409,
  )
  const mailBeforeAssignment = c.inbox.length
  for (const r of rows) await staff('review', { record: r.id, decision: 'offer' })
  assert.equal(c.inbox.length, mailBeforeAssignment)
  assert.equal((await all("SELECT kind FROM notification WHERE person=$1 AND kind='review'", person)).length, 0)
  const assigned = (await kenny('records')).records
  assert.deepEqual(assigned.map((r) => r.id).sort(), rows.map((r) => r.id).sort())
  assert.ok(assigned.every((r) => r.state === 'offered' && !r.visible))
  const record = rows[0].id
  await staff('respond', { record, accept: true }, 404)
  await kenny('respond', { record, accept: true })
  await kenny('respond', { record, accept: true }, 404)
  await anon('verify', { record }, 404)
  await anon('artwork', { record, format: 'seal' }, 404)
  await kenny('share', { record, visible: true })
  assert.equal((await anon('verify', { record })).record.issued_name, 'Kenny Yu')
  const both = { record, additional: [rows[1].id], format: 'plate' }
  await kenny('artwork', both, 404)
  await kenny('respond', { record: rows[1].id, accept: true })
  const combined = await kenny('artwork', both)
  assert.match(Buffer.from(combined.image.split(',')[1], 'base64').toString(), /Lead Organizer &amp; Moderator/)
  await anon('artwork', both, 404)
  await staff('artwork', both, 404)
  await kenny('artwork', { ...both, additional: [record] }, 404)
  for (const format of ['seal', 'plate']) {
    const { image } = await anon('artwork', { record, format })
    const svg = Buffer.from(image.split(',')[1], 'base64').toString()
    assert.match(svg, /Inaugural Event 2026 — Lead Organizer/)
    assert.doesNotMatch(svg, /Moderator/)
  }
  await kenny('saveProfile', save, 409)
  await kenny('saveProfile', {
    ...save,
    profile: { ...profile, methods: undefined },
    version: me.profile_version + 1,
    name: 'Kenny Y.',
    visibility: 'public',
  })
  assert.equal((await kenny('state')).me.profile.methods, undefined)
  assert.equal((await anon('verify', { record })).record.issued_name, 'Kenny Yu')
  const sharedRecords = (await anon('person', { person, publicOnly: true })).records
  assert.equal(sharedRecords.length, 1)
  assert.equal('self_approved' in sharedRecords[0], false)
  assert.equal('link_expires' in sharedRecords[0], false)
  await kenny('share', { record, visible: false })
  await anon('verify', { record }, 404)
  await kenny('share', { record, visible: true })
  await staff('review', { record, decision: 'revoke' })
  await kenny('artwork', both, 404)
  assert.equal((await all("SELECT kind FROM notification WHERE person=$1 AND kind='review'", person)).length, 1)
  await kenny('updates', { enabled: false })
  await anon('verify', { record }, 404)
  await kenny('share', { record, visible: true }, 404)
  const correction = {
    record,
    name: 'Kenny Yu',
    affiliation: 'KU Leuven',
    detail: 'Inaugural event organization',
  }
  await staff('revise', correction)
  await staff('revise', correction, 409)
  const next = (await kenny('records')).records.find((r) => r.role === 'lead' && r.state === 'offered')
  assert.notEqual(next.id, record)
  await kenny('respond', { record: next.id, accept: true })
  await anon('verify', { record: next.id }, 404)
  await kenny('share', { record: next.id, visible: true })
  await anon('verify', { record: next.id })
  await anon('verify', { record }, 404)
  assert.equal(await seed(c.pool), false)
  assert.equal((await kenny('export')).person.name, 'Kenny Y.')
  const guest = await account(c, 'guest@example.test')
  const visitor = await one("SELECT id FROM person WHERE legacy_key='marcel-binz'")
  await staff('invite', { person: visitor.id, email: 'guest@example.test', verified: true })
  await guest('claim', { code: getCode(), agree: true })
  assert.equal((await guest('state')).me.status, 'guest')
  await guest('calendar', {}, 403)
  const service = (await one('SELECT id FROM recognition WHERE person=$1', visitor.id)).id
  await staff('review', { record: service, decision: 'offer' })
  await guest('respond', { record: service, accept: true })
  await guest('share', { record: service, visible: true })
  await anon('artwork', { record: next.id, additional: [service], format: 'seal' }, 404)
  assert.equal((await guest('records')).records[0].state, 'issued')
  await guest('board', {}, 403)
  await kenny('leave', { confirm: 'LEAVE' })
  await kenny('board', {}, 403)
  await anon('person', { person, publicOnly: true }, 404)
  assert.equal((await kenny('records')).records.length, 3)
  await anon('verify', { record: next.id }, 404)
  await kenny('close', { confirm: 'CLOSE' })
  assert.equal((await kenny('state')).email, undefined)
  assert.equal((await one('SELECT account FROM person WHERE id=$1', person)).account, null)
})

test('Activity access, concurrent last seat, queue promotion and service authorization', async (t) => {
  const c = await serve({ debug: true })
  t.after(() => c.stop())
  const staff = await coordinator(c),
    host = await member(c, 'host')
  const a = await member(c, 'reader'),
    b = await member(c, 'writer')
  const input = {
    kind: 'reading',
    capacity: 1,
    starts: new Date(Date.now() + 3600000).toISOString(),
    ends: new Date(Date.now() + 7200000).toISOString(),
    title: 'Reading group',
    notes: 'Submit a reading reflection.',
  }
  const { activity } = await host('propose', input)
  await host('decideEvent', { activity, state: 'open' }, 403)
  await staff('decideEvent', { activity, state: 'open' })
  const person = (await host('state')).me.id
  const expires = new Date(Date.now() + 86400000).toISOString()
  const application = { activity, detail: 'I can host weekly discussions.' }
  await host('applyOrganizer', application)
  await host('applyOrganizer', application)
  const pending = async () =>
    (await staff('queue')).requests.filter((r) => r.kind === 'organizer application')
  const [first] = await pending()
  assert.equal((await pending()).length, 1)
  assert.equal(first.event_title, input.title)
  assert.equal(first.applicant, 'Test host')
  assert.equal(first.eligible, true)
  await a('withdrawApplication', { ticket: first.id }, 404)
  await host('withdrawApplication', { ticket: first.id })
  assert.equal((await pending()).length, 0)
  assert.equal((await host('state')).enrolled, false)
  await staff('grant', { activity, person, expires, ticket: first.id }, 404)
  await host('applyOrganizer', application)
  const [ticket] = await pending()
  assert.equal(ticket.eligible, true)
  await host('updates', { enabled: true })
  const mailBeforeGrant = c.inbox.length
  await staff('grant', { activity, person, expires, ticket: ticket.id })
  assert.equal((await host('calendar')).events.find((e) => e.id === activity).assigned, true)
  assert.equal((await c.pool.query('SELECT 1 FROM notification WHERE person=$1', [person])).rowCount, 0)
  assert.equal(c.inbox.length, mailBeforeGrant)
  assert.equal((await pending()).length, 0)
  await host('applyOrganizer', application, 409)
  const url = 'https://meeting.example.test/room?access=private'
  await a('setMeeting', { activity, url }, 403)
  await host('setMeeting', { activity, url: 'http://meeting.example.test' }, 400)
  await host('setMeeting', { activity, url: 'https://bob@meeting.example.test' }, 400)
  await host('setMeeting', { activity, url })
  assert.equal((await host('dashboard', { activity })).event.meeting_url, url)
  for (const payload of [
    await client(c)('activity', { activity }),
    await host('calendar'),
    await host('export'),
    await a('calendar'),
    await staff('queue'),
  ]) {
    assert.equal(JSON.stringify(payload).includes(url), false)
  }
  const inaugural = (await queries(c.pool).one('SELECT id FROM activity WHERE inaugural')).id
  await host('dashboard', { activity: inaugural }, 403)
  await a('dashboard', { activity }, 403)
  const actions = await Promise.all([a, b].map((post) => post('register', { activity, state: 'registered' })))
  assert.deepEqual(actions.map((v) => v.state).sort(), ['registered', 'waitlist'])
  const [winner, other] = actions[0].state === 'registered' ? [a, b] : [b, a]
  assert.equal((await winner('meeting', { activity })).url, url)
  await other('meeting', { activity }, 404)
  await winner('register', { activity, state: 'cancelled' })
  await winner('meeting', { activity }, 404)
  assert.equal((await other('meeting', { activity })).url, url)
  await host('setMeeting', { activity, url: '' })
  await other('meeting', { activity }, 404)
  await host('setMeeting', { activity, url })
  assert.equal((await other('calendar')).events.find((e) => e.id === activity).booking, 'registered')
  const target = (await other('state')).me.id
  const draft = { activity, person: target, role: 'reading', detail: 'Completed a reflection.' }
  await host('draft', draft, 403)
  await c.pool.query(
    "UPDATE activity SET starts=now()-interval '2 hours',ends=now()-interval '1 hour' WHERE id=$1",
    [activity],
  )
  await other('meeting', { activity }, 404)
  assert.equal((await host('dashboard', { activity })).event.meeting_url, undefined)
  await host('attendance', { activity, person: target, attended: true })
  assert.equal((await other('records')).records.length, 0)
  await host('draft', { ...draft, person }, 403)
  await host('draft', draft)
  await host('draft', draft, 409)
  const record = (await host('dashboard', { activity })).duties[0].id
  await host('review', { record, decision: 'offer' }, 403)
  await staff('review', { record, decision: 'offer' })
  await other('respond', { record, accept: true })
  const art = await other('artwork', { record, format: 'plate' })
  assert.match(
    Buffer.from(art.image.split(',')[1], 'base64').toString(),
    new RegExp('Participation ' + new Date().getUTCFullYear()),
  )
  await c.pool.query("UPDATE organizer SET expires=now()-interval '1 minute' WHERE activity=$1", [activity])
  await host('dashboard', { activity }, 403)
  await staff('suspend', { person })
  assert.equal((await host('state')).email, undefined)
})

test('Board moderation, mutual contact, blocking and email replacement', async (t) => {
  const c = await serve({ debug: true })
  t.after(() => c.stop())
  const staff = await coordinator(c),
    a = await member(c, 'author'),
    b = await member(c, 'reader')
  const payload = {
    kind: 'collaboration',
    title: 'Discuss a new model',
    details: 'Compare approaches',
    commitment: 'One hour',
    agree: true,
  }
  await a('post', payload)
  assert.equal((await b('board')).posts.length, 0)
  const post = (await staff('board')).posts[0].id
  await a('moderate', { post, decision: 'open' }, 403)
  await staff('moderate', { post, decision: 'open' })
  const address = 'paper@example.test'
  await b('introduction', { post, address, message: 'I would like to help.', agree: true })
  assert.equal((await b('board')).posts[0].my_introduction, 'pending')
  assert.equal((await a('board')).posts[0].my_introduction, null)
  assert.equal((await staff('board')).posts[0].my_introduction, null)
  const item = (await a('board')).introductions[0]
  assert.equal(item.address, null)
  await a('reply', { item: item.id, decision: 'accepted', address: 'author-contact@example.test' })
  assert.equal((await a('board')).introductions[0].address, address)
  assert.equal((await b('board')).introductions[0].reply, 'author-contact@example.test')
  assert.equal((await b('board')).posts[0].my_introduction, 'accepted')
  assert.equal((await staff('board')).posts[0].my_introduction, null)
  for (const decision of ['withdrawn', 'declined']) {
    const other = await member(c, decision)
    await other('introduction', { post, address, message: 'Interested in helping.', agree: true })
    const request = (await other('board')).introductions[0]
    const respond = decision === 'withdrawn' ? other : a
    await respond('reply', { item: request.id, decision })
    const board = await other('board')
    assert.equal(board.posts[0].my_introduction, decision)
    assert.equal(board.introductions.length, decision === 'withdrawn' ? 0 : 1)
    assert.ok(!JSON.stringify(board).includes('author-contact@example.test'))
    assert.equal((await b('board')).posts[0].my_introduction, 'accepted')
  }
  await a('block', { person: item.sender, block: true })
  assert.equal((await b('board')).posts.length, 0)
  assert.equal((await b('board')).introductions.length, 0)
  await a('currentCode')
  const newEmail = 'next@example.test'
  await a('newCode', { newEmail, otp: code(c, 'author@example.test') })
  await a('changeAddress', { newEmail, otp: code(c, newEmail) })
  assert.equal((await a('state')).email, undefined)
  await a('login', { email: 'author@example.test', password }, 400)
  await a('login', { email: newEmail, password })
  assert.equal((await a('state')).me.name, 'Test author')
})

test('Private review links are scoped, replaceable, expiring and revoked on privacy changes', async (t) => {
  const c = await serve({ debug: true })
  t.after(() => c.stop())
  const code = (await sample(c)).split('#claim=')[1]
  const owner = await account(c, sampleAddress)
  await owner('claim', { code, agree: true })
  const { me } = await owner('state')
  const rows = (await owner('records')).records
  const record = rows[0].id
  const publicView = client(c)
  const staff = await coordinator(c)
  const issue = async (days = 7) => (await owner('issueLink', { record, days })).url.split('#review=')[1]
  const hidden = (key) => publicView('verifyLink', { key }, 404)
  await owner('issueLink', { record, days: 1 }, 404)
  await owner('respond', { record, accept: true })
  await staff('issueLink', { record, days: 1 }, 404)
  await owner('issueLink', { record, days: 365 }, 400)
  const key = await issue()
  const view = await publicView('verifyLink', { key })
  assert.equal(view.record.issued_name, 'Kenny Yu')
  assert.equal(view.record.role, 'lead')
  assert.equal(view.record.id, undefined)
  assert.ok(view.remaining > 6.99 * 86400000 && view.remaining <= 7 * 86400000)
  assert.ok(!JSON.stringify(view).includes(sampleAddress))
  assert.ok(!JSON.stringify(await owner('export')).includes(key))
  assert.notEqual(
    (await queries(c.pool).one('SELECT link_digest FROM recognition WHERE id=$1', record)).link_digest,
    key,
  )
  await publicView('verify', { record }, 404)
  assert.equal((await publicView('person', { person: me.id, publicOnly: true })).records.length, 0)
  const next = await issue(30)
  await hidden(key)
  await staff('expireLink', { record }, 404)
  await owner('expireLink', { record })
  await hidden(next)
  const expired = await issue(1)
  await c.pool.query("UPDATE recognition SET link_expires=now()-interval '1 second' WHERE id=$1", [record])
  await hidden(expired)
  const changed = await issue()
  await owner('share', { record, visible: true })
  await owner('issueLink', { record, days: 1 }, 404)
  assert.match((await publicView('verify', { record })).qr, /^data:image\/png;base64,/)
  await owner('share', { record, visible: false })
  await hidden(changed)
  const after = await issue()
  await owner('respond', { record: rows[1].id, accept: true })
  await owner('share', { record: rows[1].id, visible: true })
  await owner('saveProfile', {
    person: me.id,
    version: me.profile_version,
    profile,
    name: me.name,
    institution: me.institution,
    visibility: 'public',
  })
  await staff('hideCertificates', { person: me.id }, 403)
  await owner('hideCertificates', { person: me.id })
  await hidden(after)
  await publicView('verify', { record: rows[1].id }, 404)
  assert.equal((await publicView('person', { person: me.id, publicOnly: true })).records.length, 0)
  await owner(
    'saveProfile',
    {
      person: me.id,
      version: me.profile_version,
      profile,
      name: me.name,
      institution: me.institution,
      visibility: 'public',
    },
    409,
  )
  const corrected = await issue()
  await staff('correctRecord', { record, detail: 'Not mine' }, 404)
  await owner('correctRecord', { record, detail: 'Please check my affiliation.' })
  const ticket = (await staff('queue')).requests.find((r) => r.target === record)
  assert.equal(ticket.activity, rows[0].activity)
  await staff('revise', {
    record,
    name: 'Kenny Yu',
    affiliation: 'KU Leuven',
    detail: 'Inaugural event organization',
  })
  await hidden(corrected)
  assert.ok((await owner('state')).requests[0].resolved_at)
})
