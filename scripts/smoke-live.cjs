// End-to-end API smoke test. Session credentials stay in memory and are not logged.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const base = process.argv[2] || "https://d3p3457c0mj96a.cloudfront.net";
async function run() {
  const get = await fetch(`${base}/api/puzzles/daily`, { cache: "no-store" });
  assert.equal(get.status, 200, "daily puzzle");
  const puzzle = await get.json();
  assert.match(puzzle.id, /^\d{4}-\d{2}-\d{2}-v1$/);
  const guest = await fetch(`${base}/api/scores/guests`, {
    method: "POST", headers: { Origin: base, "Content-Type": "application/json" }, body: "{}",
  });
  assert.equal(guest.status, 201, "guest creation");
  const setCookie = guest.headers.get("set-cookie");
  assert.ok(setCookie && /HttpOnly/i.test(setCookie) && /Secure/i.test(setCookie) && /SameSite=Lax/i.test(setCookie));
  assert.ok(!/\bDomain=/i.test(setCookie), "host-only cookie");
  const cookie = setCookie.split(";")[0];
  const body = { puzzleId: puzzle.id, submissionId: randomUUID(), settledMl: Math.max(0, puzzle.targetMl - 7) };
  const post = (data, origin = base, authenticated = true) => fetch(`${base}/api/scores/attempts`, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json", ...(authenticated ? { Cookie: cookie } : {}) },
    body: JSON.stringify(data),
  });
  const first = await post(body);
  assert.equal(first.status, 201, "persist first attempt");
  const receipt = await first.json();
  assert.equal(receipt.persisted, true);
  assert.equal(receipt.ranked, true);
  assert.equal(receipt.score, Math.max(0, Math.round(100 - 700 / puzzle.targetMl)));
  const retry = await post(body);
  assert.equal(retry.status, 200, "idempotent retry");
  assert.deepEqual(await retry.json(), receipt);
  assert.equal((await post({ ...body, settledMl: body.settledMl + 1 })).status, 409, "conflicting retry");
  assert.equal((await post(body, "https://example.invalid")).status, 403, "origin rejection");
  assert.equal((await post(body, base, false)).status, 401, "session required");
  const additional = await post({ ...body, submissionId: randomUUID() });
  assert.equal(additional.status, 201);
  assert.equal((await additional.json()).ranked, false, "only first attempt ranked");
  console.log(JSON.stringify({ passed: true, puzzleId: puzzle.id, checks: ["daily puzzle", "secure guest cookie", "persisted score", "idempotent retry", "conflict rejection", "origin rejection", "session required", "first-attempt ranking"] }));
}
run().catch(error => { console.error(error.message); process.exitCode = 1; });
