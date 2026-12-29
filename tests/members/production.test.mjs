import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { TLSSocket, createSecureContext } from 'node:tls'
import { once } from 'node:events'
import { sandbox } from '../../scripts/members/sandbox.mjs'
import { token } from '../../members/core.mjs'
import { installationOrigin, networkOrigin } from '../../members/domains.mjs'
import { configuration, databaseConfiguration } from '../../members/config.mjs'
import { preflight, projectDatabase, provision, webEnvironment } from '../../scripts/members/provision.mjs'
import { password, totp } from './client.mjs'

test('Supabase project binding and Vercel secret boundaries', () => {
  const ref = 'abcdefghijklmnopqrst'
  const host = 'aws-0-eu-west-1.pooler.supabase.com'
  assert.equal(new URL(projectDatabase(host, ref, 'test#?/', 'tmm_web')).username, 'tmm_web.' + ref)
  assert.equal(new URL(projectDatabase('db.' + ref + '.supabase.co', ref, 'test')).username, 'postgres')
  assert.throws(() => projectDatabase('example.test', ref, 'ignored'))
  assert.throws(() => projectDatabase('db.' + ref + '.supabase.co.attacker.invalid', ref, 'ignored'))
  const settings = {
    TMM_ORIGIN: 'https://example.test',
    TMM_OWNER_URL: projectDatabase(host, ref, 'admin'),
    TMM_BACKUP_KEY: token(),
    TMM_SECRET: token(),
    TMM_DATABASE_URL: projectDatabase(host, ref, token(), 'tmm_web'),
  }
  const runtime = webEnvironment(settings)
  assert.ok(
    !runtime.TMM_OWNER_URL && !runtime.TMM_BACKUP_KEY && !runtime.TMM_ENABLED && !runtime.PUBLIC_TMM_MEMBERS,
  )
  assert.throws(() => webEnvironment({ ...settings, TMM_DATABASE_URL: settings.TMM_OWNER_URL }))
  assert.throws(() =>
    databaseConfiguration({
      ...settings,
      TMM_DATABASE_URL: settings.TMM_DATABASE_URL.replace(':5432/', ':6543/'),
    }),
  )
})

// An isolated mail sink for integration tests. No connection leaves the loopback interface.
async function mailSink(t, cert, key) {
  const secureContext = createSecureContext({ cert, key })
  const messages = []
  const sockets = new Set()
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => {})
    const serve = (stream, encrypted) => {
      let pending = '',
        authenticated = false,
        body = null
      const send = (s) => stream.write(s + '\r\n')
      const input = (chunk) => {
        pending += chunk.toString()
        while (pending.includes('\r\n')) {
          const end = pending.indexOf('\r\n')
          const line = pending.slice(0, end)
          pending = pending.slice(end + 2)
          if (body !== null) {
            if (line !== '.') {
              body += line + '\n'
              continue
            }
            messages.push(body)
            body = null
            send('250 saved')
          } else if (line.startsWith('EHLO '))
            send(encrypted ? '250-local\r\n250 AUTH PLAIN' : '250-local\r\n250 STARTTLS')
          else if (!encrypted && line === 'STARTTLS') {
            stream.off('data', input)
            send('220 begin')
            const tls = new TLSSocket(stream, { isServer: true, secureContext })
            tls.on('error', () => {})
            serve(tls, true)
            return
          } else if (encrypted && line.startsWith('AUTH PLAIN ')) {
            authenticated = Buffer.from(line.slice(11), 'base64').toString() === '\0local\0mail-test'
            send(authenticated ? '235 OK' : '535 authentication failed')
          } else if (line === 'QUIT') {
            send('221 bye')
            stream.end()
          } else if (!authenticated) send('530 auth required')
          else if (line === 'DATA') {
            body = ''
            send('354 send data')
          } else if (line.startsWith('MAIL FROM:') || line.startsWith('RCPT TO:')) send('250 OK')
          else send('500 unexpected command')
        }
      }
      stream.on('data', input)
    }
    socket.write('220 local mail test\r\n')
    serve(socket, false)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    for (const socket of sockets) socket.destroy()
    server.close()
  })
  return { port: server.address().port, messages }
}

