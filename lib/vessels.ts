// Vessel definitions for DailyPour v1.
// Each vessel is a profile of outer half-width vs normalized height t in [0,1]
// (0 = inner bottom, 1 = rim), plus a wall thickness in the same abstract units.
// The trick: thick walls + non-cylindrical profiles make height a dishonest
// proxy for volume — the core puzzle.

export type VesselId = "tumbler" | "beaker" | "erlenmeyer" | "goblet" | "mason"
  | "hourglass" | "coupe" | "flute" | "fishbowl" | "martini"
  | "inverted-cone" | "stepped" | "pear" | "opaque-bottom" | "opaque-top";

export interface VesselDef {
  id: VesselId;
  name: string;
  blurb: string;
  /** Total usable capacity in ml (inner cavity). */
  capacityMl: number;
  /** Wall thickness in profile units (see halfWidthAt scale ~1.0). */
  wall: number;
  /** Heavy base height in normalized units (dead volume below cavity). */
  baseThickness: number;
  /** Outer half-width at normalized height t. */
  halfWidthAt: (t: number) => number;
  /** Height relative to a standard glass, preserving the shared scene scale. */
  heightScale?: number;
  /** A stem and foot support the bowl below its usable cavity. */
  stem?: boolean;
  /** Solid exterior coating hides liquid within this normalized height range. */
  opaque?: { from: number; to: number; color: string };
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Continuous shoulders keep the collision profile free of sharp shelf corners. */
function profile(points: Array<[number, number]>): (t: number) => number {
  return (t) => {
    const h = clamp01(t);
    for (let i = 1; i < points.length; i++) {
      if (h <= points[i][0]) {
        const [a, wa] = points[i - 1];
        const [b, wb] = points[i];
        const u = (h - a) / (b - a);
        return lerp(wa, wb, u * u * (3 - 2 * u));
      }
    }
    return points[points.length - 1][1];
  };
}

export const VESSELS: VesselDef[] = [
  {
    id: "tumbler",
    name: "Tumbler",
    blurb: "Straight sides, thin glass. The honest baseline.",
    capacityMl: 350,
    wall: 0.05,
    baseThickness: 0.03,
    halfWidthAt: () => 1.0
  },
  {
    id: "beaker",
    name: "Thick Lab Beaker",
    blurb: "Straight outside, but chunky walls + heavy base hide volume.",
    capacityMl: 300,
    wall: 0.18,
    baseThickness: 0.1,
    halfWidthAt: () => 1.08
  },
  {
    id: "erlenmeyer",
    name: "Erlenmeyer Flask",
    blurb: "Wide base, narrow neck. Bottom fills deceptively fast.",
    capacityMl: 400,
    wall: 0.07,
    baseThickness: 0.04,
    halfWidthAt: (t) => lerp(1.3, 0.52, Math.pow(clamp01(t), 0.9))
  },
  {
    id: "goblet",
    name: "Wine Goblet",
    blurb: "Bulb in the middle — the level barely moves halfway up.",
    capacityMl: 320,
    wall: 0.06,
    baseThickness: 0.18,
    stem: true,
    halfWidthAt: (t) => {
      const c = clamp01(t);
      // Bowl: narrow at foot, bulb around 55%, tucked rim.
      return 0.42 + Math.pow(Math.sin(Math.PI * Math.pow(c, 0.85)), 0.9) * 0.95;
    }
  },
  {
    id: "mason",
    name: "Mason Jar",
    blurb: "Nearly straight with a tucked neck. The rim lies to you.",
    capacityMl: 380,
    wall: 0.09,
    baseThickness: 0.05,
    halfWidthAt: (t) => {
      const c = clamp01(t);
      if (c > 0.88) return lerp(1.02, 0.88, (c - 0.88) / 0.12);
      return 1.02 + Math.sin(c * Math.PI) * 0.03;
    }
  },
  {
    id: "hourglass", name: "Hourglass Vase",
    blurb: "Two bulbs and a tight waist. The level races through the middle, then slows again.",
    capacityMl: 420, wall: 0.06, baseThickness: 0.04,
    halfWidthAt: profile([[0, 0.8], [0.22, 1.18], [0.5, 0.4], [0.78, 1.15], [1, 0.88]])
  },
  {
    id: "coupe", name: "Wide Coupe",
    blurb: "Shallow and wide. A small change in height holds a surprisingly large pour.",
    capacityMl: 260, wall: 0.05, baseThickness: 0.22, heightScale: 0.62, stem: true,
    halfWidthAt: profile([[0, 0.4], [0.24, 0.95], [0.65, 1.4], [1, 1.5]])
  },
  {
    id: "flute", name: "Champagne Flute",
    blurb: "Tall, narrow, and unforgiving. A little extra liquid or foam climbs a long way.",
    capacityMl: 180, wall: 0.045, baseThickness: 0.18, heightScale: 1.12, stem: true,
    halfWidthAt: profile([[0, 0.32], [0.22, 0.48], [0.72, 0.55], [1, 0.45]])
  },
  {
    id: "fishbowl", name: "Fishbowl",
    blurb: "A small mouth over a generous belly. The level accelerates as it approaches the top.",
    capacityMl: 600, wall: 0.07, baseThickness: 0.045,
    halfWidthAt: profile([[0, 0.6], [0.2, 1.2], [0.5, 1.48], [0.78, 1.24], [1, 0.55]])
  },
  {
    id: "martini", name: "Martini Glass",
    blurb: "A tapered bowl that broadens toward the rim. Filling slows just when it looks close.",
    capacityMl: 240, wall: 0.05, baseThickness: 0.22, heightScale: 0.82, stem: true,
    halfWidthAt: (t) => lerp(0.28, 1.4, clamp01(t))
  },
  {
    id: "inverted-cone", name: "Inverted Cone",
    blurb: "A broad base narrows all the way up. The final centimeters fill alarmingly fast.",
    capacityMl: 360, wall: 0.06, baseThickness: 0.04,
    halfWidthAt: (t) => lerp(1.25, 0.4, clamp01(t))
  },
  {
    id: "stepped", name: "Stepped Measuring Jug",
    blurb: "Three different widths. Each shoulder changes how quickly the surface rises.",
    capacityMl: 450, wall: 0.08, baseThickness: 0.05,
    halfWidthAt: profile([[0, 0.6], [0.27, 0.6], [0.37, 0.95], [0.62, 0.95], [0.72, 1.3], [1, 1.3]])
  },
  {
    id: "pear", name: "Pear Vase",
    blurb: "A heavy lower bulb feeds a long slim neck. Stop before the level shoots upward.",
    capacityMl: 420, wall: 0.06, baseThickness: 0.045, heightScale: 1.06,
    halfWidthAt: profile([[0, 0.65], [0.22, 1.3], [0.45, 1.18], [0.72, 0.38], [1, 0.38]])
  },
  {
    id: "opaque-bottom", name: "Half-Dipped Mug",
    blurb: "The ceramic lower half hides the first part of the pour. Watch for the surface to emerge.",
    capacityMl: 330, wall: 0.1, baseThickness: 0.07,
    halfWidthAt: (t) => lerp(0.88, 1.02, clamp01(t)),
    opaque: { from: 0, to: 0.5, color: "#315a57" }
  },
  {
    id: "opaque-top", name: "Sleeved Bottle",
    blurb: "Clear below, opaque above. The liquid disappears behind the sleeve on its way to the line.",
    capacityMl: 400, wall: 0.07, baseThickness: 0.05,
    halfWidthAt: profile([[0, 0.94], [0.58, 0.94], [0.79, 0.46], [1, 0.46]]),
    opaque: { from: 0.5, to: 1, color: "#70435b" }
  }
];

export function getVessel(id: VesselId): VesselDef {
  const v = VESSELS.find((d) => d.id === id);
  if (!v) throw new Error(`unknown vessel ${id}`);
  return v;
}

/** Inner half-width (cavity) at height t, wall subtracted, floored small. */
export function innerHalfWidthAt(def: VesselDef, t: number): number {
  const outer = def.halfWidthAt(clamp01(t));
  return Math.max(0.06, outer - def.wall);
}

const TABLE_N = 96;
const tables = new Map<VesselId, { cum: Float32Array; total: number }>();

function buildTable(def: VesselDef): { cum: Float32Array; total: number } {
  const cached = tables.get(def.id);
  if (cached) return cached;
  const cum = new Float32Array(TABLE_N + 1);
  let total = 0;
  cum[0] = 0;
  for (let i = 1; i <= TABLE_N; i++) {
    const t0 = (i - 1) / TABLE_N;
    const t1 = i / TABLE_N;
    const w0 = innerHalfWidthAt(def, t0);
    const w1 = innerHalfWidthAt(def, t1);
    // Area ~ pi r^2; pi cancels out — use w^2 trapezoid slice.
    const slice = ((w0 * w0 + w1 * w1) / 2) * (1 / TABLE_N);
    total += slice;
    cum[i] = total;
  }
  const entry = { cum, total };
  tables.set(def.id, entry);
  return entry;
}

/** Fraction of usable capacity (0..1) filled when the level reaches height h (0..1). */
export function volumeFractionAtHeight(def: VesselDef, h: number): number {
  const { cum, total } = buildTable(def);
  const c = clamp01(h);
  const pos = c * TABLE_N;
  const i = Math.min(TABLE_N - 1, Math.floor(pos));
  const f = pos - i;
  return (cum[i] * (1 - f) + cum[i + 1] * f) / total;
}

/** Level height (0..1) needed to hold a given fraction of capacity. */
export function heightForVolumeFraction(def: VesselDef, frac: number): number {
  const { cum, total } = buildTable(def);
  const target = clamp01(frac) * total;
  let lo = 0;
  let hi = TABLE_N;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  const i = Math.max(1, lo);
  const c0 = cum[i - 1];
  const c1 = cum[i];
  const f = c1 > c0 ? (target - c0) / (c1 - c0) : 0;
  return (i - 1 + clamp01(f)) / TABLE_N;
}

export function mlForFraction(def: VesselDef, frac: number): number {
  return def.capacityMl * clamp01(frac);
}

export function fractionForMl(def: VesselDef, ml: number): number {
  return clamp01(ml / def.capacityMl);
}
