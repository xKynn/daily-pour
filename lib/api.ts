import type { Puzzle } from "./game";
import { VESSELS } from "./vessels";
import { LIQUIDS } from "./liquids";
import type { Score } from "./scoring";

export interface DailyPuzzle extends Puzzle { id: string; date: string; rulesVersion: number }
export interface ScoreReceipt extends Score { attemptId: string; persisted: true; ranked: boolean }

async function request(path: string, body?: object) {
  const response = await fetch(path, {
    method: body ? "POST" : "GET", credentials: "same-origin", cache: "no-store",
    signal: AbortSignal.timeout(10000),
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new Error(`API request failed (${response.status})`);
  return response.json();
}

export async function loadDailyPuzzle(): Promise<DailyPuzzle> {
  const puzzle = await request("/api/puzzles/daily");
  if (typeof puzzle.id !== "string" || !/^\d{4}-\d{2}-\d{2}-v1$/.test(puzzle.id)
    || !VESSELS.some(v => v.id === puzzle.vesselId && v.capacityMl === puzzle.capacityMl)
    || !LIQUIDS.some(l => l.id === puzzle.liquidId)
    || !Number.isFinite(puzzle.targetMl) || puzzle.targetMl <= 0 || puzzle.targetMl > puzzle.capacityMl
    || !Number.isFinite(puzzle.targetFraction) || puzzle.targetFraction <= 0 || puzzle.targetFraction >= 1
    || !Number.isInteger(puzzle.seed)) throw new Error("Daily puzzle is unavailable");
  return puzzle;
}

export async function submitPour(body: { puzzleId: string; submissionId: string; settledMl: number }): Promise<ScoreReceipt> {
  // HttpOnly session cookies are managed by the browser, never localStorage.
  await request("/api/scores/guests", {});
  return request("/api/scores/attempts", body);
}
