-- All application and authentication tables live in the private tmm schema.
BEGIN;
SET LOCAL search_path = tmm;
CREATE TABLE IF NOT EXISTS person (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_key text UNIQUE,
  account text UNIQUE REFERENCES "user"(id) ON DELETE SET NULL,
  name text NOT NULL,
  institution text NOT NULL DEFAULT '',
  profile jsonb NOT NULL DEFAULT '{}',
  photo text,
  visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','members','public')),
  status text NOT NULL DEFAULT 'guest' CHECK (status IN ('guest','member','left','suspended')),
  agreed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS membership (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person uuid NOT NULL REFERENCES person,
  started timestamptz NOT NULL DEFAULT now(),
  ended timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS membership_current ON membership(person) WHERE ended IS NULL;
CREATE TABLE IF NOT EXISTS staff (
  person uuid PRIMARY KEY REFERENCES person
);
CREATE TABLE IF NOT EXISTS strong_session (
  id text PRIMARY KEY REFERENCES session(id) ON DELETE CASCADE,
  recovery boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS invitation (
  digest text PRIMARY KEY,
  person uuid NOT NULL REFERENCES person,
  recipient text NOT NULL,
  expires timestamptz NOT NULL DEFAULT now()+ interval '48 hours',
  used timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS open_invite ON invitation(person) WHERE used IS NULL;
CREATE TABLE IF NOT EXISTS activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  notes text NOT NULL,
  starts timestamptz NOT NULL,
  ends timestamptz NOT NULL CHECK(ends > starts),
  capacity integer NOT NULL CHECK(capacity BETWEEN 1 AND 10000),
  kind text NOT NULL CHECK(kind IN ('event','project','reading','challenge')),
  proposer uuid REFERENCES person,
  inaugural boolean NOT NULL DEFAULT false,
  state text NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed','open','closed','cancelled'))
);
CREATE UNIQUE INDEX IF NOT EXISTS inaugural ON activity(inaugural) WHERE inaugural;
CREATE TABLE IF NOT EXISTS organizer (
  activity uuid NOT NULL REFERENCES activity,
  person uuid NOT NULL REFERENCES person,
  expires timestamptz NOT NULL,
  PRIMARY KEY (activity, person)
);
CREATE TABLE IF NOT EXISTS registration (
  activity uuid NOT NULL REFERENCES activity,
  person uuid NOT NULL REFERENCES person,
  state text NOT NULL CHECK (state IN ('interested','registered','waitlist','cancelled')),
  attended boolean NOT NULL DEFAULT false CHECK(NOT attended OR state='registered'),
  entered timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (activity, person)
);
CREATE INDEX IF NOT EXISTS registrations_by_person ON registration(person);
CREATE TABLE IF NOT EXISTS recognition (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person uuid NOT NULL REFERENCES person,
  activity uuid NOT NULL REFERENCES activity,
  role text NOT NULL CHECK(role IN ('lead','co','organizer','speaker','panelist','moderator','discussant','contributor','reading','challenge')),
  detail text NOT NULL,
  affiliation text NOT NULL,
  session_no integer,
  recorded_by uuid REFERENCES person,
  approved_by uuid REFERENCES person CHECK(approved_by <> person),
  issued_name text,
  issued_at timestamptz,
  visible boolean NOT NULL DEFAULT false,
  state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','offered','issued','declined','revoked')),
  replaces uuid UNIQUE REFERENCES recognition(id),
  CHECK (NOT visible OR state='issued'),
  CHECK (state <> 'issued' OR (approved_by IS NOT NULL AND issued_at IS NOT NULL AND issued_name IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS active_recognition ON recognition(person,activity,role) WHERE state <> 'revoked';
CREATE TABLE IF NOT EXISTS post (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person uuid NOT NULL REFERENCES person,
  kind text NOT NULL CHECK(kind IN ('collaboration','methods','discussion','co-organizer')),
  title text NOT NULL,
  details text NOT NULL,
  commitment text NOT NULL,
  expires timestamptz NOT NULL DEFAULT now()+ interval '30 days',
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','open','closed'))
);
CREATE TABLE IF NOT EXISTS introduction (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post uuid NOT NULL REFERENCES post,
  sender uuid NOT NULL REFERENCES person,
  message text NOT NULL,
  address text NOT NULL,
  reply text,
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','accepted','declined','withdrawn')),
  UNIQUE(post,sender)
);
CREATE TABLE IF NOT EXISTS blocked (
  owner uuid NOT NULL REFERENCES person,
  target uuid NOT NULL REFERENCES person CHECK(owner <> target),
  PRIMARY KEY(owner,target)
);
CREATE TABLE IF NOT EXISTS request (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account text REFERENCES "user"(id) ON DELETE SET NULL,
  person uuid REFERENCES person,
  kind text NOT NULL,
  detail text NOT NULL,
  target uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS active_request ON request(account,kind,coalesce(target,'00000000-0000-0000-0000-000000000000')) WHERE resolved_at IS NULL;
CREATE TABLE IF NOT EXISTS audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor uuid,
  action text NOT NULL,
  target uuid,
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS throttle (
  key text PRIMARY KEY,
  hits integer NOT NULL,
  expires timestamptz NOT NULL
);
ALTER TABLE activity ADD COLUMN IF NOT EXISTS meeting_url text;
ALTER TABLE person ADD COLUMN IF NOT EXISTS profile_version integer NOT NULL DEFAULT 0;
ALTER TABLE recognition ADD COLUMN IF NOT EXISTS link_digest text;
ALTER TABLE recognition ADD COLUMN IF NOT EXISTS link_expires timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS active_review_link ON recognition(link_digest) WHERE link_digest IS NOT NULL;
ALTER TABLE person ADD COLUMN IF NOT EXISTS updates boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS delivery (
  attempted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS notification (
  person uuid NOT NULL REFERENCES person,
  kind text NOT NULL CHECK(kind IN ('activity','review','board')),
  created_at timestamptz NOT NULL DEFAULT now(),
  attempts int NOT NULL DEFAULT 0,
  retry_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(person,kind)
);
-- A fixed cleanup routine permits scheduled expiry without granting deletion of unexpired rows.
CREATE OR REPLACE FUNCTION tmm.expire_membership_data() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, tmm, pg_temp AS $cleanup$
BEGIN
  UPDATE tmm.activity SET meeting_url=NULL WHERE ends<=now() AND meeting_url IS NOT NULL;
  UPDATE tmm.request r SET resolved_at=now() FROM tmm.activity a
    WHERE a.id=r.target AND r.kind='organizer application' AND a.starts<=now() AND r.resolved_at IS NULL;
  UPDATE tmm.recognition SET link_digest=NULL,link_expires=NULL WHERE link_expires<=now();
  DELETE FROM tmm.throttle WHERE expires<now();
  DELETE FROM tmm.delivery WHERE attempted_at<now()-interval '24 hours';
  DELETE FROM tmm.notification WHERE created_at<now()-interval '7 days';
  DELETE FROM tmm.invitation WHERE expires<now() OR used IS NOT NULL;
  DELETE FROM tmm.session WHERE "expiresAt"<now();
  DELETE FROM tmm.verification WHERE "expiresAt"<now();
  DELETE FROM tmm."rateLimit" WHERE "lastRequest"<extract(epoch FROM now()-interval '1 day')*1000;
  DELETE FROM tmm."user" u WHERE NOT u."emailVerified" AND u."createdAt"<now()-interval '7 days'
    AND NOT EXISTS (SELECT 1 FROM tmm.person p WHERE p.account=u.id);
END
$cleanup$;
REVOKE ALL ON FUNCTION tmm.expire_membership_data() FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA tmm FROM PUBLIC;
COMMIT;
