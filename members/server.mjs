import { isIP } from 'node:net'
import { check, digest, limit, MemberError, queries, transaction } from './core.mjs'
import { peopleActions, selectedWork } from './people.mjs'
import { calendarActions } from './calendar-feed.mjs'
import { eventMessageActions } from './event-messages.mjs'
import { networkActions } from './network.mjs'
import { activityActions } from './activities.mjs'
import { communityActions } from './community.mjs'
import { recognitionActions } from './recognition.mjs'
import { eventClaims } from './event-claims.mjs'
import { profileClaims } from './profile-claims.mjs'
import { financeActions } from './finance.mjs'
import { coordinationActions } from './coordination.mjs'
import { reminderActions } from './reminders.mjs'
import { workspaceActions } from './workspace.mjs'
import { workspace } from './page-data.mjs'

import { signatureActions } from './mail-content.mjs'
import { mailingActions } from './mailing-list.mjs'

const actions = {
  workspace,
  ...signatureActions,
  ...mailingActions,
  ...workspaceActions,
  ...coordinationActions,
  ...reminderActions,
  ...financeActions,
  ...peopleActions,
  ...calendarActions,
  ...eventMessageActions,
  ...networkActions,
  ...activityActions,
  ...recognitionActions,
  ...eventClaims,
  ...profileClaims,
  ...communityActions,
}
const publicReads = new Set([
  'sendListLink',
  'confirmList',
  'stopList',
  'state',
  'workspace',
  'directory',
  'person',
  'programme',
  'activity',
  'artwork',
  'verify',
  'verifyLink',
])
const standardLimit = 810000

async function payload(req) {
  const maxBytes = req.headers['x-tmm-view'] ? 4050000 : standardLimit
  function parse(body) {
    const size = Buffer.byteLength(body)
    check(size <= maxBytes, 'Request too large.', 413)
    const input = JSON.parse(body)
    if (size > standardLimit)
      check(['recordFinance', 'reimburse', 'attachReceipt', 'saveMailDraft', 'previewBulletin', 'queueBulletin'].includes(input?.action), 'Request too large.', 413)
    return input
  }
  check(Number(req.headers['content-length'] || 0) <= maxBytes, 'Request too large.', 413)
  if (req.body !== undefined) {
    const body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body)
    return parse(body)
  }
  const chunks = []
  let length = 0
  for await (const chunk of req) {
    length += chunk.length
    check(length <= maxBytes, 'Request too large.', 413)
    chunks.push(chunk)
  }
  return parse(Buffer.concat(chunks).toString())
}

