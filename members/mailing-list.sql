SET LOCAL lock_timeout='4s';
CREATE TABLE IF NOT EXISTS tmm.subscriber (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE NOT NULL CHECK (email=lower(email)),
  mode text NOT NULL CHECK (mode IN ('each','digest','off')),
  source text NOT NULL CHECK (source IN ('groups','account','confirmed','coordinator')),
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  changed_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON tmm.subscriber FROM PUBLIC;

CREATE TABLE IF NOT EXISTS tmm.list_confirmation (
  code text PRIMARY KEY,
  email text NOT NULL,
  revision uuid,
  expires timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS tmm.bulletin (
  id uuid PRIMARY KEY,
  author uuid NOT NULL REFERENCES tmm.person,
  subject text NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz
);
CREATE TABLE IF NOT EXISTS tmm.bulletin_delivery (
  bulletin uuid NOT NULL REFERENCES tmm.bulletin,
  subscriber uuid NOT NULL REFERENCES tmm.subscriber,
  revision uuid NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','sending','sent','skipped','uncertain')),
  PRIMARY KEY(bulletin,subscriber)
);
CREATE INDEX IF NOT EXISTS bulletin_queued ON tmm.bulletin_delivery(subscriber) WHERE status='queued';
REVOKE ALL ON tmm.list_confirmation,tmm.bulletin,tmm.bulletin_delivery FROM PUBLIC;

-- Match the existing roster without using display names as account identifiers.
CREATE TABLE IF NOT EXISTS tmm.member_delivery (
  term uuid PRIMARY KEY REFERENCES tmm.membership(id),
  subscriber uuid UNIQUE NOT NULL REFERENCES tmm.subscriber(id),
  inherited boolean NOT NULL
);
REVOKE ALL ON tmm.member_delivery FROM PUBLIC;
