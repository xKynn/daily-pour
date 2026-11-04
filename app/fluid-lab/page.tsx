"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { DEFAULT_LIQUID_ID, LIQUIDS, getLiquid, type LiquidId } from "@/lib/liquids";

// Fluid lab: same U-tube scene on two LiquidFun backends.
// Panel A: @box2d/particles (pure-TS LiquidFun port, already in this repo).
// Panel B: box2d-wasm liquidfun branch (C++ LiquidFun compiled to WASM).
// All sim work runs inside useEffect so Next.js SSR never touches it.

const W = 560;
const H = 560;
const PX_PER_UNIT = 60;

function makeProjector(): (x: number, y: number) => [number, number] {
  return (x: number, y: number): [number, number] => [
    (x + 3.5) * PX_PER_UNIT - 70,
    H - (y + 1) * PX_PER_UNIT + 40,
  ];
}

function setupCanvas(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  canvas.style.width = "100%";
  canvas.style.height = "auto";
  ctx.scale(dpr, dpr);
  return ctx;
}

function paintBackdrop(ctx: CanvasRenderingContext2D): void {
  ctx.clearRect(0, 0, W, H);
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#fffbeb");
  bg.addColorStop(1, "#e7dcc8");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
}

function paintVessel(ctx: CanvasRenderingContext2D, toPx: (x: number, y: number) => [number, number]): void {
  ctx.strokeStyle = "#57534e";
  ctx.lineWidth = 4;
  ctx.beginPath();
  const segs: Array<[number, number, number, number]> = [
    [-2, 0, 2, 0],
    [-2, 0, -2, 5],
    [2, 0, 2, 5],
  ];
  for (const [x1, y1, x2, y2] of segs) {
    const [ax, ay] = toPx(x1, y1);
    const [bx, by] = toPx(x2, y2);
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
  }
  ctx.stroke();
}

// ---- Metaball water renderer (Panel B) ----
// Splat particles into a full-res density field (one texel per canvas pixel),
// threshold it, then colorize. Settled particles fuse into one continuous
// body with a crisp edge; lone droplets stay round blobs. Same trick
// LiquidFun's own testbed uses, minus the chunky low-res upscale.
const WATER_R = 8;
const WATER_T = 0.5;
/** Panel B liquid grain. Tight spacing below fills the jug with ~600 of these. */
const LIQUID_R_B = 0.032;

// Panel B pitcher: rigid jug pivoting about its center. Positive tilt rotates
// the mouth (top-left corner) down over the vessel; the stream detaches from
// the lip with a mostly-downward velocity so it drops into the glass.
// Jug parked right of center so the tipping mouth swings down over the
// vessel instead of flinging past it.
const PIV_B = { x: 0.9, y: 7.0 };
const LIP_LOCAL_B = { x: -0.7, y: 1.0 }; // mouth corner (visual marker)

function paintPitcherB(ctx: CanvasRenderingContext2D, toPx: (x: number, y: number) => [number, number], tilt: number): void {
  const phi = tilt * 1.92;
  const c = Math.cos(phi);
  const s = Math.sin(phi);
  const P = (lx: number, ly: number): [number, number] =>
    toPx(PIV_B.x + lx * c - ly * s, PIV_B.y + lx * s + ly * c);

  // Glass body.
  const corners: Array<[number, number]> = [
    [-0.7, -1],
    [0.7, -1],
    [0.7, 1],
    [-0.7, 1],
  ].map(([x, y]) => P(x, y));
  ctx.beginPath();
  corners.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
  ctx.fillStyle = "rgba(255,255,255,0.55)";
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#78350f";
  ctx.stroke();

  // Liquid intentionally NOT painted: the jug's contents are the real
  // particles living inside it. The glass + handle + mouth marker are drawn.

  // Handle on the +x side.
  const h1 = P(0.7, 0.4);
  const h2 = P(1.15, 0.4);
  const h3 = P(1.15, -0.4);
  const h4 = P(0.7, -0.4);
  ctx.beginPath();
  ctx.moveTo(h1[0], h1[1]);
  ctx.lineTo(h2[0], h2[1]);
  ctx.lineTo(h3[0], h3[1]);
  ctx.lineTo(h4[0], h4[1]);
  ctx.lineWidth = 8;
  ctx.strokeStyle = "#78350f";
  ctx.stroke();

  // Mouth marker at the lip.
  const [lx, ly] = P(LIP_LOCAL_B.x, LIP_LOCAL_B.y);
  ctx.fillStyle = "#431407";
  ctx.beginPath();
  ctx.arc(lx, ly, 5, 0, Math.PI * 2);
  ctx.fill();
}

interface Hud {
  count: number;
  spawned: number;
  fps: number;
  extra: string;
  status: string;
}

const IDLE_HUD: Hud = { count: 0, spawned: 0, fps: 60, extra: "—", status: "loading" };

