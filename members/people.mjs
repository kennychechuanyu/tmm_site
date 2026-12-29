import { connected } from './workspace.mjs'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  action,
  address,
  check,
  digest,
  id,
  limit,
  missing,
  name,
  requireMember,
  requireVerifiedSession,
  required,
  requireStaff,
  short,
  token,
} from './core.mjs'
import { checkReviewRevision, reviewCounts, reviewable, workQueue } from './coordination.mjs'
import { nextReminder } from './reminders.mjs'
import { cancelUpcoming } from './activities.mjs'
import { records } from './recognition.mjs'
import { recipients } from './mailing-list.mjs'
import { membershipActions, membershipState, submitMembership } from './membership.mjs'
import { maxProfileLinks, openToOptions } from './profile-options.mjs'
import { doiFrom, maxWorks, workKey, workLink } from './work-links.mjs'
import { checkNoClaim, closeClaims, profileClaimEligible, profileClaimQueue } from './profile-claims.mjs'
import { activities, ideaKind, interestKind, involvement, roles, teams, volunteerKind } from './open-call.mjs'

const publicListing = z.literal('public').optional()
const web = z.union([
  z.literal(''),
  z
    .url({ protocol: /^https?$/ })
    .max(400)
    .refine((s) => {
      const url = new URL(s)
      return !url.username && !url.password
    }),
])
const orcid = z.union([
  z.literal(''),
  z
    .string()
    .regex(/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/)
    .refine((value) => {
      const digits = value.replaceAll('-', '')
      const sum = [...digits.slice(0, 15)].reduce((acc, d) => (acc + Number(d)) * 2, 0)
      return '0123456789X'[(12 - (sum % 11)) % 11] === digits[15]
    }),
])
export const selectedWork = z.strictObject({
  title: required(500),
  source: short(300),
  url: required(600).transform(workLink).pipe(z.string().min(1)),
  note: short(280),
  reference: required(3000),
})
const profile = z.strictObject({
  position: short(120),
  group: required(160),
  bio: short(2400),
  works: z.array(selectedWork).max(maxWorks)
    .refine((works) => new Set(works.map((work) => workKey(work.url))).size === works.length)
    .optional(),
  website: web,
  website2: web,
  links: z.array(z.strictObject({
    label: short(80),
    url: web.refine((value) => /^https?:\/\//i.test(value)),
  })).max(maxProfileLinks).optional(),
  orcid,
  contact: z.union([z.literal(''), address]),
  interests: required(360),
  methods: short(360).optional(),
  openTo: z.array(z.enum(Object.keys(openToOptions))).max(Object.keys(openToOptions).length).optional(),
  looking: short(360),
  languages: short(100).optional(),
  timezone: short(80),
})
async function preparePhoto(image) {
  let photo = null
  if (image) {
    const match = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(image)
    check(match, 'Use a JPEG, PNG or WebP under 580 KB.', 400)
    const bytes = Buffer.from(match[1], 'base64')
    const jpeg = bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
    const png = bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
    const webp = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
    check(jpeg || png || webp, 'Invalid photo.', 400)
    const { default: sharp } = await import('sharp')
    const input = sharp(bytes, { limitInputPixels: 12000000 })
    const metadata = await input.metadata().catch(() => null)
    check(['jpeg', 'png', 'webp'].includes(metadata?.format), 'Invalid photo.', 400)
    const data = await input
      .rotate()
      .resize(400, 400, { fit: 'cover' })
      .webp({ quality: 82 })
      .toBuffer()
      .catch(() => null)
    check(data, 'Invalid photo.', 400)
    photo = 'data:image/webp;base64,' + data.toString('base64')
  }
  return photo
}

function validTimeZone(value) {
  if (!value) return true
  try {
    new Intl.DateTimeFormat('en', { timeZone: value })
    return true
  } catch {
    return false
  }
}

const inviteCode = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const normalize = (value) =>
  value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\p{M}\s\p{P}]/gu, '')