test('Fresh installation, encrypted PostgreSQL, STARTTLS mail, activation and the hosted registration handler', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'tmm-secure-'))
  const tlsFiles = { cert: join(folder, 'ca.crt'), key: join(folder, 'test.key') }
  const conf = join(folder, 'openssl.cnf')
  const { writeFile } = await import('node:fs/promises')
  await writeFile(
    conf,
    '[req]\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\n[ext]\nsubjectAltName=IP:127.0.0.1,DNS:localhost\nbasicConstraints=CA:TRUE\n',
  )
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-nodes',
      '-newkey',
      'rsa:2048',
      '-keyout',
      tlsFiles.key,
      '-out',
      tlsFiles.cert,
      '-days',
      '1',
      '-subj',
      '/CN=localhost',
      '-config',
      conf,
    ],
    { stdio: 'ignore' },
  )
  const ca = await readFile(tlsFiles.cert, 'utf8')
  const admin = token()
  const pg = await sandbox({ tlsFiles, uninitialized: true, keys: { password: admin } })
  t.after(async () => {
    await pg.stop()
    await rm(folder, { recursive: true, force: true })
  })
  const smtp = await mailSink(t, ca, await readFile(tlsFiles.key, 'utf8'))
  const target = '@127.0.0.1:' + pg.port + '/postgres'
  const origin = networkOrigin
  const settings = {
    TMM_ORIGIN: origin,
    TMM_ADMIN_ORIGIN: origin,
    TMM_OWNER_URL: 'postgres://postgres:' + admin + target,
    TMM_DATABASE_URL: 'postgres://tmm_web:' + token() + target,
    TMM_DATABASE_CA: ca,
    TMM_SECRET: token(),
    TMM_SMTP_HOST: '127.0.0.1',
    TMM_SMTP_PORT: String(smtp.port),
    TMM_SMTP_CA: ca,
    TMM_SMTP_USER: 'local',
    TMM_SMTP_PASSWORD: 'mail-test',
    TMM_FROM: 'network@example.test',
  }
  await assert.rejects(provision({ ...settings, TMM_ADMIN_ORIGIN: 'https://wrong.example.test' }))
  await assert.rejects(provision({ ...settings, TMM_DATABASE_CA: undefined }))
  assert.deepEqual(await provision(settings), { imported: true, people: 89, drafts: 28, accounts: 0 })
  assert.equal(
    (await provision({ ...settings, TMM_ORIGIN: installationOrigin, TMM_ADMIN_ORIGIN: installationOrigin }))
      .imported,
    false,
  )
  assert.deepEqual(await provision(settings), { imported: false, people: 89, drafts: 28, accounts: 0 })
  await assert.rejects(provision({ ...settings, TMM_SECRET: token() }), /not managed/)
  await assert.rejects(preflight({ ...settings, TMM_SMTP_PASSWORD: 'wrong' }))
  await assert.rejects(preflight({ ...settings, TMM_SMTP_CA: undefined }))
  assert.equal((await preflight(settings)).staff, 0)
  assert.equal(smtp.messages.length, 0)
  const { default: handler } = await import('../../api/members.js')
  // This file runs in its own Node test process with synthetic credentials only.
  Object.assign(process.env, webEnvironment(settings), {
    TMM_SMTP_CA: ca,
    VERCEL_ENV: 'preview',
    TMM_ENABLED: '1',
    PUBLIC_TMM_MEMBERS: '1',
  })
  let cookie = ''
  const send = async (action, data = {}, status = 200, headers = {}) => {
    const req = {
      method: 'POST',
      headers: {
        host: new URL(origin).host,
        origin,
        'x-vercel-forwarded-for': '192.0.2.1',
        'content-type': 'application/json',
        cookie,
        ...headers,
      },
      body: { action, ...data },
    }
    const res = {
      statusCode: 200,
      setHeader(key, value) {
        if (key === 'Set-Cookie') cookie = value.map((v) => v.split(';')[0]).join('; ')
      },
      end(raw) {
        this.value = raw ? JSON.parse(raw) : null
      },
    }
    await handler(req, res)
    assert.equal(res.statusCode, status, action)
    return res.value
  }
  await send('state', {}, 404)
  process.env.VERCEL_ENV = 'production'
  assert.deepEqual(await send('state'), { local: false })
  const legacy = { origin: installationOrigin, host: new URL(installationOrigin).host }
  assert.deepEqual(await send('state', {}, 200, legacy), { local: false })
  await send('state', {}, 403, { host: legacy.host })
  await send('state', {}, 403, { origin: installationOrigin })
  await send('state', {}, 403, { host: 'tmmpsych.org.invalid', origin: 'https://tmmpsych.org.invalid' })
  await send('state', {}, 403, { 'sec-fetch-site': 'cross-site' })
  const email = 'local-provisioning@example.test'
  await send('start', { email, create: true })
  assert.equal(smtp.messages.length, 1)
  assert.match(smtp.messages[0], /^From: TMM Network <network@example\.test>$/m)
  assert.match(smtp.messages[0], /^Reply-To: network@example\.test$/m)
  const otp = smtp.messages[0].match(/Use (\d{8})/)[1]
  await send('setPassword', { email, otp, password })
  await send('login', { email, password })
  assert.equal((await send('state')).email, email)
  const rejected = await send('enroll', { password: password + '!' }, 400)
  assert.match(rejected.error, /password did not match/)
  const setup = await send('enroll', { password })
  assert.match(setup.image, /^data:image\/png;base64,/)
  await send('challenge', { code: totp(setup.key), recovery: false })
  assert.equal((await send('state')).strong, true)
  await send('join',{ name: 'Installation Test', institution: 'Example', group:'Field',interests:'Test',agree: true })
  assert.equal((await send('state')).application.status, 'pending')
  await send('logout')
  assert.equal((await send('state')).email, undefined)
  const { default: maintenance } = await import('../../api/membership-daily.js')
  const scheduled = async (secret, host = new URL(origin).host) => {
    const response = { setHeader() {}, end() {} }
    await maintenance({ method: 'GET', headers: { host, authorization: 'Bearer ' + secret } }, response)
    return response.statusCode
  }
  const runtime = configuration(settings)
  try {
    process.env.CRON_SECRET = token()
    const key = process.env.CRON_SECRET
    await runtime.pool.query(
      "INSERT INTO throttle(key,hits,expires) VALUES ('old-test',1,now()-interval '10 minutes'),('active-test',1,now()+interval '10 minutes')",
    )
    assert.equal(await scheduled(token()), 401)
    assert.equal(await scheduled(key, 'other.example.test'), 403)
    const countKeys = async () =>
      (await runtime.pool.query("SELECT count(*)::int AS n FROM throttle WHERE key LIKE '%-test'")).rows[0].n
    assert.equal(await countKeys(), 2)
    assert.equal(await scheduled(key), 204)
    assert.equal(await countKeys(), 1)
    assert.equal(await scheduled(key, legacy.host), 204)
    assert.equal(await scheduled(key), 204)
    assert.equal(smtp.messages.length, 2)
    assert.match(smtp.messages[1], /Two-step sign-in was turned on/)
    assert.equal((await runtime.pool.query('SELECT count(*)::int AS n FROM delivery')).rows[0].n, 2)
    await assert.rejects(runtime.pool.query('DELETE FROM audit'), { code: '42501' })
    await assert.rejects(runtime.pool.query('INSERT INTO mail_wakeup DEFAULT VALUES'), { code: '42501' })
    const { default: wake } = await import('../../api/membership-mail.js')
    const operator = databaseConfiguration({ ...settings, TMM_DATABASE_URL: settings.TMM_OWNER_URL })
    try {
      const file = Buffer.from('%PDF-1.7\nstartxref\n12\n%%EOF').toString('base64')
      await operator.pool.query(
        `WITH reader AS (
          INSERT INTO subscriber(email,mode,source) VALUES('reader@example.test','each','account')
          RETURNING id,revision
        ), message AS (
          INSERT INTO bulletin(id,author,subject,body,attachments,formatting)
          SELECT gen_random_uuid(),id,'Event','Programme attached',$1,
            '{"message":[{"kind":"p","runs":[{"text":"Programme attached","bold":true}]}]}'::jsonb
            FROM person LIMIT 1 RETURNING id
        )
        INSERT INTO bulletin_delivery(bulletin,subscriber,revision)
        SELECT message.id,reader.id,reader.revision FROM message,reader`,
        [JSON.stringify([{ name: 'agenda.pdf', data: file }])],
      )
      const { rows } = await operator.pool.query(
        "INSERT INTO mail_wakeup(expires) VALUES(now()+interval '1 minute') RETURNING ticket",
      )
      const trigger = async (ticket) => {
        const response = { setHeader() {}, end() {} }
        await wake({ method: 'POST', headers: { host: 'tmmpsych.org', authorization: 'Bearer ' + ticket } }, response)
        return response.statusCode
      }
      assert.equal(await trigger('invalid'), 401)
      assert.equal(await trigger(rows[0].ticket), 204)
      assert.equal(await trigger(rows[0].ticket), 401)
      assert.equal(smtp.messages.length, 3)
      assert.match(smtp.messages[2], /Content-Disposition: attachment; filename=agenda.pdf/i)
      assert.ok(smtp.messages[2].includes(file))
      assert.match(smtp.messages[2], /Content-Type: multipart\/alternative/i)
      assert.match(smtp.messages[2], /Content-Type: text\/plain/i)
      assert.match(smtp.messages[2], /Content-Type: text\/html/i)
    } finally {
      await operator.pool.end()
    }
  } finally {
    await runtime.pool.end()
  }
})
test('The handover key file can be opened by a successor without overwriting or exposing credentials', async (t) => {
  const { operatorKeys } = await import('../../scripts/members/keys.mjs')
  const folder = await mkdtemp(join(tmpdir(), 'tmm-keys-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const input = {
    folder,
    project: 'abcdefghijklmnopqrst',
    origin: 'https://example.test',
    passphrase: token(),
  }
  const { path, keys } = await operatorKeys({ ...input, create: true })
  const bytes = await readFile(path)
  for (const field of [...Object.values(keys), input.passphrase]) assert.equal(bytes.includes(field), false)
  await assert.rejects(operatorKeys({ ...input, create: true }), { code: 'EEXIST' })
  await assert.rejects(operatorKeys({ ...input, passphrase: token() }))
  await assert.rejects(operatorKeys({ ...input, origin: 'https://elsewhere.example.test' }))
  assert.deepEqual((await operatorKeys(input)).keys, keys)
  const { writeFile } = await import('node:fs/promises')
  bytes[bytes.length - 1] ^= 1
  await writeFile(path, bytes)
  await assert.rejects(operatorKeys(input))
})
test('Only the original project may receive runtime settings and staging leaves both switches off', async (t) => {
  const { site, stageEnvironment } = await import('../../scripts/members/hosting.mjs')
  const folder = await mkdtemp(join(tmpdir(), 'tmm-staging-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const project = 'abcdefghijklmnopqrst'
  const settings = {
    TMM_ORIGIN: site.origin,
    TMM_SECRET: token(),
    TMM_BACKUP_KEY: token(),
    TMM_ADMIN_ORIGIN: site.origin,
    TMM_OWNER_URL: 'private-owner',
    TMM_DATABASE_URL: projectDatabase('aws-0-eu-west-1.pooler.supabase.com', project, token(), 'tmm_web'),
    TMM_ENABLED: '1',
    PUBLIC_TMM_MEMBERS: '1',
    TMM_SMTP_HOST: 'smtp.example.test',
    TMM_SMTP_PASSWORD: token(),
    TMM_SMTP_USER: 'test',
    TMM_FROM: 'admin@example.test',
    CRON_SECRET: token(),
  }
  const entries = []
  const pending = new Map()
  const call = async (args, value) => {
    if (args[0] === 'project') return { id: 'prj_example', name: site.project }
    if (args[0] === 'inspect') return { projectId: 'prj_example', name: site.project }
    if (args[1] === 'list') return { envs: entries }
    assert.equal(args[1], 'add')
    assert.ok(args.includes('--sensitive') && args.includes('production') && !args.includes('--force'))
    assert.ok(!args.includes(value))
    pending.set(args[2], value)
    entries.push({ key: args[2] })
  }
  await assert.rejects(
    stageEnvironment(settings, project, async () => ({ name: 'unrelated', id: 'other' }), folder),
  )
  assert.equal(pending.size, 0)
  await stageEnvironment(settings, project, call, folder)
  assert.deepEqual(Object.fromEntries(pending), webEnvironment(settings))
  const stageFile = await readFile(join(folder, project + '.staging.json'), 'utf8')
  for (const key of [
    'TMM_OWNER_URL',
    'TMM_BACKUP_KEY',
    'TMM_DATABASE_URL',
    'TMM_SECRET',
    'TMM_SMTP_PASSWORD',
    'CRON_SECRET',
  ])
    assert.ok(!stageFile.includes(settings[key]))
  pending.clear()
  await stageEnvironment(settings, project, call, folder)
  assert.equal(pending.size, 0)
  await assert.rejects(stageEnvironment({ ...settings, TMM_SMTP_PASSWORD: token() }, project, call, folder))
  entries.push({ key: 'TMM_ENABLED' })
  await assert.rejects(stageEnvironment(settings, project, call, folder))
})
test('The approved delivery check sends one message, can resume and keeps only a keyed receipt', async (t) => {
  const { confirmDelivery } = await import('../../scripts/members/delivery.mjs')
  const folder = await mkdtemp(join(tmpdir(), 'tmm-delivery-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const settings = {
    TMM_ORIGIN: 'https://example.test',
    TMM_SECRET: token(),
    TMM_FROM: 'admin@example.test',
    TMM_SMTP_HOST: 'smtp.example.test',
    TMM_SMTP_USER: 'operator@example.test',
    TMM_SMTP_PASSWORD: token(),
  }
  const project = 'abcdefghijklmnopqrst'
  const to = 'operator-test@example.test'
  let n = 0,
    code
  const send = async (address, subject, message) => {
    n++
    assert.equal(address, to)
    assert.equal(subject, 'TMM mail delivery check')
    code = message.match(/is (\d{8})\./)[1]
  }
  const time = Date.now()
  const data = { folder, settings, project, to, send, ask: async () => '', now: () => time }
  await assert.rejects(confirmDelivery({ ...data, to: 'not an address' }))
  assert.equal(n, 0)
  await assert.rejects(confirmDelivery(data))
  assert.equal(n, 1)
  const receipt = join(folder, project + '.delivery.json')
  const privateFile = async () => {
    const bytes = await readFile(receipt, 'utf8')
    for (const secret of [
      settings.TMM_SECRET,
      settings.TMM_FROM,
      settings.TMM_SMTP_USER,
      settings.TMM_SMTP_PASSWORD,
      to,
      code,
    ])
      assert.ok(!bytes.includes(secret))
    return JSON.parse(bytes)
  }
  assert.ok((await privateFile()).challenge)
  await assert.rejects(confirmDelivery({ ...data, ask: async () => code, now: () => time + 600000 }))
  await assert.rejects(confirmDelivery({ ...data, to: 'different@example.test', ask: async () => code }))
  const timestamp = await confirmDelivery({
    ...data,
    ask: async (_, hidden) => {
      assert.equal(hidden, true)
      return code
    },
  })
  assert.equal(timestamp, new Date(time).toISOString())
  assert.ok(!(await privateFile()).challenge)
  assert.equal(await confirmDelivery(data), timestamp)
  await assert.rejects(confirmDelivery({ ...data, settings: { ...settings, TMM_SMTP_PASSWORD: token() } }))
  assert.equal(n, 1)
})
test('Production cannot publish a portal with missing mail, privileged settings or only one switch', async () => {
  const { checkProductionBuild } = await import('../../scripts/members/pages.mjs')
  const { site } = await import('../../scripts/members/hosting.mjs')
  const production = { VERCEL_ENV: 'production' }
  checkProductionBuild(production)
  const enabled = {
    ...production,
    TMM_ENABLED: '1',
    PUBLIC_TMM_MEMBERS: '1',
    TMM_ORIGIN: site.origin,
    TMM_DATABASE_URL: projectDatabase(
      'aws-0-eu-central-1.pooler.supabase.com',
      'abcdefghijklmnopqrst',
      token(),
      'tmm_web',
    ),
    TMM_SECRET: token(),
    CRON_SECRET: token(),
    TMM_FROM: 'admin@example.test',
    TMM_SMTP_HOST: 'smtp.example.test',
    TMM_SMTP_USER: 'operator',
    TMM_SMTP_PASSWORD: token(),
  }
  checkProductionBuild(enabled)
  checkProductionBuild({ ...enabled, TMM_ORIGIN: networkOrigin })
  for (const key of Object.keys(enabled).filter((k) => k !== 'VERCEL_ENV'))
    assert.throws(() => checkProductionBuild({ ...enabled, [key]: '' }))
  for (const change of [
    { TMM_OWNER_URL: 'secret' },
    { TMM_BACKUP_KEY: token() },
    { TMM_DATABASE_URL: enabled.TMM_DATABASE_URL.replace('tmm_web', 'postgres') },
    { TMM_ORIGIN: 'https://other.example.test' },
    { TMM_SECRET: enabled.CRON_SECRET },
  ])
    assert.throws(() => checkProductionBuild({ ...enabled, ...change }))
})
test('The release check accepts clean output, rejects published credentials and skips previews', async (t) => {
  const { checkArtifacts, verifyRelease } = await import('../../scripts/members/release.mjs')
  const { mkdir, writeFile } = await import('node:fs/promises')
  const output = await mkdtemp(join(tmpdir(), 'tmm-artifacts-'))
  t.after(() => rm(output, { recursive: true, force: true }))
  const settings = {
    TMM_SECRET: token(),
    CRON_SECRET: token(),
    TMM_DATABASE_URL: 'postgres://tmm_web:' + token() + '@example.test:5432/postgres',
    TMM_SMTP_PASSWORD: token(),
  }
  await verifyRelease({ VERCEL_ENV: 'preview', TMM_ENABLED: '1' }, output)
  await verifyRelease({ VERCEL_ENV: 'production' }, output)
  await assert.rejects(checkArtifacts(output, settings))
  await checkArtifacts('.members-dist', settings)
  for (const name of ['my-tmm', 'people', 'verify']) {
    await mkdir(join(output, name))
    await writeFile(
      join(output, name, 'index.html'),
      '<meta http-equiv="Content-Security-Policy"><div id="member-frame"></div>',
    )
  }
  await checkArtifacts(output, settings)
  for (const secret of Object.values(settings)) {
    await writeFile(join(output, 'people', 'index.js'), 'var value=' + JSON.stringify(secret))
    await assert.rejects(checkArtifacts(output, settings), /static output/)
  }
})
