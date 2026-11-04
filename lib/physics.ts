// Shallow-water slosh + pitcher inertia + delayed pour stream.
// Fixed-timestep friendly, allocation-free in the hot loop (Float32Array reuse).

import type { LiquidDef } from "./liquids";

export interface PourSimOptions {
  columns?: number;
  liquid: LiquidDef;
}

export class PourSim {
  readonly n: number;
  readonly h: Float32Array;
  readonly v: Float32Array;
  readonly liquid: LiquidDef;

  /** Total poured volume in ml. */
  volumeMl = 0;
  /** Pitcher tilt: 0 = upright, 1 = full pour. Has inertia (lags input). */
  tilt = 0;
  tiltVel = 0;
  /** Queue of in-flight pour volume (stream travel delay). */
  private delay: Float32Array;
  private delayIdx = 0;
  /** Mean level offset is derived from volumeMl by the renderer; sim stores wave deltas. */
  time = 0;
  /** 0..1 smoothed flow actually leaving the pitcher lip. */
  flow01 = 0;

  constructor(opts: PourSimOptions) {
    this.n = opts.columns ?? 56;
    this.liquid = opts.liquid;
    this.h = new Float32Array(this.n);
    this.v = new Float32Array(this.n);
    // ~0.22s of in-flight stream at 120Hz.
    this.delay = new Float32Array(26);
  }

  reset(): void {
    this.h.fill(0);
    this.v.fill(0);
    this.delay.fill(0);
    this.delayIdx = 0;
    this.volumeMl = 0;
    this.tilt = 0;
    this.tiltVel = 0;
    this.flow01 = 0;
    this.time = 0;
  }

  /** Kick one side of the surface (pour impact / table nudge). */
  splash(center01: number, strength: number): void {
    const c = Math.floor(center01 * (this.n - 1));
    const radius = Math.max(2, Math.floor(this.n * 0.08));
    for (let i = Math.max(0, c - radius); i <= Math.min(this.n - 1, c + radius); i++) {
      const fall = 1 - Math.abs(i - c) / (radius + 1);
      this.v[i] += strength * fall * fall;
    }
  }

  /**
   * Advance the sim by dt seconds.
   * @param pouring whether the player holds the pour input
   * @param wobble table/pitcher lateral wobble in [-1,1] (mouse sway), excites slosh
   * @returns ml actually added to the vessel this step (post stream-delay)
   */
  step(dt: number, pouring: boolean, wobble: number): number {
    this.time += dt;
    const L = this.liquid;

    // --- Pitcher tilt inertia: critically-damped-ish spring toward target.
    const target = pouring ? 1 : 0;
    const stiffness = pouring ? 26 : 14;
    const damping = pouring ? 6.5 : 7.5;
    this.tiltVel += (target - this.tilt) * stiffness * dt;
    this.tiltVel *= Math.exp(-damping * dt * 0.55);
    this.tilt += this.tiltVel * dt;
    if (this.tilt < 0) {
      this.tilt = 0;
      if (this.tiltVel < 0) this.tiltVel = 0;
    }
    if (this.tilt > 1.12) {
      this.tilt = 1.12;
      if (this.tiltVel > 0) this.tiltVel = 0;
    }

    // Flow only past the lip threshold, eases in with tilt.
    const lip = 0.35;
    const raw = this.tilt <= lip ? 0 : (this.tilt - lip) / (1 - lip);
    const eased = raw * raw * (3 - 2 * raw);
    this.flow01 += (eased - this.flow01) * Math.min(1, dt * 10);

    // In-flight delay line so release doesn't stop the level instantly (inertia).
    const emittedMl = this.flow01 * L.flowMlPerSec * dt;
    this.delay[this.delayIdx] = emittedMl;
    this.delayIdx = (this.delayIdx + 1) % this.delay.length;
    // Tap roughly half the line back — older honey lingers longer.
    const tapIdx = (this.delayIdx + Math.floor(this.delay.length * (0.3 + L.viscosity * 0.4))) % this.delay.length;
    const arrivedMl = this.delay[tapIdx];
    this.delay[tapIdx] = 0;
    this.volumeMl += arrivedMl;

    // --- Slosh: coupled heightfield over the wave deltas.
    const n = this.n;
    const h = this.h;
    const vv = this.v;
    const k = 220 * L.sloshStiffness;
    const retain = Math.pow(L.sloshRetention, dt * 60);
    const wobbleAccel = wobble * 40 * (1 - L.viscosity * 0.6);

    for (let i = 0; i < n; i++) {
      const left = h[Math.max(0, i - 1)];
      const right = h[Math.min(n - 1, i + 1)];
      const lap = left + right - 2 * h[i];
      vv[i] += (lap * k * 0.02 + wobbleAccel * ((i / (n - 1)) * 2 - 1) * 0.12) * dt * 60 * 0.16;
    }
    // Pour impact where the stream lands (slightly off-center, oscillates).
    if (arrivedMl > 0.0001) {
      const landAt = 0.5 + Math.sin(this.time * 7.3) * 0.08;
      const idx = Math.max(0, Math.min(n - 1, Math.round(landAt * (n - 1))));
      vv[idx] -= arrivedMl * 0.06 * L.impactExcite;
      if (idx > 0) vv[idx - 1] -= arrivedMl * 0.022 * L.impactExcite;
      if (idx < n - 1) vv[idx + 1] -= arrivedMl * 0.022 * L.impactExcite;
    }
    let mean = 0;
    for (let i = 0; i < n; i++) {
      vv[i] *= retain;
      h[i] += vv[i] * dt;
      // Safety clamp: keeps explicit integration bounded at 120Hz.
      if (h[i] > 1.5) h[i] = 1.5;
      else if (h[i] < -1.5) h[i] = -1.5;
      mean += h[i];
    }
    // Conserve wave-volume: remove DC drift so waves read around the true level.
    mean /= n;
    for (let i = 0; i < n; i++) h[i] -= mean;

    return arrivedMl;
  }

  /** Slosh energy 0..inf; near 0 = settled enough to measure. */
  energy(): number {
    let e = 0;
    for (let i = 0; i < this.n; i++) {
      const x = this.v[i];
      e += x * x;
    }
    return e / this.n;
  }

  settled(): boolean {
    return this.energy() < 0.0011 && Math.abs(this.tiltVel) < 0.25 && this.flow01 < 0.02;
  }
}
