// Read the two final Teams webinar exports in the operator environment.
// Timestamps in both files use Brussels wall time. Compare activity intervals
// on that same clock, including only a positive overlap with the programme.
import { readFile } from 'node:fs/promises'
import { check } from '../../members/core.mjs'

const eventTitle = 'Interpretability in Psychological Models'
const start = Date.UTC(2026, 9, 15, 15, 30)
const end = Date.UTC(2026, 9, 15, 19, 30)
const normalized = (s) => s.trim().toLowerCase()

function wallTime(value) {
  const match = /^(\d\d?)\/(\d\d?)\/(\d\d), (\d\d?):(\d\d):(\d\d) (AM|PM)$/.exec(value.trim())
  check(match, 'Check Teams date format.')
  const [month, day, year, hour, minute, second] = match.slice(1, 7).map(Number)
  check(
    month === 10 &&
      [15, 16].includes(day) &&
      year === 26 &&
      hour >= 1 &&
      hour <= 12 &&
      minute < 60 &&
      second < 60,
    'Check Teams meeting dates.',
  )
  return Date.UTC(year + 2000, month - 1, day, (hour % 12) + (match[7] === 'PM' ? 12 : 0), minute, second)
}

function parseFile(bytes) {
  check(bytes[0] === 255 && bytes[1] === 254, 'Expected a Teams UTF-16LE export.')
  const sections = [[], [], []]
  let index = -1
  for (const raw of bytes.subarray(2).toString('utf16le').split(/\r?\n/)) {
    if (!raw) continue
    if (raw === ['1. Summary', '2. Participants', '3. In-Meeting Activities'][index + 1]) {
      index++
      continue
    }
    check(index >= 0, 'Check the report headings.')
    const row = raw
      .split('\t')
      .map((s) => (s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1).replaceAll('""', '"') : s))
    check(!sections[index].length || row.length === sections[index][0].length, 'Unexpected Teams columns.')
    sections[index].push(row)
  }
  check(index >= 1 && sections[0].length && sections[1].length, 'Missing Teams summary or participants.')
  const [summary, participants, connections] = sections
  const numbers = Object.fromEntries(summary)
  check(numbers['Meeting title'] === eventTitle, 'Unexpected meeting.')
  return { numbers, participants, connections }
}
const same = (a, b) => a.length === b.length && a.every((value, i) => value === b[i])
const identity = (r, role) => JSON.stringify([r[0], normalized(r[4]), role])

