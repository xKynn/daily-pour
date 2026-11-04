import { LIQUIDS, type LiquidId } from "./liquids";
import { VESSELS, type VesselId } from "./vessels";

export interface Puzzle {
  vesselId: VesselId;
  liquidId: LiquidId;
  /** Target fill as fraction of usable capacity, e.g. 0.62. */
  targetFraction: number;
  /** Target in ml, rounded to whole numbers for display. */
  targetMl: number;
  capacityMl: number;
  seed: number;
}

export interface Score {
  settledMl: number;
  errorMl: number;
  errorPct: number;
  score: number;
  verdict: string;
}

export function randomPuzzle(capacityOverride?: number): Puzzle {
  const vessel = VESSELS[Math.floor(Math.random() * VESSELS.length)];
  const liquid = LIQUIDS[Math.floor(Math.random() * LIQUIDS.length)];
  // 50%..85% keeps every vessel shape playable (no brim spills, no trivial sips).
  const targetFraction = 0.5 + Math.random() * 0.35;
  const capacityMl = capacityOverride ?? vessel.capacityMl;
  return {
    vesselId: vessel.id,
    liquidId: liquid.id,
    targetFraction,
    targetMl: Math.round(capacityMl * targetFraction),
    capacityMl,
    seed: Math.floor(Math.random() * 1_000_000_000)
  };
}

export function scorePour(targetMl: number, settledMl: number): Score {
  const errorMl = settledMl - targetMl;
  const errorPct = targetMl === 0 ? 0 : (Math.abs(errorMl) / targetMl) * 100;
  const score = Math.max(0, Math.round(100 - (Math.abs(errorMl) / Math.max(1, targetMl)) * 100));
  let verdict: string;
  if (errorPct <= 1.5) verdict = "Perfect pour";
  else if (errorPct <= 4) verdict = "Excellent";
  else if (errorPct <= 8) verdict = "Good";
  else if (errorPct <= 15) verdict = errorMl > 0 ? "Over-poured" : "Under-poured";
  else verdict = errorMl > 0 ? "Spilled ambitions" : "Thirsty work";
  return { settledMl, errorMl, errorPct, score, verdict };
}
