import { createHash } from "node:crypto";

// Freeze these choices for v1 so historical puzzles stay reproducible.
const VESSELS = [
  { id: "tumbler", capacityMl: 350 },
  { id: "beaker", capacityMl: 300 },
  { id: "erlenmeyer", capacityMl: 400 },
  { id: "goblet", capacityMl: 320 },
  { id: "mason", capacityMl: 380 },
] as const;

const LIQUIDS = [
  "water", "beer", "coffee", "soda", "soap", "whiskey",
] as const;

export function dailyPuzzle(date: string) {
  const rulesVersion = 1;

  const hash = createHash("sha256")
    .update(`daily-pour:v${rulesVersion}:${date}`)
    .digest();

  const seed = hash.readUInt32BE(0);
  const vessel = VESSELS[hash.readUInt32BE(4) % VESSELS.length];
  const liquidId = LIQUIDS[hash.readUInt32BE(8) % LIQUIDS.length];

  // Keep targets between 50% and 85% of vessel capacity.
  const fraction = hash.readUInt32BE(12) / 2 ** 32;
  const targetFraction = 0.5 + fraction * 0.35;

  return {
    id: `${date}-v${rulesVersion}`,
    date,
    rulesVersion,
    vesselId: vessel.id,
    liquidId,
    targetFraction,
    targetMl: Math.round(vessel.capacityMl * targetFraction),
    capacityMl: vessel.capacityMl,
    seed,
  };
}