export function endpoint(config) {
  const { pool, secret, origin, local = false } = config
  let auth
  const host = new URL(origin).host
  return async function handle(req, res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0')
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'")
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Referrer-Policy', 'no-referrer')
    try {
      check(req.method === 'POST', 'Use POST.', 405)
      check(req.headers.host === host && req.headers.origin === origin)
      check(!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin')
      check(req.headers['content-type']?.split(';')[0] === 'application/json', 'Use JSON.', 415)
      const ip = local ? req.socket.remoteAddress : req.headers['x-vercel-forwarded-for']
      check(isIP(ip))
      const input = await payload(req).catch((err) => {
        if (err instanceof MemberError) throw err
        throw new MemberError(400, 'Invalid request.')
      })
      const key = input?.action
      check(typeof key === 'string', 'Unknown action.', 400)
      // Only public, cookie-free reads can run without loading the login service.
      // Never use this path for a member view, even if its session has expired.
      const anonymous = !req.headers.cookie && req.headers['x-tmm-view'] === undefined &&
        (['programme', 'state', 'workspace', 'activity'].includes(key) || ((key === 'directory' || key === 'person') && input.publicOnly === true))
      const accounts = anonymous ? null : await import('./auth.mjs')
      const authRequest = accounts && Object.hasOwn(accounts.authActions, key)
      check(authRequest || Object.hasOwn(actions, key), 'Unknown action.', 400)
      const action = authRequest ? accounts.authActions[key] : actions[key]
      delete input.action
      const result = action.schema.safeParse(input)
      check(result.success, 'Please check the required fields, formats and lengths.', 400)
      await limit(pool, secret, 'traffic', ip, 300, 60)
      // Without a cookie there is no session to hydrate. Keep the traffic
      // limit and strict request validation, including for the login screen.
      if (anonymous && key !== 'person') {
        const response = await action.handle({ ...queries(pool), local }, result.data)
        return res.end(JSON.stringify(response))
      }
      if (accounts) auth ??= accounts.authentication(config)
      const headers = new Headers({
        origin,
        'content-type': 'application/json',
        'x-forwarded-for': ip,
        cookie: req.headers.cookie || '',
      })
      const ctx = { ...config, local, auth, ...queries(pool), ip, headers, cookies: [], after: [] }
      if (accounts) Object.assign(ctx, await accounts.identity(ctx, headers))
      // Prevent a form left open in one tab from acting on another tab's newer session.
      // This marker is a consistency check only. Authorization always uses the cookie and database.
      if (ctx.user) ctx.view = digest(secret, 'session-view', ctx.session.id)
      if (req.headers['x-tmm-view'] !== undefined) {
        check(ctx.user && ctx.view === req.headers['x-tmm-view'], 'Sign in again.', 401)
      }
      let response
      if (authRequest) {
        await accounts.protectAuth(ctx, key, result.data)
        response = await action.handle(ctx, result.data)
      } else {
        check(ctx.user || publicReads.has(key), 'Sign in to continue.', 401)
        response = await transaction(pool, async (db) => {
          const c = { ...ctx, ...db, staff: false, owner: false, ownerReady: false }
          if (c.user) {
            // Pin the account and re-check the session, roles and membership on each operation.
            const valid = await c.one(
              `SELECT u.id, s.owner_password AND NOT coalesce(u."twoFactorEnabled",false)
                AND NOT EXISTS (SELECT 1 FROM strong_session WHERE id=s.id) AS password_login
              FROM "user" u JOIN session s ON s."userId"=u.id
              WHERE u.id=$1 AND s.id=$2 AND s."expiresAt">now() AND u."emailVerified" AND u.email=$3
              AND (NOT coalesce(u."twoFactorEnabled",false) OR EXISTS (SELECT 1 FROM strong_session WHERE id=s.id))
              FOR UPDATE OF u`,
              c.user.id,
              c.session.id,
              c.user.email,
            )
            check(valid, 'Sign in again.', 401)
            c.me = await c.one('SELECT * FROM person WHERE account=$1 FOR UPDATE', c.user.id)
            c.managementLogin = !c.recovery && (c.strong || valid.password_login)
            if (c.me?.status === 'member' && c.managementLogin) {
              const grant = await c.one(
                `SELECT f.person IS NOT NULL AS staff, f.owner_account=s."userId" AS owner,
                  EXISTS(SELECT 1 FROM mail_sender r JOIN membership m ON r.term=m.id
                    WHERE m.person=$1 AND m.ended IS NULL AND r.account=s."userId"
                    AND s."createdAt">=r.granted_at) AS sender,
                  s."createdAt">=f.owner_since AND
                  (NOT s.owner_password OR f.owner_password_since IS NULL
                    OR s."createdAt">=f.owner_password_since) AS after_appointment
                 FROM session s LEFT JOIN staff f ON f.person=$1 WHERE s.id=$2`,
                c.me.id,
                c.session.id,
              )
              c.staff = !!grant?.staff
              c.mailSender = !c.staff && grant?.sender || undefined
              c.owner = !!grant?.owner
              c.ownerReady = c.owner && !!grant.after_appointment
            }
          }
          c.audit = (action, target) =>
            c.one('INSERT INTO audit(actor,action,target) VALUES($1,$2,$3)', c.me?.id, action, target)
          return action.handle(c, result.data)
        })
      }
      // Release the session and profile locks before contacting Crossref.
      if (key === 'servicePdf') {
        const { renderServiceRecord } = await import('./render-certificate.mjs')
        const file = await renderServiceRecord(response.rows, config.publicOrigin ?? origin, local)
        check(file.length <= 2800000, 'Choose fewer entries or use the print option.', 413)
        response = { pdf: file.toString('base64') }
      }
      if (key === 'lookupWork') {
        const { lookupWork } = await import('./work-lookup.mjs')
        const work = selectedWork.safeParse(await lookupWork(response.doi))
        check(work.success, 'Check the publication details and add this work manually.', 422)
        response = { work: work.data }
      }
      for (const deliver of ctx.after) {
        try {
          await deliver()
        } catch (error) {
          if (key === 'sendListLink' && error instanceof MemberError) throw error
          throw new MemberError(503, 'Delivery failed. Check mail settings and reissue the invitation.')
        }
      }
      if (ctx.cookies.length) res.setHeader('Set-Cookie', ctx.cookies)
      res.end(JSON.stringify(response))
    } catch (error) {
      const known = error instanceof MemberError
      const conflict = error.code === '23505'
      if (!known && !conflict && config.debug)
        console.error(error.code || error.name, error.stack?.split('\n').slice(1, 4))
      res.statusCode = known ? error.status : conflict ? 409 : 500
      res.end(
        JSON.stringify({
          error: known
            ? error.message
            : conflict
              ? 'This entry already exists.'
              : 'Unable to complete this request. Try again later.',
        }),
      )
    }
  }
}
