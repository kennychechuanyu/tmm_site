-- One private, append-only journal. Reimbursements and corrections reference
-- existing entries so neither operation overwrites an original expense.
SET LOCAL lock_timeout='4s';
CREATE TABLE IF NOT EXISTS tmm.finance_entry (
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('income','expense','advance','gift','reimbursement','void')),
  booked date NOT NULL,
  currency text NOT NULL CHECK (currency IN ('EUR','GBP','USD','CAD','AUD')),
  cents integer NOT NULL CHECK (cents BETWEEN 0 AND 999999999),
  vat integer NOT NULL DEFAULT 0 CHECK (vat BETWEEN 0 AND cents),
  description text NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 160),
  party text NOT NULL CHECK (length(trim(party)) BETWEEN 1 AND 100),
  payer text NOT NULL DEFAULT '' CHECK (length(payer) <= 100),
  reference text NOT NULL CHECK (length(trim(reference)) BETWEEN 1 AND 100),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  document text NOT NULL DEFAULT '' CHECK (length(document)<=180),
  fingerprint text NOT NULL DEFAULT '',
  related uuid REFERENCES tmm.finance_entry(id),
  actor uuid NOT NULL REFERENCES tmm.person(id),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((kind='void')=(cents=0)),
  CHECK (kind NOT IN ('income','reimbursement','void') OR vat=0),
  CHECK ((kind IN ('reimbursement','void'))=(related IS NOT NULL)),
  CHECK (related IS DISTINCT FROM id),
  CHECK (kind NOT IN ('advance','gift') OR length(trim(payer))>0),
  CHECK ((document='' AND fingerprint='') OR (document<>'' AND fingerprint ~ '^[0-9a-f]{64}$'))
);
CREATE UNIQUE INDEX IF NOT EXISTS finance_void_once ON tmm.finance_entry(related) WHERE kind='void';
REVOKE ALL ON tmm.finance_entry FROM PUBLIC;

-- One sealed PDF per entry. The original journal and its fingerprint stay immutable.
CREATE TABLE IF NOT EXISTS tmm.finance_receipt (
  entry uuid PRIMARY KEY REFERENCES tmm.finance_entry(id),
  document text NOT NULL CHECK (length(trim(document)) BETWEEN 5 AND 180),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  sealed bytea NOT NULL CHECK (octet_length(sealed) BETWEEN 29 AND 3000028),
  actor uuid NOT NULL REFERENCES tmm.person(id),
  attached_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON tmm.finance_receipt FROM PUBLIC;
