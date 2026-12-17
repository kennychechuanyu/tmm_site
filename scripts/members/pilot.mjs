import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { mkdir, lstat, readdir, writeFile, unlink } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { serve } from './http.mjs'
import { sandbox, pilotKeys } from './sandbox.mjs'
import { sample, sampleAddress } from './sample.mjs'
import { saveBackup, restoreBackup } from './backup.mjs'
import { queries, transaction, token } from '../../members/core.mjs'
import { makeInvite } from '../../members/people.mjs'
import { deliverPending } from '../../members/mail.mjs'

const primary = join(
  homedir(),
  process.platform === 'darwin' ? 'Library/Application Support' : '.local/share',
  'TMM',
  'Pilot',
)
const recovered = join(dirname(primary), 'Recovered')
const isSnapshot = /^pilot-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z\.tmm-backup$/

export async function pilotBackup(config, home) {
  const folder = join(home, 'snapshots')
  await mkdir(folder, { recursive: true, mode: 0o700 })
  const meta = await lstat(folder)
  if (!meta.isDirectory() || meta.uid !== process.getuid() || (meta.mode & 0o077) !== 0)
    throw Error('Use a private folder for snapshots.')
  const file = 'pilot-' + new Date().toISOString().replace(/[:.]/g, '-') + '.tmm-backup'
  const path = join(folder, file)
  await saveBackup(config, path)
  // Limit rotation to snapshots created by this pilot, leaving manual copies alone.
  const entries = (await readdir(folder)).filter((f) => isSnapshot.test(f)).sort()
  for (const previous of entries.slice(0, -7)) await unlink(join(folder, previous))
  return path
}

export async function checkRestore(config, path) {
  const empty = await sandbox({ empty: true, keys: { secret: config.secret, backupKey: config.backupKey } })
  try {
    await restoreBackup({ ...empty, origin: config.origin }, path)
    const result = await queries(empty.pool).one(`SELECT
      (SELECT count(*)::int FROM person) AS people,
      (SELECT count(*)::int FROM recognition) AS records,
      (SELECT count(*)::int FROM staff) AS staff,
      (SELECT count(*)::int FROM session) AS sessions,
      (SELECT count(*)::int FROM recognition WHERE visible OR link_digest IS NOT NULL) AS exposed`)
    if (result.sessions || result.exposed || result.staff) throw Error('Restored data should be private.')
    return result
  } finally {
    await empty.stop()
  }
}

const reviewerAddress = 'reviewer@example.test'
async function inviteReviewer(config) {
  if (!config.local) throw Error('Local pilot only.')
  const send = await transaction(config.pool, async (db) => {
    const row = await db.one(
      "SELECT id,status,account FROM person WHERE legacy_key='pilot-reviewer' FOR UPDATE",
    )
    if (!row || row.account) return
    if (row.status === 'guest') {
      await db.one("UPDATE person SET status='member' WHERE id=$1", row.id)
      await db.one('INSERT INTO membership(person) VALUES ($1)', row.id)
    }
    return makeInvite({ ...config, ...db }, row.id, reviewerAddress)
  })
  console.log('用另一個瀏覽器或無痕視窗以', reviewerAddress, '登入。')
  if (send) await send()
  else console.log(config.origin + '/my-tmm/')
}

async function changeLocalRole(config, reviewer, grant) {
  if (!config.local) throw Error('Local pilot only.')
  await transaction(config.pool, async ({ one }) => {
    const row = await one(
      `SELECT p.id,p.account,u.email,u."emailVerified" AS verified,u."twoFactorEnabled" AS enrolled FROM person p
      JOIN "user" u ON p.account=u.id WHERE p.legacy_key=$1 AND p.status='member' FOR UPDATE OF p,u`,
      reviewer ? 'pilot-reviewer' : 'kenny-yu',
    )
    if (!row) throw Error('Complete the local invitation.')
    if (grant) {
      if (!row.verified || !row.enrolled || row.email !== (reviewer ? reviewerAddress : sampleAddress))
        throw Error('Enable an authenticator before granting access.')
      await one('INSERT INTO staff(person) VALUES ($1) ON CONFLICT DO NOTHING', row.id)
    } else {
      await one('DELETE FROM staff WHERE person=$1', row.id)
      await one('DELETE FROM organizer WHERE person=$1', row.id)
    }
    await one('DELETE FROM session WHERE "userId"=$1', row.account)
    await one(
      'INSERT INTO audit(action,target) VALUES($1,$2)',
      grant ? 'pilot.staff' : 'pilot.remove',
      row.id,
    )
  })
  console.log(grant ? '管理權已啟用，請重新登入。' : '已撤除協調及活動管理權，請重新登入。')
}

// Restore offline, in a newly created sibling directory. Never modify or replace the source cluster.
export async function recoverCopy(source, target, file, webPort) {
  await lstat(join(source, 'local-keys.json'))
  const { secret, backupKey } = await pilotKeys(source)
  await mkdir(target, { mode: 0o700 })
  await writeFile(
    join(target, 'local-keys.json'),
    JSON.stringify({
      secret,
      backupKey,
      password: token(),
      webPassword: token(),
    }),
    { flag: 'wx', mode: 0o600 },
  )
  const copy = await sandbox({ home: target, empty: true, webPort })
  let result
  try {
    result = await restoreBackup(copy, file)
  } finally {
    await copy.stop()
  }
  await writeFile(join(target, 'restored.json'), JSON.stringify(result), { flag: 'wx', mode: 0o600 })
  return result
}

