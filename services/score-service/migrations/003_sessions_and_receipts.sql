CREATE TABLE guest_sessions (
  token_hash TEXT PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  guest_id UUID NOT NULL REFERENCES guests(id),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX guest_sessions_expiry ON guest_sessions(expires_at);

-- Store the original API receipt so a retry survives scoring-code changes.
ALTER TABLE attempts ADD COLUMN receipt JSONB;
ALTER TABLE attempts ADD CONSTRAINT attempts_receipt_object
  CHECK (receipt IS NULL OR jsonb_typeof(receipt) = 'object');
