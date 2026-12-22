import { betterAuth } from 'better-auth'
import { emailOTP, twoFactor } from 'better-auth/plugins'
import QRCode from 'qrcode'
import { z } from 'zod'
import { action, address, check, limit, requireVerifiedSession, token } from './core.mjs'
import { minPasswordLength, newPasswordPattern } from './password-policy.mjs'

// Existing credentials and the random signup placeholder can exceed the new-password limit.
const credentialLimit = 128

const purposes = {
  'sign-in': 'sign in',
  'forget-password': 'set your password',
  'email-verification': 'confirm your address',
  'change-email': 'change your sign-in address',
}

export function authentication({ pool, origin, secret, mail }) {
  const secure = origin.startsWith('https://')
  return betterAuth({
    appName: 'TMM',
    baseURL: origin,
    trustedOrigins: [origin],
    secret,
    database: pool,
    logger: { disabled: true },
    telemetry: { enabled: false },
    advanced: {
      cookiePrefix: secure ? 'tmm' : 'tmm-' + new URL(origin).port,
      useSecureCookies: secure,
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', secure },
    },
    session: { expiresIn: 86400, disableSessionRefresh: true, freshAge: 86400 },
    emailAndPassword: {
      enabled: true,
      autoSignIn: false,
      requireEmailVerification: true,
      minPasswordLength,
      maxPasswordLength: credentialLimit,
      revokeSessionsOnPasswordReset: true,
    },
    emailVerification: { sendOnSignUp: false, sendOnSignIn: false, autoSignInAfterVerification: false },
    rateLimit: { enabled: true, storage: 'database', window: 60, max: 60 },
    plugins: [
      emailOTP({
        otpLength: 8,
        expiresIn: 600,
        allowedAttempts: 5,
        storeOTP: 'hashed',
        disableSignUp: true,
        changeEmail: { enabled: true, verifyCurrentEmail: true },
        async sendVerificationOTP({ email, otp, type }) {
          await mail(
            email,
            'Your TMM verification code',
            `Use ${otp} to ${purposes[type]} in My TMM.\n\nThis code expires in 10 minutes. Enter it only in the TMM page where you requested it. Never share it by email or in a message.\n\nIf you did not request a code, you can ignore this email.\n\nTheory, Model, Measurement Network`,
          )
        },
      }),
      twoFactor({ issuer: 'TMM', twoFactorCookieMaxAge: 300 }),
    ],
  })
}

export async function identity(ctx, headers) {
  const login = await ctx.auth.api.getSession({ headers })
  if (!login?.user.emailVerified) return {}
  const strong = await ctx.one('SELECT recovery FROM strong_session WHERE id=$1', login.session.id)
  if (login.user.twoFactorEnabled && !strong) return {}
  return {
    ...login,
    strong: Boolean(strong && !strong.recovery && login.user.twoFactorEnabled),
    recovery: Boolean(strong?.recovery),
  }
}

function sessionFromCookies(ctx, cookies) {
  const headers = new Headers(ctx.headers)
  const jar = new Map()
  for (const pair of [headers.get('cookie') || '', ...cookies.map((c) => c.split(';')[0])]
    .join('; ')
    .split(/;\s*/)) {
    const i = pair.indexOf('=')
    if (i > 0) jar.set(pair.slice(0, i), pair.slice(i + 1))
  }
  headers.set('cookie', [...jar].map(([key, value]) => key + '=' + value).join('; '))
  return ctx.auth.api.getSession({ headers })
}

// Forward only these operations. Never expose the auth handler or return bearer tokens to the browser.
async function call(ctx, path, body, verify = false) {
  const request = new Request(ctx.origin + '/api/auth/' + path, {
    method: 'POST',
    headers: ctx.headers,
    body: JSON.stringify(body),
  })
  const response = await ctx.auth.handler(request)
  const data = await response.json().catch(() => ({}))
  if (ctx.debug && !response.ok) console.warn(path, response.status, data.code)
  check(response.status !== 429, 'Please wait before trying again.', 429)
  if (!response.ok && path === 'two-factor/enable') {
    check(
      data.code !== 'INVALID_PASSWORD',
      'The password did not match. Enter the password you use to sign in to My TMM.',
      400,
    )
    check(data.code !== 'TOTP_ALREADY_ENABLED', 'An authenticator is already set up. Reload Settings.', 409)
    check(response.status !== 401, 'Sign out and sign in again before setting up your authenticator.', 401)
    check(response.status !== 403, 'Reopen Settings on the TMM website and sign in again.', 403)
    check(
      response.status < 500,
      'The service could not create an authenticator key. Contact the coordinating team.',
      503,
    )
    check(false, 'Authenticator setup could not start. Sign in again or contact the coordinating team.', 400)
  }
  check(response.ok, 'Unable to verify your details. Check your credentials or request a new code.', 400)
  const cookies = response.headers.getSetCookie()
  if (verify) {
    // Bind elevated rights to the exact session returned by this challenge.
    const login = await sessionFromCookies(ctx, cookies)
    check(login?.user.twoFactorEnabled && login.user.emailVerified)
    await ctx.one(
      'INSERT INTO strong_session(id,recovery) VALUES ($1,$2) ON CONFLICT DO NOTHING',
      login.session.id,
      path.endsWith('backup-code'),
    )
    if (ctx.user) {
      await ctx.one('DELETE FROM session WHERE "userId"=$1 AND id<>$2', login.user.id, login.session.id)
    }
  }
  ctx.cookies.push(...cookies)
  return data
}

