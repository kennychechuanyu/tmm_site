import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { publicOrigins } from '../../members/domains.mjs'

// Protect the public directory from a partial rollout. No server credentials are copied into page markup.
export function checkProductionBuild(env) {
  if (env.VERCEL_ENV !== 'production') return
  const website = env.PUBLIC_TMM_MEMBERS === '1'
  const server = env.TMM_ENABLED === '1'
  if (website !== server) throw Error('Enable both membership switches together.')
  if (!website) return
  const required = [
    'TMM_ORIGIN',
    'TMM_DATABASE_URL',
    'TMM_SECRET',
    'TMM_SMTP_HOST',
    'TMM_SMTP_USER',
    'TMM_SMTP_PASSWORD',
    'TMM_FROM',
    'CRON_SECRET',
  ]
  if (
    required.some((key) => !env[key]?.trim()) ||
    env.TMM_OWNER_URL ||
    env.TMM_BACKUP_KEY ||
    !publicOrigins.includes(env.TMM_ORIGIN) ||
    !/^postgres(?:ql)?:\/\/tmm_web(?:\.[a-z]{20})?:/.test(env.TMM_DATABASE_URL) ||
    env.TMM_SECRET.length < 43 ||
    env.CRON_SECRET.length < 43 ||
    env.CRON_SECRET === env.TMM_SECRET
  ) {
    throw Error('Check the production membership settings before building.')
  }
}

// Only trusted, build-time markup is present before this policy is applied.
export const protectedPages = ['my-tmm', 'people', 'verify']
export function privatePages() {
  checkProductionBuild(process.env)
  return {
    name: 'tmm-private-pages',
    hooks: {
      'astro:build:done': async ({ dir, pages }) => {
        if (!pages.some((page) => page.pathname.replaceAll('/', '') === 'my-tmm')) return
        for (const page of protectedPages) {
          const file = new URL(page + '/index.html', dir)
          const html = await readFile(file, 'utf8')
          if (!html.includes('<head>') || !html.includes('id="member-frame"'))
            throw Error('Missing member page shell.')
          const hashes = []
          for (const [, attributes, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
            if (/\bsrc\s*=/.test(attributes)) continue
            hashes.push(
              "'sha256-" + createHash('sha256').update(body.replace(/\r\n?/g, '\n')).digest('base64') + "'",
            )
          }
          const policy = [
            "default-src 'none'",
            "base-uri 'none'",
            "form-action 'self'",
            "script-src 'self' 'wasm-unsafe-eval' " + hashes.join(' '),
            "worker-src 'self'",
            "connect-src 'self'",
            "font-src 'self' data:",
            "img-src 'self' data:",
            "style-src 'self' 'unsafe-inline'",
          ].join('; ')
          const meta = '<meta http-equiv="Content-Security-Policy" content="' + policy + '">'
          await writeFile(file, html.replace('<head>', '<head>' + meta))
        }
      },
    },
  }
}
