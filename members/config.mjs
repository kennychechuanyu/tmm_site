import { dailyMailLimit } from './mail-budget.mjs'
import { reserveDelivery } from './mail.mjs'
import nodemailer from 'nodemailer'
import { database, address } from './core.mjs'

function configurationUrl(value) {
  try {
    return new URL(value)
  } catch {
    throw Error('Check the membership origin and database URL.')
  }
}

export function databaseConfiguration(env) {
  const { TMM_ORIGIN: origin, TMM_SECRET: secret, TMM_DATABASE_URL: connectionString } = env
  if (
    !origin ||
    configurationUrl(origin).origin !== origin ||
    !origin.startsWith('https://') ||
    !secret ||
    secret.length < 43
  )
    throw Error('Incomplete membership configuration.')
  const url = configurationUrl(connectionString)
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    url.search ||
    url.hash ||
    !url.hostname ||
    !url.username ||
    !url.password ||
    url.port === '6543'
  )
    throw Error('Use a PostgreSQL session connection without URL options.')
  const pool = database({
    connectionString,
    ssl: { rejectUnauthorized: true, ca: env.TMM_DATABASE_CA?.replaceAll('\\n', '\n') },
  })
  return { origin, secret, pool }
}

export function configuration(env) {
  const { TMM_SMTP_HOST: host, TMM_SMTP_USER: user, TMM_SMTP_PASSWORD: pass, TMM_FROM: from } = env
  const port = Number(env.TMM_SMTP_PORT || 587)
  if (
    !host ||
    !user ||
    !pass ||
    !address.safeParse(from).success ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  )
    throw Error('Incomplete mail configuration.')
  const smtp = nodemailer.createTransport({
    host,
    port,
    secure: false,
    requireTLS: true,
    auth: { user, pass },
    tls: { rejectUnauthorized: true, ca: env.TMM_SMTP_CA?.replaceAll('\\n', '\n') },
    connectionTimeout: 6000,
    socketTimeout: 10000,
    disableFileAccess: true,
    disableUrlAccess: true,
  })
  const cap = Number(env.TMM_MAIL_LIMIT || dailyMailLimit)
  if (!Number.isInteger(cap) || cap < 1 || cap > dailyMailLimit) throw Error(`Set a mail limit between 1 and ${dailyMailLimit}.`)
  const { origin, secret, pool } = databaseConfiguration(env)
  return {
    origin,
    secret,
    pool,
    mailLimit: cap,
    verifyMail: () => smtp.verify(),
    mail: async (to, subject, text, optional = false, attachments = [], html) => {
      await reserveDelivery(pool, cap, optional)
      await smtp.sendMail({ from: { name: 'TMM Network', address: from }, replyTo: from, to, subject, text, attachments, html })
    },
  }
}
