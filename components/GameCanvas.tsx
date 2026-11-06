"use client";

import { useEffect, useRef } from "react";
import { loadBox2D, rawPtr, type Box2DApi } from "@/lib/box2d-wasm";
import { getLiquid, type FoamRecipe, type LiquidId } from "@/lib/liquids";
import { getVessel, innerHalfWidthAt, volumeFractionAtHeight, heightForVolumeFraction, type VesselId } from "@/lib/vessels";

export interface Tick {
  volumeMl: number;
  settled: boolean;
  energy: number;
  fps: number;
  flowing: boolean;
  foamOverflow?: boolean;
}

interface GameCanvasProps {
  vesselId: VesselId;
  liquidId: LiquidId;
  targetMl: number;
  pouring: boolean;
  resetKey: number;
  onPourChange: (pouring: boolean) => void;
  onTick: (t: Tick) => void;
}

const W = 900;
const H = 600;
/** Pull the whole stage back. The focus sits on the glass so it stays low while the pitcher stays high. */
const SCENE_ZOOM = 0.66;
const FOCUS_X = 480;
const FOCUS_Y = 485;
/** Glass sits low, right of center. The pitcher is above and to the left. */
const CX = 520;
const BOT_Y = 552;
/** Tall pitcher raised well above the rim. Negative tilt swings the lip clockwise over the mouth. */
const JUG_X = -2.8;
const JUG_Y = 6.6;
const JUG_TILT = -1.7;
/** Small reach leaves room for the stream's sideways momentum before it lands. */
const JUG_REACH = 0.05;
const BASE_HALF = 88;
/** Cavity height in world units. Pixel scale is derived per vessel so walls match the glass. */
const PARTICLE_R = 0.04;
const STEP = 1 / 60;
const WATER_R = 14;
const WATER_T = 0.48;
/** A 3px field reduces canvas uploads and splat work; upscale with smoothing. */
const WATER_CELL = 3;
const WATER_GW = Math.ceil(W / WATER_CELL);
const WATER_GH = Math.ceil(H / WATER_CELL);
// Index by squared distance so particle splats need no square roots per pixel.
const SPLAT_SAMPLES = 1024;
const SPLAT_KERNEL = Float32Array.from({ length: SPLAT_SAMPLES + 1 }, (_, i) => {
  const weight = 1 - Math.sqrt(i / SPLAT_SAMPLES);
  return weight * weight;
});

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export default function GameCanvas({
  vesselId,
  liquidId,
  targetMl,
  pouring,
  resetKey,
  onPourChange,
  onTick
}: GameCanvasProps): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pouringRef = useRef(pouring);
  pouringRef.current = pouring;
  const tickRef = useRef(onTick);
  tickRef.current = onTick;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const vessel = getVessel(vesselId);
    const liquid = getLiquid(liquidId);
    const heightScale = vessel.heightScale ?? 1;
    const RIM_Y = BOT_Y - 252 * heightScale;
    const WORLD_H = 3.2 * heightScale;

    let raf = 0;
    let disposed = false;

    const wallPx = vessel.wall * BASE_HALF;
    const shellInset = wallPx + 2;
    const basePx = Math.max(shellInset, vessel.baseThickness * (BOT_Y - RIM_Y));
    const innerBottomY = BOT_Y - basePx;
    const innerH = innerBottomY - RIM_Y;
    const PX = innerH / WORLD_H;
    const capacity = vessel.capacityMl;

    const outerHalfAt = (t: number): number => vessel.halfWidthAt(t) * BASE_HALF;
    const innerHalfAt = (t: number): number => Math.max(10, innerHalfWidthAt(vessel, t) * BASE_HALF - 2);
    const halfWorld = (y: number): number => {
      const t = y <= 0 ? 0 : y >= WORLD_H ? 1 : y / WORLD_H;
      return innerHalfAt(t) / PX;
    };
    const toWorld = (px: number, py: number): [number, number] => [
      (px - CX) / PX,
      (innerBottomY - py) / PX
    ];
    const toPx = (x: number, y: number): [number, number] => [CX + x * PX, innerBottomY - y * PX];
    // Size the actual reservoir against the area needed to reach this
    // vessel's target height. Leave 60% reserve for liquid retained in the
    // pitcher and small splashes, rather than relying on a fixed seed grid.
    const targetHeight = heightForVolumeFraction(vessel, Math.min(0.985, targetMl / capacity)) * WORLD_H;
    let targetArea = 0;
    const slices = 128;
    for (let i = 0; i < slices; i++) {
      targetArea += 2 * halfWorld(targetHeight * (i + 0.5) / slices) * targetHeight / slices;
    }
    const fillBottom = -1.72;
    const fillTop = 1.70;
    const fillHalf = Math.max(0.55, targetArea * 1.6 / (2 * (fillTop - fillBottom)));
    const jugHalf = fillHalf + 0.18;
    const jugWidthScale = jugHalf / 0.84;
    const jugPoint = (tiltAmt: number, lx: number, ly: number): [number, number] => {
      lx *= jugWidthScale;
      const phi = tiltAmt * JUG_TILT;
      const c = Math.cos(phi);
      const s = Math.sin(phi);
      return toPx(JUG_X + tiltAmt * JUG_REACH + lx * c - ly * s, JUG_Y + lx * s + ly * c);
    };
    const JUG_CORNERS: Array<[number, number]> = [
      [-0.72, -2.01],
      [0.72, -2.01],
      [0.84, -1.72],
      [0.84, 1.68],
      [1.02, 2.20],
      [0.62, 1.92],
      [-0.56, 2.12],
      [-0.84, 1.60],
      [-0.84, -1.72]
    ];
    const traceJug = (tilt: number, begin = true, cavity = false): void => {
      // Match the cavity and stream-window winding. Opposite directions
      // cancel in a nonzero clip where the pitcher overlaps the stream
      // window, cutting a rectangular hole through its visible contents.
      const points = JUG_CORNERS.slice().reverse().map(([x, y]) => jugPoint(
        tilt,
        cavity ? x - Math.sign(x) * 0.1 / jugWidthScale : x,
        cavity ? Math.max(-1.86, y) : y
      ));
      const corners = points.map((point, i) => {
        const prev = points[(i + points.length - 1) % points.length];
        const next = points[(i + 1) % points.length];
        const radius = i === 4 ? 1 : 7;
        const entry = Math.min(0.25, radius / Math.hypot(prev[0] - point[0], prev[1] - point[1]));
        const exit = Math.min(0.25, radius / Math.hypot(next[0] - point[0], next[1] - point[1]));
        return { point, a: [point[0] + (prev[0] - point[0]) * entry, point[1] + (prev[1] - point[1]) * entry], b: [point[0] + (next[0] - point[0]) * exit, point[1] + (next[1] - point[1]) * exit] };
      });
      if (begin) ctx.beginPath();
      ctx.moveTo(corners[0].a[0], corners[0].a[1]);
      for (let i = 0; i < corners.length; i++) {
        const corner = corners[i];
        ctx.quadraticCurveTo(corner.point[0], corner.point[1], corner.b[0], corner.b[1]);
        const next = corners[(i + 1) % corners.length];
        ctx.lineTo(next.a[0], next.a[1]);
      }
      ctx.closePath();
    };

    const resize = (): void => {
      const parent = canvas.parentElement;
      const cssW = parent ? parent.clientWidth : W;
      const cssH = Math.round((cssW * H) / W);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    };
    resize();
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    const onPointerDown = (e: PointerEvent): void => {
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      onPourChange(true);
    };
    const onPointerUp = (): void => onPourChange(false);
    canvas.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointerup", onPointerUp);

    const waterField = new Float32Array(WATER_GW * WATER_GH);
    const waterCanvas = document.createElement("canvas");
    waterCanvas.width = WATER_GW;
    waterCanvas.height = WATER_GH;
    const waterCtx = waterCanvas.getContext("2d");
    const waterImg = waterCtx ? waterCtx.createImageData(WATER_GW, WATER_GH) : null;

    const boot = async (): Promise<void> => {
      let box2D: Box2DApi;
      try {
        box2D = await loadBox2D();
      } catch (e) {
        if (!disposed) {
          paintScene();
          ctx.fillStyle = "#7f1d1d";
          ctx.font = "bold 16px system-ui, sans-serif";
          ctx.fillText(`Fluid failed to load: ${e instanceof Error ? e.message : String(e)}`, 48, 48);
        }
        return;
      }
      if (disposed || !waterCtx || !waterImg) return;

      const gravity = new box2D.b2Vec2(0, -12);
      const world = new box2D.b2World(gravity);
      const ground = world.CreateBody(new box2D.b2BodyDef());
      const mkEdge = (x1: number, y1: number, x2: number, y2: number): void => {
        const e = new box2D.b2EdgeShape();
        e.SetTwoSided(new box2D.b2Vec2(x1, y1), new box2D.b2Vec2(x2, y2));
        ground.CreateFixture(e, 0);
      };
      // Inner profile, open at the rim so the stream can enter.
      const SEG = 56;
      const left: Array<[number, number]> = [];
      const right: Array<[number, number]> = [];
      for (let i = 0; i <= SEG; i++) {
        const t = i / SEG;
        const y = t * WORLD_H;
        const x = innerHalfAt(t) / PX;
        left.push([-x, y]);
        right.push([x, y]);
      }
      for (let i = SEG; i > 0; i--) mkEdge(left[i][0], left[i][1], left[i - 1][0], left[i - 1][1]);
      mkEdge(left[0][0], left[0][1], right[0][0], right[0][1]);
      for (let i = 0; i < SEG; i++) mkEdge(right[i][0], right[i][1], right[i + 1][0], right[i + 1][1]);

      const psd = new box2D.b2ParticleSystemDef();
      psd.radius = PARTICLE_R;
      psd.dampingStrength = 0.65;
      psd.viscousStrength = 0.25;
      psd.pressureStrength = 0.12;
      psd.staticPressureStrength = 0.2;
      psd.staticPressureIterations = 4;
      const ps = world.CreateParticleSystem(psd);

      const pd = new box2D.b2ParticleDef();
      // Keep the falling stream free-flowing; receiving-pool drag below
      // dissipates impact energy without thickening liquid in flight.
      pd.flags = box2D.b2_waterParticle;
      const tmpPos = new box2D.b2Vec2(0, 0);
      const tmpVel = new box2D.b2Vec2(0, 0);
      pd.set_velocity(tmpVel);

      // Kinematic cup: floor + two walls, open top. Transform is driven by tilt.
      const pivotVec = new box2D.b2Vec2(JUG_X, JUG_Y);
      const jugDef = new box2D.b2BodyDef();
      jugDef.type = box2D.b2_kinematicBody;
      const jug = world.CreateBody(jugDef);
      jug.SetTransform(pivotVec, 0);
      const addJugWall = (hx: number, hy: number, cx: number, cy: number): void => {
        const sh = new box2D.b2PolygonShape();
        sh.SetAsBox(hx, hy, new box2D.b2Vec2(cx, cy), 0);
        jug.CreateFixture(sh, 0);
      };
      addJugWall(jugHalf - 0.1, 0.06, 0, -1.95);
      addJugWall(0.06, 2.04, -jugHalf + 0.11, -0.02);
      addJugWall(0.06, 2.04, jugHalf - 0.11, -0.02);

      const heapOf = (): Float32Array => box2D.HEAPF32 as Float32Array;
      const bufOk = (ptr: number, n: number, heap: Float32Array): boolean =>
        Number.isFinite(ptr) && ptr > 0 && ptr + n * 8 <= heap.buffer.byteLength;
      // Bubbles have no mass in LiquidFun: fading cannot disturb the pool.
      type Bubble = { x: number; y: number; age: number; size: number; lane: number; layer: number };
      const bubbles: Bubble[] = [];
      // Shared local surface samples replace a full particle scan per bubble.
      const foamSeats = new Float32Array(128);
      const foamSeatWidth = 12 / foamSeats.length;
      let foamSurface = -1;
      let foamThickness = 0;
      let foamSprite: HTMLCanvasElement | null = null;
      const recipe: FoamRecipe | null = liquid.foam;
      if (recipe) {
        const s = document.createElement("canvas");
        s.width = 64;
        s.height = 64;
        const c = s.getContext("2d");
        if (c) {
          const g = c.createRadialGradient(32, 32, 2, 32, 32, 30);
          g.addColorStop(0, recipe.colorHi);
          g.addColorStop(0.55, recipe.color);
          g.addColorStop(1, "rgba(255,255,255,0)");
          c.fillStyle = g;
          c.fillRect(0, 0, 64, 64);
          foamSprite = s;
        }
      }

      const killAt = (i: number): void => {
        ps.DestroyParticle(i);

      };

      // Top of the liquid that is still connected to the floor. Droplets that
      // bounced off the base sit above a gap and are not part of this surface,
      // so foam cannot spawn on them or ride them.
      const packedSurface = (pView: Float32Array, n: number, requireSupport = false): number => {
        const BANDS = 36;
        const bandH = WORLD_H / BANDS;
        const bins = new Int16Array(BANDS);
        const coverage = new Uint8Array(BANDS);
        for (let i = 0; i < n; i++) {
          const x = pView[i * 2];
          const y = pView[i * 2 + 1];
          if (y < 0 || y >= WORLD_H || Math.abs(x) > halfWorld(y)) continue;
          const band = Math.min(BANDS - 1, Math.floor(y / bandH));
          bins[band]++;
          const cell = Math.max(0, Math.min(4, Math.floor((x / halfWorld(y) + 1) * 2.5)));
          coverage[band] |= 1 << cell;
        }
        let top = -1;
        for (let b = 0; b < BANDS; b++) {
          let covered = 0;
          for (let cell = 0; cell < 5; cell++) if (coverage[b] & (1 << cell)) covered++;
          // A pool spans the cavity; a narrow falling stream cannot support
          // foam even if enough particles happen to occupy one height band.
          if (bins[b] >= 8 && (!requireSupport || covered >= 3)) top = b;
          else if (top >= 0 || requireSupport) break;
        }
        if (top < 0) return -1;
        let surf = top * bandH;
        const lo = top * bandH;
        const hi = lo + bandH;
        for (let i = 0; i < n; i++) {
          const y = pView[i * 2 + 1];
          if (Math.abs(pView[i * 2]) > halfWorld(y)) continue;
          if (y >= lo && y < hi && y > surf) surf = y;
        }
        return surf;
      };

      // More liquid than a full target line: a dense grid, then a short settle
      // so the first tilt slides a real body instead of a cloud.
      // Just under a diameter apart, and short of the open top, so the
      // pressure solve doesn't squirt the body out of the cup.
      const gap = PARTICLE_R * 1.5;
      for (let gx = -fillHalf; gx <= fillHalf; gx += gap) {
        for (let gy = fillBottom; gy <= fillTop; gy += gap) {
          tmpPos.Set(JUG_X + gx, JUG_Y + gy);
          pd.set_position(tmpPos);
          ps.CreateParticle(pd);

        }
      }
      for (let i = 0; i < 70; i++) {
        world.Step(STEP, 8, 3, world.CalculateReasonableParticleIterations(STEP));
      }
      let acc = 0;
      let last = performance.now();
      let fpsEMA = 60;
      let lastTick = 0;
      let tilt = 0;
      let volumeMl = 0;
      let maxSpeed = 0;
      const jugVelocity = new box2D.b2Vec2(0, 0);

      const frame = (now: number): void => {
        if (disposed) return;
        const dtReal = Math.min(0.05, (now - last) / 1000);
        last = now;
        if (dtReal > 0) fpsEMA += (1 / dtReal - fpsEMA) * 0.05;

        acc += dtReal;
        let guard = 0;
        while (acc >= STEP && guard < 4) {
          // Move through every physics step so walls sweep with the fluid.
          // Frame-based SetTransform jumps could put the floor past particles
          // before the solver saw a collision, especially at low render FPS.
          const targetTilt = pouringRef.current ? 1 : 0;
          const rate = pouringRef.current ? 1.8 : 0.7;
          const nextTilt = tilt + (targetTilt - tilt) * (1 - Math.exp(-rate * STEP));
          const tiltSpeed = (nextTilt - tilt) / STEP;
          jugVelocity.Set(tiltSpeed * JUG_REACH, 0);
          jug.SetLinearVelocity(jugVelocity);
          jug.SetAngularVelocity(tiltSpeed * JUG_TILT);
          const count = ps.GetParticleCount() as number;
          const heap = heapOf();
          const pp = rawPtr(ps.GetPositionBuffer() as object);
          const vp = rawPtr(ps.GetVelocityBuffer() as object);
          if (bufOk(pp, count, heap) && bufOk(vp, count, heap)) {
            const positions = new Float32Array(heap.buffer, pp, count * 2);
            const velocities = new Float32Array(heap.buffer, vp, count * 2);
            const phi = tilt * JUG_TILT;
            const c = Math.cos(phi), s = Math.sin(phi);
            for (let i = 0; i < count; i++) {
              const x = positions[i * 2], y = positions[i * 2 + 1];
              const dx = x - (JUG_X + tilt * JUG_REACH), dy = y - JUG_Y;
              const lx = dx * c + dy * s, ly = -dx * s + dy * c;
              const inJug = Math.abs(lx) < jugHalf && ly > -2.1 && ly < 2.15;
              if (inJug && tilt < 0.02 && !pouringRef.current) {
                const drag = Math.exp(-10 * STEP);
                velocities[i * 2] *= drag;
                velocities[i * 2 + 1] *= drag;
              } else if (!inJug && y >= 0 && y <= WORLD_H && Math.abs(x) <= halfWorld(y)) {
                // Dissipate impact energy in the receiving pool. Leave the
                // airborne stream alone and retain enough motion for ripples.
                const drag = Math.exp(-1.2 * STEP);
                velocities[i * 2] *= drag;
                velocities[i * 2 + 1] *= drag;
              } else if (!inJug && y > WORLD_H + PARTICLE_R && velocities[i * 2 + 1] < 0) {
                // Assist the released stream toward the mouth while gravity
                // supplies its vertical arc. Narrow vessels need the same aim.
                const vy = velocities[i * 2 + 1];
                const flight = Math.max(0.08, (vy + Math.sqrt(vy * vy + 24 * (y - WORLD_H))) / 12);
                const desiredVx = Math.max(-4, Math.min(4, -x / flight));
                velocities[i * 2] += (desiredVx - velocities[i * 2]) * (1 - Math.exp(-16 * STEP));
              }
            }
          }
          world.Step(STEP, 8, 3, world.CalculateReasonableParticleIterations(STEP));
          tilt = nextTilt;
          acc -= STEP;
          guard++;
        }
        if (guard >= 4) acc = 0;

        let nLive = ps.GetParticleCount() as number;


        const heap0 = heapOf();
        const pPtr0 = nLive > 0 ? rawPtr(ps.GetPositionBuffer() as unknown as object) : NaN;
        const vPtr0 = nLive > 0 ? rawPtr(ps.GetVelocityBuffer() as unknown as object) : NaN;

        if (nLive > 0 && bufOk(pPtr0, nLive, heap0)) {
          const pView = new Float32Array(heap0.buffer, pPtr0, nLive * 2);
          for (let i = nLive - 1; i >= 0; i--) {
            const x = pView[i * 2];
            const y = pView[i * 2 + 1];
            const spilled = y < -0.7 || y > 12 || x < -7 || x > 6;
            if (spilled) killAt(i);
          }
        }

        nLive = ps.GetParticleCount() as number;
        let bodySurf = -1;
        if (nLive > 0) {
          const heapS = heapOf();
          const pS = rawPtr(ps.GetPositionBuffer() as unknown as object);
          if (bufOk(pS, nLive, heapS)) {
            bodySurf = packedSurface(new Float32Array(heapS.buffer, pS, nLive * 2), nLive);
          }
        }
        if (recipe && nLive > 0) {
          const heap = heapOf();
          const pPtr = rawPtr(ps.GetPositionBuffer() as object);
          const vPtr = rawPtr(ps.GetVelocityBuffer() as object);
          if (bufOk(pPtr, nLive, heap) && bufOk(vPtr, nLive, heap)) {
            const positions = new Float32Array(heap.buffer, pPtr, nLive * 2);
            const velocities = new Float32Array(heap.buffer, vPtr, nLive * 2);
            const supportedSurface = packedSurface(positions, nLive, true);
            // Only the descending incoming stream touching the packed pool
            // can make bubbles. Pool motion and popping never qualify.
            if (supportedSurface >= 0 && tilt > 0.25) {
              let born = 0;
              for (let i = 0; i < nLive && bubbles.length < recipe.cap && born < 4; i++) {
                const x = positions[i * 2];
                const y = positions[i * 2 + 1];
                if (Math.abs(x) > halfWorld(y) - 0.16 || y < supportedSurface - 0.05 || y > supportedSurface + 0.18) continue;
                if (velocities[i * 2 + 1] > -recipe.speed) continue;
                if (Math.random() >= recipe.rate * Math.min(2, dtReal * 60)) continue;
                let contact = false;
                for (let j = 0; j < nLive; j++) {
                  const dx = x - positions[j * 2];
                  const dy = y - positions[j * 2 + 1];
                  if (dx * dx + dy * dy < 0.16 ** 2 && Math.hypot(velocities[j * 2], velocities[j * 2 + 1]) < 2) {
                    contact = true;
                    break;
                  }
                }
                if (contact) {
                  // One entrained pocket becomes many small bubbles. A
                  // single sprite per impact was too sparse to build a head.
                  const burst = Math.min(recipe.burst, recipe.cap - bubbles.length);
                  for (let k = 0; k < burst; k++) {
                    bubbles.push({ x, y: Math.min(y, supportedSurface), age: 0, size: Math.random(), lane: Math.random(), layer: Math.random() });
                  }
                  born++;
                }
              }
            }
            // The bubbles spread into several layers above the pool instead
            // of drawing hundreds of sprites on the same surface point.
            let liveWeight = 0;
            for (const bubble of bubbles) {
              liveWeight += Math.min(1, (recipe.life - bubble.age) / Math.min(5, recipe.life * 0.4));
            }
            foamThickness += (recipe.headDepth * Math.max(0, liveWeight) / recipe.cap - foamThickness) * (1 - Math.exp(-3 * dtReal));
            // Follow rising liquid at a bounded speed; a transient splash
            // cannot teleport the whole foam head upward. Downward changes
            // immediately remove support instead of leaving bubbles floating.
            foamSurface = supportedSurface < 0 ? -1 : foamSurface < 0
              ? supportedSurface
              : Math.min(supportedSurface, foamSurface + 1.5 * dtReal);
            foamSeats.fill(-1);
            if (foamSurface >= 0 && bubbles.length > 0) {
              for (let i = 0; i < nLive; i++) {
                const x = positions[i * 2], y = positions[i * 2 + 1];
                if (y < 0 || y > foamSurface || Math.abs(x) > halfWorld(y)) continue;
                const vx = velocities[i * 2], vy = velocities[i * 2 + 1];
                if (vx * vx + vy * vy > 4) continue;
                const first = Math.max(0, Math.ceil((x - 0.3 + 6) / foamSeatWidth - 0.5));
                const last = Math.min(foamSeats.length - 1, Math.floor((x + 0.3 + 6) / foamSeatWidth - 0.5));
                for (let seat = first; seat <= last; seat++) foamSeats[seat] = Math.max(foamSeats[seat], y);
              }
            }
            for (let b = bubbles.length - 1; b >= 0; b--) {
              const bubble = bubbles[b];
              bubble.age += dtReal;
              if (bubble.age > recipe.life) { bubbles.splice(b, 1); continue; }
              const seatIndex = Math.max(0, Math.min(foamSeats.length - 1, Math.floor((bubble.x + 6) / foamSeatWidth)));
              const surface = foamSeats[seatIndex];
              if (surface >= 0) {
                const seat = surface + PARTICLE_R * 0.7 + foamThickness * bubble.layer;
                bubble.y += Math.max(-1.5 * dtReal, Math.min(recipe.rise * dtReal, seat - bubble.y));
                const extent = Math.max(0, halfWorld(surface) - PARTICLE_R * 2);
                bubble.x += (extent * (bubble.lane * 2 - 1) - bubble.x) * (1 - Math.exp(-2 * dtReal));
                bubble.x = Math.max(-extent, Math.min(extent, bubble.x));
              } else bubble.y -= 1.5 * dtReal;
              // The cap contracts as foam fades. Older sprites must contract
              // with it rather than remain above the liquid on their own.
              if (foamSurface >= 0) {
                bubble.y = Math.min(bubble.y, foamSurface + foamThickness * bubble.layer + PARTICLE_R * 0.7);
              }
            }
          }
        }

        // Level from the top of the packed body, so the falling stream doesn't count.
        nLive = ps.GetParticleCount() as number;
        volumeMl = 0;
        maxSpeed = 0;
        const heapM = heapOf();
        const pM = nLive > 0 ? rawPtr(ps.GetPositionBuffer() as unknown as object) : NaN;
        const vM = nLive > 0 ? rawPtr(ps.GetVelocityBuffer() as unknown as object) : NaN;
        if (nLive > 0 && bufOk(pM, nLive, heapM) && bufOk(vM, nLive, heapM)) {
          const pViewM = new Float32Array(heapM.buffer, pM, nLive * 2);
          const vView = new Float32Array(heapM.buffer, vM, nLive * 2);
          for (let i = 0; i < nLive; i++) {
              const py = pViewM[i * 2 + 1];
            if (py > WORLD_H + 0.05 || Math.abs(pViewM[i * 2]) > halfWorld(py)) continue;
            const sp = Math.hypot(vView[i * 2], vView[i * 2 + 1]);
            if (sp > maxSpeed) maxSpeed = sp;
          }
          if (bodySurf >= 0) {
            volumeMl = volumeFractionAtHeight(vessel, bodySurf / WORLD_H) * capacity;
          }
        }

        paintScene();
        drawVesselChrome(false);
        drawJug(tilt, false);
        splatAndDraw(nLive);
        drawJug(tilt, true);
        drawVesselChrome(true);
        // Foam obscures the line on the glass, making the true level harder
        // to judge. The external target label remains readable.
        drawFoam();
        drawOpaqueSection();
        drawTiltMeter(tilt);

        if (now - lastTick > 140) {
          lastTick = now;
          tickRef.current({
            volumeMl,
            settled: maxSpeed < 0.75 && tilt < 0.08,
            energy: maxSpeed,
            fps: Math.round(fpsEMA),
            foamOverflow: foamSurface >= 0 && foamSurface + foamThickness > WORLD_H,
            flowing: tilt > 0.12 || maxSpeed > 2
          });
        }
        raf = requestAnimationFrame(frame);
      };

      const splatAndDraw = (nLive: number): void => {
        if (!waterCtx || !waterImg || nLive <= 0) return;
        const heap = heapOf();
        const ptr = rawPtr(ps.GetPositionBuffer() as unknown as object);
        if (!bufOk(ptr, nLive, heap)) return;
        const view = new Float32Array(heap.buffer, ptr, nLive * 2);
        waterField.fill(0);
        const R2 = WATER_R * WATER_R;
        const R = WATER_R;
        const kernelScale = SPLAT_SAMPLES / R2;
        for (let i = 0; i < nLive; i++) {
          const [fx, fy] = toPx(view[i * 2], view[i * 2 + 1]);
          const x0 = Math.max(0, Math.floor((fx - R) / WATER_CELL));
          const x1 = Math.min(WATER_GW - 1, Math.ceil((fx + R) / WATER_CELL));
          const y0 = Math.max(0, Math.floor((fy - R) / WATER_CELL));
          const y1 = Math.min(WATER_GH - 1, Math.ceil((fy + R) / WATER_CELL));
          for (let cy = y0; cy <= y1; cy++) {
            const row = cy * WATER_GW;
            for (let cx = x0; cx <= x1; cx++) {
              const dx = (cx + 0.5) * WATER_CELL - fx;
              const dy = (cy + 0.5) * WATER_CELL - fy;
              const d2 = dx * dx + dy * dy;
              if (d2 < R2) {
                const sample = (d2 * kernelScale) | 0;
                waterField[row + cx] += SPLAT_KERNEL[sample];
              }
            }
          }
        }
        const px = waterImg.data;
        for (let i = 0; i < waterField.length; i++) {
          const a = Math.max(0, Math.min(1, (waterField[i] - WATER_T) / (1.15 - WATER_T)));
          px[i * 4] = 255;
          px[i * 4 + 1] = 255;
          px[i * 4 + 2] = 255;
          px[i * 4 + 3] = Math.round(a * 255);
        }
        waterCtx.putImageData(waterImg, 0, 0);
        waterCtx.globalCompositeOperation = "source-in";
        const grad = waterCtx.createLinearGradient(0, RIM_Y, 0, innerBottomY);
        grad.addColorStop(0, liquid.surfaceColor);
        grad.addColorStop(0.35, liquid.color);
        grad.addColorStop(1, liquid.deepColor);
        waterCtx.fillStyle = grad;
        waterCtx.fillRect(0, 0, W, H);
        waterCtx.globalCompositeOperation = "source-over";

        // Pool stays inside the glass. The jug (and the stream leaving its lip)
        // is a second clip, so liquid in the cup is visible while it tilts.
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        traceCavity();
        ctx.clip();
        ctx.drawImage(waterCanvas, 0, 0, W, H);
        ctx.restore();
        ctx.save();
        traceJug(tilt, true, true);
        ctx.clip();
        ctx.drawImage(waterCanvas, 0, 0, W, H);
        ctx.restore();
        // Draw the falling stream above the rim, excluding the pitcher's
        // exterior so this broad window cannot erase its glass wall inset.
        ctx.save();
        const mouthHalf = innerHalfAt(1) + 28;
        ctx.beginPath();
        ctx.rect(CX - mouthHalf, 0, mouthHalf * 2, RIM_Y);
        ctx.clip();
        ctx.beginPath();
        ctx.rect(0, 0, W, H);
        traceJug(tilt, false);
        ctx.clip("evenodd");
        ctx.drawImage(waterCanvas, 0, 0, W, H);
        ctx.restore();
      };

      const drawFoam = (): void => {
        if (!recipe || !foamSprite || foamSurface < 0) return;
        if (foamSurface >= 0 && foamThickness > 0.008) {
          const bottom = Math.max(0, foamSurface - 0.025);
          const top = foamSurface + foamThickness;
          const over = Math.max(0, top - WORLD_H);
          // Dense, connected foam underneath the individual bubble highlights.
          ctx.beginPath();
          for (let i = 0; i <= 20; i++) {
            const y = bottom + (top - bottom) * i / 20;
            const half = Math.max(0.02, halfWorld(y) - 0.025) + Math.max(0, y - WORLD_H) * 0.6;
            const [x, py] = toPx(-half, y);
            if (i === 0) ctx.moveTo(x, py); else ctx.lineTo(x, py);
          }
          const topHalf = Math.max(0.02, halfWorld(top) - 0.025) + over * 0.6;
          for (let i = 0; i <= 30; i++) {
            const x = -topHalf + 2 * topHalf * i / 30;
            const y = top + Math.sin(i * 1.7) * Math.min(0.025, foamThickness * 0.12);
            const [px, py] = toPx(x, y);
            ctx.lineTo(px, py);
          }
          for (let i = 20; i >= 0; i--) {
            const y = bottom + (top - bottom) * i / 20;
            const half = Math.max(0.02, halfWorld(y) - 0.025) + Math.max(0, y - WORLD_H) * 0.6;
            const [x, py] = toPx(half, y);
            ctx.lineTo(x, py);
          }
          ctx.closePath();
          ctx.fillStyle = recipe.color;
          ctx.globalAlpha = recipe.alpha * Math.min(1, foamThickness / 0.035);
          ctx.fill();
          if (over > 0) {
            // Foam rolls over the outside; it does not add liquid to scoring.
            for (const side of [-1, 1]) {
              const x = side * (outerHalfAt(1) / PX + 0.04);
              const [px, py] = toPx(x, WORLD_H);
              ctx.beginPath();
              ctx.ellipse(px, py + over * PX * 0.8, Math.min(10, over * PX * 0.4 + 2), over * PX + 4, -side * 0.12, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          ctx.globalAlpha = 1;
        }
        const pr = PARTICLE_R * PX * 2;
        const fadeOut = Math.min(5, recipe.life * 0.4);
        for (const bubble of bubbles) {
          if (bubble.y < 0 || bubble.y > foamSurface + foamThickness + PARTICLE_R) continue;
          const d = pr * (recipe.sizeMin + (recipe.sizeMax - recipe.sizeMin) * bubble.size);
          const fadeIn = Math.min(1, bubble.age / 0.25);
          const fade = Math.min(1, (recipe.life - bubble.age) / fadeOut);
          const [fx, fy] = toPx(bubble.x, bubble.y);
          ctx.globalAlpha = recipe.alpha * fadeIn * Math.max(0, fade);
          ctx.drawImage(foamSprite, fx - d / 2, fy - d / 2, d, d);
        }
        ctx.globalAlpha = 1;
      };

      raf = requestAnimationFrame(frame);
    };

    const paintScene = (): void => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const cssW = canvas.width / dpr;
      ctx.scale(cssW / W, cssW / W);
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, "#fffbeb");
      bg.addColorStop(0.55, "#fef3c7");
      bg.addColorStop(1, "#e7dcc8");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);
      ctx.translate(FOCUS_X, FOCUS_Y);
      ctx.scale(SCENE_ZOOM, SCENE_ZOOM);
      ctx.translate(-FOCUS_X, -FOCUS_Y);
      ctx.fillStyle = "rgba(120,90,40,0.18)";
      ctx.beginPath();
      ctx.ellipse(CX, BOT_Y + 34, 250, 26, 0, 0, Math.PI * 2);
      ctx.fill();
      const table = ctx.createLinearGradient(0, BOT_Y, 0, H);
      table.addColorStop(0, "#b45309");
      table.addColorStop(0.25, "#92400e");
      table.addColorStop(1, "#57300f");
      ctx.fillStyle = table;
      const coverX = (screenX: number): number => FOCUS_X + (screenX - FOCUS_X) / SCENE_ZOOM;
      const coverY = (screenY: number): number => FOCUS_Y + (screenY - FOCUS_Y) / SCENE_ZOOM;
      const tableLeft = coverX(-20);
      const tableTop = BOT_Y + 12;
      ctx.fillRect(tableLeft, tableTop, coverX(W + 20) - tableLeft, coverY(H + 30) - tableTop);
      ctx.fillStyle = "rgba(255,255,255,0.25)";
      ctx.fillRect(tableLeft, tableTop, coverX(W + 20) - tableLeft, 4);
    };

    const traceCavity = (): void => {
      ctx.beginPath();
      const S = 42;
      for (let i = 0; i <= S; i++) {
        const t = i / S;
        const y = innerBottomY - t * innerH;
        const x = CX - innerHalfAt(t);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      for (let i = S; i >= 0; i--) {
        const t = i / S;
        const y = innerBottomY - t * innerH;
        ctx.lineTo(CX + innerHalfAt(t), y);
      }
      ctx.closePath();
    };

    const drawOpaqueSection = (): void => {
      const coating = vessel.opaque;
      if (!coating) return;
      if (vessel.id === "opaque-bottom") {
        const side = CX - outerHalfAt(0.38);
        const y = innerBottomY - innerH * 0.36;
        ctx.beginPath();
        ctx.moveTo(side, y - 24);
        ctx.bezierCurveTo(side - 65, y - 40, side - 65, y + 40, side, y + 24);
        ctx.strokeStyle = "rgba(28,52,50,0.8)";
        ctx.lineWidth = 15;
        ctx.stroke();
        ctx.strokeStyle = coating.color;
        ctx.lineWidth = 10;
        ctx.stroke();
      }
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i <= 32; i++) {
        const t = coating.from + (coating.to - coating.from) * i / 32;
        const y = t === 0 ? BOT_Y : innerBottomY - t * innerH;
        const x = CX - outerHalfAt(t);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      for (let i = 32; i >= 0; i--) {
        const t = coating.from + (coating.to - coating.from) * i / 32;
        const y = t === 0 ? BOT_Y : innerBottomY - t * innerH;
        ctx.lineTo(CX + outerHalfAt(t), y);
      }
      ctx.closePath();
      ctx.fillStyle = coating.color;
      ctx.fill();
      ctx.strokeStyle = "rgba(30,25,20,0.45)";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.clip();
      const sheen = ctx.createLinearGradient(CX - BASE_HALF, 0, CX + BASE_HALF, 0);
      sheen.addColorStop(0, "rgba(0,0,0,0.18)");
      sheen.addColorStop(0.3, "rgba(255,255,255,0.14)");
      sheen.addColorStop(0.7, "rgba(255,255,255,0)");
      sheen.addColorStop(1, "rgba(0,0,0,0.2)");
      ctx.fillStyle = sheen;
      ctx.fillRect(CX - BASE_HALF * 2, RIM_Y - 10, BASE_HALF * 4, BOT_Y - RIM_Y + 20);
      ctx.restore();
      // Printed on the outside: the marker is visible even while the liquid
      // beneath the coating is hidden.
      const t = heightForVolumeFraction(vessel, Math.min(0.985, targetMl / capacity));
      if (t >= coating.from && t <= coating.to) drawTargetMark(true);
    };

    /** pass 2 draws the rim, target line, and inner edge over the liquid. */
    const drawVesselChrome = (overlay: boolean): void => {
      if (!overlay) {
        if (vessel.stem) {
          ctx.fillStyle = "rgba(255,255,255,0.42)";
          ctx.strokeStyle = "rgba(72,91,88,0.6)";
          ctx.lineWidth = 1.8;
          roundRect(ctx, CX - 4, innerBottomY - 2, 8, basePx + 1, 4);
          ctx.fill();
          ctx.stroke();
          ctx.beginPath();
          ctx.ellipse(CX, BOT_Y, Math.min(55, outerHalfAt(1) * 0.65), 5, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        ctx.beginPath();
        const S = 96;
        const shellBottom = vessel.stem ? innerBottomY + shellInset : BOT_Y;
        ctx.moveTo(CX - outerHalfAt(0), shellBottom);
        for (let i = 0; i <= S; i++) {
          const t = i / S;
          const y = innerBottomY - t * innerH;
          const x = CX - outerHalfAt(t);
          ctx.lineTo(x, y);
        }
        for (let i = S; i >= 0; i--) {
          const t = i / S;
          const y = innerBottomY - t * innerH;
          ctx.lineTo(CX + outerHalfAt(t), y);
        }
        ctx.lineTo(CX + outerHalfAt(0), shellBottom);
        ctx.closePath();
        const glass = ctx.createLinearGradient(CX - BASE_HALF * 1.4, 0, CX + BASE_HALF * 1.4, 0);
        glass.addColorStop(0, "rgba(209,224,220,0.35)");
        glass.addColorStop(0.2, "rgba(255,255,255,0.40)");
        glass.addColorStop(0.5, "rgba(255,255,255,0.12)");
        glass.addColorStop(0.8, "rgba(224,231,225,0.24)");
        glass.addColorStop(1, "rgba(157,177,173,0.40)");
        ctx.fillStyle = glass;
        ctx.fill();
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = "rgba(72,91,88,0.65)";
        ctx.stroke();
        if (basePx > 2 && !vessel.stem) {
          ctx.beginPath();
          ctx.moveTo(CX - outerHalfAt(0), BOT_Y);
          ctx.lineTo(CX - outerHalfAt(0), innerBottomY);
          ctx.lineTo(CX + outerHalfAt(0), innerBottomY);
          ctx.lineTo(CX + outerHalfAt(0), BOT_Y);
          ctx.closePath();
          ctx.fillStyle = "rgba(209,224,220,0.32)";
          ctx.fill();
        }
        return;
      }

      ctx.lineWidth = 2;
      ctx.strokeStyle = "rgba(255,255,255,0.65)";
      traceCavity();
      ctx.stroke();

      drawTargetMark();

      ctx.beginPath();
      ctx.ellipse(CX, RIM_Y, outerHalfAt(1), Math.min(7, outerHalfAt(1) * 0.09), 0, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255,255,255,0.35)";
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = "rgba(72,91,88,0.7)";
      ctx.stroke();

      // A reflection follows the actual profile, even on a shallow coupe or
      // a vase with a waist. A fixed ellipse used to escape the glass edges.
      ctx.save();
      traceCavity();
      ctx.clip();
      ctx.beginPath();
      for (let i = 0; i <= 64; i++) {
        const t = 0.12 + 0.75 * i / 64;
        const x = CX - innerHalfAt(t) * 0.74;
        const y = innerBottomY - t * innerH;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = "rgba(255,255,255,0.38)";
      ctx.lineWidth = 6;
      ctx.lineCap = "round";
      ctx.stroke();
      ctx.restore();
    };

    const drawTargetMark = (onCoating = false): void => {
      const targetT = heightForVolumeFraction(vessel, Math.min(0.985, targetMl / capacity));
      const targetY = innerBottomY - targetT * innerH;
      ctx.save();
      ctx.setLineDash([10, 7]);
      ctx.lineWidth = 3;
      ctx.strokeStyle = onCoating ? "#fff7dd" : "#b45309";
      ctx.beginPath();
      const halfT = innerHalfAt(Math.min(0.99, targetT)) + 14;
      ctx.moveTo(CX - halfT, targetY);
      ctx.lineTo(CX + halfT, targetY);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = "#92400e";
      ctx.font = `bold ${Math.round(16 / SCENE_ZOOM)}px system-ui, sans-serif`;
      ctx.textAlign = "left";
      ctx.fillText(`TARGET ${targetMl} ml`, CX + halfT + 8, targetY + 5);

    };

    const drawJug = (tiltAmt: number, outline: boolean): void => {
      traceJug(tiltAmt);
      if (!outline) {
        // Clear glass: a faint tint lets the background show through the
        // empty upper section instead of making it read as a white lid.
        ctx.fillStyle = "rgba(255,255,255,0.06)";
        ctx.fill();
        return;
      }
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = "rgba(72,91,88,0.8)";
      ctx.stroke();

      ctx.save();
      traceJug(tiltAmt);
      ctx.clip();
      ctx.lineCap = "round";
      for (const [localX, width, alpha] of [[-0.62, 5, 0.42], [0.67, 2, 0.2]]) {
        const start = jugPoint(tiltAmt, localX, -1.65);
        const end = jugPoint(tiltAmt, localX, 1.42);
        ctx.beginPath();
        ctx.moveTo(start[0], start[1]);
        ctx.lineTo(end[0], end[1]);
        ctx.lineWidth = width;
        ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
        ctx.stroke();
      }
      ctx.restore();

      const h1 = jugPoint(tiltAmt, -0.84, 0.44);
      const h2 = jugPoint(tiltAmt, -1.48, 0.65);
      const h3 = jugPoint(tiltAmt, -1.48, -0.65);
      const h4 = jugPoint(tiltAmt, -0.84, -0.44);
      ctx.beginPath();
      ctx.moveTo(h1[0], h1[1]);
      ctx.bezierCurveTo(h2[0], h2[1], h3[0], h3[1], h4[0], h4[1]);
      ctx.lineWidth = 8;
      ctx.lineJoin = "round";
      ctx.strokeStyle = "rgba(72,91,88,0.75)";
      ctx.stroke();
      ctx.lineWidth = 4;
      ctx.strokeStyle = "rgba(255,255,255,0.8)";
      ctx.stroke();

      const lip = jugPoint(tiltAmt, 1.02, 2.20);
      ctx.fillStyle = "rgba(72,91,88,0.75)";
      ctx.beginPath();
      ctx.arc(lip[0], lip[1], 2.5, 0, Math.PI * 2);
      ctx.fill();
    };

    const drawTiltMeter = (tiltAmt: number): void => {
      ctx.fillStyle = "rgba(68,47,20,0.75)";
      ctx.font = `${Math.round(13 / SCENE_ZOOM)}px system-ui, sans-serif`;
      ctx.textAlign = "left";
      ctx.fillText("PITCHER TILT", 688, 32);
      ctx.fillStyle = "rgba(68,47,20,0.25)";
      roundRect(ctx, 688, 40, 160, 8, 4);
      ctx.fill();
      ctx.fillStyle = "#b45309";
      roundRect(ctx, 688, 40, 160 * Math.min(1, tiltAmt), 8, 4);
      ctx.fill();
    };

    paintScene();
    drawVesselChrome(false);
    drawJug(0, false);
    drawJug(0, true);
    drawVesselChrome(true);
    drawOpaqueSection();
    drawTiltMeter(0);

    void boot();
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vesselId, liquidId, targetMl, resetKey]);

  return <canvas ref={canvasRef} className="block cursor-pointer touch-none select-none" />;
}
