import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { lstatSync, mkdirSync, readFileSync, chmodSync } from 'node:fs'
import { operationsFolder } from './keys.mjs'

export function prepareMailWindow() {
  if (process.platform !== 'darwin') throw Error('Requires macOS.')
  const source = fileURLToPath(new URL('./MailWindow.swift', import.meta.url))
  const version = createHash('sha256').update(readFileSync(source)).digest('hex').slice(0, 20)
  const folder = join(operationsFolder, 'Tools')
  mkdirSync(folder, { mode: 0o700, recursive: true })
  const check = (path, file = false) => {
    const info = lstatSync(path, { throwIfNoEntry: false })
    if (!info && file) return false
    if (
      !info ||
      info.uid !== process.getuid() ||
      (info.mode & 0o077) !== 0 ||
      (file ? !info.isFile() : !info.isDirectory())
    )
      throw Error('Check the local operator tool.')
    return true
  }
  check(operationsFolder)
  check(folder)
  const exe = join(folder, 'TMM-Mail-' + version)
  if (!check(exe, true)) {
    execFileSync('/usr/bin/swiftc', [source, '-o', exe], { stdio: 'ignore', timeout: 120000 })
    chmodSync(exe, 0o700)
    check(exe, true)
  }
  return function dialog(action) {
    if (!['login', 'code', 'done', 'failure'].includes(action)) throw Error('Invalid window.')
    try {
      const data = execFileSync(exe, [action], {
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 4096,
        encoding: 'utf8',
      })
      return JSON.parse(data)
    } catch (error) {
      if (error.status === 3) throw Object.assign(Error('Cancelled'), { code: 'CANCELLED' })
      throw Error('Cannot open input window.')
    }
  }
}
