import { dailyMailLimit } from '../../members/mail-budget.mjs'
import { execFileSync } from 'node:child_process'
import { token } from '../../members/core.mjs'
import { join } from 'node:path'
import { lstat, readFile } from 'node:fs/promises'
import { operatorKeys, operationsFolder } from './keys.mjs'
import { projectDatabase } from './provision.mjs'
import { site } from './hosting.mjs'

const services = { owner: 'TMM-Membership-Database', keys: 'TMM-Membership-Recovery' }

// Only credentials generated for this organization are read. Keep passwords off argv and out of the checkout.
export function operatorCredential(org, purpose, create = false) {
  if (process.platform !== 'darwin' || !/^[a-z]{20}$/.test(org) || !Object.hasOwn(services, purpose))
    throw Error('Check the local operator account.')
  const service = services[purpose]
  const read = () =>
    execFileSync('/usr/bin/security', ['find-generic-password', '-a', org, '-s', service, '-w'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  let value
  try {
    value = read()
  } catch (error) {
    if (!create || error.status !== 44) throw Error('Keychain item unavailable.')
    const password = token()
    execFileSync('/usr/bin/security', ['-i'], {
      input:
        'add-generic-password -s ' + service + ' -l ' + service + ' -a ' + org + ' -w ' + password + '\n',
      stdio: ['pipe', 'ignore', 'ignore'],
    })
    value = read()
    if (password !== value) throw Error('Check the new Keychain entry.')
  }
  if (!/^[\w-]{43}$/.test(value)) throw Error('Invalid Keychain item.')
  return value
}
export async function localSettings({ org, project, host }, initialize = false) {
  if (!/^[a-z]{20}$/.test(org) || !/^[a-z]{20}$/.test(project))
    throw Error('Check the local operator project.')
  const ca = (await readFile(join(operationsFolder, 'supabase-root.crt'), 'utf8'))
    .trim()
    .replaceAll('\n', '\\n')
  const origin = site.origin
  const path = join(operationsFolder, project + '.tmm-keys')
  const exists = await lstat(path).then(
    () => true,
    (error) => {
      if (error.code !== 'ENOENT') throw error
      return false
    },
  )
  const { keys } = await operatorKeys({
    project,
    origin,
    passphrase: operatorCredential(org, 'keys'),
    create: initialize && !exists,
  })
  return {
    TMM_ORIGIN: origin,
    TMM_ADMIN_ORIGIN: origin,
    TMM_DATABASE_CA: ca,
    TMM_DATABASE_URL: projectDatabase(host, project, keys.webPassword, 'tmm_web'),
    TMM_OWNER_URL: projectDatabase(host, project, operatorCredential(org, 'owner')),
    TMM_SECRET: keys.TMM_SECRET,
    TMM_BACKUP_KEY: keys.TMM_BACKUP_KEY,
    CRON_SECRET: keys.CRON_SECRET,
    TMM_MAIL_LIMIT: String(dailyMailLimit),
  }
}
