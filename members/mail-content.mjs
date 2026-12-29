import { z } from 'zod'
import { action, check, id, requireMember, requireVerifiedSession } from './core.mjs'
import { blocks, colors, fromText, linkUrl, visibleText } from './message-format.mjs'

const run = z.strictObject({
  text: z
    .string()
    .min(1)
    .max(6000)
    .regex(/^[^\u0000-\u0008\u000a-\u001f\u007f]*$/)
    .refine((t) => t.isWellFormed()),
  bold: z.literal(true).optional(),
  italic: z.literal(true).optional(),
  underline: z.literal(true).optional(),
  strike: z.literal(true).optional(),
  color: z.enum(Object.keys(colors)).optional(),
  href: z
    .string()
    .max(1024)
    .refine((v) => !!linkUrl(v))
    .transform(linkUrl)
    .optional(),
})
const line = z.strictObject({
  kind: z.enum(['p', 'heading', 'bullet', 'number']),
  runs: z.array(run).max(300),
})
const bounded = (chars, lines, runs, bytes) =>
  z
    .array(line)
    .min(1)
    .max(lines)
    .refine(
      (data) =>
        data.reduce((n, l) => n + l.runs.length, 0) <= runs &&
        visibleText(data).length <= chars &&
        Buffer.byteLength(JSON.stringify(data)) <= bytes,
    )
const signoff = bounded(800, 24, 80, 6000).refine((lines) => !!visibleText(lines).trim())
export const formatting = z
  .strictObject({
    message: bounded(6000, 300, 450, 32000),
    signoff: signoff.optional(),
  })
  .optional()

export function checkContent(d, limit, meeting) {
  const format = d.formatting
  if (format) {
    const text = visibleText(format.message)
    check(
      text.length <= limit && text.trim() === d.body,
      'The message changed. Check the text and preview again.',
      400,
    )
  }
  if (meeting) {
    const parts = [d.subject, d.body]
    if (format) {
      const signature = format.signoff || []
      parts.push(visibleText(signature))
      for (const l of [...format.message, ...signature])
        for (const r of l.runs) if (r.href) parts.push(r.href)
    }
    const normalized = linkUrl(meeting)
    check(
      !parts.some((part) => part.includes(meeting) || (normalized && part.includes(normalized))),
      'Keep joining links in Meeting access. Refer members to My activities.',
      400,
    )
  }
}

async function allowSignature(c) {
  requireVerifiedSession(c)
  requireMember(c)
  check(
    c.managementLogin &&
      (c.staff ||
        c.mailSender ||
        (await c.one('SELECT 1 FROM organizer WHERE person=$1 AND expires>now()', c.me.id))),
  )
}

// Call only after checking access to the sender's own account or composition page.
export async function savedSignature(c) {
  return (
    (await c.one('SELECT content,enabled,revision FROM mail_signature WHERE account=$1', c.user.id)) || {
      revision: null,
      enabled: false,
    }
  )
}

export const signatureActions = {
  mailSignature: action({}, async (c) => {
    await allowSignature(c)
    return savedSignature(c)
  }),
  saveMailSignature: action(
    { revision: id.nullable(), enabled: z.boolean(), content: signoff },
    async (c, d) => {
      await allowSignature(c)
      const row = d.revision
        ? await c.one(
            `UPDATE mail_signature SET content=$2, enabled=$3, revision=gen_random_uuid()
        WHERE account=$1 AND revision=$4 RETURNING revision`,
            c.user.id,
            JSON.stringify(d.content),
            d.enabled,
            d.revision,
          )
        : await c.one(
            `INSERT INTO mail_signature(account,content,enabled) VALUES($1,$2,$3)
        ON CONFLICT DO NOTHING RETURNING revision`,
            c.user.id,
            JSON.stringify(d.content),
            d.enabled,
          )
      check(row, 'Your signature changed in another window. Reopen it before saving.', 409)
      return row
    },
  ),
  removeMailSignature: action({ revision: id }, async (c, d) => {
    await allowSignature(c)
    check(
      await c.one(
        'DELETE FROM mail_signature WHERE account=$1 AND revision=$2 RETURNING account',
        c.user.id,
        d.revision,
      ),
      'Your signature changed. Reopen it before removing it.',
      409,
    )
    return { revision: null }
  }),
}

// Produce inline email styles from a closed vocabulary. Escaping here covers
// recipient-independent text, headings and names as well as validated links.
const escape = (s) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
const anchor = (url, label) =>
  `<a style="color:#1657a5;text-decoration:underline" href="${escape(url)}">${label}</a>`
function richLine({ runs }) {
  return (
    runs
      .map((r) => {
        let text = escape(r.text)
        if (r.bold) text = `<strong>${text}</strong>`
        if (r.italic) text = `<em>${text}</em>`
        if (r.underline) text = `<u>${text}</u>`
        if (r.strike) text = `<s>${text}</s>`
        if (Object.hasOwn(colors, r.color)) text = `<span style="color:${colors[r.color]}">${text}</span>`
        const href = linkUrl(r.href)
        return href ? anchor(href, text) : text
      })
      .join('') || '<br>'
  )
}
function richText(data) {
  return blocks(data)
    .map(({ kind, lines }) => {
      if (kind === 'bullet' || kind === 'number') {
        const tag = kind === 'bullet' ? 'ul' : 'ol'
        return `<${tag} style="margin:4px 0;padding-left:28px">${lines.map((l) => '<li>' + richLine(l) + '</li>').join('')}</${tag}>`
      }
      const body = richLine(lines[0])
      if (kind === 'heading')
        return `<h2 style="font-size:20px;line-height:1.35;margin:12px 0 4px">${body}</h2>`
      return `<div>${body}</div>`
    })
    .join('')
}

export function emailHtml(items, { digest = false, event, home, manage, stop }) {
  const content = items
    .map(
      ({ subject, body, formatting: f }) =>
        (digest ? `<h2 style="font-size:20px">${escape(subject)}</h2>` : '') +
        richText(f?.message || fromText(body)) +
        (f?.signoff ? `<div style="margin-top:20px">${richText(f.signoff)}</div>` : ''),
    )
    .join('<hr style="border:0;border-top:1px solid #cbd4df;margin:22px 0">')
  const intro = event
    ? `<p style="color:#526172">${escape(event.title)} · Message from ${escape(event.author)}</p>`
    : ''
  const details = event ? `<p>${anchor(event.url, 'Session details')}</p>` : ''
  const actions = event
    ? 'You enabled activity emails. ' + anchor(manage, 'Manage updates')
    : 'You receive TMM announcements at this address.<br>' +
      anchor(stop, 'Unsubscribe') +
      ' · ' +
      anchor(manage, 'Manage subscription')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;background:#fff"><div style="max-width:640px;margin:auto;padding:20px;color:#192f4a;font:16px/1.5 Arial,sans-serif;overflow-wrap:anywhere">
${intro}${content}${details}
<div style="border-top:1px solid #cbd4df;margin-top:24px;padding-top:14px;font-size:13px;color:#526172">
${anchor(home, 'TMM Network')}<br>${actions}</div></div></body></html>`
}
