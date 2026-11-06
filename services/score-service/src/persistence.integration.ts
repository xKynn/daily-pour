import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { createPool } from "./db";
import { buildApp } from "./app";
import { ScoreStore } from "./store";
import type { ScoringPuzzle } from "./puzzle-client";

test("Postgres persistence, sessions, retries, snapshots, and concurrent ranking", async () => {
  const admin = createPool();
  const schema = `test_scores_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool = new Pool({ ...admin.options, options: `-c search_path=${schema}` });
  const date = new Date().toISOString().slice(0, 10);
  const puzzle: ScoringPuzzle = {
    id: `${date}-v1`, date, rulesVersion: 1, vesselId: "tumbler", liquidId: "water",
    targetMl: 200, capacityMl: 350, targetFraction: 200 / 350, seed: 123,
  };
  let upstreamCalls = 0;
  let offline = false;
  const app = buildApp({ pool, logger: false, getPuzzle: async () => {
    upstreamCalls++;
    if (offline) throw new Error("Upstream should not be needed");
    return puzzle;
  } });
  const send = (cookie: string, submissionId: string, settledMl = 200, puzzleId = puzzle.id) =>
    app.inject({ method: "POST", url: "/api/scores/attempts", headers: { cookie },
      payload: { puzzleId, submissionId, settledMl } });
  try {
    for (const name of ["001_create_puzzles.sql", "002_create_attempts.sql", "003_sessions_and_receipts.sql"]) {
      await pool.query(await readFile(path.resolve(__dirname, "../migrations", name), "utf8"));
    }
    assert.equal((await app.inject({ method: "GET", url: "/ready" })).statusCode, 200);
    assert.equal((await send("", randomUUID())).statusCode, 401);
    assert.equal((await app.inject({ method: "POST", url: "/api/scores/guests", headers: { origin: "https://evil.example" } })).statusCode, 403);

    const guest = await app.inject({ method: "POST", url: "/api/scores/guests" });
    assert.equal(guest.statusCode, 201);
    const header = String(guest.headers["set-cookie"]);
    assert.match(header, /HttpOnly/); assert.match(header, /SameSite=Lax/);
    const cookie = header.split(";")[0];
    const reused = await app.inject({ method: "POST", url: "/api/scores/guests", headers: { cookie } });
    assert.deepEqual(reused.json(), guest.json());

    const submissionId = randomUUID();
    const first = await send(cookie, submissionId);
    assert.equal(first.statusCode, 201);
    assert.equal(first.json().persisted, true);
    assert.equal(first.json().ranked, true);
    assert.equal(first.json().score, 100);
    offline = true;
    const replay = await send(cookie, submissionId);
    assert.equal(replay.statusCode, 200);
    assert.deepEqual(replay.json(), first.json());
    assert.equal((await send(cookie, submissionId, 199)).statusCode, 409);
    assert.equal((await send(cookie, submissionId, 200, "2024-01-01-v1")).statusCode, 409);
    const practice = await send(cookie, randomUUID(), 190);
    assert.equal(practice.statusCode, 201);
    assert.equal(practice.json().ranked, false);
    assert.equal(practice.json().score, 95);
    assert.equal(upstreamCalls, 1);
    assert.equal((await send(cookie, randomUUID(), 351)).statusCode, 400);

    const reopenedPool = new Pool({ ...admin.options, options: `-c search_path=${schema}` });
    try {
      const reopened = new ScoreStore(reopenedPool);
      assert.deepEqual(await reopened.getAttempt(guest.json().guestId, {
        puzzleId: puzzle.id, submissionId, settledMl: 200,
      }), first.json());
    } finally { await reopenedPool.end(); }

    const other = await app.inject({ method: "POST", url: "/api/scores/guests" });
    const otherCookie = String(other.headers["set-cookie"]).split(";")[0];
    assert.equal((await send(otherCookie, submissionId)).statusCode, 201);
    const concurrentId = randomUUID();
    const copies = await Promise.all(Array.from({ length: 5 }, () => send(otherCookie, concurrentId)));
    assert.equal(copies.filter(r => r.statusCode === 201).length, 1);
    for (const copy of copies) assert.deepEqual(copy.json(), copies[0].json());
    const simultaneous = await Promise.all(Array.from({ length: 5 }, () => send(otherCookie, randomUUID())));
    assert.ok(simultaneous.every(r => r.statusCode === 201 && r.json().ranked === false));
    const count = await pool.query("SELECT count(*)::int AS total FROM attempts WHERE guest_id=$1 AND ranked", [other.json().guestId]);
    assert.equal(count.rows[0].total, 1);

    // A new guest's simultaneous first submissions produce exactly one ranked result.
    const third = await app.inject({ method: "POST", url: "/api/scores/guests" });
    const thirdCookie = String(third.headers["set-cookie"]).split(";")[0];
    const race = await Promise.all(Array.from({ length: 4 }, () => send(thirdCookie, randomUUID())));
    assert.equal(race.filter(r => r.json().ranked).length, 1);
    assert.ok(race.every(r => r.statusCode === 201));

    // A changed candidate must never overwrite an existing target.
    const store = new ScoreStore(pool);
    const receipt = await store.saveAttempt(third.json().guestId, { puzzleId: puzzle.id, submissionId: randomUUID(), settledMl: 200 }, { ...puzzle, targetMl: 210 });
    assert.equal(receipt.receipt.targetMl, 200);

    // Invalid volume rolls back the newly inserted snapshot and attempt together.
    const historical = { ...puzzle, id: "2024-02-29-v1", date: "2024-02-29" };
    await assert.rejects(store.saveAttempt(third.json().guestId, { puzzleId: historical.id, submissionId: randomUUID(), settledMl: 351 }, historical), { statusCode: 400 });
    assert.equal(await store.getPuzzle(historical.id), undefined);
    const past = await store.saveAttempt(third.json().guestId, { puzzleId: historical.id, submissionId: randomUUID(), settledMl: 200 }, historical);
    assert.equal(past.receipt.ranked, false);

    await pool.query("UPDATE guest_sessions SET expires_at = now() - interval '1 day'");
    assert.equal((await send(cookie, randomUUID())).statusCode, 401);
    const tokens = await pool.query("SELECT token_hash FROM guest_sessions");
    assert.ok(tokens.rows.every(row => !cookie.includes(row.token_hash)));
  } finally {
    await app.close();
    await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    await admin.end();
  }
});
