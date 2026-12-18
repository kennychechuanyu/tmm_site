import { readFile } from 'node:fs/promises'
import { address, check, id, transaction } from '../../members/core.mjs'

export async function installOwnerPolicy(pool) {
  const sql = await readFile(new URL('../../members/network-owner.sql', import.meta.url), 'utf8')
  await transaction(pool, ({ db }) => db.query(sql))
}

// Appointments are made from the operator environment, never by a web request.
export async function appointOwner(pool, person, email, grant) {
  id.parse(person)
  check(typeof grant === 'boolean')
  return transaction(pool, async ({ one }) => {
    check(
      await one("SELECT 1 FROM pg_namespace WHERE nspname='tmm' AND pg_get_userbyid(nspowner)=current_user"),
    )
    await one('SELECT pg_advisory_xact_lock(930055)')
    const member = await one(
      `SELECT p.account, p.status, u.email, u."emailVerified" AND u."twoFactorEnabled" AS eligible,
       f.owner_account FROM person p JOIN "user" u ON u.id=p.account JOIN staff f ON f.person=p.id
       WHERE p.id=$1 FOR UPDATE OF u,p,f`,
      person,
    )
    check(member)
    if (grant) {
      check(member.eligible && member.status === 'member' && member.email === address.parse(email))
      if (member.owner_account === member.account) return 'already appointed'
      check(!member.owner_account && !(await one('SELECT 1 FROM staff WHERE owner_account IS NOT NULL')))
      await one(
        'UPDATE staff SET owner_account=$2, owner_since=clock_timestamp(), owner_password_since=NULL WHERE person=$1',
        person,
        member.account,
      )
    } else {
      check(member.owner_account)
      await one(
        'UPDATE staff SET owner_account=NULL, owner_since=NULL, owner_password_since=NULL WHERE person=$1',
        person,
      )
    }
    await one('INSERT INTO audit(action,target) VALUES ($1,$2)', grant ? 'owner-add' : 'owner-remove', person)
    return grant ? 'appointed' : 'removed'
  })
}

// A change to one existing appointment, never a new grant. No HTTP entry point.
export async function useOwnerPassword(pool, person, email) {
  id.parse(person)
  const verified = address.parse(email)
  return transaction(pool, async ({ one }) => {
    check(
      await one("SELECT 1 FROM pg_namespace WHERE nspname='tmm' AND pg_get_userbyid(nspowner)=current_user"),
    )
    await one("SET LOCAL lock_timeout='4s'")
    await one('SELECT pg_advisory_xact_lock(930055)')
    const member = await one(
      `SELECT p.account FROM staff f JOIN person p ON f.person=p.id AND p.account=f.owner_account
       JOIN "user" u ON u.id=p.account
       WHERE p.id=$1 AND p.status='member' AND f.owner_since IS NOT NULL AND u.email=$2
         AND u."emailVerified" AND u."twoFactorEnabled"
         AND EXISTS (SELECT 1 FROM account a WHERE a."userId"=u.id AND a."providerId"='credential'
                     AND length(a.password)>0)
       FOR UPDATE OF u,p,f`,
      person,
      verified,
    )
    check(member)
    const account = member.account
    check(await one('DELETE FROM "twoFactor" WHERE "userId"=$1 RETURNING id', account))
    await one('DELETE FROM session WHERE "userId"=$1', account)
    await one(
      `DELETE FROM verification WHERE (identifier LIKE '2fa-%' AND value=$1)
         OR identifier IN ('sign-in-otp-'||$2, 'forget-password-otp-'||$2, 'email-verification-otp-'||$2)
         OR starts_with(identifier,'change-email-otp-'||$1||':')`,
      account,
      verified,
    )
    await one('UPDATE "user" SET "twoFactorEnabled"=false,"updatedAt"=clock_timestamp() WHERE id=$1', account)
    await one('UPDATE staff SET owner_password_since=clock_timestamp() WHERE person=$1', person)
    await one("INSERT INTO audit(action,target) VALUES ('owner.password-sign-in',$1)", person)
  })
}
