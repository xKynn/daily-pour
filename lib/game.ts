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

export { scorePour, type Score } from "./scoring";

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

