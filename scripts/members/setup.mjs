import { dailyMailLimit } from '../../members/mail-budget.mjs'
import { prepareMailWindow } from './mail-window.mjs'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { localSettings } from './macos.mjs'
import { confirmDelivery } from './delivery.mjs'
import { join } from 'node:path'
import { lstat, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { configuration, databaseConfiguration } from '../../members/config.mjs'
import { address } from '../../members/core.mjs'
import { operatorKeys, operationsFolder } from './keys.mjs'
import { site, stageEnvironment, inspectHosting } from './hosting.mjs'
import { projectDatabase, provision, preflight } from './provision.mjs'
import { saveBackup } from './backup.mjs'
import { checkRestore } from './pilot.mjs'

let step = '準備環境'
let windowPrompt

function prompt() {
  if (process.argv.includes('--window') && process.argv.includes('--mail')) {
    step = '開啟 TMM 輸入視窗'
    windowPrompt = prepareMailWindow()
    return {
      ask: async (label) => {
        if (!label.includes('八位驗收碼')) throw Error('Unexpected input.')
        return windowPrompt('code')[0]
      },
      close() {},
    }
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('Use an interactive terminal.')
  let muted = true
  const output = new Writable({
    write(data, encoding, done) {
      if (!muted) process.stdout.write(data, encoding)
      done()
    },
  })
  const terminal = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 })
  terminal.on('SIGINT', () => {
    terminal.close()
    process.exitCode = 130
  })
  const ask = async (label, hidden = false) => {
    if (hidden) process.stdout.write(label + '  ')
    muted = hidden
    try {
      const answer = await terminal.question(hidden ? '' : label + '  ')
      return hidden ? answer : answer.trim()
    } finally {
      muted = true
      if (hidden) process.stdout.write('\n')
    }
  }
  return { ask, close: () => terminal.close() }
}

