# Score service

## Run and verify

Start Postgres with `docker compose up -d postgres` from the project root.
From this service directory run:

```sh
npm run migrate
npm run dev
npm test
npm run test:integration
```

The service listens on `127.0.0.1:3002`. `DATABASE_URL` overrides the local Docker
connection. `PUZZLE_SERVICE_URL` defaults to `http://127.0.0.1:3001`. Only puzzles
not already stored require the puzzle service. The pool is checked before
startup and closed on SIGINT/SIGTERM.

Migrations are transactional, serialized with an advisory lock, and tracked by
checksum. Never edit an applied migration; add another numbered SQL file.
For the walkthrough database where 001 and 002 were already applied manually,
the one-time adoption command is:

```sh
node -r tsx/cjs src/migrate.ts --baseline-existing
```

This explicitly trusts the manually applied originals after checking the tables
and ranked index exist. Fresh databases use `npm run migrate` without this flag.

## API

`POST /api/scores/guests` creates a guest and a 30-day session, or reuses a valid
session cookie. The random token is stored only as a SHA-256 hash. The public
guest UUID is not a credential. Cookies are HttpOnly, SameSite=Lax, scoped to
`/api/scores`, and Secure when `NODE_ENV=production`.

`POST /api/scores/attempts` requires that cookie and exactly this JSON shape:

```json
{
  "puzzleId": "2026-11-04-v1",
  "submissionId": "e3856c06-4176-4ad0-a965-7463ef66de40",
  "settledMl": 200
}
```

The server obtains the target, validates volume against capacity, and calculates
the score. A new record returns 201. An identical retry returns 200 with the
original JSON receipt, including attemptId, score, error, verdict, persisted and
ranked. Reusing a submission UUID for a different puzzle or volume returns 409.
UUIDs are scoped to the authenticated guest.

The first accepted attempt for today's UTC puzzle is ranked; later attempts are
practice. Historical and future dates are practice only. There is currently no
explicit practice opt-out on today's first submission.

Errors: malformed request 400, missing/expired session 401, cross-origin POST 403,
missing puzzle version 404, conflicting retry 409, unavailable dependency 503.
SQL is parameterized, and internal database details are not returned to callers.

`GET /health` checks the process. `GET /ready` checks database connectivity and
the session table. Set `PUBLIC_ORIGIN` to the exact public frontend origin when
behind a proxy. Browser integration should proxy `/api/scores` from the frontend;
cross-origin POSTs are rejected and CORS is not enabled.

## Design

- `app.ts`: HTTP validation, session cookies, origin checks, dependency wiring.
- `puzzle-client.ts`: three-second HTTP timeout and full snapshot validation.
- `store.ts`: sessions, immutable snapshots, transactional attempts and receipts.
- `db.ts`: pool construction; `server.ts`: startup and shutdown.
- `../../../lib/scoring.ts`: pure scoring formula shared with the browser game.

A transaction uses one checked-out client from BEGIN through COMMIT/ROLLBACK.
It locks the guest row, rechecks the submission UUID, inserts a snapshot only
when absent, reads the canonical saved target, assigns rank eligibility using
database UTC time, and inserts the attempt plus its JSON receipt. The per-guest
lock serializes retries and first-attempt races while different guests proceed
concurrently. Unique indexes provide a second layer of protection. Failure
rolls back the snapshot and attempt together.

Receipts preserve the original response across later scoring-code changes.
Saved puzzle snapshots are never overwritten, so later submissions can work
with the puzzle service offline. The pool is optional only for isolated,
calculation-only tests; the real server always supplies it.

Integration tests create a unique temporary schema, apply all migrations, test
the real database, then drop only that schema. Coverage includes concurrent
retries, rank races, payload conflicts, sessions, snapshots, rollback, and reads
through a separate connection.

## Remaining work

Leaderboard/streak queries, frontend cookie integration, rate limiting, session
cleanup scheduling, account recovery, and bot protection are not implemented.
Clearing cookies loses guest identity. Client-reported volume is not independently
verified. The local Docker database uses trust authentication for development.
Container builds must include the repository's shared `lib/scoring.ts`.
