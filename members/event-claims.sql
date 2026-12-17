-- A verified sign-in can discover only its own single-use event match.
-- Only the operator can load a reviewed list. No addresses or Teams logs are stored.
SET LOCAL lock_timeout='4s';
CREATE TABLE IF NOT EXISTS tmm.event_claim (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  activity uuid NOT NULL REFERENCES tmm.activity,
  recipient text NOT NULL UNIQUE CHECK(length(recipient)=64),
  person uuid UNIQUE REFERENCES tmm.person,
  guest_name bytea,
  approved_by uuid NOT NULL REFERENCES tmm.person,
  expires timestamptz NOT NULL DEFAULT now()+interval '180 days',
  CHECK ((person IS NULL) <> (guest_name IS NULL)),
  CHECK (person IS DISTINCT FROM approved_by)
);
REVOKE ALL ON tmm.event_claim FROM PUBLIC;
DO $policy$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='tmm.recognition'::regclass
             AND conname='recognition_role_check' AND pg_get_constraintdef(oid) LIKE '%speaker%'
             AND pg_get_constraintdef(oid) NOT LIKE '%attendance%') THEN
    ALTER TABLE tmm.recognition DROP CONSTRAINT recognition_role_check;
    ALTER TABLE tmm.recognition ADD CONSTRAINT recognition_role_check CHECK
      (role IN ('lead','co','organizer','speaker','panelist','moderator','discussant',
         'contributor','reading','challenge','attendance'));
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='tmm.recognition'::regclass
             AND conname='recognition_role_check' AND pg_get_constraintdef(oid) LIKE '%attendance%') THEN
    RAISE EXCEPTION 'Review the certificate role constraint';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='tmm_web') THEN
    GRANT SELECT, DELETE ON tmm.event_claim TO tmm_web;
  END IF;
END
$policy$;
