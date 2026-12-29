import { saveBackup, restoreBackup } from './backup.mjs'
import { configuration, databaseConfiguration } from '../../members/config.mjs'
import { address, check, id, transaction, verifyRuntime } from '../../members/core.mjs'
import { makeInvite } from '../../members/people.mjs'
import { deliverPending } from '../../members/mail.mjs'
import { grants, migrate } from './migrate.mjs'
import { seed } from './seed.mjs'
import { appointOwner } from './network-owner.mjs'

const [command, subject] = process.argv.slice(2)
const commands = [
  'check',
  'backup',
  'restore',
  'migrate',
  'grants',
  'import',
  'invite',
  'staff-add',
  'staff-remove',
  'mail-sender-add',
  'mail-sender-remove',
  'owner-add',
  'owner-remove',
  'deliver',
  'cleanup',
]
if (!commands.includes(command)) throw Error('Choose a command from ' + commands.join(', '))
if (process.env.TMM_ADMIN_ORIGIN !== process.env.TMM_ORIGIN || !process.env.TMM_ADMIN_ORIGIN) {
  throw Error(
    'Check the database target and set TMM_ADMIN_ORIGIN to the intended TMM_ORIGIN for this command.',
  )
}
const config = ['check', 'deliver', 'invite'].includes(command)
  ? configuration(process.env)
  : databaseConfiguration(process.env)
const { pool } = config
try {
  if (command === 'check') {
    await verifyRuntime(pool)
    console.log('Database role and membership schema checked.')
    await config.verifyMail()
    console.log('Mail relay connection and authentication checked. No message sent.')
  }
  if (command === 'backup' || command === 'restore') {
    check(subject && process.env.TMM_BACKUP_KEY)
    const operation = command === 'backup' ? saveBackup : restoreBackup
    console.log(await operation({ ...config, backupKey: process.env.TMM_BACKUP_KEY }, subject))
  }
  if (command === 'migrate') await migrate(config)
  if (command === 'grants') await grants(pool)
  if (command === 'import') console.log((await seed(pool)) ? 'Roster imported.' : 'No change to the roster.')
  if (command === 'invite') {
    // Bootstrap a verified legacy coordinator before the first staff account exists.
    const email = address.parse(process.env.TMM_INVITE_RECIPIENT)
    const send = await transaction(pool, async (db) => {
      const row = await db.one("SELECT id FROM person WHERE legacy_key=$1 AND status='member'", subject)
      check(row && process.env.TMM_VERIFIED_PERSON === row.id)
      await db.one("INSERT INTO audit(action,target) VALUES('bootstrap.invite',$1)", row.id)
      return makeInvite({ ...config, ...db }, row.id, email)
    })
    await send()
  }
  if (['owner-add', 'owner-remove'].includes(command)) {
    console.log(await appointOwner(pool, subject, process.env.TMM_VERIFIED_EMAIL, command === 'owner-add'))
  }
  if (['mail-sender-add','mail-sender-remove'].includes(command)) {
    const person = id.parse(subject)
    await transaction(pool, async ({one}) => {
      if(command==='mail-sender-add') {
        check(await one(`INSERT INTO mail_sender(term,account)
          SELECT m.id,u.id FROM person p JOIN membership m ON p.id=m.person AND m.ended IS NULL
          JOIN "user" u ON p.account=u.id AND u."emailVerified"
          WHERE p.id=$1 AND p.status='member' AND u.email=$2
          ON CONFLICT DO NOTHING RETURNING term`,person, process.env.TMM_VERIFIED_EMAIL))
      } else {
        check(await one('DELETE FROM mail_sender WHERE term IN (SELECT id FROM membership WHERE person=$1) RETURNING term',person))
      }
      await one('INSERT INTO audit(action,target) VALUES($1,$2)',command,person)
    })
  }
  if (['staff-add', 'staff-remove'].includes(command)) {
    const person = id.parse(subject)
    await transaction(pool, async ({ one }) => {
      const row = await one(
        `SELECT p.id,p.account,u."emailVerified" AS verified,p.status
        FROM person p LEFT JOIN "user" u ON p.account=u.id WHERE p.id=$1 FOR UPDATE OF p`,
        person,
      )
      check(row)
      if (command === 'staff-add') {
        check(row.verified && row.status === 'member')
        await one('INSERT INTO staff(person) VALUES ($1) ON CONFLICT DO NOTHING', person)
      } else {
        await one('DELETE FROM mail_sender WHERE term IN (SELECT id FROM membership WHERE person=$1)', person)
        await one('DELETE FROM membership_reviewer WHERE term IN (SELECT id FROM membership WHERE person=$1)', person)
        await one('DELETE FROM staff WHERE person=$1', person)
        await one('DELETE FROM organizer WHERE person=$1', person)
      }
      await one('DELETE FROM session WHERE "userId"=$1', row.account)
      await one('INSERT INTO audit(action,target) VALUES ($1,$2)', command, person)
    })
  }
  if (command === 'deliver') console.log('Updates delivered', await deliverPending(config))
  if (command === 'cleanup') {
    await pool.query('SELECT tmm.expire_membership_data()')
    await pool.query('DELETE FROM tmm.event_claim WHERE expires<=now()')
  }
  console.log('Completed', command)
} catch (error) {
  console.error('Membership operation failed.', error.name, error.code || '')
  process.exitCode = 1
} finally {
  await pool.end()
}