function sameName(rows,value,except){
  return rows.some((row) => row.id !== except && normalize(row.name) === normalize(value))
}
async function duplicate(c, value) {
  const rows = await c.all('SELECT id,name FROM person')
  return sameName(rows,value,c.me?.id)
}
export async function createClaimCode(c, person, email) {
  const row = missing(
    await c.one(
      `SELECT id FROM person WHERE id=$1 AND account IS NULL AND status IN ('member','guest','left') FOR UPDATE`,
      person,
    ),
  )
  const code = token()
  await c.one('UPDATE invitation SET used=now() WHERE person=$1 AND used IS NULL', row.id)
  await c.one(
    'INSERT INTO invitation(digest,person,recipient) VALUES ($1,$2,$3)',
    digest(c.secret, 'invite', code),
    row.id,
    digest(c.secret, 'recipient', email),
  )
  return code
}
export async function makeInvite(c, person, email) {
  const code = await createClaimCode(c, person, email)
  return () =>
    c.mail(
      email,
      'Connect your record at TMM',
      `Open ${c.publicOrigin ?? c.origin}/my-tmm/#claim=${code} and sign in with this address within 48 hours. You can receive a service certificate without joining TMM. If this invitation is unexpected, please ignore it.`,
    )
}
async function invitation(c, code) {
  check(!c.me)
  return missing(
    await c.one(
      `SELECT p.id,p.name,p.institution,p.status,p.visibility,i.digest
    FROM invitation i JOIN person p ON p.id=i.person
    WHERE i.digest=$1 AND i.recipient=$2 AND i.expires>now() AND i.used IS NULL
    AND p.account IS NULL AND p.status<>'suspended' FOR UPDATE OF p,i`,
      digest(c.secret, 'invite', code),
      digest(c.secret, 'recipient', c.user.email),
    ),
  )
}
export async function request(c, kind, detail, target = null) {
  const row = await c.one(
    `INSERT INTO request(account,person,kind,detail,target)
    VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id`,
    c.user.id,
    c.me?.id,
    kind,
    detail,
    target,
  )
  if (!row)
    return {
      note: 'You already have an open request for this item. Your original message is still in the queue.',
    }
  await c.audit(kind, row.id)
  return { note: 'Your request is in the review queue.' }
}
async function withdraw(c, person, status) {
  await c.one(
    `UPDATE person SET visibility='private',status=$2,profile_version=profile_version+1 WHERE id=$1`,
    person,
    status,
  )
  await c.one(`UPDATE subscriber s SET mode='off',revision=gen_random_uuid(),changed_at=now()
    FROM member_delivery d JOIN membership m ON m.id=d.term WHERE d.subscriber=s.id AND m.person=$1
      AND m.ended IS NULL AND d.inherited AND s.source='coordinator' AND s.mode<>'off'`,person)
  await c.one('DELETE FROM calendar_feed WHERE person=$1', person)
  await c.one('UPDATE membership SET ended=now() WHERE person=$1 AND ended IS NULL', person)
  await c.one('DELETE FROM notification WHERE person=$1', person)
  await c.one('UPDATE person SET updates=false WHERE id=$1', person)
  await c.one(
    "UPDATE request SET resolved_at=now() WHERE kind IN ('organizer application',$2,$3,$4) AND person=$1 AND resolved_at IS NULL",
    person,
    volunteerKind,
    interestKind,
    ideaKind,
  )
  await c.one('DELETE FROM staff WHERE person=$1', person)
  await c.one('DELETE FROM organizer WHERE person=$1', person)
  await c.one(
    'UPDATE recognition SET visible=false,link_digest=NULL,link_expires=NULL WHERE person=$1',
    person,
  )
  await c.one(`UPDATE post SET state='closed' WHERE person=$1`, person)
  await c.one(
    `UPDATE introduction SET state='withdrawn',address='',reply=NULL WHERE sender=$1 OR post IN (SELECT id FROM post WHERE person=$1)`,
    person,
  )
  await c.one(`UPDATE activity SET state='cancelled' WHERE proposer=$1 AND state='proposed'`, person)
  await cancelUpcoming(c, person)
  await c.audit(status, person)
}

// The list, its portraits and the detail view must agree on who is visible.
const listed = "status='member' AND (visibility='public' OR ($1 AND visibility='members'))"
const includeMembers = (c, publicOnly) => !publicOnly && c.me?.status === 'member'

