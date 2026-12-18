-- Run inside a transaction as the schema owner. The web role can read staff
-- and remove access on departure, but cannot create or change appointments.
SET LOCAL lock_timeout = '4s';
ALTER TABLE tmm.staff ADD COLUMN IF NOT EXISTS owner_account text REFERENCES tmm."user"(id) ON DELETE CASCADE;
ALTER TABLE tmm.staff ADD COLUMN IF NOT EXISTS owner_since timestamptz;
ALTER TABLE tmm.staff ADD COLUMN IF NOT EXISTS owner_password_since timestamptz;
ALTER TABLE tmm.session ADD COLUMN IF NOT EXISTS owner_password boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS one_network_owner ON tmm.staff ((true)) WHERE owner_account IS NOT NULL;

CREATE OR REPLACE FUNCTION tmm.guard_recognition_approval() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, tmm, pg_temp AS $guard$
BEGIN
  -- A handover does not change the provenance of an existing certificate.
  IF TG_OP='UPDATE' AND OLD.approved_by=OLD.person THEN
    IF (to_jsonb(NEW) - ARRAY['visible','link_digest','link_expires','state'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['visible','link_digest','link_expires','state'])
       OR (OLD.state='revoked' AND NEW.state<>'revoked') THEN
      RAISE EXCEPTION 'Cannot replace an owner approval' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.approved_by IS DISTINCT FROM NEW.person THEN RETURN NEW; END IF;

  -- Encrypted snapshot restoration inserts historical records as the schema owner.
  IF TG_OP='INSERT' AND current_user=pg_get_userbyid(
    (SELECT nspowner FROM pg_namespace WHERE nspname='tmm')
  ) THEN RETURN NEW; END IF;

  IF TG_OP<>'UPDATE' OR OLD.state<>'draft' OR OLD.approved_by IS NOT NULL
     OR (NEW.id,NEW.person,NEW.activity,NEW.role,NEW.affiliation,NEW.detail,NEW.recorded_by,NEW.session_no,NEW.replaces)
         IS DISTINCT FROM
        (OLD.id,OLD.person,OLD.activity,OLD.role,OLD.affiliation,OLD.detail,OLD.recorded_by,OLD.session_no,OLD.replaces)
     OR OLD.recorded_by IS NOT DISTINCT FROM OLD.person OR NEW.state<>'issued' OR NEW.visible
     OR NEW.link_digest IS NOT NULL OR NEW.link_expires IS NOT NULL
     OR NOT EXISTS (
       SELECT 1 FROM tmm.staff f
       JOIN tmm.person p ON p.id=f.person AND p.account=f.owner_account
       JOIN tmm.activity a ON a.id=NEW.activity AND a.ends<=now() AND a.state IN ('open','closed')
       JOIN tmm."user" u ON u.id=p.account
       JOIN tmm.session s ON s."userId"=u.id
       LEFT JOIN tmm.strong_session m ON m.id=s.id
       WHERE f.person=NEW.person AND p.status='member' AND p.name=NEW.issued_name
         AND u."emailVerified" AND (
           (u."twoFactorEnabled" AND NOT m.recovery)
           OR (u."twoFactorEnabled" IS FALSE AND m.id IS NULL AND s.owner_password
               AND f.owner_password_since>=f.owner_since AND s."createdAt">=f.owner_password_since)
         )
         AND s.id=current_setting('tmm.approval_session',true)
         AND s."createdAt">=f.owner_since AND s."createdAt">clock_timestamp()-interval '15 minutes'
         AND s."expiresAt">clock_timestamp()
     ) THEN
    RAISE EXCEPTION 'Owner verification required' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END
$guard$;
REVOKE ALL ON FUNCTION tmm.guard_recognition_approval() FROM PUBLIC;
CREATE OR REPLACE TRIGGER guard_recognition_approval
  BEFORE INSERT OR UPDATE ON tmm.recognition
  FOR EACH ROW EXECUTE FUNCTION tmm.guard_recognition_approval();

-- Replace only the original blanket check, keeping the state and visibility checks.
DO $policy$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='tmm.recognition'::regclass
                 AND conname='recognition_approval_state') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='tmm.recognition'::regclass
                   AND conname='recognition_check' AND pg_get_constraintdef(oid)='CHECK ((approved_by <> person))') THEN
      RAISE EXCEPTION 'Review the recognition schema before migrating';
    END IF;
    ALTER TABLE tmm.recognition ADD CONSTRAINT recognition_approval_state
      CHECK (approved_by IS DISTINCT FROM person OR
             (state IN ('issued','revoked') AND issued_at IS NOT NULL AND issued_name IS NOT NULL));
    ALTER TABLE tmm.recognition DROP CONSTRAINT recognition_check;
  END IF;
END
$policy$;