export async function readInauguralReports(registrationPath, attendancePath) {
  const [registration, meeting] = await Promise.all(
    [registrationPath, attendancePath].map(async (path) => parseFile(await readFile(path))),
  )
  const [regHeader, ...registrations] = registration.participants
  const [attHeader, ...participants] = meeting.participants
  const [logHeader, ...connections] = meeting.connections
  check(
    logHeader &&
      !registration.connections.length &&
      same(regHeader.slice(0, 5), [
        'Registration First Name',
        'Registration Last Name',
        'Registration Email',
        'Registration Time',
        'Registration Status',
      ]) &&
      same(attHeader.slice(0, 7), [
        'Name',
        'First Join',
        'Last Leave',
        'In-Meeting Duration',
        'Email',
        'Participant ID (UPN)',
        'Role',
      ]) &&
      same(attHeader.slice(7), regHeader) &&
      same(logHeader, ['Name', 'Join Time', 'Leave Time', 'Duration', 'Email', 'Role']),
    'Review the Teams column order.',
  )
  const links = new Map()
  for (const row of registrations) {
    const address = normalized(row[2])
    check(
      address && !links.has(address) && ['Registered', 'Canceled'].includes(row[4]),
      'Check the registration list.',
    )
    links.set(address, { row, seen: false, count: 0 })
  }

  const logs = new Map()
  for (const row of connections) {
    const key = identity(row, row[5])
    const first = wallTime(row[1]),
      last = wallTime(row[2])
    check(first <= last, 'Check the connection time range.')
    if (!logs.has(key)) logs.set(key, [])
    logs.get(key).push({ first, last })
  }
  const entries = []
  const groups = new Map()
  for (const row of participants) {
    const link = row[9] ? links.get(normalized(row[9])) : null
    if (row[9]) {
      check(link && same(row.slice(7), link.row), 'Reconcile the registration and attendance exports.')
      link.seen = true
    }
    if (!row[1]) {
      check(!row[2] && link, 'Missing join time.')
      continue
    }
    const first = wallTime(row[1]),
      last = wallTime(row[2])
    if (link) {
      check(link.row[4] === 'Registered', 'A cancelled registration has an attendance entry.')
      link.count++
    }
    const key = identity(row, row[6])
    const entry = { first, last, activity: [] }
    entries.push(entry)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(entry)
  }

  // Repeated display names can have nested time ranges. Give an exact
  // interval priority and reject any remaining ambiguity instead of counting
  // a connection for two different participant records.
  for (const [key, intervals] of logs) {
    for (const log of intervals) {
      const matches = (groups.get(key) ?? []).filter((e) => e.first <= log.first && e.last >= log.last)
      const exact = matches.filter((e) => e.first === log.first && e.last === log.last)
      const candidates = exact.length ? exact : matches
      check(candidates.length === 1, 'Check unmatched or ambiguous Teams connections.')
      candidates[0].activity.push(log)
    }
  }
  for (const { first, last, activity } of entries) {
    check(
      activity.some((l) => l.first === first) && activity.some((l) => l.last === last),
      'Check participant time ranges.',
    )
  }
  check(
    [...links.values()].every((l) => l.seen),
    'The two reports do not cover the same event.',
  )
  const registered = registrations.filter((r) => r[4] === 'Registered').length
  const cancelled = registrations.length - registered
  const reported = Number(meeting.numbers['Attended participants'])
  const unidentified = Number(meeting.numbers['Unidentified participants'])
  for (const { numbers } of [registration, meeting]) {
    check(
      +numbers['Registered participants'] === registered && +numbers['Canceled registrations'] === cancelled,
      'Refresh the final registration export.',
    )
  }
  check(
    reported === entries.length + unidentified && Number.isSafeInteger(unidentified) && unidentified >= 0,
    'Review the Teams attendance summary.',
  )
  const summary = {
    registered,
    cancelled,
    reported,
    unidentified,
    listed: entries.length,
    during: entries.filter((e) => e.activity.some((l) => Math.max(l.first, start) < Math.min(l.last, end)))
      .length,
    connections: connections.length,
    linked: [...links.values()].filter((l) => l.count > 0).length,
    multiple: [...links.values()].filter((l) => l.count > 1).length,
  }
  return { summary }
}

// Run inside a schema-owner transaction. Only explicit numeric fields ever
// enter PostgreSQL. Replaying a different report needs separate review.
export async function importInauguralReport({ one }, activity, { summary }) {
  check(await one("SELECT 1 FROM pg_namespace WHERE nspname='tmm' AND nspowner=current_user::regrole"))
  const target = await one(
    `SELECT id FROM activity WHERE id=$1 AND inaugural AND title=$2 AND state='closed'
       AND starts='2026-10-15T13:30Z' AND ends='2026-10-15T17:30Z' FOR UPDATE`,
    activity,
    eventTitle,
  )
  check(target, 'Unexpected inaugural session.')
  check(!(await one('SELECT 1 FROM registration WHERE activity=$1', activity)), 'Review existing bookings.')
  const { registered, cancelled, reported, unidentified, listed, during, connections, linked, multiple } =
    summary
  const values = [
    registered,
    cancelled,
    reported,
    unidentified,
    listed,
    during,
    connections,
    linked,
    multiple,
  ]
  check(values.every(Number.isSafeInteger) && registered > 0 && listed > 0, 'Expected final Teams totals.')
  const added = await one(
    `INSERT INTO session_report(activity,registered,cancelled,reported,unidentified,listed,during,connections,linked,multiple)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(activity) DO NOTHING RETURNING activity`,
    activity,
    ...values,
  )
  if (!added) {
    check(
      await one(
        `SELECT 1 FROM session_report WHERE activity=$1 AND registered=$2 AND cancelled=$3 AND reported=$4
        AND unidentified=$5 AND listed=$6 AND during=$7 AND connections=$8 AND linked=$9 AND multiple=$10`,
        activity,
        ...values,
      ),
      'Review the existing session report.',
    )
    return false
  }
  await one("INSERT INTO audit(action,target) VALUES('session.report.import',$1)", activity)
  return true
}
