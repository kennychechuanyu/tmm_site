import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { address, check, digest, id, transaction } from '../../members/core.mjs'
import { createClaimCode } from '../../members/people.mjs'
import { databaseConfiguration } from '../../members/config.mjs'
import { operationsFolder } from './keys.mjs'
import { localSettings } from './macos.mjs'
import { site } from './hosting.mjs'

// A local handoff for the first coordinator only. Never expose this command in the web application.
// The operator supplies a separately checked roster UUID and the coordinator's original email.
export async function firstCoordinator(config, binding, intent = 'status') {
  const person = id.parse(binding.person)
  const email = address.parse(binding.email)
  check(['status', 'connect', 'grant'].includes(intent))
  return transaction(config.pool, async (db) => {
    const { one } = db
    const owner = await one(
      "SELECT 1 FROM pg_namespace WHERE nspname='tmm' AND pg_get_userbyid(nspowner)=current_user",
    )
    check(owner)
    await one('SELECT pg_advisory_xact_lock(930055)')
    const previous = await one(
      "SELECT 1 FROM staff UNION ALL SELECT 1 FROM audit WHERE action IN ('staff-add','staff-remove') LIMIT 1",
    )
    if (previous) return { step: 'closed' }
    const profile = await one(
      `SELECT p.id, p.account FROM person p
      JOIN recognition r ON r.person=p.id AND r.role='lead' AND r.state <> 'revoked'
      JOIN activity a ON a.id=r.activity AND a.inaugural
      WHERE p.id=$1 AND p.legacy_key=$2 AND p.status='member' FOR UPDATE OF p`,
      person,
      binding.legacy,
    )
    check(profile)
    const account = await one(
      'SELECT id,"twoFactorEnabled" AS mfa FROM "user" WHERE email=$1 AND "emailVerified" FOR UPDATE',
      email,
    )
    if (!account) return { step: 'account' }
    check(!profile.account || profile.account === account.id)
    check(!(await one('SELECT 1 FROM person WHERE account=$1 AND id<>$2', account.id, person)))
    if (!account.mfa) return { step: 'authenticator' }
    const fresh = await one(
      `SELECT 1 FROM session s JOIN strong_session a ON a.id=s.id
      WHERE s."userId"=$1 AND NOT a.recovery AND s."expiresAt">now()
      AND s."createdAt">now()-interval '15 minutes' FOR UPDATE OF s`,
      account.id,
    )
    if (!fresh) return { step: 'login' }
    const expected = profile.account ? 'grant' : 'connect'
    if (intent === 'status') return { step: expected }
    check(intent === expected)
    if (expected === 'connect') {
      const code = await createClaimCode({ ...config, ...db }, person, email)
      await one(
        "UPDATE invitation SET expires=now()+interval '10 minutes' WHERE digest=$1",
        digest(config.secret, 'invite', code),
      )
      await one("INSERT INTO audit(action,target) VALUES('bootstrap.local',$1)", person)
      return { step: 'confirm', code }
    }
    await one('INSERT INTO staff(person) VALUES ($1)', person)
    await one('DELETE FROM session WHERE "userId"=$1', account.id)
    await one("INSERT INTO audit(action,target) VALUES('staff-add',$1)", person)
    return { step: 'complete' }
  })
}

// No credentials, account names or temporary links are supplied on the command line.
function appleScript(source) {
  return execFileSync('/usr/bin/osascript', ['-'], {
    input: source,
    stdio: ['pipe', 'pipe', 'ignore'],
    encoding: 'utf8',
  }).trim()
}
const approve = (message) =>
  appleScript(
    `button returned of (display dialog "${message}" with title "My TMM" buttons {"取消", "繼續"} default button "取消")`,
  ) === '繼續'

async function run() {
  const target = JSON.parse(await readFile(join(operationsFolder, 'installation.json'), 'utf8'))
  const env = await localSettings(target)
  const config = databaseConfiguration({ ...env, TMM_DATABASE_URL: env.TMM_OWNER_URL })
  try {
    const { TMM_VERIFIED_PERSON: person, TMM_VERIFIED_EMAIL: email, TMM_LEGACY_KEY: legacy } = process.env
    const binding = { person, email, legacy }
    const action = (intent) => firstCoordinator(config, binding, intent)
    const { step } = await action('status')
    const portal = site.origin + '/my-tmm/'
    console.log('TMM 初始協調人設定。全程不會寄送邀請。')
    if (step === 'closed') {
      console.log('此工具只適用於第一位協調人，無法重複授權。')
      return
    }
    if (['account', 'authenticator', 'login'].includes(step)) {
      console.log('請先以', address.parse(email), '建立帳號、驗證信箱，在 Settings 開啟兩步驟登入。')
      console.log('使用密碼和驗證器登入後，15 分鐘內再開啟此工具。')
      execFileSync('/usr/bin/open', [portal + (step === 'authenticator' ? '#settings' : '')])
      return
    }
    console.log('請核對首場活動 Lead Organizer 的原始資料和信箱', legacy, email)
    if (step === 'connect') {
      if (
        !approve(
          '確認你本人已使用上方信箱及驗證器登入。開啟一次性連結後，請在網站確認姓名及機構，再按 Connect this record。之後再開啟一次本工具。',
        )
      )
        return
      const result = await action('connect')
      check(result.step === 'confirm' && /^[\w-]{43}$/.test(result.code))
      appleScript(`open location "${portal}#claim=${result.code}"`)
      console.log('連結已在瀏覽器開啟，有效 10 分鐘。確認連結後，請重新開啟這個工具。')
      return
    }
    if (
      step === 'grant' &&
      approve(
        '已連結個人檔案。確認授予上方帳號第一位協調人的權限？完成後將登出所有裝置，請以密碼與驗證器重新登入。',
      )
    ) {
      const result = await action('grant')
      check(result.step === 'complete')
      console.log('已完成。重新登入後可使用 Coordination。')
      execFileSync('/usr/bin/open', [portal])
    }
  } finally {
    await config.pool.end()
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  run().catch(() => {
    console.error('設定未完成。請核對原始名錄、帳號和驗證器登入狀態。請勿分享密碼或驗證碼。')
    process.exitCode = 1
  })
