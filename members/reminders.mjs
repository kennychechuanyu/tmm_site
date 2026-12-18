import { z } from 'zod'
import { action, check, id, required, requireStaff, short } from './core.mjs'

const day = z.iso.date().refine((value) => value >= '2000-01-01')
const source = short(1000).refine((value) => {
  if (!value) return true
  if (!/^https:\/\/[^\s\\]+$/.test(value) || !URL.canParse(value)) return false
  const url = new URL(value)
  return !url.username && !url.password
})
const version = { id, revision: z.number().int().positive() }
const fields = {
  title: required(140).regex(/^[^\r\n]+$/),
  category: z.enum(['funding', 'event', 'admin', 'other']),
  followUp: day,
  deadline: day.nullable(),
  provisional: z.boolean(),
  assignee: id.nullable(),
  source,
  notes: short(1500),
}
const today = "(now() AT TIME ZONE 'Europe/Brussels')::date"
const order = 'follow_up, deadline NULLS LAST, title, id'
const team = "FROM staff f JOIN person p ON p.id=f.person WHERE p.status='member' AND p.account IS NOT NULL"

export async function nextReminder(c) {
  requireStaff(c)
  return c.one(`SELECT title,follow_up::text AS "followUp",
    (count(*) FILTER (WHERE follow_up<=${today}) OVER ())::int AS due
    FROM reminder WHERE NOT done ORDER BY ${order} LIMIT 1`)
}

function checkSaved(row) {
  check(row, 'This reminder changed. Reload the page to review the latest version.', 409)
}

export const reminderActions = {
  reminders: action({}, async (c) => {
    requireStaff(c)
    const { date } = await c.one(`SELECT ${today}::text AS date`)
    const people = await c.all(`SELECT p.id,p.name ${team} ORDER BY p.name,p.id`)
    const items = await c.all(`SELECT id,title,category,follow_up::text AS "followUp",deadline::text,
        provisional,assignee,source,notes,done,revision,updated_at AS "updatedAt",
        (SELECT name FROM person WHERE id=r.updated_by) AS editor
      FROM reminder r ORDER BY done, CASE WHEN done THEN updated_at END DESC, ${order}`)
    return { today: date, people, items }
  }),
  saveReminder: action({ id, revision: z.number().int().nonnegative(), ...fields }, async (c, d) => {
    requireStaff(c)
    check(!d.deadline || d.followUp <= d.deadline, 'Choose a follow-up on or before the deadline.', 400)
    check(!d.provisional || d.deadline, 'Enter the provisional deadline or leave it unmarked.', 400)
    if (d.assignee)
      check(await c.one(`SELECT 1 ${team} AND p.id=$1`, d.assignee), 'Choose a current coordinator.', 400)
    const values = [d.id, d.title, d.category, d.followUp, d.deadline, d.provisional, d.assignee, d.source, d.notes, c.me.id]
    if (d.revision === 0) {
      await c.one(
        `INSERT INTO reminder(id,title,category,follow_up,deadline,provisional,assignee,source,notes,updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, ...values,
      )
    } else {
      checkSaved(await c.one(
        `UPDATE reminder SET title=$2,category=$3,follow_up=$4,deadline=$5,provisional=$6,assignee=$7,
          source=$8,notes=$9,updated_by=$10,revision=revision+1,updated_at=clock_timestamp()
         WHERE id=$1 AND revision=$11 AND NOT done RETURNING id`, ...values, d.revision,
      ))
    }
    await c.audit(d.revision ? 'reminder.edit' : 'reminder.create', d.id)
    return { note: 'Reminder saved for the coordinating team.' }
  }),
  setReminderDone: action({ ...version, done: z.boolean() }, async (c, d) => {
    requireStaff(c)
    checkSaved(await c.one(
      `UPDATE reminder SET done=$3,updated_by=$4,revision=revision+1,updated_at=clock_timestamp()
       WHERE id=$1 AND revision=$2 AND done<>$3 RETURNING id`, d.id, d.revision, d.done, c.me.id,
    ))
    await c.audit(d.done ? 'reminder.complete' : 'reminder.reopen', d.id)
    return { note: d.done ? 'Moved to Completed.' : 'Reminder reopened.' }
  }),
}
