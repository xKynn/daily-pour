CREATE TABLE guests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  guest_id UUID NOT NULL REFERENCES guests(id),
  puzzle_id TEXT NOT NULL REFERENCES puzzles(id),
  submission_id UUID NOT NULL,
  settled_ml DOUBLE PRECISION NOT NULL
    CHECK (settled_ml BETWEEN 0 AND 10000),
  score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
  ranked BOOLEAN NOT NULL DEFAULT FALSE,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (guest_id, submission_id)
);

CREATE UNIQUE INDEX one_ranked_attempt_per_puzzle
  ON attempts (guest_id, puzzle_id)
  WHERE ranked = TRUE;