async function run() {
  process.umask(0o077)
  const webPort = Number(process.env.TMM_PILOT_PORT ?? 4329)
  if (!Number.isInteger(webPort) || webPort < 0 || webPort > 65535) throw Error('Invalid local port.')
  const mode = process.argv[2]
  if (mode === '--restore-copy') {
    if (!process.argv[3] || !webPort) throw Error('Provide the backup path and original port.')
    const result = await recoverCopy(primary, recovered, process.argv[3], webPort)
    console.log('已將備份還原至獨立的 Recovered 資料夾。備份時間', result.created)
    console.log('先關閉原本試用版，再以 npm run members:pilot -- --recovered 開啟還原副本。')
    return
  }
  if (mode && !['--open', '--recovered'].includes(mode)) throw Error('Unknown pilot option.')
  const root = mode === '--recovered' ? recovered : primary
  if (root === recovered) {
    await lstat(join(root, 'restored.json'))
    await lstat(join(root, 'database', 'PG_VERSION'))
  }
  const config = await serve({ home: root, webPort, dist: '.members-dist' })
  const invitation =
    root === recovered
      ? null
      : await sample(config).catch(async (error) => {
          await config.stop()
          throw error
        })
  const privateURL = config.origin + '/my-tmm/'
  console.log('\nTMM 會員試用版 · 僅限本機')
  console.log('資料保留在', root)
  if (root === recovered) console.log('正在使用還原副本。原始資料庫不會受影響。')
  console.log('只用測試資料及測試密碼。所有郵件都留在這個視窗。')
  console.log(
    invitation ? '開啟下方邀請，用 ' + sampleAddress + ' 建立帳號或登入。' : '用先前的測試帳號登入。',
  )
  console.log(invitation || privateURL)
  console.log('輸入 backup 建立備份，check 測試還原，staff 為已開啟雙重驗證的 Kenny 測試帳號授予管理權。')
  console.log(
    '輸入 reviewer 邀請第二個測試者，設定驗證器後用 staff reviewer 授權。remove 或 remove reviewer 可撤權。',
  )
  console.log('輸入 stop 結束。重新啟動後資料仍然保留。\n')
  if (process.platform === 'darwin' && process.argv.includes('--open')) {
    execFile('/usr/bin/open', [invitation || privateURL], (error) => {
      if (error) console.error('請複製上方連結到瀏覽器。')
    })
  }
  config.inbox.splice(0)
  const mail = setInterval(() => {
    for (const { to, subject, text } of config.inbox.splice(0))
      console.log('\n本機信箱', to, '·', subject, '\n', text, '\n')
  }, 400)
  const cli = createInterface({ input: process.stdin, output: process.stdout })
  let job = Promise.resolve()
  const enqueue = (fn) => {
    job = job
      .then(fn)
      .catch(() =>
        console.error('未完成操作。請確認本機資料庫、備份空間與權限。管理權需要先認領檔案、設定驗證器。'),
      )
  }
  const maintenance = setInterval(
    () =>
      enqueue(async () => {
        await deliverPending(config)
      }),
    60000,
  )
  const snapshot = setInterval(
    () =>
      enqueue(async () => {
        await pilotBackup(config, root)
      }),
    3600000,
  )
  let stopping = false
  const stop = async () => {
    if (stopping) return
    stopping = true
    clearInterval(mail)
    clearInterval(maintenance)
    clearInterval(snapshot)
    cli.close()
    process.stdin.unref?.()
    await job
    try {
      console.log('備份已儲存', await pilotBackup(config, root))
    } finally {
      await config.stop()
    }
  }
  const close = () =>
    stop().catch(() => {
      console.error('關閉時無法備份。請保留原始資料庫。')
      process.exitCode = 1
    })
  cli.on('line', (line) => {
    if (stopping) return
    const command = line.trim()
    if (command === 'stop') return close()
    enqueue(async () => {
      if (command === 'backup') console.log('備份已儲存', await pilotBackup(config, root))
      else if (command === 'check')
        console.log(
          '已從加密備份還原至隔離資料庫',
          await checkRestore(config, await pilotBackup(config, root)),
        )
      else if (command === 'reviewer') await inviteReviewer(config)
      else if (['staff', 'staff reviewer', 'remove', 'remove reviewer'].includes(command)) {
        await changeLocalRole(config, command.endsWith(' reviewer'), command.startsWith('staff'))
      } else
        console.log(
          '可用指令有 backup、check、reviewer、staff、staff reviewer、remove、remove reviewer、stop。',
        )
    })
  })
  cli.on('SIGINT', close)
  cli.once('close', close)
}
if (process.argv[1] === fileURLToPath(import.meta.url))
  run().catch(() => {
    console.error(
      process.argv[2]?.startsWith('--re')
        ? '無法還原或開啟副本。請確認備份、金鑰、資料庫版本及 Recovered 資料夾狀態。現有副本不會被覆寫。'
        : '無法啟動試用版。請先確認沒有其他試用視窗正在使用此資料庫，並檢查資料夾權限。',
    )
    process.exitCode = 1
  })
