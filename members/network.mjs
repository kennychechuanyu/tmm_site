import { action, requireStaff } from './core.mjs'
import { recipients } from './mailing-list.mjs'

// Only aggregates and published session titles cross the staff boundary.
// Contributions count roles. Attendance counts one person per session even
// when both a registration and an attendance certificate exist. For imported
// sessions the source totals replace both counts, so claims never inflate them.
export const networkActions = {
  networkOverview: action({}, async (c) => {
    requireStaff(c)
    const snapshot = await c.one(`WITH people AS (
      SELECT p.id,lower(btrim(p.institution)) AS affiliation,u.id AS linked
      FROM person p LEFT JOIN "user" u ON u.id=p.account AND u."emailVerified" WHERE p.status='member'
    ), contacts AS (SELECT * FROM (${recipients}) a)
    SELECT now() AS as_of,count(*)::int AS members,count(linked)::int AS linked,
      count(DISTINCT affiliation) FILTER(WHERE affiliation NOT IN ('','independent'))::int AS affiliations,
      (SELECT count(*)::int FROM contacts) AS subscribers,
      (SELECT count(*)::int FROM contacts a JOIN people b ON b.id=a.person) AS subscribed_members,
      (SELECT count(*)::int FROM contacts WHERE person IS NULL) AS list_only,
      (SELECT count(DISTINCT o.person)::int FROM organizer o JOIN activity a ON a.id=o.activity
        JOIN people p ON p.id=o.person WHERE o.expires>now() AND a.state='open' AND a.ends>now()) AS organizers
      FROM people`)
    // Exact, case-insensitive matches only. Do not infer location from an
    // affiliation or label a unique free-text response as a research area.
    const groups = await c.all(`WITH attributes AS (
      SELECT p.id,'affiliation' AS kind,btrim(p.institution) AS label
      FROM person p WHERE p.status='member' AND p.visibility='public' AND lower(btrim(p.institution))<>'independent'
      UNION ALL
      SELECT p.id,'interest',btrim(value)
      FROM person p, LATERAL regexp_split_to_table(p.profile->>'interests','[,;]') AS value
      WHERE p.status='member' AND p.visibility='public'
    ), grouped AS (
      SELECT kind,min(label) AS label,count(DISTINCT id)::int AS members
      FROM attributes WHERE length(label) BETWEEN 2 AND 180 AND position('@' in label)=0
      GROUP BY kind,lower(label) HAVING count(DISTINCT id)>=3
    ) SELECT kind,label,members FROM (
      SELECT *,row_number() OVER (PARTITION BY kind ORDER BY members DESC,label) AS position FROM grouped
    ) ranked WHERE position<=10 ORDER BY kind,position`)
    const growth = await c.all(`WITH changes AS (
      SELECT started AS stamp,1 AS joined,0 AS exited FROM membership WHERE started<=now()
      UNION ALL SELECT ended,0,1 FROM membership WHERE ended<=now()
    ) SELECT to_char(stamp,'YYYY-MM') AS month, sum(joined)::int AS joined,sum(exited)::int AS exited,
      sum(sum(joined-exited)) OVER (ORDER BY to_char(stamp,'YYYY-MM'))::int AS members
      FROM changes GROUP BY 1 ORDER BY 1`)
    const sessions = await c.all(`WITH bookings AS (
      SELECT activity,count(*) FILTER(WHERE state='registered')::int AS registered,
        count(*) FILTER(WHERE state='waitlist')::int AS waiting FROM registration GROUP BY activity
    ), present AS (
      SELECT activity,person FROM registration WHERE attended
      UNION SELECT activity,person FROM recognition WHERE role='attendance' AND state IN ('offered','issued')
    ), service AS (
      SELECT activity,count(*)::int AS contributions,
        count(*) FILTER(WHERE state='issued')::int AS issued,
        count(DISTINCT person) FILTER(WHERE role IN ('lead','co','organizer'))::int AS organizers
      FROM recognition WHERE role NOT IN ('attendance','reading','challenge') AND state IN ('offered','issued')
      GROUP BY activity
    ) SELECT a.id,a.title,a.starts,a.ends,a.kind,CASE WHEN t.activity IS NULL THEN a.capacity END AS capacity,a.registration_paused,
      coalesce(t.registered,b.registered,0) AS registered,CASE WHEN t.activity IS NULL THEN coalesce(b.waiting,0) END AS waiting,
      t.activity IS NOT NULL AS imported,t.cancelled,t.during,t.unidentified,t.listed,t.connections,t.linked,t.multiple,
      coalesce(v.contributions,0) AS contributions,coalesce(v.issued,0) AS issued,
      coalesce(v.organizers,0) AS organizers,
      coalesce(t.reported,(SELECT count(*)::int FROM present p WHERE p.activity=a.id)) AS attendance
      FROM activity a LEFT JOIN bookings b ON b.activity=a.id LEFT JOIN service v ON v.activity=a.id
      LEFT JOIN session_report t ON t.activity=a.id AND a.state='closed' AND a.inaugural
      WHERE a.state IN ('open','closed') ORDER BY a.starts DESC,a.id`)
    const contributors = await c.all(`SELECT extract(year FROM a.starts)::int AS year,
      count(DISTINCT r.person)::int AS contributors,
      count(DISTINCT r.person) FILTER(WHERE r.role IN ('lead','co','organizer'))::int AS organizers
      FROM recognition r JOIN activity a ON r.activity=a.id WHERE a.state IN ('open','closed')
      AND r.state IN ('offered','issued') AND r.role NOT IN ('attendance','reading','challenge')
      GROUP BY GROUPING SETS ((extract(year FROM a.starts)),())`)
    return { snapshot, growth, sessions, contributors, groups }
  }),
}