const emailLoginAllowed = `SELECT 1 FROM "user" u WHERE u.email=$1 AND u."emailVerified"
  AND NOT coalesce(u."twoFactorEnabled",false)
  AND NOT EXISTS (SELECT 1 FROM person p WHERE p.account=u.id AND (
    EXISTS (SELECT 1 FROM staff f WHERE f.person=p.id) OR
    EXISTS (SELECT 1 FROM membership_reviewer r JOIN membership m ON m.id=r.term
      WHERE m.person=p.id AND m.ended IS NULL AND r.account=u.id) OR
    EXISTS (SELECT 1 FROM organizer o WHERE o.person=p.id AND o.expires>now())))`
const password = z.string().min(1).max(credentialLimit)
const newPassword = password.regex(newPasswordPattern)
const otp = z.string().regex(/^\d{8}$/)
const note = 'If this address is eligible, your code should arrive shortly.'
const send = async (c, email, type) => {
  await call(c, 'email-otp/send-verification-otp', { email, type })
  return { note }
}
async function endSessions(c) {
  await c.one('DELETE FROM session WHERE "userId"=$1', c.user.id)
  return { signedOut: true }
}
// The existing owner_password column records the login method only. Roles are checked separately.
async function markPasswordSession(c, userId, sessionToken) {
  await c.one(
    `UPDATE session s SET owner_password=true
     FROM "user" u WHERE s."userId"=u.id AND u.id=$1 AND s.token=$2 AND u."emailVerified"
       AND NOT coalesce(u."twoFactorEnabled",false) AND s."expiresAt">now()`,
    userId,
    sessionToken,
  )
}

async function securityNotice(c, enabled) {
  const status = enabled ? 'on' : 'off'
  try {
    await c.mail(
      c.user.email,
      'My TMM two-step sign-in turned ' + status,
      'Two-step sign-in was turned ' + status + ' for your My TMM account. If you did not make this change, contact the TMM coordinating team immediately. Never send anyone your password or codes.',
    )
  } catch {
    return ' The change was saved, but we could not send your security notice.'
  }
  return ''
}