async function setup() {
  process.umask(0o077)
  const { ask, close } = prompt()
  try {
    console.log('\nTMM 會員服務 · 正式環境準備')
    console.log('目標', site.origin, site.scope + '/' + site.project)
    console.log('不會發佈網站、啟用公開註冊或轉移擁有權。機密欄位的輸入不會顯示。')
    const backupOnly = process.argv.includes('--backup')
    const mailOnly = process.argv.includes('--mail')
    const installed = mailOnly || process.argv.includes('--installed')
    if (mailOnly && backupOnly) throw Error('Choose a single operation.')
    let settings, project
    if (installed) {
      step = '核對這台 Mac 上的 TMM 設定'
      const target = JSON.parse(await readFile(join(operationsFolder, 'installation.json'), 'utf8'))
      project = target.project
      if (!backupOnly && !mailOnly) throw Error('Choose mail or backup.')
      settings = await localSettings(target)
    } else {
      step = '選擇 Supabase 專案'
      project = await ask('Supabase 的 TMM Project Reference（20 個字母）')
      if (!/^[a-z]{20}$/.test(project)) throw Error('Project reference.')
      const host = await ask(
        '在 Connect 選 Session pooler，輸入 Host（例如 aws-0-eu-west-1.pooler.supabase.com）',
      )
      projectDatabase(host, project, 'validate')
      const cert = await ask('如需指定資料庫 CA，輸入 PEM 憑證路徑。使用系統憑證請直接按 Enter')
      const ca = cert ? (await readFile(cert, 'utf8')).trim().replaceAll('\n', '\\n') : undefined
      if (cert && (!ca.startsWith('-----BEGIN CERTIFICATE-----') || ca.includes('PRIVATE KEY')))
        throw Error('CA certificate.')
      step = '解鎖交接金鑰'
      const path = join(operationsFolder, project + '.tmm-keys')
      const exists = await lstat(path).then(
        () => true,
        (error) => {
          if (error.code !== 'ENOENT') throw error
          return false
        },
      )
      if (!exists) console.log('首次安裝請將復原密語保存在 TMM 的密碼管理器。交接時密語和加密檔需分開保存。')
      const passphrase = await ask(exists ? '輸入原本的復原密語' : '建立至少 16 個字元的復原密語', true)
      if (!exists && passphrase !== (await ask('再次輸入復原密語', true))) throw Error('Passphrase mismatch.')
      const { keys } = await operatorKeys({ project, origin: site.origin, passphrase, create: !exists })
      console.log('加密金鑰檔', path)
      const admin = await ask('這個 TMM 專案的資料庫密碼（不會存檔）', true)
      settings = {
        TMM_ORIGIN: site.origin,
        TMM_ADMIN_ORIGIN: site.origin,
        TMM_DATABASE_CA: ca,
        TMM_DATABASE_URL: projectDatabase(host, project, keys.webPassword, 'tmm_web'),
        TMM_OWNER_URL: projectDatabase(host, project, admin),
        TMM_SECRET: keys.TMM_SECRET,
        TMM_BACKUP_KEY: keys.TMM_BACKUP_KEY,
        CRON_SECRET: keys.CRON_SECRET,
        TMM_MAIL_LIMIT: String(dailyMailLimit),
      }
      if (!backupOnly) {
        console.log('將在 Supabase 專案', project, '建立或檢查 TMM 的私有資料表、網站帳號和公開名錄。')
        if ((await ask('請輸入專案代碼最後 6 個字母確認目標，按 Enter 則取消')) !== project.slice(-6)) return
        step = '連線及建立 TMM 資料庫'
        const ready = await provision(settings)
        console.log(
          '已確認資料庫權限。名錄人數',
          ready.people,
          '待審職務',
          ready.drafts,
          '帳號數',
          ready.accounts,
        )
      }
    }
    if (!mailOnly) {
      step = '建立及驗證加密備份'
      const owner = databaseConfiguration({ ...settings, TMM_DATABASE_URL: settings.TMM_OWNER_URL })
      const backup = join(
        operationsFolder,
        project + '-' + new Date().toISOString().replace(/[:.]/g, '-') + '.tmm-backup',
      )
      try {
        const config = { ...owner, backupKey: settings.TMM_BACKUP_KEY }
        await saveBackup(config, backup)
        const checked = await checkRestore(config, backup)
        console.log('還原演練通過。備份', backup, '紀錄數', checked.records)
      } finally {
        await owner.pool.end()
      }
      if (backupOnly) return
    }
    if (mailOnly) {
      const from = address.parse(process.env.TMM_SENDER)
      settings.TMM_FROM = from
      settings.TMM_SMTP_HOST = 'smtp-relay.brevo.com'
      step = '連接 Brevo'
      if (windowPrompt) {
        console.log('請在「TMM · 設定 Brevo 寄信」視窗操作。每一欄都有貼上按鈕。')
        const [login, key] = windowPrompt('login')
        settings.TMM_SMTP_USER = address.parse(login)
        if (!/^\S{16,512}$/.test(key) || /^xkeysib-/i.test(key) || key.includes('@'))
          throw Error('Invalid SMTP key.')
        settings.TMM_SMTP_PASSWORD = key
      } else {
        console.log('請先在 Brevo 刪除任何曾外洩的舊金鑰，使用新的 Standard 金鑰。')
        console.log('點一下黑色視窗，用 ⌘ + V 貼上。輸入內容會隱藏，按 Enter 後會顯示結果。')
        console.log('請先在 Brevo 確認寄件者已驗證', from)
        console.log('開啟 https://app.brevo.com/settings/keys/smtp')
        console.log('請複製 Login，再用 Generate a new SMTP key 建立一組 TMM 專用金鑰。')
        console.log('請勿輸入信箱密碼、Brevo 帳號密碼或 API key。貼上後按 Enter。')
        while (!settings.TMM_SMTP_USER) {
          const login = (await ask('1 / 3　貼上 SMTP Login，按 Enter', true)).trim()
          const result = address.safeParse(login)
          if (result.success) settings.TMM_SMTP_USER = result.data
          else
            console.log(
              login
                ? '格式不符合，請複製 Login 欄位的完整電子郵件地址。'
                : '沒有收到內容，請切換到終端機再貼一次。',
            )
        }
        console.log('✓ 已收到 Login。')
        while (!settings.TMM_SMTP_PASSWORD) {
          const key = (await ask('2 / 3　貼上全新的 Standard SMTP key，按 Enter', true)).trim()
          if (/^\S{16,512}$/.test(key) && !/^xkeysib-/i.test(key) && !key.includes('@'))
            settings.TMM_SMTP_PASSWORD = key
          else console.log(key ? '請使用完整的 Standard SMTP 金鑰。' : '沒有收到內容，請再次貼上並按 Enter。')
        }
      }
      step = '核對原有的 Vercel 專案'
      await inspectHosting()
      console.log('✓ 已收到金鑰，正在確認 SMTP 連線。')
      console.log('收信時請檢查寄件者及信尾。若包含不宜公開的地址，請用 Ctrl+C 取消。')
    } else {
      step = '輸入寄信服務資料'
      console.log('使用 Brevo 時，請在已驗證寄件者的帳號開啟 SMTP & API。請使用 SMTP 金鑰。')
      const relay = await ask('SMTP 主機（Enter 使用 smtp-relay.brevo.com，輸入 later 可先保留資料庫）')
      if (relay === 'later') return
      settings.TMM_SMTP_HOST = relay || 'smtp-relay.brevo.com'
      if (!/^[a-z0-9.-]+$/i.test(settings.TMM_SMTP_HOST)) throw Error('Invalid relay.')
      settings.TMM_SMTP_USER = await ask('SMTP 登入名稱', true)
      settings.TMM_SMTP_PASSWORD = await ask('SMTP 金鑰', true)
      settings.TMM_FROM = address.parse(await ask('輸入在寄信服務已驗證的寄件者信箱'))
    }
    step = '驗證 SMTP 加密連線及資料庫角色'
    await preflight(settings)
    console.log('寄信服務已通過連線檢查。')
    const to = process.env.TMM_TEST_RECIPIENT
    if (!to) {
      console.log('沒有指定驗收信箱，未寄出任何郵件。')
      return
    }
    const recipient = address.parse(to)
    step = '寄送及確認驗收信'
    await confirmDelivery({
      settings,
      project,
      to: recipient,
      ask,
      send: async (...message) => {
        const live = configuration(settings)
        try {
          await live.mail(...message)
        } finally {
          await live.pool.end()
        }
      },
    })
    step = '核對 Vercel 的原始 TMM 專案'
    await inspectHosting()
    step = '存入僅適用於正式環境的 Vercel 設定'
    const n = await stageEnvironment(settings, project)
    console.log('已驗證郵件並設定', n, '個正式環境變數。未公開、未改變網域。')
    if (windowPrompt) windowPrompt('done')
  } finally {
    close()
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  setup().catch((error) => {
    if (error.code === 'CANCELLED') {
      console.log('已取消，網站仍未公開註冊。')
      return
    }
    const allowed = [
      'ENOTFOUND',
      'ECONNREFUSED',
      'ETIMEDOUT',
      'EAUTH',
      'EACCES',
      '28P01',
      '42501',
      'ENOENT',
      'EEXIST',
      'SELF_SIGNED_CERT_IN_CHAIN',
    ]
    console.error('未完成步驟', step, allowed.includes(error.code) ? error.code : '')
    console.error('請確認該步驟所需的專案、權限或憑證。保留原始金鑰檔和密語。沒有發佈網站。')
    if (windowPrompt) {
      try {
        windowPrompt('failure')
      } catch {}
    }
    process.exitCode = 1
  })
