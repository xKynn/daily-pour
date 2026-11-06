CREATE TABLE puzzles (
  id TEXT PRIMARY KEY,
  puzzle_date DATE NOT NULL,
  rules_version INTEGER NOT NULL CHECK (rules_version > 0),
  vessel_id TEXT NOT NULL,
  liquid_id TEXT NOT NULL,
  target_fraction DOUBLE PRECISION NOT NULL
    CHECK (target_fraction >= 0.5 AND target_fraction < 0.85),
  target_ml INTEGER NOT NULL CHECK (target_ml > 0),
  capacity_ml INTEGER NOT NULL CHECK (capacity_ml >= target_ml),
  seed BIGINT NOT NULL CHECK (seed BETWEEN 0 AND 4294967295),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (puzzle_date, rules_version)
);