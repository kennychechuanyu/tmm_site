import { configuration } from '../members/config.mjs'
import { id, verifyRuntime } from '../members/core.mjs'
import { deliverEventMail } from '../members/event-messages.mjs'
import { deliverBulletins } from '../members/mailing-list.mjs'
import { networkOrigin } from '../members/domains.mjs'

export const config = { maxDuration: 60 }

export default async function wake(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  const { VERCEL_ENV, TMM_ENABLED, PUBLIC_TMM_MEMBERS } = process.env
  if (
    VERCEL_ENV !== 'production' ||
    TMM_ENABLED !== '1' ||
    PUBLIC_TMM_MEMBERS !== '1' ||
    req.headers.host !== new URL(networkOrigin).host
  ) {
    res.statusCode = 404
    return res.end()
  }
  const ticket = id.safeParse(/^Bearer (\S+)$/.exec(req.headers.authorization || '')?.[1])
  if (req.method !== 'POST' || !ticket.success) {
    res.statusCode = 401
    return res.end()
  }
  let live
  try {
    const deadline = Date.now() + 26000
    live = configuration(process.env)
    await verifyRuntime(live.pool)
    const claim = await live.pool.query(
      'DELETE FROM mail_wakeup WHERE ticket=$1 AND expires>now() RETURNING ticket',
      [ticket.data],
    )
    if (!claim.rowCount) res.statusCode = 401
    else {
      await deliverEventMail(live, Math.min(deadline, Date.now()+12000))
      await deliverBulletins(live, deadline, { regular: true })
      res.statusCode = 204
    }
  } catch {
    res.statusCode = 503
  } finally {
    if (live) await live.pool.end()
  }
  res.end()
}
