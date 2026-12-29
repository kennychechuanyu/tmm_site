-- Apply after bulletin-options.sql and event-tools.sql. Existing messages stay plain text.
SET LOCAL lock_timeout='4s';
ALTER TABLE tmm.bulletin
  ADD COLUMN IF NOT EXISTS formatting jsonb,
  ADD COLUMN IF NOT EXISTS sender_account text;
ALTER TABLE tmm.event_message ADD COLUMN IF NOT EXISTS formatting jsonb;
ALTER TABLE tmm.mail_draft ADD COLUMN IF NOT EXISTS account text REFERENCES tmm."user"(id) ON DELETE CASCADE;
UPDATE tmm.mail_draft d SET account=p.account FROM tmm.person p
  WHERE d.author=p.id AND d.account IS NULL AND p.account IS NOT NULL;

CREATE TABLE IF NOT EXISTS tmm.mail_signature (
  account text PRIMARY KEY REFERENCES tmm."user"(id) ON DELETE CASCADE,
  content jsonb NOT NULL,
  enabled boolean NOT NULL,
  revision uuid NOT NULL DEFAULT gen_random_uuid()
);
REVOKE ALL ON tmm.mail_signature FROM PUBLIC;

-- Only the operator can grant announcements independently of other staff duties.
CREATE TABLE IF NOT EXISTS tmm.mail_sender (
  term uuid PRIMARY KEY REFERENCES tmm.membership(id),
  account text NOT NULL REFERENCES tmm."user"(id) ON DELETE CASCADE,
  granted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON tmm.mail_sender FROM PUBLIC;
