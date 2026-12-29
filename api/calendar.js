import { calendarFeed } from '../members/calendar-feed.mjs'
import { databaseConfiguration } from '../members/config.mjs'
import { verifyRuntime } from '../members/core.mjs'
import { networkOrigin } from '../members/domains.mjs'

let ready
async function start() {
  const config = databaseConfiguration(process.env)
  try {
    await verifyRuntime(config.pool)
    return config
  } catch (error) {
    await config.pool.end()
    throw error
  }
}
export default async function calendar(req, res) {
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
  try {
    ready ??= start().catch((e) => {
      ready = undefined
      throw e
    })
    await calendarFeed(await ready, req, res)
  } catch {
    res.statusCode = 503
    res.end()
  }
}
