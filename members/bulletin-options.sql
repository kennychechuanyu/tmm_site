SET LOCAL lock_timeout='4s';
ALTER TABLE tmm.bulletin
  ADD COLUMN IF NOT EXISTS send_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS zone text NOT NULL DEFAULT 'UTC',
  ADD COLUMN IF NOT EXISTS attachments jsonb NOT NULL DEFAULT '[]';
CREATE TABLE IF NOT EXISTS tmm.mail_draft (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author uuid NOT NULL REFERENCES tmm.person,
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  content jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS tmm.mail_wakeup (
  ticket uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expires timestamptz NOT NULL
);
REVOKE ALL ON tmm.mail_draft,tmm.mail_wakeup FROM PUBLIC;
