import { createServer } from 'node:http'
import { once } from 'node:events'
import sirv from 'sirv'
import vercel from '../../vercel.json' with { type: 'json' }
import { calendarFeed } from '../../members/calendar-feed.mjs'
import { endpoint } from '../../members/server.mjs'
import { sandbox } from './sandbox.mjs'

export async function serve(options) {
  const config = options?.config || (await sandbox(options))
  const { host, hostname, port } = new URL(config.origin)
  const assets = sirv(options?.dist || 'dist', { dev: true })
  const handle = endpoint({ ...config, pool: config.runtime })
  const server = createServer((req, res) => {
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Content-Security-Policy', "form-action 'self'; connect-src 'self'")
    if (/^\/(my-tmm|verify)(\/|\?|$)/.test(req.url)) {
      for (const header of vercel.headers.find((row) => row.source === '/(my-tmm|verify)(.*)').headers) {
        res.setHeader(header.key, header.value)
      }
    }
    if (req.headers.host !== host) {
      res.statusCode = 403
      return res.end()
    }
    if (req.url.startsWith('/api/calendar?')) return calendarFeed({...config,pool:config.runtime},req,res)
    if (req.url === '/api/members') return handle(req, res)
    if (req.method === 'GET') return assets(req, res)
    res.statusCode = 405
    res.end()
  })
  try {
    server.listen(Number(port), hostname)
    await once(server, 'listening')
  } catch (error) {
    await config.stop()
    throw error
  }
  return {
    ...config,
    async stop() {
      server.close()
      server.closeAllConnections()
      await config.stop()
    },
  }
}