export const authActions = {
  // A new address gets a random, unknown credential until the owner sets a password.
  // This prevents a third party from pre-registering a password for someone else.
  start: action({ email: address, create: z.boolean() }, async (c, { email, create }) => {
    check(!c.user)
    if (create) await call(c, 'sign-up/email', { email, password: token(), name: 'TMM' })
    await call(c, 'email-otp/request-password-reset', { email })
    return { note }
  }),
  setPassword: action({ email: address, otp, password: newPassword }, async (c, input) => {
    check(!c.user)
    await call(c, 'email-otp/reset-password', input)
    return { note: 'Password saved. Sign in to continue.' }
  }),
  login: action({ email: address, password }, async (c, input) => {
    check(!c.user)
    const data = await call(c, 'sign-in/email', { ...input, rememberMe: false })
    // An email code, recovery code or older cookie never marks a session.
    if (!data.twoFactorRedirect && data.token && data.user?.id) {
      await markPasswordSession(c, data.user.id, data.token)
    }
    return { challenge: Boolean(data.twoFactorRedirect) }
  }),
  sendCode: action({ email: address }, async (c, { email }) => {
    check(!c.user)
    const allowed = await c.one(emailLoginAllowed, email)
    return allowed ? send(c, email, 'sign-in') : { note }
  }),
  codeLogin: action({ email: address, otp }, async (c, input) => {
    check(!c.user)
    const allowed = await c.one(emailLoginAllowed, input.email)
    check(allowed, 'Unable to verify your details. Try password sign-in.', 400)
    await call(c, 'sign-in/email-otp', input)
    return {}
  }),
  logout: action({}, async (c) => {
    await call(c, 'sign-out', {})
    return { signedOut: true }
  }),
  logoutAll: action({}, async (c) => {
    check(c.user)
    return endSessions(c)
  }),
  changePassword: action({ currentPassword: password, newPassword }, async (c, input) => {
    requireVerifiedSession(c)
    await call(c, 'change-password', { ...input, revokeOtherSessions: true })
    return endSessions(c)
  }),
  currentCode: action({}, (c) => {
    requireVerifiedSession(c)
    return send(c, c.user.email, 'email-verification')
  }),
  newCode: action({ newEmail: address, otp }, async (c, input) => {
    requireVerifiedSession(c)
    await call(c, 'email-otp/request-email-change', input)
    return { note }
  }),
  changeAddress: action({ newEmail: address, otp }, async (c, input) => {
    requireVerifiedSession(c)
    await call(c, 'email-otp/change-email', input)
    const result = await endSessions(c)
    try {
      await c.mail(
        c.user.email,
        'TMM sign-in address changed',
        'Your sign-in address has changed. If you did not request this, contact TMM immediately.',
      )
    } catch {
      result.warning =
        'Your address changed, but we could not send a notice to your old address. Sign in with your new address.'
    }
    return result
  }),
  enroll: action({ password }, async (c, input) => {
    requireVerifiedSession(c)
    check(!c.user.twoFactorEnabled)
    const { totpURI, backupCodes } = await call(c, 'two-factor/enable', input)
    return {
      image: await QRCode.toDataURL(totpURI),
      key: new URL(totpURI).searchParams.get('secret'),
      backupCodes,
    }
  }),
  disableTwoFactor: action({ password, code: z.string().regex(/^\d{6}$/) }, async (c, input) => {
    requireVerifiedSession(c)
    check(c.strong && c.user.twoFactorEnabled)
    await limit(c.pool, c.secret, 'disable-2fa', c.user.id, 5, 600)
    const verified = await call(c, 'two-factor/verify-totp', { code: input.code, trustDevice: false })
    check(verified.user?.id === c.user.id && verified.token === c.session.token)
    await call(c, 'two-factor/disable', { password: input.password })
    const next = await sessionFromCookies(c, c.cookies)
    check(next?.user.id === c.user.id && !next.user.twoFactorEnabled && next.session.id !== c.session.id)
    await c.one('DELETE FROM session WHERE "userId"=$1 AND id<>$2', c.user.id, next.session.id)
    await c.one("DELETE FROM verification WHERE identifier LIKE '2fa-%' AND value=$1", c.user.id)
    await markPasswordSession(c, c.user.id, next.session.token)
    return { note: 'Two-step sign-in is off. Other sessions have ended.' + await securityNotice(c, false) }
  }),
  challenge: action(
    { code: z.string().trim().min(6).max(32), recovery: z.boolean() },
    async (c, { code, recovery }) => {
      check(!c.user || (!c.user.twoFactorEnabled && !recovery))
      await call(
        c,
        recovery ? 'two-factor/verify-backup-code' : 'two-factor/verify-totp',
        { code, trustDevice: false },
        true,
      )
      if (c.user) return { note: 'Two-step sign-in is on. Other sessions have ended.' + await securityNotice(c, true) }
      return {}
    },
  ),
}

export async function protectAuth(c, action, input) {
  const { pool, secret, ip } = c
  await limit(pool, secret, 'auth', ip, 60, 300)
  const target = input.email || input.newEmail || c.user?.email
  if (target) {
    const sends = ['start', 'sendCode', 'currentCode', 'newCode'].includes(action)
    if (sends && c.mailLimit) {
      // Check before creating an account or invalidating an outstanding code.
      // reserveDelivery still enforces the limit atomically at send time.
      const next = await c.one(
        `SELECT ceil(extract(epoch FROM (attempted_at+interval '24 hours'-now()))/60)::int AS minutes
         FROM delivery WHERE attempted_at>now()-interval '24 hours'
         ORDER BY attempted_at DESC OFFSET $1 LIMIT 1`,
        c.mailLimit - 1,
      )
      if (next)
        check(
          false,
          `TMM has reached its email limit. Try again in about ${next.minutes} minutes. If you already have a password, you can still sign in.`,
          429,
        )
    }
    await limit(pool, secret, sends ? 'delivery' : 'attempt', target, sends ? 5 : 20, 900)
  }
}
