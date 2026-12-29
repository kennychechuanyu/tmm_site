import { lstat, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import EmbeddedPostgres from 'embedded-postgres'
import { database, token, verifyRuntime } from '../../members/core.mjs'
import { grants, migrate } from './migrate.mjs'
import { seed } from './seed.mjs'

const host = '127.0.0.1'
async function portNumber() {
  const server = createServer()
  await new Promise((ok, fail) => server.once('error', fail).listen(0, host, ok))
  const { port } = server.address()
  await new Promise((ok) => server.close(ok))
  return port
}

async function stat(path) {
  try {
    return await lstat(path)
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
  }
}

function localKeys() {
  return { password: token(), webPassword: token(), secret: token(), backupKey: token() }
}

export async function pilotKeys(home) {
  await mkdir(home, { recursive: true, mode: 0o700 })
  const folder = await lstat(home)
  if (!folder.isDirectory() || folder.uid !== process.getuid() || (folder.mode & 0o077) !== 0)
    throw Error('Use a private pilot directory owned by your account.')
  const file = join(home, 'local-keys.json')
  if (!(await stat(file))) {
    if (await stat(join(home, 'database')))
      throw Error('Missing local keys. Restore the original key file before continuing.')
    await writeFile(file, JSON.stringify(localKeys()), { mode: 0o600, flag: 'wx' })
  }
  const info = await lstat(file)
  if (!info.isFile() || info.uid !== process.getuid() || (info.mode & 0o077) !== 0)
    throw Error('Invalid local key file permissions.')
  const keys = JSON.parse(await readFile(file, 'utf8'))
  for (const name of ['password', 'webPassword', 'secret', 'backupKey']) {
    if (!/^[\w-]{43}$/.test(keys[name])) throw Error('Missing or invalid local key.')
  }
  return keys
}

export async function sandbox({
  webPort,
  debug = false,
  home,
  tlsFiles,
  uninitialized = false,
  empty = false,
  keys,
} = {}) {
  process.umask(0o077)
  const persistent = Boolean(home)
  const { password, webPassword, secret, backupKey } = persistent
    ? await pilotKeys(home)
    : { ...localKeys(), ...keys }
  const dir = persistent ? join(home, 'database') : await mkdtemp(join(tmpdir(), 'tmm-'))
  const existing = persistent && (await stat(dir))
  if (existing) {
    if (!existing.isDirectory() || existing.uid !== process.getuid() || (existing.mode & 0o077) !== 0)
      throw Error('Unsafe database directory.')
    if (await stat(join(dir, 'postmaster.pid')))
      throw Error(
        'Pilot already running or shutdown incomplete. Check the existing database before restarting.',
      )
    if ((await readFile(join(dir, 'PG_VERSION'), 'utf8')).trim() !== '18')
      throw Error('Check the database version before restarting.')
  }
  const port = await portNumber()
  const postgres = new EmbeddedPostgres({
    databaseDir: dir,
    persistent,
    password,
    port,
    authMethod: 'scram-sha-256',
    autoRehydrateSymlinks: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: [
      '-h',
      host,
      '-c',
      'unix_socket_directories=',
      ...(tlsFiles
        ? ['-c', 'ssl=on', '-c', 'ssl_cert_file=' + tlsFiles.cert, '-c', 'ssl_key_file=' + tlsFiles.key]
        : []),
    ],
    onLog: () => {},
    onError: () => console.error('Local database error.'),
  })
  const pool = database({ host, port, password, database: 'postgres', user: 'postgres' })
  const runtime = database({ host, port, password: webPassword, user: 'tmm_web', database: 'postgres' })
  let started = false
  const stop = async () => {
    await Promise.all([runtime.end(), pool.end()])
    if (started) await postgres.stop()
    if (!persistent) await rm(dir, { recursive: true, force: true })
  }
  try {
    if (!existing) await postgres.initialise()
    await postgres.start()
    started = true
    if (uninitialized) return { port, stop }
    const inbox = []
    const config = {
      dir,
      pool,
      runtime,
      secret,
      backupKey,
      local: true,
      debug,
      inbox,
      stop,
      origin: 'http://' + host + ':' + (webPort || (await portNumber())),
      mail: async (to, subject, text, optional, attachments, html) => {
        inbox.push({ to, subject, text, ...(html ? { html } : {}), ...(attachments?.length ? { attachments } : {}) })
      },
    }
    await migrate(config)
    if (!empty && !existing) await seed(pool)
    if (!existing) {
      const {
        rows: [row],
      } = await pool.query("SELECT format('CREATE ROLE tmm_web LOGIN PASSWORD %L',$1::text) AS ddl", [
        webPassword,
      ])
      await pool.query(row.ddl)
    }
    await grants(pool)
    await verifyRuntime(runtime)
    return config
  } catch (error) {
    await stop()
    throw error
  }
}
