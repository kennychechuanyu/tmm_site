import { randomInt, timingSafeEqual } from 'node:crypto'
import { join } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { address, digest } from '../../members/core.mjs'
import { operationsFolder } from './keys.mjs'

// A reopened terminal can finish a test without sending a second message.
// The receipt contains neither an SMTP credential nor a readable address or verification code.
export async function confirmDelivery({
  settings,
  project,
  to,
  ask,
  send,
  folder = operationsFolder,
  now = Date.now,
}) {
  const recipient = address.parse(to)
  if (!/^[a-z]{20}$/.test(project) || !settings.TMM_SECRET) throw Error('Missing installation.')
  const path = join(folder, project + '.delivery.json')
  const fingerprint = (purpose, value) =>
    digest(settings.TMM_SECRET, 'mail-' + purpose, JSON.stringify(value))
  const target = fingerprint('target', [
    project,
    settings.TMM_ORIGIN,
    settings.TMM_SMTP_HOST,
    settings.TMM_SMTP_PORT || '587',
    settings.TMM_SMTP_USER,
    settings.TMM_SMTP_PASSWORD,
    settings.TMM_FROM,
    recipient,
  ])
  const receipt = (stamp) => fingerprint('receipt', [target, stamp])
  let proof
  try {
    proof = JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    const code = String(randomInt(10000000, 100000000))
    const expires = now() + 600000
    proof = { target, expires, challenge: fingerprint('code', [target, expires, code]) }
    await writeFile(path, JSON.stringify(proof), { flag: 'wx', mode: 0o600 })
    await send(
      recipient,
      'TMM mail delivery check',
      'Your TMM setup code is ' +
        code +
        '. Enter it only in your local TMM setup window within 10 minutes. No membership has been created.',
    )
  }
  if (proof.target !== target) throw Error('Check the existing delivery receipt.')
  if (proof.verifiedAt && proof.receipt === receipt(proof.verifiedAt)) return proof.verifiedAt
  if (
    !/^[0-9a-f]{64}$/.test(proof.challenge) ||
    !Number.isSafeInteger(proof.expires) ||
    now() >= proof.expires
  )
    throw Error('Review the previous delivery attempt before sending again.')
  for (let tries = 0; tries < 3 && now() < proof.expires; tries++) {
    const code = (await ask('3 / 3　請輸入寄至 ' + recipient + ' 的八位驗收碼，僅在此視窗輸入', true)).trim()
    const result = fingerprint('code', [target, proof.expires, code])
    if (now() >= proof.expires) break
    if (timingSafeEqual(Buffer.from(proof.challenge, 'hex'), Buffer.from(result, 'hex'))) {
      const verifiedAt = new Date(now()).toISOString()
      await writeFile(path, JSON.stringify({ target, verifiedAt, receipt: receipt(verifiedAt) }), {
        mode: 0o600,
      })
      return verifiedAt
    }
  }
  throw Error('Delivery check incomplete.')
}
