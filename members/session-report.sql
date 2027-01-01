-- Imported event reports are read-only to the site. They cannot create
-- bookings, access to a meeting, contact lists or certificate entitlements.
SET LOCAL lock_timeout='4s';
CREATE TABLE IF NOT EXISTS tmm.session_report (
  activity uuid PRIMARY KEY REFERENCES tmm.activity,
  registered integer NOT NULL CHECK(registered>=0),
  cancelled integer NOT NULL CHECK(cancelled>=0),
  reported integer NOT NULL CHECK(reported>=0),
  unidentified integer NOT NULL CHECK(unidentified>=0),
  listed integer NOT NULL CHECK(listed>=0 AND listed+unidentified=reported),
  during integer NOT NULL CHECK(during BETWEEN 0 AND listed),
  connections integer NOT NULL CHECK(connections>=listed),
  linked integer NOT NULL CHECK(linked BETWEEN 0 AND least(registered,listed)),
  multiple integer NOT NULL CHECK(multiple BETWEEN 0 AND linked AND multiple+linked<=listed),
  imported_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON tmm.session_report FROM PUBLIC;
