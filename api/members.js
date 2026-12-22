import { configuration } from '../members/config.mjs'
import { endpoint } from '../members/server.mjs'
import { productionOrigin } from '../members/domains.mjs'

import { verifyRuntime } from '../members/core.mjs'

export const config = { maxDuration: 60 }

let handle
async function start() {
  const config = configuration(process.env)
  try {
    await verifyRuntime(config.pool)
    const handlers = new Map()
    return (req, res) => {
      const origin = productionOrigin(config.origin, req.headers.host)
      if (!origin || req.headers.origin !== origin) {
        res.statusCode = 403
        return res.end()
      }
      if (!handlers.has(origin)) {
        handlers.set(origin, endpoint({ ...config, origin, publicOrigin: config.origin }))
      }
      return handlers.get(origin)(req, res)
    }
  } catch (error) {
    await config.pool.end()
    throw error
  }
}
export default async function members(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (
    process.env.TMM_ENABLED !== '1' ||
    process.env.PUBLIC_TMM_MEMBERS !== '1' ||
    process.env.VERCEL_ENV !== 'production'
  ) {
    res.statusCode = 404
    return res.end()
  }
  try {
    handle ??= start()
    const serve = await handle
    await serve(req, res)
  } catch {
    handle = undefined
    res.statusCode = 503
    res.end()
  }
}
