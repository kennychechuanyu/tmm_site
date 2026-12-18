import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { access, readFile, writeFile } from 'node:fs/promises'
import { operationsFolder } from './keys.mjs'
import { digest } from '../../members/core.mjs'
import { installationOrigin } from '../../members/domains.mjs'
import { webEnvironment } from './provision.mjs'

export const site = {
  scope: 'tmms-projects-74cc4cfa',
  project: 'tmm-site',
  origin: installationOrigin,
}
const credentials = join(operationsFolder, '..', 'Vercel')
const cli = async (args, value) => {
  const invocation = []
  if (process.env.TMM_VERCEL_CONFIG) invocation.push('--global-config', process.env.TMM_VERCEL_CONFIG)
  else if (
    await access(join(credentials, 'auth.json')).then(
      () => true,
      () => false,
    )
  )
    invocation.push('--global-config', credentials)
  return new Promise((ok, fail) => {
    const task = spawn('vercel', [...invocation, ...args, '--scope', site.scope, '--non-interactive'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, HOME: process.env.HOME, VERCEL_TELEMETRY_DISABLED: '1' },
    })
    let stdout = ''
    task.stdout.setEncoding('utf8').on('data', (data) => {
      stdout += data
    })
    task.stderr.resume()
    task.stdin.on('error', () => {})
    task.on('error', fail)
    task.on('close', (code) => {
      if (code !== 0) return fail(Error('The Vercel operation did not complete.'))
      if (value !== undefined) return ok()
      try {
        ok(JSON.parse(stdout))
      } catch {
        fail(Error('Unexpected hosting response.'))
      }
    })
    task.stdin.end(value)
  })
}

export async function inspectHosting(call = cli) {
  const project = await call(['project', 'inspect', site.project, '--json'])
  if (project.name !== site.project || !project.id) throw Error('Check the Vercel project.')
  const current = await call(['inspect', site.origin, '--json'])
  if (current.name !== site.project || (current.projectId && current.projectId !== project.id))
    throw Error('Check the active deployment.')
  return { id: project.id, host: site.origin, project: site.project }
}

export async function stageEnvironment(settings, projectRef, call = cli, folder = operationsFolder) {
  const hosting = await inspectHosting(call)
  if (settings.TMM_ORIGIN !== hosting.host || !/^[a-z]{20}$/.test(projectRef))
    throw Error('Deployment target mismatch.')
  const env = webEnvironment(settings)
  const remote = await call(['env', 'list', '--project', hosting.id, '--environment', 'production', '--json'])
  const entries = Array.isArray(remote) ? remote : remote.envs
  if (!Array.isArray(entries) || entries.some((e) => !e.key)) throw Error('Unknown deployment environment.')
  const names = new Set(entries.map((e) => e.key))
  if (names.has('TMM_ENABLED') || names.has('PUBLIC_TMM_MEMBERS'))
    throw Error('Review existing activation settings first.')
  const log = join(folder, projectRef + '.staging.json')
  let added = {}
  try {
    added = JSON.parse(await readFile(log, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const fingerprint = (k, v) => digest(settings.TMM_SECRET, 'deployment', hosting.id + '\0' + k + '\0' + v)
  for (const [k, v] of Object.entries(env)) {
    if (names.has(k) && added[k] !== fingerprint(k, v)) throw Error('Existing configuration requires review.')
  }
  for (const [k, v] of Object.entries(env)) {
    if (names.has(k)) continue
    await call(
      ['env', 'add', k, '--project', hosting.id, '--environment', 'production', '--sensitive', '--yes'],
      v,
    )
    added[k] = fingerprint(k, v)
    await writeFile(log, JSON.stringify(added), { mode: 0o600 })
  }
  return Object.keys(env).length
}
