SET LOCAL lock_timeout='4s';
CREATE TABLE IF NOT EXISTS tmm.request_review (
  ticket uuid PRIMARY KEY REFERENCES tmm.request(id) ON DELETE CASCADE,
  assignee uuid REFERENCES tmm.person(id),
  waiting boolean NOT NULL DEFAULT false,
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 600),
  decision text CHECK (decision IN ('approved','declined')),
  revision integer NOT NULL CHECK (revision > 0),
  changed_by uuid NOT NULL REFERENCES tmm.person(id),
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON tmm.request_review FROM PUBLIC;

CREATE TABLE IF NOT EXISTS tmm.membership_reviewer (
  term uuid PRIMARY KEY REFERENCES tmm.membership(id),
  account text NOT NULL REFERENCES tmm."user"(id) ON DELETE CASCADE
);
REVOKE ALL ON tmm.membership_reviewer FROM PUBLIC;
