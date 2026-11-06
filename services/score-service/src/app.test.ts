import test from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "./app";
import { fetchPuzzle, PuzzleLookupError } from "./puzzle-client";

const submission = {
  puzzleId: "2026-11-04-v1",
  submissionId: "e3856c06-4176-4ad0-a965-7463ef66de40",
  settledMl: 200,
};
const puzzle = {
  id: submission.puzzleId, date: "2026-11-04", rulesVersion: 1,
  vesselId: "tumbler", liquidId: "water", targetFraction: 200 / 350, seed: 123,
  targetMl: 200, capacityMl: 350,
};

test("health endpoint identifies the score service without opening a port", async (t) => {
  const app = buildApp();
  t.after(() => app.close());

  const response = await app.inject({ method: "GET", url: "/health" });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { status: "ok", service: "score-service" });
  assert.equal(app.server.listening, false);
});

test("submission uses the server target and calculates perfect and imperfect pours", async (t) => {
  const lookedUp: string[] = [];
  const app = buildApp({ logger: false, getPuzzle: async (id) => {
    lookedUp.push(id);
    return puzzle;
  } });
  t.after(() => app.close());
  for (const [settledMl, score, errorMl, verdict] of [
    [200, 100, 0, "Perfect pour"],
    [190, 95, -10, "Good"],
    [210, 95, 10, "Good"],
    [0, 0, -200, "Thirsty work"],
  ] as const) {
    const response = await app.inject({ method: "POST", url: "/api/scores/attempts", payload: { ...submission, settledMl } });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), {
      ...submission, settledMl, targetMl: 200, errorMl,
      errorPct: Math.abs(errorMl) / 2, score, verdict, persisted: false, ranked: false,
    });
  }
  assert.deepEqual(lookedUp, Array(4).fill(submission.puzzleId));
});

test("invalid submissions are rejected before looking up a puzzle", async (t) => {
  let lookups = 0;
  const app = buildApp({ logger: false, getPuzzle: async () => { lookups++; return puzzle; } });
  t.after(() => app.close());
  const invalid = [
    {}, { ...submission, settledMl: -1 }, { ...submission, settledMl: "200" },
    { ...submission, settledMl: null }, { ...submission, settledMl: 10001 },
    { ...submission, submissionId: "" }, { ...submission, puzzleId: "2026-02-30-v1" },
    { ...submission, puzzleId: "2026-11-04-v2" }, { ...submission, score: 100 },
    { ...submission, targetMl: 1 },
  ];
  for (const payload of invalid) {
    const response = await app.inject({ method: "POST", url: "/api/scores/attempts", payload });
    assert.equal(response.statusCode, 400, JSON.stringify(payload));
  }
  assert.equal(lookups, 0);
});

test("submission cannot exceed the vessel capacity", async (t) => {
  const app = buildApp({ logger: false, getPuzzle: async () => puzzle });
  t.after(() => app.close());
  const response = await app.inject({ method: "POST", url: "/api/scores/attempts", payload: { ...submission, settledMl: 351 } });
  assert.equal(response.statusCode, 400);
});

test("puzzle lookup failures produce 404 or 503", async (t) => {
  for (const statusCode of [404, 503] as const) {
    const app = buildApp({ logger: false, getPuzzle: async () => { throw new PuzzleLookupError(statusCode, "Lookup failed"); } });
    t.after(() => app.close());
    const response = await app.inject({ method: "POST", url: "/api/scores/attempts", payload: submission });
    assert.equal(response.statusCode, statusCode);
    assert.deepEqual(response.json(), { message: "Lookup failed" });
  }
});

test("puzzle HTTP client validates the upstream response and requested version", async (t) => {
  const mockFetch = t.mock.method(globalThis, "fetch", async (url: URL) => {
    assert.equal(url.pathname, "/api/puzzles/2026-11-04");
    return new Response(JSON.stringify(puzzle));
  });
  assert.deepEqual(await fetchPuzzle(submission.puzzleId), puzzle);
  mockFetch.mock.mockImplementation(async () => new Response(JSON.stringify({ ...puzzle, id: "2026-11-04-v2" })));
  await assert.rejects(fetchPuzzle(submission.puzzleId), { statusCode: 404 });
  mockFetch.mock.mockImplementation(async () => new Response(JSON.stringify({ ...puzzle, targetMl: -1 })));
  await assert.rejects(fetchPuzzle(submission.puzzleId), { statusCode: 503 });
  mockFetch.mock.mockImplementation(async () => { throw new Error("timeout"); });
  await assert.rejects(fetchPuzzle(submission.puzzleId), { statusCode: 503 });
});
