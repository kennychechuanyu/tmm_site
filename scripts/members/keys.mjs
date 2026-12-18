import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'
import { promisify } from 'node:util'
import { lstat, mkdir, open, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { token } from '../../members/core.mjs'
import { installationId } from '../../members/domains.mjs'

const derive = promisify(scrypt)
const header = Buffer.from('TMM operator keys v1\n')
const params = { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 }
export const operationsFolder = join(
  homedir(),
  process.platform === 'darwin' ? 'Library/Application Support' : '.local/share',
  'TMM',
  'Operations',
)
const secrets = ['webPassword', 'TMM_SECRET', 'TMM_BACKUP_KEY', 'CRON_SECRET']

export async function operatorKeys({
  project,
  origin,
  passphrase,
  create = false,
  folder = operationsFolder,
}) {
  if (
    !/^[a-z]{20}$/.test(project) ||
    passphrase.length < 16 ||
    !origin.startsWith('https://') ||
    new URL(origin).origin !== origin
  )
    throw Error('Check the project, origin and recovery passphrase.')
  if (create) await mkdir(folder, { recursive: true, mode: 0o700 })
  const dir = await lstat(folder)
  if (!dir.isDirectory() || dir.uid !== process.getuid() || (dir.mode & 0o077) !== 0)
    throw Error('Use a private operations directory.')
  const path = join(folder, project + '.tmm-keys')
  const context = Buffer.concat([header, Buffer.from(project + '\0' + installationId(origin))])
  if (create) {
    const keys = Object.fromEntries(secrets.map((name) => [name, token()]))
    const salt = randomBytes(16),
      nonce = randomBytes(12)
    const key = await derive(passphrase, salt, 32, params)
    const cipher = createCipheriv('aes-256-gcm', key, nonce)
    cipher.setAAD(context)
    const data = Buffer.concat([cipher.update(JSON.stringify(keys), 'utf8'), cipher.final()])
    key.fill(0)
    const file = await open(path, 'wx', 0o600)
    try {
      await file.writeFile(Buffer.concat([header, salt, nonce, cipher.getAuthTag(), data]))
      await file.sync()
    } finally {
      await file.close()
    }
  }
  const info = await lstat(path)
  if (!info.isFile() || info.uid !== process.getuid() || (info.mode & 0o077) !== 0 || info.size > 4096)
    throw Error('Check key file permissions.')
  const file = await readFile(path)
  if (!file.subarray(0, header.length).equals(header)) throw Error('Unrecognized key file.')
  const bytes = file.subarray(header.length)
  const key = await derive(passphrase, bytes.subarray(0, 16), 32, params)
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(16, 28))
  key.fill(0)
  decipher.setAAD(context)
  decipher.setAuthTag(bytes.subarray(28, 44))
  const keys = JSON.parse(
    Buffer.concat([decipher.update(bytes.subarray(44)), decipher.final()]).toString('utf8'),
  )
  if (!secrets.every((name) => /^[\w-]{43}$/.test(keys[name])) || new Set(Object.values(keys)).size !== 4)
    throw Error('Invalid keys.')
  return { keys, path }
}
