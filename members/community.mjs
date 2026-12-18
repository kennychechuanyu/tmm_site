import { notice } from './workspace.mjs'
import { notify } from './mail.mjs'
import { z } from 'zod'
import { action, address, check, id, limit, missing, required, requireMember, requireStaff } from './core.mjs'
import { request } from './people.mjs'

const canContact = (a, b) => `NOT EXISTS (
  SELECT 1 FROM blocked WHERE (owner=${a} AND target=${b}) OR (owner=${b} AND target=${a}))`

export const communityActions = {
  board: action({}, async (c) => {
    requireMember(c)
    const posts = await c.all(
      `SELECT t.*,p.name,i.state AS my_introduction FROM post t JOIN person p ON t.person=p.id
      LEFT JOIN introduction i ON i.post=t.id AND i.sender=$1
      WHERE (t.person=$1 OR ($2 AND t.state='pending') OR
        (t.state='open' AND t.expires>now() AND ${canContact('t.person', '$1')}))
      ORDER BY t.expires DESC`,
      c.me.id,
      c.staff,
    )
    const introductions = await c.all(
      `SELECT i.id,t.id AS post,t.title,i.sender,i.message,i.state,s.name AS sender_name,
      p.name AS author,t.person,CASE WHEN i.state='accepted' THEN i.address END AS address,
      CASE WHEN i.state='accepted' THEN i.reply END AS reply FROM introduction i
      JOIN post t ON t.id=i.post JOIN person p ON p.id=t.person JOIN person s ON s.id=i.sender
      WHERE (t.person=$1 OR i.sender=$1) AND ${canContact('i.sender', 't.person')}
      AND (i.state='accepted' OR (t.state='open' AND t.expires>now() AND i.state<>'withdrawn'))`,
      c.me.id,
    )
    return {
      posts,
      introductions,
      blocked: await c.all(
        `SELECT p.id,p.name FROM blocked b JOIN person p ON b.target=p.id WHERE b.owner=$1`,
        c.me.id,
      ),
    }
  }),
  post: action(
    {
      kind: z.enum(['collaboration', 'methods', 'discussion', 'co-organizer']),
      title: required(160),
      details: required(1400),
      commitment: required(240),
      agree: z.literal(true),
    },
    async (c, d) => {
      requireMember(c)
      const { id } = await c.one(
        'INSERT INTO post(person,kind,title,details,commitment) VALUES ($1,$2,$3,$4,$5) RETURNING id',
        c.me.id,
        d.kind,
        d.title,
        d.details,
        d.commitment,
      )
      await c.audit('post', id)
      return { note: 'Sent for review. Your post expires 30 days after submission.' }
    },
  ),
  moderate: action({ post: id, decision: z.enum(['open', 'closed', 'renew']) }, async (c, d) => {
    requireMember(c)
    const row = missing(await c.one('SELECT * FROM post WHERE id=$1 FOR UPDATE', d.post))
    if (d.decision === 'renew') {
      check(row.person === c.me.id)
      await c.one(`UPDATE post SET state='pending',expires=now()+interval '30 days' WHERE id=$1`, d.post)
    } else {
      if (row.person !== c.me.id) requireStaff(c)
      else check(d.decision === 'closed')
      if (d.decision === 'open') check(row.state === 'pending' && row.expires > new Date())
      await c.one('UPDATE post SET state=$2 WHERE id=$1', d.post, d.decision)
    }
    await c.audit('post.' + d.decision, d.post)
    return {}
  }),
  introduction: action(
    { post: id, message: required(600), address, agree: z.literal(true) },
    async (c, d) => {
      requireMember(c)
      await limit(c.db, c.secret, 'introductions', c.me.id, 5, 86400)
      const row = missing(
        await c.one(
          `SELECT person FROM post WHERE id=$1 AND state='open' AND expires>now()
      AND ${canContact('person', '$2')} FOR UPDATE`,
          d.post,
          c.me.id,
        ),
      )
      check(row.person !== c.me.id)
      await c.one(
        'INSERT INTO introduction(post,sender,message,address) VALUES($1,$2,$3,$4)',
        d.post,
        c.me.id,
        d.message,
        d.address,
      )
      await notice(c, row.person, 'intro', d.post)
      await notify(c, row.person, 'board')
      return { note: 'Introduction requested. Contact details remain hidden until acceptance.' }
    },
  ),
  reply: action(
    { item: id, decision: z.enum(['accepted', 'declined', 'withdrawn']), address: address.optional() },
    async (c, d) => {
      requireMember(c)
      const row = missing(
        await c.one(
          `SELECT i.*,p.person FROM introduction i JOIN post p ON p.id=i.post WHERE i.id=$1
      AND p.state='open' AND p.expires>now() AND i.state='pending' AND ${canContact('i.sender', 'p.person')} FOR UPDATE OF i`,
          d.item,
        ),
      )
      check(d.decision === 'withdrawn' ? row.sender === c.me.id : row.person === c.me.id)
      if (d.decision === 'accepted') check(d.address)
      await c.one(
        `UPDATE introduction SET state=$2,reply=$3,address=CASE WHEN $2='accepted' THEN address ELSE '' END WHERE id=$1`,
        d.item,
        d.decision,
        d.decision === 'accepted' ? d.address : null,
      )
      if (d.decision !== 'withdrawn') await notice(c, row.sender, 'reply', row.post)
      if (d.decision === 'accepted') await notify(c, row.sender, 'board')
      return {}
    },
  ),
  block: action({ person: id, block: z.boolean() }, async (c, d) => {
    requireMember(c)
    check(d.person !== c.me.id)
    if (d.block) {
      await c.one(
        'INSERT INTO blocked(owner,target) VALUES ($1,$2) ON CONFLICT DO NOTHING',
        c.me.id,
        d.person,
      )
      await c.one(
        `UPDATE introduction i SET state='withdrawn',reply=NULL,address='' FROM post p
        WHERE i.post=p.id AND ((i.sender=$1 AND p.person=$2) OR (i.sender=$2 AND p.person=$1))`,
        c.me.id,
        d.person,
      )
    } else await c.one('DELETE FROM blocked WHERE owner=$1 AND target=$2', c.me.id, d.person)
    return {}
  }),
  report: action({ post: id, detail: required(600) }, async (c, d) => {
    requireMember(c)
    const post = missing(await c.one(`SELECT person FROM post WHERE id=$1 AND state='open'`, d.post))
    check(post.person !== c.me.id)
    return request(c, 'post report', d.detail, d.post)
  }),
}
