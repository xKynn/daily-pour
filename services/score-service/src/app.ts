import Fastify from "fastify";
import type { Pool } from "pg";
import { scorePour } from "../../../lib/scoring";
import { fetchPuzzle, PuzzleLookupError, type ScoringPuzzle } from "./puzzle-client";
import { ScoreStore, StoreError } from "./store";

interface Submission {
  puzzleId: string;
  submissionId: string;
  settledMl: number;
}

interface AppOptions {
  logger?: boolean;
  getPuzzle?: (id: string) => Promise<ScoringPuzzle>;
  /** The app owns this pool and closes it during shutdown. */
  pool?: Pool;
  secureCookies?: boolean;
  publicOrigin?: string;
}

export function buildApp(options: AppOptions = {}) {
  const app = Fastify({
    logger: options.logger ?? true,
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
  });
  const getPuzzle = options.getPuzzle ?? fetchPuzzle;
  const store = options.pool ? new ScoreStore(options.pool) : undefined;
  const cookieName = "daily_pour_session";
  const secureCookies = options.secureCookies ?? process.env.NODE_ENV === "production";

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof StoreError) return reply.code(error.statusCode).send({ message: error.message });
    if (error instanceof Error && "statusCode" in error &&
      typeof error.statusCode === "number" && [400, 413, 415].includes(error.statusCode)) {
      return reply.code(error.statusCode).send({ message: "Invalid request", statusCode: error.statusCode });
    }
    request.log.error(error);
    return reply.code(503).send({ message: "Service temporarily unavailable" });
  });

  app.addHook("preHandler", async (request, reply) => {
    if (request.method !== "POST" || !request.headers.origin) return;
    try {
      const origin = new URL(request.headers.origin);
      const expected = options.publicOrigin ?? process.env.PUBLIC_ORIGIN;
      const allowed = expected ? origin.origin === new URL(expected).origin
        : ["http:", "https:"].includes(origin.protocol) && origin.host === request.headers.host;
      if (!allowed) return reply.code(403).send({ message: "Cross-origin requests are not allowed" });
    } catch { return reply.code(403).send({ message: "Invalid Origin header" }); }
  });

  app.post("/api/scores/guests", async (request, reply) => {
    if (!store) return reply.code(503).send({ message: "Storage is not configured" });
    const token = request.headers.cookie?.split(";").map(part => part.trim())
      .find(part => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
    if (token) {
      try { return { guestId: await store.authenticate(token) }; }
      catch (error) { if (!(error instanceof StoreError) || error.statusCode !== 401) throw error; }
    }
    const guest = await store.createGuest();
    reply.header("Set-Cookie", `${cookieName}=${guest.token}; Path=/api/scores; HttpOnly; SameSite=Lax; Max-Age=2592000${secureCookies ? "; Secure" : ""}`);
    return reply.code(201).send({ guestId: guest.guestId });
  });

  app.get("/ready", async (_request, reply) => {
    if (!options.pool) return reply.code(503).send({ status: "unavailable" });
    await options.pool.query("SELECT 1 FROM guest_sessions LIMIT 0");
    return { status: "ready" };
  });

  app.get("/health", async () => ({
    status: "ok",
    service: "score-service",
  }));

  app.post<{ Body: Submission }>("/api/scores/attempts", {
    schema: {
      body: {
        type: "object",
        additionalProperties: false,
        required: ["puzzleId", "submissionId", "settledMl"],
        properties: {
          puzzleId: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}-v1$" },
          submissionId: { type: "string", format: "uuid" },
          settledMl: { type: "number", minimum: 0, maximum: 10000 },
        },
      },
    },
  }, async (request, reply) => {
    const { puzzleId, submissionId, settledMl } = request.body;
    const date = puzzleId.slice(0, 10);
    const parsed = new Date(`${date}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
      return reply.code(400).send({ error: "Bad Request", message: "Invalid puzzle date" });
    }

    let guestId: string | undefined;
    if (store) {
      const token = request.headers.cookie?.split(";").map(part => part.trim())
        .find(part => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
      guestId = await store.authenticate(token);
      const previous = await store.getAttempt(guestId, request.body);
      if (previous) return previous;
    }

    let puzzle: ScoringPuzzle;
    try {
      puzzle = (await store?.getPuzzle(puzzleId)) ?? await getPuzzle(puzzleId);
    } catch (error) {
      if (!(error instanceof PuzzleLookupError)) throw error;
      return reply.code(error.statusCode).send({ message: error.message });
    }
    if (settledMl > puzzle.capacityMl) {
      return reply.code(400).send({ error: "Bad Request", message: "settledMl exceeds vessel capacity" });
    }

    if (store && guestId) {
      const saved = await store.saveAttempt(guestId, request.body, puzzle);
      return reply.code(saved.created ? 201 : 200).send(saved.receipt);
    }

    // Isolated tests and calculation-only callers can omit the database pool.
    return {
      puzzleId,
      submissionId,
      targetMl: puzzle.targetMl,
      ...scorePour(puzzle.targetMl, settledMl),
      persisted: false,
      ranked: false,
    };
  });

  const pool = options.pool;
  if (pool) {
    app.addHook("onClose", async () => {
      await pool.end();
    });
  }

  return app;
}
