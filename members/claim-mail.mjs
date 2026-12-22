import { randomUUID } from 'node:crypto'
import { digest, MemberError, transaction } from './core.mjs'

const hour = 3600000
const messages = {
  approved: {
    subject: 'Your TMM profile is connected',
    text: (
      home,
    ) => `Your profile is now linked to your My TMM account. Your existing contributions are still there.

Please check your public profile in People. Confirm your name, institution or organization, department or field, and research interests. If you work independently, enter “Independent” for your affiliation. Choose Save profile when you’re done.
${home}#profile

You can also review your contributions and download any available certificates.
${home}#records`,
  },
  clarification: {
    subject: 'A question about your TMM profile request',
    text: (home) => `We need a little more information before we can connect your profile.

Sign in to read the question and reply in My TMM.
${home}#claim/status

Please don’t send passwords, verification codes or identity documents.`,
  },
  declined: {
    subject: 'Your TMM profile request was declined',
    text: (home) => `We couldn’t approve your request to link a profile. Your account is still active.

Sign in to review the decision.
${home}#claim/status

If you selected the wrong profile, search again. If you think we made a mistake, choose “Ask for help or appeal” in My TMM.`,
  },
}

const membershipMessages = {
  approved: { subject: 'Welcome to TMM', text: home => `Your membership has been approved. Your profile is now public in People. Review your details in My TMM.\n${home}#profile` },
  clarification: { subject: 'A question about your TMM membership application', text: home => `Please sign in to My TMM to read the question and reply. Please don’t send identity documents or access codes.\n${home}#join/status` },
  declined: { subject: 'Your TMM membership application', text: home => `We couldn’t approve your application. Your account and certificates are unaffected. You can apply again or contact the coordinating team.\n${home}#join/status` },
}

const recipient = (secret, ticket, account, email) =>
  digest(secret, 'profile-claim-mail', JSON.stringify([ticket, account, email]))

// The notice lives with the decision, including for applicants without a person record.
// A reply, withdrawal or new decision replaces it. No email or question goes in the queue.
export async function notifyApplicant(c, ticket, applicant, note, profileVersion) {
  const notice = {
    id: randomUUID(),
    recipient: recipient(c.secret, ticket, applicant.id, applicant.email),
    profileVersion,
    expires: Date.now() + 7 * 24 * hour,
    retryAt: Date.now(),
    attempts: 0,
  }
  await c.one(
    `UPDATE request SET detail=jsonb_set(detail::jsonb,'{notice}',$2::jsonb)::text
     WHERE id=$1 AND kind IN ('profile claim','membership')`,
    ticket,
    JSON.stringify(notice),
  )
  const response = { note }
  c.after.push(async () => {
    // A mail failure after commit must never turn a saved decision into a failed review.
    try {
      const result = await deliverClaimNotice(c, ticket, notice.id)
      if (result === 'sent') response.note += ' Email sent to the applicant.'
      else if (result === 'skipped')
        response.note += ' Email delivery skipped. Check the current request status.'
      else response.note += ' Email queued for retry.'
    } catch {
      response.note += ' Email delivery is unconfirmed. The decision is saved in My TMM.'
    }
  })
  return response
}

const pending = `(CASE WHEN kind IN ('profile claim','membership') THEN detail::jsonb->'notice' END)`

async function deliverClaimNotice(config, ticket, id) {
  const item = await transaction(config.pool, async ({ one }) => {
    const row = await one(
      `SELECT r.kind,r.detail,r.account,u.email,u."emailVerified" AS verified,
        p.account AS linked,p.status AS membership,p.visibility,p.profile_version,
        EXISTS(SELECT 1 FROM person a WHERE a.account=r.account) AS connected,
        EXISTS(SELECT 1 FROM request newer WHERE newer.account=r.account AND newer.kind=r.kind
          AND newer.created_at>r.created_at) AS superseded
       FROM request r LEFT JOIN "user" u ON u.id=r.account LEFT JOIN person p ON p.id=CASE WHEN r.kind='membership' THEN r.person ELSE r.target END
       WHERE r.id=$1 AND r.kind IN ('profile claim','membership') FOR UPDATE OF r SKIP LOCKED`,
      ticket,
    )
    if (!row) return
    const { notice, status } = JSON.parse(row.detail)
    if (notice?.id !== id || notice.retryAt > Date.now()) return
    const current = stillRelevant(row, status, notice)
    if (
      !current ||
      !row.verified ||
      notice.expires <= Date.now() ||
      notice.attempts >= 3 ||
      notice.recipient !== recipient(config.secret, ticket, row.account, row.email)
    ) {
      await one("UPDATE request SET detail=(detail::jsonb-'notice')::text WHERE id=$1", ticket)
      return
    }
    // Reserve one attempt under the row lock, then release it before calling SMTP.
    notice.attempts++
    notice.retryAt = Date.now() + hour
    await one(
      "UPDATE request SET detail=jsonb_set(detail::jsonb,'{notice}',$2::jsonb)::text WHERE id=$1",
      ticket,
      JSON.stringify(notice),
    )
    return { email: row.email, status, notice, kind: row.kind }
  })
  if (!item) return 'skipped'
  const message = (item.kind === 'membership' ? membershipMessages : messages)[item.status]
  const text = message.text((config.publicOrigin ?? config.origin) + '/my-tmm/') + '\n\nTMM Network'
  const receipt = [ticket, id, item.notice.attempts]
  const guard = `WHERE id=$1 AND ${pending}->>'id'=$2 AND (${pending}->>'attempts')::int=$3`
  try {
    await config.mail(item.email, message.subject, text, true)
  } catch (error) {
    if (error instanceof MemberError && error.status === 429) {
      // The shared budget was full. No SMTP attempt took place.
      await config.pool.query(
        `UPDATE request SET detail=jsonb_set(detail::jsonb,'{notice,attempts}',to_jsonb($3::int-1))::text ${guard}`,
        receipt,
      )
    }
    return 'queued'
  }
  await config.pool.query(`UPDATE request SET detail=(detail::jsonb-'notice')::text ${guard}`, receipt)
  return 'sent'
}

function stillRelevant(row, status, notice) {
  if (status === 'approved') return row.linked === row.account && row.membership === 'member'
  if (row.kind === 'membership') return !row.superseded &&
    (!row.connected || (row.linked === row.account && ['guest','left'].includes(row.membership))) &&
    ['clarification','declined'].includes(status)
  if (row.connected || row.superseded) return false
  if (status === 'declined') return true
  return (
    status === 'clarification' &&
    !row.linked &&
    row.membership === 'member' &&
    row.visibility === 'public' &&
    row.profile_version === notice.profileVersion
  )
}

export async function retryClaimNotices(config, deadline) {
  const { rows } = await config.pool.query(
    `SELECT id,${pending}->>'id' AS notice FROM request
     WHERE (${pending}->>'retryAt')::bigint <= $1 ORDER BY created_at LIMIT 30`,
    [Date.now()],
  )
  let sent = 0
  for (const row of rows) {
    if (Date.now() >= deadline) break
    if ((await deliverClaimNotice(config, row.id, row.notice)) === 'sent') sent++
  }
  return sent
}
