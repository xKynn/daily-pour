export interface ScoringPuzzle {
  id: string;
  date: string;
  rulesVersion: number;
  vesselId: string;
  liquidId: string;
  targetFraction: number;
  seed: number;
  targetMl: number;
  capacityMl: number;
}

export class PuzzleLookupError extends Error {
  constructor(public readonly statusCode: 404 | 503, message: string) {
    super(message);
  }
}

export async function fetchPuzzle(puzzleId: string): Promise<ScoringPuzzle> {
  const date = puzzleId.slice(0, 10);
  const baseUrl = process.env.PUZZLE_SERVICE_URL ?? "http://127.0.0.1:3001";
  let response: Response;
  try {
    response = await fetch(new URL(`/api/puzzles/${date}`, baseUrl), {
      signal: AbortSignal.timeout(3000),
      redirect: "error",
    });
  } catch {
    throw new PuzzleLookupError(503, "Puzzle service is unavailable");
  }
  if (response.status === 404) throw new PuzzleLookupError(404, "Puzzle not found");
  if (!response.ok) throw new PuzzleLookupError(503, "Puzzle service is unavailable");

  let puzzle: ScoringPuzzle;
  try {
    const value: unknown = await response.json();
    if (typeof value !== "object" || value === null) throw new Error("Invalid puzzle");
    const data = value as Record<string, unknown>;
    if (
      typeof data.id !== "string" ||
      data.date !== date || data.rulesVersion !== 1 ||
      !["tumbler", "beaker", "erlenmeyer", "goblet", "mason"].includes(String(data.vesselId)) ||
      !["water", "beer", "coffee", "soda", "soap", "whiskey"].includes(String(data.liquidId)) ||
      typeof data.targetFraction !== "number" || !Number.isFinite(data.targetFraction) ||
      data.targetFraction < 0.5 || data.targetFraction >= 0.85 ||
      typeof data.seed !== "number" || !Number.isInteger(data.seed) || data.seed < 0 || data.seed > 4294967295 ||
      typeof data.targetMl !== "number" || !Number.isInteger(data.targetMl) || data.targetMl <= 0 ||
      typeof data.capacityMl !== "number" || !Number.isInteger(data.capacityMl) ||
      data.capacityMl < data.targetMl || data.capacityMl > 10000 ||
      data.targetMl !== Math.round(data.capacityMl * data.targetFraction)
    ) throw new Error("Invalid puzzle");
    puzzle = {
      id: data.id, date: data.date as string, rulesVersion: 1,
      vesselId: data.vesselId as string, liquidId: data.liquidId as string,
      targetFraction: data.targetFraction, seed: data.seed,
      targetMl: data.targetMl, capacityMl: data.capacityMl,
    };
  } catch {
    throw new PuzzleLookupError(503, "Puzzle service returned invalid data");
  }
  if (puzzle.id !== puzzleId) throw new PuzzleLookupError(404, "Puzzle version not found");
  return puzzle;
}
