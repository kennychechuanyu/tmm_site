import { queries } from '../../members/core.mjs'
import { makeInvite } from '../../members/people.mjs'

export const sampleAddress = 'kenny@example.test'

export async function sample(config) {
  if (!config.local || !config.origin.startsWith('http://127.0.0.1:')) throw Error('Local samples only.')
  const db = queries(config.pool)
  const person = await db.one("SELECT id,account,status FROM person WHERE legacy_key='kenny-yu'")
  if (!person || person.account || person.status !== 'member') return null
  const { id } = person
  const reviewer =
    (await db.one("SELECT id FROM person WHERE legacy_key='pilot-reviewer'")) ||
    (await db.one(
      "INSERT INTO person(name,legacy_key) VALUES('Local reviewer','pilot-reviewer') RETURNING id",
    ))
  await db.one(
    `UPDATE recognition SET approved_by=$1,state='offered',issued_name='Kenny Yu'
    WHERE person=$2 AND state='draft'`,
    reviewer.id,
    id,
  )
  const deliver = await makeInvite({ ...config, ...db }, id, sampleAddress)
  await deliver()
  return config.inbox.at(-1).text.split(' ')[1]
}
