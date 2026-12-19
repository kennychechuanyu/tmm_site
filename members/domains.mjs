// The original origin is also the installation identifier for encrypted backups,
// operator keys, the database marker and the v1 PDF signature.
export const installationOrigin = 'https://tmmpsych.vercel.app'
export const networkOrigin = 'https://tmmpsych.org'
export const publicOrigins = Object.freeze([installationOrigin, networkOrigin])

// Certificates use the network's permanent address even when opened via the
// original host. Keep local previews and their sample links on the local site.
export function certificateOrigin(origin) {
  return publicOrigins.includes(origin) ? networkOrigin : origin
}

export const verificationUrl = (origin, id) => certificateOrigin(origin) + '/verify/#' + id

export function installationId(origin) {
  return origin === networkOrigin ? installationOrigin : origin
}

// Only select known HTTPS origins. Each host still requires its own same-origin
// request and login. Previews and local installations get no extra hostnames.
export function productionOrigin(origin, host) {
  if (!publicOrigins.includes(origin)) return undefined
  return publicOrigins.find((url) => new URL(url).host === host)
}

export function siteOrigin(env) {
  return env.TMM_ORIGIN === networkOrigin ? networkOrigin : installationOrigin
}

export function contactAddress(env) {
  return env.TMM_FROM === 'contact@tmmpsych.org' ? 'contact@tmmpsych.org' : 'tmm.psych@outlook.com'
}
