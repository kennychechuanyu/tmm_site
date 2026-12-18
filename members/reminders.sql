SET LOCAL lock_timeout='4s';
CREATE TABLE IF NOT EXISTS tmm.reminder (
  id uuid PRIMARY KEY,
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 140),
  category text NOT NULL CHECK (category IN ('funding','event','admin','other')),
  follow_up date NOT NULL,
  deadline date CHECK (deadline >= follow_up),
  provisional boolean NOT NULL DEFAULT false CHECK (NOT provisional OR deadline IS NOT NULL),
  assignee uuid REFERENCES tmm.person(id),
  source text NOT NULL DEFAULT '' CHECK (length(source) <= 1000 AND (source='' OR source LIKE 'https://%')),
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 1500),
  done boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by uuid NOT NULL REFERENCES tmm.person(id)
);
REVOKE ALL ON tmm.reminder FROM PUBLIC;
CREATE INDEX IF NOT EXISTS reminder_open ON tmm.reminder(follow_up,deadline) WHERE NOT done;
