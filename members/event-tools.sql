SET LOCAL lock_timeout='4s';
ALTER TABLE tmm.activity
  ADD COLUMN IF NOT EXISTS registration_paused boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS calendar_revision int NOT NULL DEFAULT 0;

-- A private subscription follows one verified account and one membership term.
CREATE TABLE IF NOT EXISTS tmm.calendar_feed (
  person uuid PRIMARY KEY REFERENCES tmm.person ON DELETE CASCADE,
  account text NOT NULL REFERENCES tmm."user" ON DELETE CASCADE,
  term uuid NOT NULL REFERENCES tmm.membership ON DELETE CASCADE,
  fingerprint text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS tmm.event_message (
  id uuid PRIMARY KEY,
  activity uuid NOT NULL REFERENCES tmm.activity,
  author uuid NOT NULL REFERENCES tmm.person,
  subject text NOT NULL,
  body text NOT NULL,
  audience text NOT NULL CHECK (audience IN ('registered','waitlist','attended','selected')),
  stopped_at timestamptz,
  recipients integer NOT NULL CHECK (recipients > 0),
  opted_in integer NOT NULL CHECK (opted_in BETWEEN 0 AND recipients),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS event_message_activity ON tmm.event_message(activity,created_at DESC);
-- Delivery jobs contain no plaintext addresses. Restores never replay queued mail.
CREATE TABLE IF NOT EXISTS tmm.event_delivery (
  notice uuid PRIMARY KEY REFERENCES tmm.member_notice ON DELETE CASCADE,
  message uuid NOT NULL REFERENCES tmm.event_message,
  booking text NOT NULL CHECK (booking IN ('registered','waitlist')),
  entered timestamptz NOT NULL,
  address_key text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','sending','sent','skipped','uncertain'))
);
CREATE INDEX IF NOT EXISTS event_delivery_message ON tmm.event_delivery(message,status);
CREATE INDEX IF NOT EXISTS event_delivery_pending ON tmm.event_delivery(message) WHERE status='queued';
REVOKE ALL ON tmm.calendar_feed,tmm.event_message,tmm.event_delivery FROM PUBLIC;
