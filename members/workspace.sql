SET LOCAL lock_timeout='4s';
CREATE TABLE IF NOT EXISTS tmm.plan_session (
  ticket uuid REFERENCES tmm.request_review(ticket) ON DELETE CASCADE,
  activity uuid REFERENCES tmm.activity(id) ON DELETE CASCADE,
  active boolean NOT NULL DEFAULT true,
  changed_by uuid NOT NULL REFERENCES tmm.person(id),
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(ticket,activity)
);
CREATE INDEX IF NOT EXISTS plan_session_activity ON tmm.plan_session(activity) WHERE active;

CREATE TABLE IF NOT EXISTS tmm.member_notice (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account text NOT NULL REFERENCES tmm."user"(id) ON DELETE CASCADE,
  person uuid NOT NULL REFERENCES tmm.person(id) ON DELETE CASCADE,
  kind text NOT NULL,
  target uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  read_at timestamptz
);
CREATE INDEX IF NOT EXISTS member_notice_recipient ON tmm.member_notice(account,person,created_at DESC);
REVOKE ALL ON tmm.plan_session,tmm.member_notice FROM PUBLIC;
