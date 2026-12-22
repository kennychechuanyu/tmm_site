import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'

export function totp(key) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const bits = [...key.replace(/=+$/, '')]
    .map((c) => alphabet.indexOf(c).toString(2).padStart(5, '0'))
    .join('')
  const bytes = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)))
  const mac = createHmac('sha1', bytes).update(counter).digest()
  const n = (mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1000000
  return String(n).padStart(6, '0')
}
export function client(config) {
  const jar = new Map()
  const post = async (action, input = {}, status = 200, extra = {}) => {
    const response = await fetch(config.origin + '/api/members', {
      method: 'POST',
      headers: {
        origin: config.origin,
        'content-type': 'application/json',
        cookie: [...jar].map(([key, v]) => key + '=' + v).join('; '),
        ...extra,
      },
      body: JSON.stringify({ action, ...input }),
    })
    for (const cookie of response.headers.getSetCookie()) {
      const first = cookie.split(';')[0]
      jar.set(first.slice(0, first.indexOf('=')), first.slice(first.indexOf('=') + 1))
      assert.match(cookie, /HttpOnly/i)
    }
    assert.match(response.headers.get('cache-control'), /no-store/)
    const data = await response.json()
    assert.equal(response.status, status, action + ' ' + response.status + ' ' + (data.error || ''))
    return data
  }
  return post
}
export const code = (config, email) => config.inbox.findLast((m) => m.to === email).text.match(/\b\d{8}\b/)[0]
export const password = 'Test-only!42'
export async function account(config, email) {
  // Each test account represents a different network, all on the same loopback address.
  await config.pool.query('DELETE FROM "rateLimit"')
  const post = client(config)
  await post('start', { email, create: true })
  await post('setPassword', { email, otp: code(config, email), password })
  await post('login', { email, password })
  assert.equal((await post('state')).email, email)
  // Seed pre-existing profiles without involving a new application or sending mail.
  post.seedMember = async ({ name, institution }) => {
    const {
      rows: [person],
    } = await config.pool.query(
      `INSERT INTO person(name,institution,account,status,visibility,agreed_at)
      SELECT $1,$2,id,'member','public',now() FROM "user" WHERE email=$3 RETURNING id`,
      [name, institution, email],
    )
    await config.pool.query('INSERT INTO membership(person) VALUES ($1)', [person.id])
    await config.pool.query("INSERT INTO audit(actor,action,target) VALUES ($1,'join',$1)", [person.id])
  }
  return post
}

export async function reviewer(c, email = 'admissions@example.test') {
  const post = await account(c, email)
  await post.seedMember({ name: 'Reviewer ' + email, institution: 'Independent' })
  await c.pool.query(
    `INSERT INTO membership_reviewer(term,account) SELECT m.id,p.account FROM membership m
 JOIN person p ON p.id=m.person WHERE p.id=$1 AND m.ended IS NULL`,
    [(await post('state')).me.id],
  )
  return post
}

export async function applyInBrowser(c, page, frame) {
  await frame.locator('[name=institution]').first().fill('Independent')
  await frame.locator('[name=group]').first().fill('Research')
  await frame.locator('[name=interests]').first().fill('Psychology')
  const announcements = frame.locator('[name=announcements]')
  assert.equal(await announcements.isChecked(), false)
  await announcements.check()
  await frame.getByRole('button', { name: 'Apply for membership' }).click()
  await frame.getByRole('heading', { name: 'Application under review' }).waitFor()
  await frame.getByText(/asked to receive TMM announcements/).waitFor()
  const staff = await reviewer(c)
  const [{ ticket, revision }] = (await staff('membershipQueue')).applications
  await staff('reviewMembership', { ticket, revision, decision: 'approved' })
  const { rows } = await c.pool.query("SELECT id FROM subscriber WHERE mode='each' AND source='account'")
  assert.equal(rows.length, 1)
  await page.reload()
}
