import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { scorePour } from "../../../lib/scoring";
import type { ScoringPuzzle } from "./puzzle-client";

export interface Submission {
  puzzleId: string;
  submissionId: string;
  settledMl: number;
}

export class StoreError extends Error {
  constructor(public readonly statusCode: number, message: string) { super(message); }
}

const puzzleColumns = `id, puzzle_date::text AS date, rules_version AS "rulesVersion",
  vessel_id AS "vesselId", liquid_id AS "liquidId", target_fraction AS "targetFraction",
  target_ml AS "targetMl", capacity_ml AS "capacityMl", seed::float8 AS seed`;

export class ScoreStore {
  constructor(private readonly pool: Pool) {}

  async createGuest() {
    const token = randomBytes(32).toString("hex");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const { rows: [guest] } = await client.query("INSERT INTO guests DEFAULT VALUES RETURNING id");
      await client.query(`INSERT INTO guest_sessions(token_hash, guest_id, expires_at)
        VALUES ($1, $2, now() + interval '30 days')`, [this.hash(token), guest.id]);
      await client.query("COMMIT");
      return { guestId: guest.id as string, token };
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }

  private hash(token: string) { return createHash("sha256").update(token).digest("hex"); }

  async authenticate(token: string | undefined): Promise<string> {
    if (!token || !/^[a-f0-9]{64}$/.test(token)) throw new StoreError(401, "Create a guest session first");
    const { rows } = await this.pool.query(`SELECT guest_id FROM guest_sessions
      WHERE token_hash = $1 AND expires_at > now()`, [this.hash(token)]);
    if (!rows[0]) throw new StoreError(401, "Guest session is invalid or expired");
    return rows[0].guest_id;
  }

  async getPuzzle(id: string): Promise<ScoringPuzzle | undefined> {
    const { rows } = await this.pool.query(`SELECT ${puzzleColumns} FROM puzzles WHERE id = $1`, [id]);
    return rows[0];
  }

  private async existing(query: Pick<PoolClient, "query"> | Pool, guestId: string, body: Submission) {
    const { rows } = await query.query(`SELECT puzzle_id, settled_ml, receipt FROM attempts
      WHERE guest_id = $1 AND submission_id = $2`, [guestId, body.submissionId]);
    if (!rows[0]) return undefined;
    if (rows[0].puzzle_id !== body.puzzleId || rows[0].settled_ml !== body.settledMl) {
      throw new StoreError(409, "submissionId was already used for a different attempt");
    }
    if (!rows[0].receipt) throw new StoreError(409, "Legacy attempt has no stored receipt");
    return rows[0].receipt;
  }

  getAttempt(guestId: string, body: Submission) { return this.existing(this.pool, guestId, body); }

  async saveAttempt(guestId: string, body: Submission, candidate: ScoringPuzzle) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout = '5s'");
      // Serialize this guest's submissions, including concurrent retries.
      await client.query("SELECT id FROM guests WHERE id = $1 FOR UPDATE", [guestId]);
      const previous = await this.existing(client, guestId, body);
      if (previous) { await client.query("COMMIT"); return { receipt: previous, created: false }; }

      await client.query(`INSERT INTO puzzles
        (id, puzzle_date, rules_version, vessel_id, liquid_id, target_fraction, target_ml, capacity_ml, seed)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (id) DO NOTHING`,
        [candidate.id, candidate.date, candidate.rulesVersion, candidate.vesselId, candidate.liquidId,
          candidate.targetFraction, candidate.targetMl, candidate.capacityMl, candidate.seed]);
      const { rows: [puzzle] } = await client.query(`SELECT ${puzzleColumns} FROM puzzles WHERE id = $1`, [body.puzzleId]);
      if (!puzzle) throw new StoreError(503, "Puzzle snapshot is unavailable");
      if (body.settledMl > puzzle.capacityMl) throw new StoreError(400, "settledMl exceeds vessel capacity");

      // Only today's first accepted submission can be ranked. Use database UTC time.
      const { rows: [eligibility] } = await client.query(`SELECT
        $2::date = (clock_timestamp() AT TIME ZONE 'UTC')::date
        AND NOT EXISTS (SELECT 1 FROM attempts WHERE guest_id=$1 AND puzzle_id=$3 AND ranked)
        AS ranked`, [guestId, puzzle.date, body.puzzleId]);
      const receipt = {
        ...body, attemptId: randomUUID(), targetMl: puzzle.targetMl,
        ...scorePour(puzzle.targetMl, body.settledMl),
        persisted: true, ranked: eligibility.ranked as boolean,
      };
      await client.query(`INSERT INTO attempts
        (id, guest_id, puzzle_id, submission_id, settled_ml, score, ranked, receipt)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [receipt.attemptId, guestId, body.puzzleId, body.submissionId, body.settledMl,
          receipt.score, receipt.ranked, JSON.stringify(receipt)]);
      await client.query("COMMIT");
      return { receipt, created: true };
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
}
