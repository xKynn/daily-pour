// Liquid catalog for DailyPour. The main game and the fluid lab share this:
// the game uses color/name/blurb, the lab additionally uses the foam recipe
// to render per-liquid heads (beer) / crema (coffee) / fizz (soda).

export type LiquidId = "water" | "beer" | "coffee" | "soda" | "soap" | "whiskey";

export interface FoamRecipe {
  /** Main bubble color. */
  color: string;
  /** Hot highlight at the bubble center. */
  colorHi: string;
  /** Bubble diameter as a multiple of the liquid particle diameter. */
  sizeMin: number;
  sizeMax: number;
  /** Upward drift of trapped bubbles, world units/sec. */
  rise: number;
  /** Seconds a bubble lives before popping. */
  life: number;
  /** Spawn probability per fast impact particle per step. */
  rate: number;
  /** Impact speed (units/sec) above which a particle can birth foam. */
  speed: number;
  /** Max live foam particles. */
  cap: number;
  /** Peak sprite alpha. */
  alpha: number;
  /** Thickness of a fully developed head, in world units above the liquid. */
  headDepth: number;
  /** Bubbles produced by one stream/pool impact. */
  burst: number;
}

export interface LiquidDef {
  id: LiquidId;
  name: string;
  blurb: string;
  color: string;
  deepColor: string;
  surfaceColor: string;
  streamColor: string;
  /** Null = still liquid, never foams. */
  foam: FoamRecipe | null;
  /** Stream output at full tilt, ml/sec. */
  flowMlPerSec: number;
  /** 0 = water-thin, 1 = honey-thick. Slows the stream tail, damps wobble. */
  viscosity: number;
  /** Wave propagation speed multiplier. */
  sloshStiffness: number;
  /** Per-step wave velocity retention (applied as pow(retain, dt*60)). */
  sloshRetention: number;
  /** How much the landing stream excites the surface. */
  impactExcite: number;
}

export const LIQUIDS: LiquidDef[] = [
  {
    id: "water",
    name: "Water",
    blurb: "Crystal clear baseline — no head.",
    color: "#7dd3fc",
    deepColor: "#0369a1",
    surfaceColor: "#e0f2fe",
    streamColor: "#bae6fd",
    foam: null,
    flowMlPerSec: 60,
    viscosity: 0.05,
    sloshStiffness: 1.0,
    sloshRetention: 0.992,
    impactExcite: 1.0,
  },
  {
    id: "beer",
    name: "Beer",
    blurb: "Golden, lively, crowns with a white head.",
    color: "#d97706",
    deepColor: "#92400e",
    surfaceColor: "#fbbf24",
    streamColor: "#f59e0b",
    foam: {
      color: "#fffdf5",
      colorHi: "#fef3c7",
      sizeMin: 1.6,
      sizeMax: 2.5,
      rise: 0.35,
      life: 12,
      rate: 0.4,
      speed: 2.4,
      cap: 220,
      alpha: 0.92,
      headDepth: 0.65,
      burst: 10,
    },
    flowMlPerSec: 55,
    viscosity: 0.08,
    sloshStiffness: 0.95,
    sloshRetention: 0.991,
    impactExcite: 1.1,
  },
  {
    id: "coffee",
    name: "Coffee",
    blurb: "Dark roast with a hazelnut crema.",
    color: "#5b3413",
    deepColor: "#2d1a0b",
    surfaceColor: "#8d5a2b",
    streamColor: "#6b4423",
    foam: {
      color: "#e8b06e",
      colorHi: "#f5d3a3",
      sizeMin: 0.9,
      sizeMax: 1.4,
      rise: 0.22,
      life: 14,
      rate: 0.32,
      speed: 2.4,
      cap: 180,
      alpha: 0.88,
      headDepth: 0.22,
      burst: 8,
    },
    flowMlPerSec: 50,
    viscosity: 0.25,
    sloshStiffness: 0.9,
    sloshRetention: 0.99,
    impactExcite: 0.9,
  },
  {
    id: "soda",
    name: "Cola",
    blurb: "Dark, fizzy, fast-rising bubbles.",
    color: "#431407",
    deepColor: "#1c0a00",
    surfaceColor: "#7c2d12",
    streamColor: "#7c2d12",
    foam: {
      color: "#ffffff",
      colorHi: "#fefce8",
      sizeMin: 0.7,
      sizeMax: 1.15,
      rise: 0.7,
      life: 6,
      rate: 0.5,
      speed: 2.2,
      cap: 280,
      alpha: 0.85,
      headDepth: 0.42,
      burst: 12,
    },
    flowMlPerSec: 58,
    viscosity: 0.05,
    sloshStiffness: 1.0,
    sloshRetention: 0.992,
    impactExcite: 1.2,
  },
  {
    id: "soap",
    name: "Soap",
    blurb: "Sudsy test liquid, mixed bubble sizes.",
    color: "#7dd3fc",
    deepColor: "#0369a1",
    surfaceColor: "#bae6fd",
    streamColor: "#7dd3fc",
    foam: {
      color: "#ffffff",
      colorHi: "#e0f2fe",
      sizeMin: 1.1,
      sizeMax: 2.8,
      rise: 0.28,
      life: 16,
      rate: 0.34,
      speed: 2.2,
      cap: 200,
      alpha: 0.78,
      headDepth: 0.85,
      burst: 14,
    },
    flowMlPerSec: 45,
    viscosity: 0.45,
    sloshStiffness: 0.8,
    sloshRetention: 0.988,
    impactExcite: 0.7,
  },
  {
    id: "whiskey",
    name: "Whiskey",
    blurb: "Barrel-aged and still — never foams.",
    color: "#b45309",
    deepColor: "#7c2d12",
    surfaceColor: "#d97706",
    streamColor: "#d97706",
    foam: null,
    flowMlPerSec: 48,
    viscosity: 0.2,
    sloshStiffness: 0.9,
    sloshRetention: 0.99,
    impactExcite: 0.85,
  },
];

export function getLiquid(id: LiquidId): LiquidDef {
  return LIQUIDS.find((l) => l.id === id) ?? LIQUIDS[0];
}

export const DEFAULT_LIQUID_ID: LiquidId = "beer";
