import { timingSafeEqual } from 'node:crypto'
import { configuration } from '../members/config.mjs'
import { verifyRuntime } from '../members/core.mjs'
import { deliverEventMail } from '../members/event-messages.mjs'
import { deliverBulletins } from '../members/mailing-list.mjs'
import { deliverPending } from '../members/mail.mjs'
import { productionOrigin } from '../members/domains.mjs'

export const config = { maxDuration: 60 }

export default async function daily(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  const { CRON_SECRET: secret, VERCEL_ENV, TMM_ENABLED, PUBLIC_TMM_MEMBERS } = process.env
  if (
    VERCEL_ENV !== 'production' ||
    TMM_ENABLED !== '1' ||
    PUBLIC_TMM_MEMBERS !== '1' ||
    !secret ||
    secret.length < 43
  ) {
    res.statusCode = 404
    return res.end()
  }
  const supplied = Buffer.from(String(req.headers.authorization || ''))
  const expected = Buffer.from('Bearer ' + secret)
  if (req.method !== 'GET' || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    res.statusCode = 401
    return res.end()
  }
  let live
  try {
    const deadline = Date.now() + 32000
    live = configuration(process.env)
    if (!productionOrigin(live.origin, req.headers.host)) {
      res.statusCode = 403
      return res.end()
    }
    await verifyRuntime(live.pool)
    await live.pool.query('SELECT tmm.expire_membership_data()')
    await live.pool.query('DELETE FROM tmm.event_claim WHERE expires<=now()')
    await deliverPending(live, deadline)
    await deliverEventMail(live, Math.min(deadline, Date.now()+12000))
    await deliverBulletins(live, deadline)
    res.statusCode = 204
  } catch {
    res.statusCode = 503
  } finally {
    if (live) await live.pool.end()
  }
  res.end()
}
