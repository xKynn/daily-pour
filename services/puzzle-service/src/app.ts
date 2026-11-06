import Fastify from "fastify";
import { dailyPuzzle } from "./daily-puzzle";

export function buildApp() {
  const app = Fastify({ logger: true });
  app.get("/health", async () => {
    return {
      status: "ok",
      service: "puzzle-service",
    };
  });

  app.get(
    "/api/puzzles/daily",
    {
      schema: {
        response: {
          200: {
            type: "object",
            additionalProperties: false,
            required: [
              "id", "date", "rulesVersion", "vesselId", "liquidId",
              "targetFraction", "targetMl", "capacityMl", "seed",
            ],
            properties: {
              id: {
                type: "string",
                pattern: "^\\d{4}-\\d{2}-\\d{2}-v1$",
              },
              date: { type: "string", format: "date" },
              rulesVersion: { type: "integer", const: 1 },
              vesselId: {
                type: "string",
                enum: ["tumbler", "beaker", "erlenmeyer", "goblet", "mason"],
              },
              liquidId: {
                type: "string",
                enum: ["water", "beer", "coffee", "soda", "soap", "whiskey"],
              },
              targetFraction: {
                type: "number",
                minimum: 0.5,
                exclusiveMaximum: 0.85,
              },
              targetMl: { type: "integer", minimum: 1 },
              capacityMl: { type: "integer", minimum: 1 },
              seed: {
                type: "integer",
                minimum: 0,
                maximum: 4294967295,
              },
            },
          },
        },
      },
    },
    async () => {
      const date = new Date().toISOString().slice(0, 10);
      return dailyPuzzle(date);
    },
  );

  app.get<{ Params: { date: string } }>(
  "/api/puzzles/:date",
  {
    schema: {
      params: {
        type: "object",
        required: ["date"],
        additionalProperties: false,
        properties: {
          date: {
            type: "string",
            pattern: "^\\d{4}-\\d{2}-\\d{2}$",
          },
        },
      },
    },
  },
  async (request, reply) => {
    const { date } = request.params;
    const parsed = new Date(`${date}T00:00:00.000Z`);

    const validDate =
      !Number.isNaN(parsed.getTime()) &&
      parsed.toISOString().slice(0, 10) === date;

    if (!validDate) {
      return reply.code(400).send({
        statusCode: 400,
        error: "Bad Request",
        message: "date must be a valid calendar date in YYYY-MM-DD format",
      });
    }

    return dailyPuzzle(date);
  },
);
  
  return app;
}