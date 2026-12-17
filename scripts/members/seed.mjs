import { readFile } from 'node:fs/promises'
import { load } from 'js-yaml'
import { networkMembers, coordinatingCommittee, slugOf } from '../../src/data/people.ts'
import { rosterPortraits } from '../../src/utils/photos.ts'
import { transaction } from '../../members/core.mjs'

export async function seed(pool) {
  const source = await readFile(
    new URL('../../src/content/events/interpretability-panel.md', import.meta.url),
    'utf8',
  )
  const event = load(source.split(/^---\s*$/m)[1])
  const founding = await readFile(
    new URL('../../src/content/news/2025-11-14-founding-discussion.md', import.meta.url),
    'utf8',
  )
  const listed = new Set(load(founding.split(/^---\s*$/m)[1]).participants)
  const people = [...coordinatingCommittee, ...networkMembers]
  const roster = new Map(people.map((person) => [person.name, person]))
  const visitors = new Set(['Marcel Binz', 'Jennifer Trueblood'])
  const duties = []
  for (const role of ['speaker', 'panelist', 'moderator']) {
    for (const participant of event[role + 's']) {
      const { name, institution } = participant
      if (!roster.has(name) && !visitors.has(name))
        throw Error('Review the inaugural roster before importing.')
      if (!roster.has(name)) roster.set(name, { name, institution })
      const i = event.talks.findIndex((t) =>
        role === 'speaker' ? t.speaker === name : role === 'panelist' && t.panel.includes(name),
      )
      const detail = i < 0 ? 'Symposium moderation' : event.talks[i].title
      duties.push({ name, role, institution, detail, session: i < 0 ? null : i + 1 })
    }
  }
  for (const { name, institution, organizerRole: role } of event.organizers) {
    if (!roster.has(name) || !['lead', 'co'].includes(role)) throw Error('Review the inaugural organizers.')
    duties.push({ name, role, institution, detail: 'Inaugural event organization' })
  }
  if (
    new Set([...roster.keys()].map(slugOf)).size !== roster.size ||
    duties.length !== 28 ||
    duties.some((d) => !d.role || (['speaker', 'panelist'].includes(d.role) && !d.session))
  ) {
    throw Error('Unexpected roster or programme. Check the source mapping.')
  }
  return transaction(pool, async ({ one }) => {
    const eventRow = await one(
      `INSERT INTO activity(title,notes,starts,ends,capacity,kind,state,inaugural)
      VALUES($1,$2,'2026-10-15T13:30Z','2026-10-15T17:30Z',10000,'event','closed',true)
      ON CONFLICT DO NOTHING RETURNING id`,
      event.title,
      event.description,
    )
    // A one-time snapshot. Never apply roster changes by matching display names on later runs.
    if (!eventRow) return false
    const ids = new Map()
    for (const p of roster.values()) {
      const member = !visitors.has(p.name)
      const key = slugOf(p.name)
      const full = listed.has(p.name) || duties.some((d) => d.name === p.name)
      const includePortrait = full || rosterPortraits.has(key)
      const profile = {
        group: p.role || '',
        position: p.position || '',
        team: coordinatingCommittee.includes(p),
        ...(full && {
          bio: p.bio || '',
          links: p.links || [],
          website: p.website || '',
          website2: p.website2 || '',
          credit: p.photoCredit || '',
          creditUrl: p.photoCreditUrl || '',
        }),
      }
      const { id } = await one(
        `INSERT INTO person(legacy_key,name,institution,profile,photo,status,visibility)
        VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        key,
        p.name,
        p.institution || '',
        profile,
        (includePortrait && p.image) || null,
        member ? 'member' : 'guest',
        member ? 'public' : 'private',
      )
      ids.set(p.name, id)
      if (member) await one('INSERT INTO membership(person) VALUES ($1)', id)
    }
    for (const d of duties) {
      await one(
        `INSERT INTO recognition(person,activity,role,detail,affiliation,session_no)
        VALUES($1,$2,$3,$4,$5,$6)`,
        ids.get(d.name),
        eventRow.id,
        d.role,
        d.detail,
        d.institution || '',
        d.session,
      )
    }
    return true
  })
}
