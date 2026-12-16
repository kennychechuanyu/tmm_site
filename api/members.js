import { configuration } from '../members/config.mjs'
import { endpoint } from '../members/server.mjs'

import { verifyRuntime } from '../members/core.mjs'

let handle
async function start() {
  const config = configuration(process.env)
  try {
    await verifyRuntime(config.pool)
    return endpoint(config)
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
