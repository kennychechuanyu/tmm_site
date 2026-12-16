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
export const password = 'Test-only example passphrase!'
export async function account(config, email) {
  // Each test account represents a different network, all on the same loopback address.
  await config.pool.query('DELETE FROM "rateLimit"')
  const post = client(config)
  await post('start', { email, create: true })
  await post('setPassword', { email, otp: code(config, email), password })
  await post('login', { email, password })
  assert.equal((await post('state')).email, email)
  return post
}