// A manual connection also increments profile_version. Only a subsequent save
// confirms the details, even when the imported profile already has all four fields.
async function profileGuide(c) {
  const p = c.me
  if (p?.status !== 'member') return
  const last = await c.one(
    `SELECT action FROM audit WHERE target=$1 AND action IN
      ('membership.started','join','separate profile','claim','event.connect','profile.connect',
       'profile.public','profile.members','profile.private')
     ORDER BY id DESC LIMIT 1`,
    p.id,
  )
  if (['claim', 'event.connect', 'profile.connect'].includes(last?.action)) return 'linked'
  if (['join', 'separate profile'].includes(last?.action)) return 'new'
  if (![p.name, p.institution, p.profile.group, p.profile.interests].every((v) => v?.trim())) return 'update'
}

export const peopleActions = {
  ...membershipActions(sameName),
  sessionStatus: action({}, async (c) => ({ status: c.me?.status, staff: c.staff, owner: c.owner, mailSender:c.mailSender })),
  state: action({}, async (c, { section } = {}) => {
    if (!c.user) return { local: c.local }
    if (c.me) delete c.me.profile.methods
    // Keep the full state contract for account flows and earlier clients.
    // On signed-in page reads only load the data that the page or navigation uses.
    const compact = !!section && c.me?.status === 'member'
    const home = !compact || section === 'overview'
    const useRequests = home || section === 'activities' || section === 'records'
    const counts = c.staff ? await reviewCounts(c) : null
    const roles =
      !compact && c.me?.status === 'member'
        ? await c.all('SELECT activity FROM organizer WHERE person=$1 AND expires>now()', c.me.id)
        : []
    return {
      local: c.local,
      email: c.user.email,
      view: c.view,
      expiresIn: Math.max(0, new Date(c.session.expiresAt).getTime() - Date.now()),
      me: compact && !home && section !== 'profile' ? { ...c.me, photo: undefined } : c.me,
      ...(['guest', 'member'].includes(c.me?.status)
        ? await c.one(
            `SELECT
        (SELECT started FROM membership WHERE person=$1 AND ended IS NULL) AS since,
        (SELECT count(*)::int FROM member_notice WHERE person=$1 AND account=$2 AND read_at IS NULL) AS unread`,
            c.me.id,
            c.user.id,
          )
        : {}),
      profileGuide: home || ['profile', 'records'].includes(section) ? await profileGuide(c) : undefined,
      ...(await membershipState(c)),
      staff: c.staff,
      mailSender:c.mailSender,
      owner: c.owner,
      reminder: c.staff && (home || ['queue', 'network'].includes(section)) ? await nextReminder(c) : undefined,
      claimCount: c.owner ? counts.claims : undefined,
      introductions: home && c.me?.status === 'member' ? (await c.one(
        `SELECT count(*)::int AS n FROM introduction i JOIN post t ON t.id=i.post
          WHERE t.person=$1 AND i.state='pending' AND t.state='open' AND t.expires>now()
          AND NOT EXISTS (SELECT 1 FROM blocked WHERE (owner=$1 AND target=i.sender) OR (owner=i.sender AND target=$1))`,
        c.me.id,
      )).n : undefined,
      inboxCount: counts ? counts.other + (counts.claims ?? 0) : undefined,
      strong: c.strong,
      enrolled: !!c.user.twoFactorEnabled,
      managementLogin: !!c.managementLogin,
      recovery: c.recovery,
      organizer: compact ? undefined : roles.length > 0,
      requests: !useRequests ? [] : await c.all(
        `SELECT id,kind,target,created_at,resolved_at,
          EXISTS(SELECT 1 FROM request_review WHERE ticket=request.id) AS under_review,
          EXISTS(SELECT 1 FROM request_review WHERE ticket=request.id AND waiting) AS awaiting_reply,
          EXISTS(SELECT 1 FROM plan_session WHERE ticket=request.id AND active AND request.person=$3) AS linked_session,
          EXISTS(SELECT 1 FROM plan_session s JOIN activity a ON a.id=s.activity
            WHERE s.ticket=request.id AND s.active AND request.person=$3 AND a.state='cancelled') AS cancelled_session,
          ARRAY(SELECT s.activity FROM plan_session s JOIN activity a ON a.id=s.activity
            WHERE s.ticket=request.id AND s.active AND request.person=$3 AND (a.proposer=$3 OR a.state IN ('open','closed')
            OR EXISTS (SELECT 1 FROM organizer o WHERE o.activity=a.id AND o.person=$3 AND o.expires>now()))) AS session_ids,
          (SELECT decision FROM request_review WHERE ticket=request.id) AS decision,
          CASE WHEN kind='profile claim' THEN detail::jsonb->>'status' END AS claim_status,
          CASE WHEN kind=$2 THEN split_part(detail,chr(10),1) END AS idea_title
          FROM request WHERE account=$1 AND kind<>'membership' ORDER BY created_at DESC`,
        c.user.id,
        ideaKind,
        c.me?.id ?? null,
      ),
    }
  }),
  directory: action(
    { publicOnly: z.boolean(), portraits: z.array(id).min(1).max(4).optional() },
    async (c, { publicOnly, portraits }) => {
      const member = includeMembers(c, publicOnly)
      // Keep uploaded images out of the roster response. Recheck access for each small batch.
      if (portraits) {
        return {
          portraits: await c.all(
            `SELECT id, photo FROM person WHERE ${listed} AND id = ANY($2::uuid[])
           AND photo LIKE 'data:image/webp;base64,%'`,
            member,
            portraits,
          ),
        }
      }
      const people = await c.all(
        `SELECT id,legacy_key,name,institution,
      profile->>'group' AS "group",profile->'team' AS team,profile->>'interests' AS interests,
      profile->'openTo' AS "openTo",profile->>'looking' AS looking,profile->>'timezone' AS timezone,
      CASE WHEN photo LIKE '/images/people/%' THEN photo END AS photo,
      coalesce(photo LIKE 'data:image/webp;base64,%',false) AS uploaded,
      profile->>'credit' AS credit,profile->>'creditUrl' AS "creditUrl",
      ARRAY(
        SELECT json_build_object('activity',a.id,'title',a.title,'starts',a.starts,'inaugural',a.inaugural,
          'roles',array_agg(DISTINCT r.role ORDER BY r.role))
        FROM recognition r JOIN activity a ON a.id=r.activity
        WHERE r.person=person.id AND r.state='issued' AND r.visible
        GROUP BY a.id ORDER BY a.starts DESC,a.id
      ) AS events
      FROM person WHERE ${listed} ORDER BY name`,
        member,
      )
      for (const p of people) p.roles = [...new Set(p.events.flatMap((e) => e.roles))]
      return { people }
    },
  ),
  person: action({ person: id, publicOnly: z.boolean() }, async (c, input) => {
    const person = missing(
      await c.one(
        `SELECT id,legacy_key,name,institution,profile - 'languages' - 'methods' AS profile,photo,
          (${profileClaimEligible}) AS claimable
        FROM person p WHERE ${listed} AND id=$2`,
        includeMembers(c, input.publicOnly),
        input.person,
      ),
    )
    return { person, records: await records(c, person.id, true) }
  }),
  join: action(
    { name, institution:required(180), group:required(160), interests:required(360),website:web.default(''),orcid:orcid.default(''),announcements:z.boolean().default(false),agree:z.literal(true),visibility:publicListing },
    submitMembership,
  ),
  previewInvite: action({ code: inviteCode }, async (c, { code }) => {
    const { name, institution, status, visibility } = await invitation(c, code)
    return { name, institution, status, visibility }
  }),
  claim: action(
    { code: inviteCode, agree: z.literal(true), visibility: publicListing },
    async (c, { code }) => {
      requireVerifiedSession(c)
      const row = await invitation(c, code)
      await c.one('UPDATE invitation SET used=now() WHERE digest=$1', row.digest)
      await c.one('DELETE FROM event_claim WHERE person=$1', row.id)
      await closeClaims(c, c.user.id, row.id)
      await c.one(
        `UPDATE person SET account=$1,visibility=$3,agreed_at=now() WHERE id=$2`,
        c.user.id,
        row.id,
        row.status === 'member' ? 'public' : 'private',
      )
      await c.one(
        `UPDATE request SET resolved_at=now() WHERE account=$1 AND kind IN ('claim','possible duplicate')`,
        c.user.id,
      )
      await connected(c, row.id)
      await c.audit('claim', row.id)
      return { note: 'Record connected. Certificate sharing is managed separately.' }
    },
  ),
  requestAttendance: action({ detail: required(1000), agree: z.literal(true) }, (c, data) => {
    check(!c.me || ['member', 'guest'].includes(c.me.status))
    return request(c, 'attendance review', data.detail)
  }),
  help: action(
    {
      kind: z.enum(['claim', 'correction', 'deletion', 'appeal', 'report', 'recovery']),
      detail: required(1000),
    },
    (c, data) => request(c, data.kind, data.detail),
  ),
  suggestActivity: action(
    {
      title: name,
      description: required(1200),
      role: z.enum(Object.keys(involvement)),
      agree: z.literal(true),
    },
    async (c, data) => {
      requireMember(c)
      await limit(c.db, c.secret, 'activity-ideas', c.me.id, 5, 86400)
      // The member row is locked for this transaction. Keep separate ideas open, even on the same day.
      const duplicate = await c.one(
        `SELECT 1 FROM request WHERE person=$1 AND kind=$2 AND resolved_at IS NULL
          AND lower(split_part(detail,chr(10),1))=lower($3)`,
        c.me.id,
        ideaKind,
        data.title,
      )
      check(!duplicate, 'You have a pending proposal with this title. Check My activities.', 409)
      const detail = [data.title, involvement[data.role], data.description].join('\n')
      await request(c, ideaKind, detail, randomUUID())
      return {
        note: 'Proposal received. The coordinating team will review it privately and follow up with you.',
      }
    },
  ),
  respondToCall: action(
    {
      opportunity: z.enum(activities.map((a) => a.slug)),
      agree: z.literal(true),
      response: z.discriminatedUnion('type', [
        z.strictObject({ type: z.literal('interest') }),
        z.strictObject({
          type: z.literal('volunteer'),
          role: z.enum(Object.keys(roles)),
          team: z.enum(Object.keys(teams)),
          motivation: required(400),
          plan: required(600),
          support: short(300),
        }),
      ]),
    },
    async (c, { opportunity, response }) => {
      requireMember(c)
      const activity = activities.find((a) => a.slug === opportunity)
      await limit(c.db, c.secret, 'open-call', c.me.id, 20, 86400)
      if (response.type === 'interest') {
        return request(c, interestKind, activity.name + ' · Notify me when registration opens.', activity.id)
      }
      check(
        activity.stage === 'recruiting',
        'This activity already has an organizing team. You can still ask to be notified when registration opens.',
        409,
      )
      check(!(await c.one(
        `SELECT 1 FROM request r JOIN request_review w ON w.ticket=r.id
         WHERE r.person=$1 AND r.account=$2 AND r.kind=$3 AND r.target=$4 AND w.decision='approved'`,
        c.me.id, c.user.id, volunteerKind, activity.id,
      )), 'Your application is already approved. See My activities.', 409)
      const detail = [
        activity.name + ' · ' + roles[response.role],
        teams[response.team],
        'Interest — ' + response.motivation,
        'First session or round — ' + response.plan,
        response.support && 'Support — ' + response.support,
      ]
        .filter(Boolean)
        .join('\n')
      return request(c, volunteerKind, detail, activity.id)
    },
  ),
  withdrawCall: action({ ticket: id }, async (c, { ticket }) => {
    requireMember(c)
    missing(
      await c.one(
        `UPDATE request SET resolved_at=now() WHERE id=$1 AND account=$2 AND person=$3
          AND kind IN ($4,$5,$6) AND resolved_at IS NULL RETURNING id`,
        ticket,
        c.user.id,
        c.me.id,
        volunteerKind,
        interestKind,
        ideaKind,
      ),
    )
    await c.audit('call.withdraw', ticket)
    return { note: 'Response withdrawn.' }
  }),
  applyOrganizer: action({ activity: id, detail: required(800) }, async (c, { activity, detail }) => {
    requireMember(c)
    const row = await c.one(
      "SELECT id FROM activity WHERE id=$1 AND state='open' AND starts>now() FOR UPDATE",
      activity,
    )
    check(row, 'Applications have closed.', 409)
    check(
      !(await c.one(
        'SELECT 1 FROM organizer WHERE activity=$1 AND person=$2 AND expires>now()',
        activity,
        c.me.id,
      )),
      'You already organize this activity.',
      409,
    )
    return request(c, 'organizer application', detail, activity)
  }),
  withdrawApplication: action({ ticket: id }, async (c, { ticket }) => {
    requireMember(c)
    missing(
      await c.one(
        "UPDATE request SET resolved_at=now() WHERE id=$1 AND account=$2 AND kind='organizer application' AND resolved_at IS NULL RETURNING id",
        ticket,
        c.user.id,
      ),
    )
    await c.audit('application.withdraw', ticket)
    return { note: 'Application withdrawn.' }
  }),
  correctRecord: action({ record: id, detail: required(1000) }, async (c, { record, detail }) => {
    check(c.me)
    missing(
      await c.one(
        `SELECT id FROM recognition WHERE id=$1 AND person=$2 AND state IN ('offered','issued') FOR UPDATE`,
        record,
        c.me.id,
      ),
    )
    return request(c, 'record correction', detail, record)
  }),
  hideCertificates: action({ person: id }, async (c, { person }) => {
    check(c.me?.id === person)
    await c.one(
      'UPDATE recognition SET visible=false,link_digest=NULL,link_expires=NULL WHERE person=$1',
      person,
    )
    await c.audit('certificates.hide', person)
    return {
      note: 'All certificate links are off. Your public profile and event programs are unchanged.',
    }
  }),
  lookupWork: action({ doi: required(600).transform(doiFrom).pipe(z.string().min(1)) }, async (c, data) => {
    requireMember(c)
    await limit(c.db, c.secret, 'work-lookup', c.me.id, 12, 60)
    return data
  }),
  saveProfile: action(
    {
      person: id,
      version: z.int().nonnegative(),
      image: z.string().max(800000).optional(),
      name,
      institution: required(180),
      profile,
      visibility: publicListing,
    },
    async (c, data) => {
      requireMember(c)
      check(c.me.id === data.person)
      check(
        c.me.profile_version === data.version,
        'This profile changed in another window. Copy your edits and reload to see the latest version.',
        409,
      )
      check(
        data.profile.timezone === c.me.profile.timezone || validTimeZone(data.profile.timezone),
        'Choose a time zone from the list.',
        400,
      )
      // The legacy second website counts toward the limit. Leave existing
      // links alone when a member edits unrelated profile fields.
      if (data.profile.links !== undefined || data.profile.website2 !== (c.me.profile.website2 || '')) {
        const links = data.profile.links ?? c.me.profile.links ?? []
        check(
          links.length + (data.profile.website2 ? 1 : 0) <= maxProfileLinks,
          `Choose up to ${maxProfileLinks} additional links.`,
          400,
        )
      }
      // Accept older profile forms without saving retired fields.
      delete data.profile.languages
      delete data.profile.methods
      const photo = data.image === undefined ? c.me.photo : await preparePhoto(data.image)
      if (data.name !== c.me.name) {
        await c.one('SELECT pg_advisory_xact_lock(930052)')
        check(!(await duplicate(c, data.name)), 'Please request a name review in Settings.', 409)
      }
      await c.one(
        `UPDATE person SET name=$2,institution=$3,profile=(CASE WHEN $7 THEN profile-'credit'-'creditUrl' ELSE profile END) - 'methods' || $4::jsonb,
      visibility=$5,photo=$6,profile_version=profile_version+1 WHERE id=$1`,
        c.me.id,
        data.name,
        data.institution,
        data.profile,
        c.me.visibility,
        photo,
        data.image !== undefined,
      )
      await c.audit('profile.' + c.me.visibility, c.me.id)
      return { note: 'Profile saved.' }
    },
  ),
  updates: action({ enabled: z.boolean() }, async (c, { enabled }) => {
    check(c.me && ['guest', 'member'].includes(c.me.status))
    await c.one('UPDATE person SET updates=$2 WHERE id=$1', c.me.id, enabled)
    if (!enabled) {
      await c.one('DELETE FROM notification WHERE person=$1', c.me.id)
      await c.one(`UPDATE event_delivery d SET status='skipped' FROM member_notice n
        WHERE n.id=d.notice AND n.person=$1 AND d.status='queued'`, c.me.id)
    }
    return { note: 'Email preference saved.' }
  }),
  export: action({}, async (c) => {
    requireVerifiedSession(c)
    const p = c.me?.id
    return {
      email: c.user.email,
      person: c.me,
      mailingList: await c.one('SELECT mode,source,changed_at FROM subscriber WHERE email=$1',c.user.email),
      notifications: await c.all(
        'SELECT kind,target,created_at,read_at FROM member_notice WHERE account=$1 AND person=$2 ORDER BY created_at DESC',
        c.user.id,
        p,
      ),
      mailSignature: await c.one('SELECT content,enabled FROM mail_signature WHERE account=$1', c.user.id),
      eventMessages: await c.all(
        `SELECT m.activity,m.subject,m.body,m.formatting,m.created_at FROM event_message m
         WHERE m.author=$2 OR EXISTS (SELECT 1 FROM member_notice n WHERE n.kind='eventMessage'
         AND n.target=m.id AND n.account=$1 AND n.person=$2) ORDER BY m.created_at DESC`, c.user.id,p),
      memberships: await c.all('SELECT started,ended FROM membership WHERE person=$1', p),
      registrations: await c.all(
        'SELECT r.*,a.title FROM registration r JOIN activity a ON a.id=r.activity WHERE r.person=$1',
        p,
      ),
      service: p ? await records(c, p) : [],
      proposals: await c.all(
        'SELECT id,title,notes,starts,ends,capacity,kind,state FROM activity WHERE proposer=$1',
        p,
      ),
      posts: await c.all('SELECT * FROM post WHERE person=$1', p),
      sent: await c.all('SELECT post,message,address,state FROM introduction WHERE sender=$1', p),
      replies: await c.all(
        'SELECT post,reply,state FROM introduction WHERE post IN (SELECT id FROM post WHERE person=$1)',
        p,
      ),
      requests: await c.all(
        `SELECT kind,CASE WHEN kind IN ('profile claim','membership') THEN (detail::jsonb-'stamp'-'revision'-'notice')::text
           ELSE detail END AS detail,created_at,resolved_at FROM request WHERE account=$1`,
        c.user.id,
      ),
    }
  }),
  leave: action({ confirm: z.literal('LEAVE') }, async (c) => {
    requireVerifiedSession(c)
    requireMember(c)
    check(!(await c.one('SELECT 1 FROM staff WHERE person=$1', c.me.id)), 'Arrange a staff handover first.')
    await withdraw(c, c.me.id, 'left')
    return { note: 'Membership ended. Your account and private records remain available.' }
  }),
  close: action({ confirm: z.literal('CLOSE') }, async (c) => {
    requireVerifiedSession(c)
    check(
      !c.me || ['guest', 'left'].includes(c.me.status),
      'End your membership or contact the coordinating team first.',
    )
    if (c.me) {
      await c.one(
        'UPDATE recognition SET visible=false,link_digest=NULL,link_expires=NULL WHERE person=$1',
        c.me.id,
      )
      await c.one('DELETE FROM notification WHERE person=$1', c.me.id)
      await c.one('UPDATE person SET updates=false WHERE id=$1', c.me.id)
      await c.audit('close', c.me.id)
    }
    await closeClaims(c, c.user.id)
    await c.one('DELETE FROM "user" WHERE id=$1', c.user.id)
    return { signedOut: true }
  }),
  peopleAccess: action({}, async (c) => {
    requireStaff(c)
    const subscriptions = await c.all(`SELECT id,email,person,revision FROM (${recipients}) a ORDER BY email`)
    return {
      subscriptions,
      ...(await profileClaimQueue(c)),
      people: await c.all(
        `SELECT p.id,p.name,p.institution,p.status,p.account IS NOT NULL AS linked,p.visibility,
          m.started AS since, coalesce(events.records,'[]'::jsonb) AS records
         FROM person p
         LEFT JOIN membership m ON m.person=p.id AND m.ended IS NULL
         LEFT JOIN (
           SELECT r.person,jsonb_agg(jsonb_build_object(
             'title',a.title,'starts',a.starts,'role',r.role,'state',r.state
           ) ORDER BY a.starts DESC,r.role) AS records
           FROM recognition r JOIN activity a ON a.id=r.activity GROUP BY r.person
         ) events ON events.person=p.id
         ORDER BY p.name,p.id`,
      ),
    }
  }),
  queue: action({}, async (c, { section } = {}) => {
    requireStaff(c)
    const history = !section || section === 'changes'
    return {
      ...(!section || section === 'queue' ? await profileClaimQueue(c) : {}),
      ...(section !== 'changes' ? await workQueue(c, section) : {}),
      people: !history ? undefined : await c.all(
        `SELECT id,name,institution,status,account IS NOT NULL AS linked FROM person ORDER BY name`,
      ),
      requests: section === 'changes' ? undefined : await c.all(
        `SELECT r.id,r.kind,r.detail,r.target,r.person,r.created_at,u.email,w.assignee,w.waiting,w.note,
          coalesce(w.revision,0) AS revision,w.changed_at,x.activity,x.role,a.title AS event_title,p.name AS applicant,p.institution,
          CASE WHEN a.id IS NOT NULL THEN u."emailVerified" AND p.account=u.id AND p.status='member' AND a.starts>now() AND a.state='open' END AS eligible
        FROM request r LEFT JOIN "user" u ON u.id=r.account
        LEFT JOIN request_review w ON w.ticket=r.id
        LEFT JOIN activity a ON a.id=r.target AND r.kind='organizer application'
        LEFT JOIN person p ON p.id=r.person AND (a.id IS NOT NULL OR r.kind IN ($3,$4,$5))
        LEFT JOIN recognition x ON x.id=r.target AND r.kind='record correction'
        WHERE ${reviewable}
        ORDER BY r.created_at`,
        c.user.id,
        c.me.id,
        volunteerKind,
        interestKind,
        ideaKind,
      ),
      log: history ? await c.all('SELECT action,actor,target,at FROM audit ORDER BY id DESC LIMIT 50') : undefined,
    }
  }),
  separateProfile: action(
    { ticket: id, revision: z.int().nonnegative().default(0), name, institution: short(180), verified: z.literal(true) },
    async (c, d) => {
      requireStaff(c)
      requireVerifiedSession(c)
      const row = missing(
        await c.one(
          `SELECT r.account FROM request r JOIN "user" u ON u.id=r.account
      WHERE r.id=$1 AND r.kind='possible duplicate' AND r.resolved_at IS NULL
      AND u."emailVerified" AND r.account<>$2 FOR UPDATE OF u,r`,
          d.ticket,
          c.user.id,
        ),
      )
      await checkReviewRevision(c, d.ticket, d.revision)
      check(!(await c.one('SELECT id FROM person WHERE account=$1', row.account)))
      await checkNoClaim(c, row.account)
      await closeClaims(c,row.account)
      const person = await c.one(
        `INSERT INTO person(name,institution,account,status,agreed_at,visibility)
      VALUES($1,$2,$3,'member',now(),'public') RETURNING id`,
        d.name,
        d.institution,
        row.account,
      )
      await c.one('INSERT INTO membership(person) VALUES ($1)', person.id)
      await c.one('UPDATE request SET resolved_at=now() WHERE id=$1', d.ticket)
      await c.audit('separate profile', person.id)
      return { note: 'Created a separate member profile in People.' }
    },
  ),
  invite: action({ person: id, email: address, verified: z.literal(true) }, async (c, { person, email }) => {
    requireStaff(c)
    requireVerifiedSession(c)
    check(email !== c.user.email)
    if (await c.one(`SELECT 1 FROM person WHERE id=$1 AND status='member'
        AND EXISTS (SELECT 1 FROM staff WHERE owner_account IS NOT NULL)`, person)) {
      check(c.ownerReady, 'The network owner must sign in after appointment to connect member profiles.')
    }
    await limit(c.db, c.secret, 'invite', email, 3, 86400)
    c.after.push(await makeInvite(c, person, email))
    await c.audit('invite', person)
    return { note: 'Invitation sent.' }
  }),
  guest: action({ name, institution: short(180) }, async (c, data) => {
    requireStaff(c)
    check(!(await duplicate(c, data.name)), 'Check for an existing person first.', 409)
    const row = await c.one(
      'INSERT INTO person(name,institution) VALUES ($1,$2) RETURNING id',
      data.name,
      data.institution,
    )
    await c.audit('guest', row.id)
    return { note: 'Guest record created.' }
  }),
  suspend: action({ person: id }, async (c, { person }) => {
    requireStaff(c)
    requireVerifiedSession(c)
    check(person !== c.me.id && !(await c.one('SELECT 1 FROM staff WHERE person=$1', person)))
    missing(await c.one(`SELECT id FROM person WHERE id=$1 AND status='member' FOR UPDATE`, person))
    await withdraw(c, person, 'suspended')
    await c.one('DELETE FROM session WHERE "userId"=(SELECT account FROM person WHERE id=$1)', person)
    return {}
  }),
  reinstate: action({ person: id }, async (c, { person }) => {
    requireStaff(c)
    check(person !== c.me.id)
    missing(
      await c.one(`UPDATE person SET status='left' WHERE id=$1 AND status='suspended' RETURNING id`, person),
    )
    await c.audit('reinstate', person)
    return {}
  }),
}
