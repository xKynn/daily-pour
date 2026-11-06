import test from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "./app";
import { dailyPuzzle } from "./daily-puzzle";

test("health endpoint identifies the service", async (t) => {
  const app = buildApp();
  t.after(() => app.close());

  const response = await app.inject({
    method: "GET",
    url: "/health",
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), {
    status: "ok",
    service: "puzzle-service",
  });
  assert.equal(app.server.listening, false);
});

test("daily endpoint returns the current UTC puzzle", async (t) => {
  const app = buildApp();
  t.after(() => app.close());

  // Capture both dates to handle a request crossing UTC midnight.
  const before = new Date().toISOString().slice(0, 10);
  const response = await app.inject({
    method: "GET",
    url: "/api/puzzles/daily",
  });
  const after = new Date().toISOString().slice(0, 10);
  const puzzle = response.json();

  assert.equal(response.statusCode, 200);
  assert.match(String(response.headers["content-type"] ?? ""), /^application\/json/);
  assert.ok(puzzle.date === before || puzzle.date === after);
  assert.deepEqual(puzzle, dailyPuzzle(puzzle.date));
});

test("historical endpoint returns the requested puzzle", async (t) => {
  const app = buildApp();
  t.after(() => app.close());

  for (const date of ["2026-11-04", "2024-02-29", "2000-02-29"]) {
    const response = await app.inject({
      method: "GET",
      url: `/api/puzzles/${date}`,
    });

    assert.equal(response.statusCode, 200, date);
    assert.deepEqual(response.json(), dailyPuzzle(date), date);
  }
});

test("historical endpoint rejects invalid dates", async (t) => {
  const app = buildApp();
  t.after(() => app.close());

  const invalidDates = [
    "2026-02-29",
    "1900-02-29",
    "2026-02-30",
    "2026-13-01",
    "2026-00-01",
    "2026-01-00",
    "2026-1-4",
    "not-a-date",
  ];

  for (const date of invalidDates) {
    const response = await app.inject({
      method: "GET",
      url: `/api/puzzles/${date}`,
    });

    assert.equal(response.statusCode, 400, date);
    assert.equal(response.json().statusCode, 400, date);
  }
});