export default function FluidLab(): React.JSX.Element {
  const canvasARef = useRef<HTMLCanvasElement | null>(null);
  const canvasBRef = useRef<HTMLCanvasElement | null>(null);
  const pouringARef = useRef(false);
  const pouringBRef = useRef(false);
  const refillARef = useRef(false);
  const refillBRef = useRef(false);
  const runARef = useRef(true);
  const runBRef = useRef(true);
  const [hudA, setHudA] = useState<Hud>(IDLE_HUD);
  const [hudB, setHudB] = useState<Hud>(IDLE_HUD);
  const [runningA, setRunningA] = useState(true);
  const [runningB, setRunningB] = useState(true);
  const [liquidId, setLiquidId] = useState(DEFAULT_LIQUID_ID);
  const liquidRef = useRef<LiquidId>(DEFAULT_LIQUID_ID);

  // ---- Panel A: @box2d/particles (TS) ----
  useEffect(() => {
    let disposed = false;
    let raf = 0;

    const boot = async (): Promise<void> => {
      try {
        const core = await import("@box2d/core");
        const particles = await import("@box2d/particles/dist/particles/src/index");
        if (disposed || !canvasARef.current) return;
        const ctx = setupCanvas(canvasARef.current);
        if (!ctx) return;
        const toPx = makeProjector();

        const world = core.b2World.Create(new core.b2Vec2(0, -10));
        const walls = world.CreateBody({ type: core.b2BodyType.b2_staticBody });
        const edge = (x1: number, y1: number, x2: number, y2: number): void => {
          const e = new core.b2EdgeShape();
          e.SetTwoSided(new core.b2Vec2(x1, y1), new core.b2Vec2(x2, y2));
          walls.CreateFixture({ shape: e, density: 0 });
        };
        edge(-2, 0, 2, 0);
        edge(-2, 0, -2, 5);
        edge(2, 0, 2, 5);

        const psDef = new particles.b2ParticleSystemDef();
        psDef.radius = 0.07;
        psDef.dampingStrength = 0.25;
        psDef.viscousStrength = 0.25;
        psDef.staticPressureIterations = 6;
        const ps = world.CreateParticleSystem(psDef);

        // Same rig as Panel B: the jug is a real kinematic body, pre-filled.
        // Its transform is driven from `tilt` every frame; nothing spawns.
        const jug = world.CreateBody({ type: core.b2BodyType.b2_kinematicBody });
        jug.SetTransformVec({ x: PIV_B.x, y: PIV_B.y }, 0);
        const addJugWall = (hx: number, hy: number, cx: number, cy: number): void => {
          const sh = new core.b2PolygonShape();
          sh.SetAsBox(hx, hy, { x: cx, y: cy }, 0);
          jug.CreateFixture({ shape: sh, density: 0 });
        };
        addJugWall(0.85, 0.1, 0, -1.05); // floor
        addJugWall(0.1, 1.05, -0.75, 0); // left wall
        addJugWall(0.1, 1.05, 0.75, 0); // right wall

        const pd = new particles.b2ParticleDef();
        pd.flags = particles.b2ParticleFlag.b2_waterParticle;
        pd.velocity.Set(0, 0);
        const fillJug = (): void => {
          for (let gx = -0.55; gx <= 0.56; gx += 0.12) {
            for (let gy = -0.85; gy <= 0.56; gy += 0.12) {
              pd.position.Set(PIV_B.x + gx, PIV_B.y + gy);
              ps.CreateParticle(pd);
            }
          }
        };

        const dt = 1 / 60;
        let acc = 0;
        let last = performance.now();
        let fpsEMA = 60;
        let lastHud = 0;
        let stepMsEMA = 0;
        let tilt = 0;
        // Jug starts full and pre-settled so the first pour is ready immediately.
        fillJug();
        for (let i = 0; i < 45; i++) {
          world.Step(dt, {
            velocityIterations: 8,
            positionIterations: 3,
            particleIterations: world.CalculateReasonableParticleIterations(dt),
          });
        }
        const n0 = ps.GetParticleCount();

        setHudA((h) => ({ ...h, status: "ready" }));
        const frame = (now: number): void => {
          if (disposed) return;
          const dtReal = Math.min(0.05, (now - last) / 1000);
          last = now;
          if (dtReal > 0) fpsEMA += (1 / dtReal - fpsEMA) * 0.05;

          if (runARef.current) {
            acc += dtReal;
            // Same tip dynamics as Panel B for a fair comparison.
            const rate = pouringARef.current ? 2.2 : 0.8;
            tilt += ((pouringARef.current ? 1 : 0) - tilt) * Math.min(1, dtReal * rate);
            jug.SetTransformVec({ x: PIV_B.x, y: PIV_B.y }, tilt * 1.92);
            if (refillARef.current) {
              refillARef.current = false;
              tilt = 0;
              jug.SetTransformVec({ x: PIV_B.x, y: PIV_B.y }, 0);
              for (let i = ps.GetParticleCount() - 1; i >= 0; i--) ps.DestroyParticle(i);
              fillJug();
              for (let i = 0; i < 45; i++) {
                world.Step(dt, {
                  velocityIterations: 8,
                  positionIterations: 3,
                  particleIterations: world.CalculateReasonableParticleIterations(dt),
                });
              }
              acc = 0;
            }
            // Backstop: destroy escapees back-to-front.
            for (let i = ps.GetParticleCount() - 1; i >= 0; i--) {
              const p = ps.GetPositionBuffer()[i];
              if (p.x < -8 || p.x > 8 || p.y < -3 || p.y > 12) ps.DestroyParticle(i);
            }
            let guard = 0;
            while (acc >= dt && guard < 4) {
              const t0 = performance.now();
              world.Step(dt, {
                velocityIterations: 8,
                positionIterations: 3,
                particleIterations: world.CalculateReasonableParticleIterations(dt),
              });
              stepMsEMA += (performance.now() - t0 - stepMsEMA) * 0.1;
              acc -= dt;
              guard++;
            }
            if (guard >= 4) acc = 0;
          }

          paintBackdrop(ctx);
          paintVessel(ctx, toPx);
          paintPitcherB(ctx, toPx, tilt);

          const pos = ps.GetPositionBuffer();
          const n = ps.GetParticleCount();
          ctx.fillStyle = "#0284c7";
          for (let i = 0; i < n; i++) {
            const [px, py] = toPx(pos[i].x, pos[i].y);
            ctx.beginPath();
            ctx.arc(px, py, 3, 0, Math.PI * 2);
            ctx.fill();
          }

          if (now - lastHud > 250) {
            lastHud = now;
            const vel = ps.GetVelocityBuffer();
            let max = 0;
            let inGlass = 0;
            for (let i = 0; i < n; i++) {
              max = Math.max(max, Math.hypot(vel[i].x, vel[i].y));
              if (pos[i].y < 5.0) inGlass++;
            }
            setHudA({
              count: n,
              spawned: inGlass,
              fps: Math.round(fpsEMA),
              extra: `tilt ${Math.round(tilt * 100)}% · lost ${Math.max(0, n0 - n)} · ${stepMsEMA.toFixed(2)} ms/step`,
              status: max < 0.6 && tilt < 0.05 ? "settled — measure!" : "moving…",
            });
          }
          raf = requestAnimationFrame(frame);
        };
        raf = requestAnimationFrame(frame);
      } catch (e) {
        setHudA((h) => ({ ...h, status: `failed: ${e instanceof Error ? e.message : String(e)}` }));
      }
    };

    void boot();
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      pouringARef.current = false;
    };
  }, []);

  // ---- Panel B: box2d-wasm (LiquidFun C++ via WASM) ----
  useEffect(() => {
    let disposed = false;
    let raf = 0;

    const boot = async (): Promise<void> => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const mod = (await import("box2d-wasm")) as any;
        const factory = mod.default ?? mod;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const box2D = (await factory({ locateFile: (f: string) => `/box2d/${f}` })) as any;
        if (disposed || !canvasBRef.current) return;
        const ctx = setupCanvas(canvasBRef.current);
        if (!ctx) return;
        const toPx = makeProjector();

        const gravity = new box2D.b2Vec2(0, -10);
        const world = new box2D.b2World(gravity);
        const groundBody = world.CreateBody(new box2D.b2BodyDef());
        const mkEdge = (x1: number, y1: number, x2: number, y2: number): void => {
          const e = new box2D.b2EdgeShape();
          e.SetTwoSided(new box2D.b2Vec2(x1, y1), new box2D.b2Vec2(x2, y2));
          groundBody.CreateFixture(e, 0.0);
        };
        mkEdge(-2, 0, 2, 0);
        mkEdge(-2, 0, -2, 5);
        mkEdge(2, 0, 2, 5);

        const psd = new box2D.b2ParticleSystemDef();
        // Fine grain: many small particles fuse into a smoother body than the
        // coarser Panel A fill.
        psd.radius = LIQUID_R_B;
        psd.dampingStrength = 0.25;
        psd.viscousStrength = 0.25;
        psd.staticPressureIterations = 6;
        const ps = world.CreateParticleSystem(psd);

        // The jug is a REAL kinematic body — floor + two walls, open mouth.
        // Its transform is driven from `tilt` every frame, so the pre-filled
        // particles are genuinely carried and spilled over the lip. Foam is
        // the only thing spawned mid-pour, and only at impacts in the glass.
        const pivotVec = new box2D.b2Vec2(PIV_B.x, PIV_B.y);
        const jugDef = new box2D.b2BodyDef();
        jugDef.type = box2D.b2_kinematicBody;
        const jug = world.CreateBody(jugDef);
        jug.SetTransform(pivotVec, 0);
        const addJugWall = (hx: number, hy: number, cx: number, cy: number): void => {
          const sh = new box2D.b2PolygonShape();
          sh.SetAsBox(hx, hy, new box2D.b2Vec2(cx, cy), 0);
          jug.CreateFixture(sh, 0.0);
        };
        addJugWall(0.85, 0.1, 0, -1.05); // floor
        addJugWall(0.1, 1.05, -0.75, 0); // left wall
        addJugWall(0.1, 1.05, 0.75, 0); // right wall

        const pd = new box2D.b2ParticleDef();
        pd.flags = box2D.b2_waterParticle;
        // NOTE: in the embind bindings, pd.position / pd.velocity getters return
        // temporaries, so pd.position.Set() would be lost — use set_* instead.
        const tmpFill = new box2D.b2Vec2(0, 0);
        const tmpVel = new box2D.b2Vec2(0, 0);
        pd.set_velocity(tmpVel);
        const fillJug = (): void => {
          tmpVel.Set(0, 0);
          pd.set_velocity(tmpVel);
          for (let gx = -0.55; gx <= 0.56; gx += 0.052) {
            for (let gy = -0.85; gy <= 0.56; gy += 0.052) {
              tmpFill.Set(PIV_B.x + gx, PIV_B.y + gy);
              pd.set_position(tmpFill);
              ps.CreateParticle(pd);
            }
          }
        };

        // box2d-wasm's embind glue is minified: the raw pointer lives on a
        // mangled field (EB in this build), not `.ptr`. Probe a few names.
        const rawPtr = (obj: object): number => {
          const o = obj as Record<string, unknown>;
          for (const k of ["ptr", "EB", "__ptr", "$ptr", "Kx", "ptr_"]) {
            const v = o[k];
            if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
          }
          return NaN;
        };
        const heapOf = (): Float32Array => box2D.HEAPF32 as Float32Array;
        // Metaball scratch layers (allocated once): full-res density field,
        // its ImageData, and a compositing canvas for the colorize pass.
        const waterField = new Float32Array(W * H);
        const waterCanvas = document.createElement("canvas");
        waterCanvas.width = W;
        waterCanvas.height = H;
        const waterCtx = waterCanvas.getContext("2d") as CanvasRenderingContext2D;
        const waterImg = waterCtx.createImageData(W, H);
        const dt = 1 / 60;
        let acc = 0;
        let last = performance.now();
        let fpsEMA = 60;
        let lastHud = 0;
        let stepMsEMA = 0;
        let tilt = 0;
        // Jug starts full and pre-settled so the first pour is ready immediately.
        fillJug();
        for (let i = 0; i < 45; i++) {
          world.Step(dt, 8, 3, world.CalculateReasonableParticleIterations(dt));
        }
        const n0 = ps.GetParticleCount() as number;

        // Foam bookkeeping: foamAge[i] is the age in seconds of particle i as
        // foam, or -1 for plain liquid. Indices track the WASM buffer, so
        // every DestroyParticle(i) must swap the last flag into slot i
        // (compaction) — see the kill loops below. Refill resets all.
        let foamAge: number[] = new Array<number>(n0).fill(-1);
        // True escapees (flung out of bounds) — tracked separately so foam
        // births/deaths never pollute the conservation readout.
        let lostN = 0;

        // Per-preset foam sprite (soft radial bubble), rebuilt on preset change.
        let foamSprite: HTMLCanvasElement | null = null;
        let foamSpriteFor = "";
        const getFoamSprite = (color: string, colorHi: string): HTMLCanvasElement => {
          const active = getLiquid(liquidRef.current);
          if (!foamSprite || foamSpriteFor !== active.id) {
            const s = document.createElement("canvas");
            s.width = 64;
            s.height = 64;
            const c = s.getContext("2d") as CanvasRenderingContext2D;
            const g = c.createRadialGradient(32, 32, 2, 32, 32, 30);
            g.addColorStop(0, colorHi);
            g.addColorStop(0.55, color);
            g.addColorStop(1, "rgba(255,255,255,0)");
            c.fillStyle = g;
            c.fillRect(0, 0, 64, 64);
            foamSprite = s;
            foamSpriteFor = active.id;
          }
          return foamSprite;
        };

        setHudB((h) => ({ ...h, status: "ready" }));
        const frame = (now: number): void => {
          if (disposed) return;
          const dtReal = Math.min(0.05, (now - last) / 1000);
          last = now;
          if (dtReal > 0) fpsEMA += (1 / dtReal - fpsEMA) * 0.05;

          // Active liquid preset drives body color + foam recipe this frame,
          // so the picker below takes effect instantly, mid-pour included.
          const activeLiquid = getLiquid(liquidRef.current);

          if (runBRef.current) {
            acc += dtReal;
            // Jug tips over while held, settles back on release. Kept slow on
            // purpose: teleporting a kinematic body too fast injects energy
            // and flings particles through walls / off-screen.
            // The physics body follows the exact same angle the jug is drawn
            // with, so walls carry the liquid and spill it over the lip.
            const rate = pouringBRef.current ? 2.2 : 0.8;
            tilt += ((pouringBRef.current ? 1 : 0) - tilt) * Math.min(1, dtReal * rate);
            jug.SetTransform(pivotVec, tilt * 1.92);
            if (refillBRef.current) {
              refillBRef.current = false;
              tilt = 0;
              jug.SetTransform(pivotVec, 0);
              // NOTE: no no-arg DestroyParticles() in these bindings — clear
              // back-to-front like the escapee backstop below.
              for (let i = (ps.GetParticleCount() as number) - 1; i >= 0; i--) ps.DestroyParticle(i);
              fillJug();
              foamAge = new Array<number>(ps.GetParticleCount() as number).fill(-1);
              lostN = 0;
              for (let i = 0; i < 45; i++) {
                world.Step(dt, 8, 3, world.CalculateReasonableParticleIterations(dt));
              }
              acc = 0;
            }
            // Backstop: destroy escapees so a wild swing can't accumulate
            // particles off-screen forever. Destroy back-to-front since each
            // destroy compacts the buffer.
            const nk = ps.GetParticleCount() as number;
            if (nk > 0) {
              const kp = rawPtr(ps.GetPositionBuffer() as unknown as object);
              if (Number.isFinite(kp) && kp > 0) {
                const kv = new Float32Array(heapOf().buffer, kp, nk * 2);
                for (let i = nk - 1; i >= 0; i--) {
                  const x = kv[i * 2];
                  const y = kv[i * 2 + 1];
                  if (x < -8 || x > 8 || y < -3 || y > 12) {
                    ps.DestroyParticle(i);
                    lostN++;
                    // Compaction swap: last particle moves into slot i.
                    foamAge[i] = foamAge[foamAge.length - 1];
                    foamAge.pop();
                  }
                }
              }
            }
            let guard = 0;
            while (acc >= dt && guard < 4) {
              const t0 = performance.now();
              world.Step(dt, 8, 3, world.CalculateReasonableParticleIterations(dt));
              stepMsEMA += (performance.now() - t0 - stepMsEMA) * 0.1;
              acc -= dt;
              guard++;
            }
            if (guard >= 4) acc = 0;

            // ---- Foam: extra light particles born at impacts ----
            // These are NOT converted liquid. Each step their velocity is
            // rewritten to cancel gravity plus a small rise, so they climb
            // out of the body and then hover on the surface. Age-out is slow;
            // once the pour stops, no new bubbles are born and the head fades.
            const recipe = activeLiquid.foam;
            // Glass walls sit at x=±2. Particles pressed against them have
            // stopped falling, but that contact is not a liquid impact.
            const WALL_X = 1.72;
            let nNow = ps.GetParticleCount() as number;
            if (foamAge.length > nNow) foamAge.length = nNow;
            while (foamAge.length < nNow) foamAge.push(-1);
            if (recipe && nNow > 0) {
              const heap = heapOf();
              const pPtr0 = rawPtr(ps.GetPositionBuffer() as unknown as object);
              const vPtr0 = rawPtr(ps.GetVelocityBuffer() as unknown as object);
              const ok0 =
                Number.isFinite(pPtr0) &&
                pPtr0 > 0 &&
                Number.isFinite(vPtr0) &&
                vPtr0 > 0 &&
                pPtr0 + nNow * 8 <= heap.buffer.byteLength &&
                vPtr0 + nNow * 8 <= heap.buffer.byteLength;
              const births: number[] = [];
              if (ok0) {
                const pView = new Float32Array(heap.buffer, pPtr0, nNow * 2);
                const vView = new Float32Array(heap.buffer, vPtr0, nNow * 2);
                let foamN = 0;
                for (let i = 0; i < nNow; i++) if (foamAge[i] >= 0) foamN++;
                const room = Math.min(12, recipe.cap - foamN);
                // Foam only at an impact with liquid that has already stopped
                // free-falling, and only away from the glass walls. A stream
                // in the air never qualifies, and neither does a splash that
                // has merely struck the wall.
                const NOT_FREEFALL = 2;
                const HIT_R2 = 0.16 * 0.16;
                const slowX: number[] = [];
                const slowY: number[] = [];
                for (let i = 0; i < nNow; i++) {
                  if (foamAge[i] >= 0) continue;
                  const x = pView[i * 2];
                  const y = pView[i * 2 + 1];
                  if (y > 4.6 || y < -0.2 || Math.abs(x) > WALL_X) continue;
                  const sp = Math.hypot(vView[i * 2], vView[i * 2 + 1]);
                  if (sp < NOT_FREEFALL) {
                    slowX.push(x);
                    slowY.push(y);
                  }
                }
                if (slowX.length > 0) {
                  for (let i = 0; i < nNow && births.length < room * 2; i++) {
                    if (foamAge[i] >= 0) continue;
                    const x = pView[i * 2];
                    const y = pView[i * 2 + 1];
                    if (y > 4.6 || Math.abs(x) > WALL_X) continue;
                    const sp = Math.hypot(vView[i * 2], vView[i * 2 + 1]);
                    if (sp <= recipe.speed || Math.random() >= recipe.rate) continue;
                    for (let s = 0; s < slowX.length; s++) {
                      const dx = x - slowX[s];
                      const dy = y - slowY[s];
                      if (dx * dx + dy * dy < HIT_R2) {
                        births.push(x, y);
                        break;
                      }
                    }
                  }
                }
              }
              // Pop expired foam back-to-front (buffer compaction).
              for (let i = nNow - 1; i >= 0; i--) {
                if (foamAge[i] < 0) continue;
                foamAge[i] += dtReal;
                if (foamAge[i] > recipe.life) {
                  ps.DestroyParticle(i);
                  foamAge[i] = foamAge[foamAge.length - 1];
                  foamAge.pop();
                }
              }
              for (let b = 0; b < births.length; b += 2) {
                tmpFill.Set(births[b], births[b + 1]);
                tmpVel.Set((Math.random() - 0.5) * 0.12, recipe.rise);
                pd.set_position(tmpFill);
                pd.set_velocity(tmpVel);
                ps.CreateParticle(pd);
                foamAge.push(0);
              }
              // Buoyancy. Gravity is -10, so writing vy = rise + 10*dt leaves
              // a net upward drift of `rise` after the next Step. On the
              // surface that extra is dropped and they just cancel their weight.
              nNow = ps.GetParticleCount() as number;
              const heap2 = heapOf();
              const pPtr = rawPtr(ps.GetPositionBuffer() as unknown as object);
              const vPtr = rawPtr(ps.GetVelocityBuffer() as unknown as object);
              const ok =
                Number.isFinite(pPtr) &&
                pPtr > 0 &&
                Number.isFinite(vPtr) &&
                vPtr > 0 &&
                pPtr + nNow * 8 <= heap2.buffer.byteLength &&
                vPtr + nNow * 8 <= heap2.buffer.byteLength;
              if (ok) {
                const pView = new Float32Array(heap2.buffer, pPtr, nNow * 2);
                const vView = new Float32Array(heap2.buffer, vPtr, nNow * 2);
                // Local liquid surface: settled particles only, so a falling
                // drop can't hoist the head. Each bubble rises while it is
                // inside that liquid and stops as soon as it clears it, so
                // contact — not a fixed height band — is what holds the head.
                const NOT_FREEFALL = 2;
                const NEIGH = 0.5;
                const slowX: number[] = [];
                const slowY: number[] = [];
                for (let i = 0; i < nNow; i++) {
                  if (foamAge[i] >= 0) continue;
                  const x = pView[i * 2];
                  const y = pView[i * 2 + 1];
                  if (Math.abs(x) > WALL_X || y < -0.2 || y > 5) continue;
                  if (Math.hypot(vView[i * 2], vView[i * 2 + 1]) < NOT_FREEFALL) {
                    slowX.push(x);
                    slowY.push(y);
                  }
                }
                const gCancel = 10 * dt;
                const seatGap = LIQUID_R_B * 1.5;
                for (let i = 0; i < nNow; i++) {
                  if (foamAge[i] < 0) continue;
                  const x = pView[i * 2];
                  const y = pView[i * 2 + 1];
                  let local = -1e9;
                  for (let s = 0; s < slowX.length; s++) {
                    if (Math.abs(x - slowX[s]) > NEIGH) continue;
                    if (slowY[s] > local) local = slowY[s];
                  }
                  if (local > -1e8 && y < local + seatGap) {
                    vView[i * 2 + 1] = recipe.rise + gCancel;
                  } else if (vView[i * 2 + 1] > 0) {
                    vView[i * 2 + 1] = 0;
                  }
                  vView[i * 2] *= 0.9;
                }
              }
            }
          }

          paintBackdrop(ctx);
          paintVessel(ctx, toPx);
          paintPitcherB(ctx, toPx, tilt);

          const n = ps.GetParticleCount() as number;
          if (n > 0) {
            const ptr = rawPtr(ps.GetPositionBuffer() as unknown as object);
            const heap = heapOf();
            const sane = Number.isFinite(ptr) && ptr > 0 && ptr + n * 8 <= heap.buffer.byteLength;
            if (sane) {
              const view = new Float32Array(heap.buffer, ptr, n * 2);
              // Splat particles into the full-res density field (smooth
              // quadratic falloff), then threshold into alpha (soft edge).
              // No upscale step, so the surface edge stays crisp.
              waterField.fill(0);
              const R2 = WATER_R * WATER_R;
              const R = Math.ceil(WATER_R);
              for (let i = 0; i < n; i++) {
                // Foam is drawn as its own sprites so it sits on the body
                // instead of swelling the liquid surface.
                if (i < foamAge.length && foamAge[i] >= 0) continue;
                const [fx, fy] = toPx(view[i * 2], view[i * 2 + 1]);
                const x0 = Math.max(0, Math.floor(fx - R));
                const x1 = Math.min(W - 1, Math.ceil(fx + R));
                const y0 = Math.max(0, Math.floor(fy - R));
                const y1 = Math.min(H - 1, Math.ceil(fy + R));
                for (let cy = y0; cy <= y1; cy++) {
                  const row = cy * W;
                  for (let cx = x0; cx <= x1; cx++) {
                    const dx = cx + 0.5 - fx;
                    const dy = cy + 0.5 - fy;
                    const d2 = dx * dx + dy * dy;
                    if (d2 < R2) {
                      const w = 1 - Math.sqrt(d2) / WATER_R;
                      waterField[row + cx] += w * w;
                    }
                  }
                }
              }
              const px = waterImg.data;
              for (let i = 0; i < waterField.length; i++) {
                const a = Math.max(0, Math.min(1, (waterField[i] - WATER_T) / (1.1 - WATER_T)));
                px[i * 4] = 255;
                px[i * 4 + 1] = 255;
                px[i * 4 + 2] = 255;
                px[i * 4 + 3] = Math.round(a * 255);
              }
              waterCtx.putImageData(waterImg, 0, 0);
              // Colorize from the active liquid preset: light at the surface.
              waterCtx.globalCompositeOperation = "source-in";
              const grad = waterCtx.createLinearGradient(0, 0, 0, H);
              grad.addColorStop(0, activeLiquid.surfaceColor);
              grad.addColorStop(0.35, activeLiquid.color);
              grad.addColorStop(1, activeLiquid.deepColor);
              waterCtx.fillStyle = grad;
              waterCtx.fillRect(0, 0, W, H);
              waterCtx.globalCompositeOperation = "source-over";
              ctx.drawImage(waterCanvas, 0, 0, W, H);
            }
          }

          // Foam sprites on top of the metaball body. Each bubble is sized by
          // a stable per-index hash so the head has varied grain per preset.
          const recipeR = activeLiquid.foam;
          if (recipeR) {
            const sprite = getFoamSprite(recipeR.color, recipeR.colorHi);
            const pr = LIQUID_R_B * PX_PER_UNIT * 2;
            const heap2 = heapOf();
            const fn = ps.GetParticleCount() as number;
            const fpPtr = rawPtr(ps.GetPositionBuffer() as unknown as object);
            if (fn > 0 && Number.isFinite(fpPtr) && fpPtr > 0 && fpPtr + fn * 8 <= heap2.buffer.byteLength) {
              const fpView = new Float32Array(heap2.buffer, fpPtr, fn * 2);
              const fadeOut = Math.min(5, recipeR.life * 0.4);
              for (let i = 0; i < fn; i++) {
                const age = i < foamAge.length ? foamAge[i] : -1;
                if (age < 0) continue;
                const h = Math.sin(i * 127.1) * 43758.5453;
                const hh = h - Math.floor(h);
                const d = pr * (recipeR.sizeMin + (recipeR.sizeMax - recipeR.sizeMin) * hh);
                const fadeIn = Math.min(1, age / 0.25);
                const fade = age > recipeR.life - fadeOut ? Math.max(0, (recipeR.life - age) / fadeOut) : 1;
                const [fx, fy] = toPx(fpView[i * 2], fpView[i * 2 + 1]);
                ctx.globalAlpha = recipeR.alpha * fadeIn * fade;
                ctx.drawImage(sprite, fx - d / 2, fy - d / 2, d, d);
              }
              ctx.globalAlpha = 1;
            }
          }

          if (now - lastHud > 250) {
            lastHud = now;
            let inGlass = 0;
            let max = 0;
            if (n > 0) {
              const heap = heapOf();
              const pPtr = rawPtr(ps.GetPositionBuffer() as unknown as object);
              if (Number.isFinite(pPtr) && pPtr > 0 && pPtr + n * 8 <= heap.buffer.byteLength) {
                const pView = new Float32Array(heap.buffer, pPtr, n * 2);
                for (let i = 0; i < n; i++) {
                  if (pView[i * 2 + 1] < 5.0) inGlass++;
                }
              }
              const vPtr = rawPtr(ps.GetVelocityBuffer() as unknown as object);
              if (Number.isFinite(vPtr) && vPtr > 0 && vPtr + n * 8 <= heap.buffer.byteLength) {
                const vView = new Float32Array(heap.buffer, vPtr, n * 2);
                for (let i = 0; i < n; i++) {
                  max = Math.max(max, Math.hypot(vView[i * 2], vView[i * 2 + 1]));
                }
              }
            }
            let foamCount = 0;
            for (let i = 0; i < n && i < foamAge.length; i++) if (foamAge[i] >= 0) foamCount++;
            setHudB({
              count: n,
              spawned: inGlass,
              fps: Math.round(fpsEMA),
              extra: `tilt ${Math.round(tilt * 100)}% · lost ${lostN} · foam ${foamCount} · ${stepMsEMA.toFixed(2)} ms/step`,
              status: max < 0.6 && tilt < 0.05 ? "settled — measure!" : "moving…",
            });
          }
          raf = requestAnimationFrame(frame);
        };
        raf = requestAnimationFrame(frame);
      } catch (e) {
        setHudB((h) => ({ ...h, status: `failed: ${e instanceof Error ? e.message : String(e)}` }));
      }
    };

    void boot();
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      pouringBRef.current = false;
    };
  }, []);

  const panel = (
    kind: "A" | "B",
    canvasRef: { current: HTMLCanvasElement | null },
    pouringRef: React.MutableRefObject<boolean>,
    runRef: React.MutableRefObject<boolean>,
    running: boolean,
    setRunning: (v: (r: boolean) => boolean) => void,
    accent: string,
    onRefill?: () => void
  ): React.JSX.Element => (
    <div className="overflow-hidden rounded-2xl bg-white shadow-xl ring-1 ring-stone-200">
      <canvas ref={canvasRef} className="block w-full cursor-pointer touch-none select-none" />
      <div className="flex flex-wrap items-center gap-3 border-t border-stone-200 bg-amber-50/60 px-4 py-3">
        <button
          type="button"
          onPointerDown={() => {
            pouringRef.current = true;
          }}
          onPointerUp={() => {
            pouringRef.current = false;
          }}
          onPointerLeave={() => {
            pouringRef.current = false;
          }}
          onContextMenu={(e) => e.preventDefault()}
          className={`select-none rounded-xl px-6 py-3 text-sm font-bold text-white shadow transition active:scale-95 ${accent}`}
        >
          HOLD TO POUR
        </button>
        <button
          type="button"
          onClick={() => {
            setRunning((r) => {
              runRef.current = !r;
              return !r;
            });
          }}
          className="rounded-xl bg-white px-5 py-3 text-sm font-bold text-stone-700 shadow ring-1 ring-stone-300 transition hover:bg-stone-100 active:scale-95"
        >
          {running ? "Pause" : "Resume"}
        </button>
        {onRefill ? (
          <button
            type="button"
            onClick={onRefill}
            className="rounded-xl bg-white px-5 py-3 text-sm font-bold text-stone-700 shadow ring-1 ring-stone-300 transition hover:bg-stone-100 active:scale-95"
          >
            Refill jug
          </button>
        ) : null}
        <p className="ml-auto hidden text-xs text-stone-500 sm:block">
          Panel {kind} · {onRefill ? "pre-filled jug, spills for real" : "~150 particles/sec · U-tube vessel"}
        </p>
      </div>
    </div>
  );

  const stat = (hud: Hud, title: string, hint: string, row2 = "Spawned"): React.JSX.Element => (
    <div className="rounded-2xl bg-stone-900 p-4 text-white shadow">
      <h2 className="text-xs font-bold uppercase tracking-widest text-stone-400">{title}</h2>
      <div className="mt-2 flex items-baseline justify-between text-sm">
        <span className="text-stone-300">Alive</span>
        <span className="text-lg font-black text-white">{hud.count}</span>
      </div>
      <div className="mt-1 flex items-baseline justify-between text-sm">
        <span className="text-stone-300">{row2}</span>
        <span className="text-lg font-black text-white">{hud.spawned}</span>
      </div>
      <div className="mt-1 flex items-baseline justify-between text-sm">
        <span className="text-stone-300">Loop</span>
        <span className="font-bold text-white">
          {hud.fps} fps · {hud.extra}
        </span>
      </div>
      <p className="mt-3 rounded-full bg-white/10 px-3 py-1 text-center text-xs font-bold text-stone-300">
        {hud.status}
      </p>
      <p className="mt-2 text-xs leading-relaxed text-stone-400">{hint}</p>
    </div>
  );

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-5 px-4 py-6 sm:px-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-amber-700">
          <Link href="/" className="underline">← DailyPour</Link> · Fluid lab
        </p>
        <h1 className="font-display text-3xl font-black sm:text-4xl">Particle fluids, side by side.</h1>
        <p className="mt-1 max-w-2xl text-sm text-stone-600">
          Same U-tube scene on two LiquidFun backends. Hold to pour on each, then compare conservation
          (alive vs spawned), settle behaviour, and step cost.
        </p>
      </header>

      <section className="grid gap-5 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          {panel("A", canvasARef, pouringARef, runARef, runningA, setRunningA, "bg-amber-500 hover:bg-amber-600", () => {
            refillARef.current = true;
          })}
          {stat(
            hudA,
            "Panel A · @box2d/particles (TS)",
            "Same pre-filled jug rig as Panel B, on the pure-TS backend. Compare settle quality and step cost.",
            "In glass"
          )}
        </div>
        <div className="flex flex-col gap-4">
          {panel("B", canvasBRef, pouringBRef, runBRef, runningB, setRunningB, "bg-orange-700 hover:bg-orange-800", () => {
            refillBRef.current = true;
          })}
          <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-white px-4 py-3 shadow-xl ring-1 ring-stone-200">
            <span className="text-xs font-bold uppercase tracking-widest text-stone-400">Liquid</span>
            {LIQUIDS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  liquidRef.current = p.id;
                  setLiquidId(p.id);
                }}
                className={`rounded-full px-4 py-2 text-xs font-bold transition active:scale-95 ${
                  liquidId === p.id
                    ? "bg-orange-700 text-white shadow"
                    : "bg-stone-100 text-stone-600 hover:bg-stone-200"
                }`}
              >
                {p.name}
              </button>
            ))}
          </div>
          {stat(
            hudB,
            "Panel B · box2d-wasm LiquidFun (WASM)",
            "Pick a liquid: body color and foam recipe follow the preset. Impacts birth foam while pouring; it rises, crowns, then pops after settling. Whiskey stays still.",
            "In glass"
          )}
        </div>
      </section>
    </main>
  );
}
