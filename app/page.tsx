"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import GameCanvas, { type Tick } from "@/components/GameCanvas";
import { randomPuzzle, type Puzzle } from "@/lib/game";
import { getLiquid } from "@/lib/liquids";
import { getVessel, VESSELS, type VesselId } from "@/lib/vessels";

const FALLBACK: Puzzle = {
  vesselId: "tumbler",
  liquidId: "water",
  targetFraction: 0.65,
  targetMl: 228,
  capacityMl: 350,
  seed: 0
};

export default function Home(): React.JSX.Element {
  // Fixed fallback for SSR/first paint (avoids hydration mismatch),
  // then randomize on mount — every page refresh deals a new puzzle.
  const [puzzle, setPuzzle] = useState<Puzzle>(FALLBACK);
  const [pouring, setPouring] = useState(false);
  const [pourUsed, setPourUsed] = useState(false);
  const pourPhase = useRef<"ready" | "pouring" | "complete">("ready");
  const changePour = useCallback((active: boolean): void => {
    if (active) {
      if (pourPhase.current !== "ready") return;
      pourPhase.current = "pouring";
      setPouring(true);
    } else if (pourPhase.current === "pouring") {
      pourPhase.current = "complete";
      setPouring(false);
      setPourUsed(true);
    }
  }, []);
  const resetPour = useCallback((): void => {
    pourPhase.current = "ready";
    setPouring(false);
    setPourUsed(false);
  }, []);
  const [stats, setStats] = useState<Tick>({ volumeMl: 0, settled: false, energy: 0, fps: 60, flowing: false });
  const [resetKey, setResetKey] = useState(0);

  useEffect(() => {
    setPuzzle(randomPuzzle());
  }, []);

  useEffect(() => {
    const down = (e: KeyboardEvent): void => {
      if (e.code === "Space" && !e.repeat) {
        const tag = (document.activeElement?.tagName || "").toLowerCase();
        if (!["button", "input", "select", "textarea"].includes(tag)) {
          e.preventDefault();
          changePour(true);
        }
      }
    };
    const up = (e: KeyboardEvent): void => {
      if (e.code === "Space") {
        e.preventDefault();
        changePour(false);
      }
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    const stop = (): void => changePour(false);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", stop);
    };
  }, [changePour]);

  const onTick = useCallback((t: Tick) => {
    setStats(t);
  }, []);

  const vessel = getVessel(puzzle.vesselId);
  const liquid = getLiquid(puzzle.liquidId);
  const pct = Math.min(999, (stats.volumeMl / puzzle.targetMl) * 100);
  const barPct = Math.max(0, Math.min(100, pct));

  const newPour = (): void => {
    setPuzzle(randomPuzzle());
    resetPour();
    setStats({ volumeMl: 0, settled: false, energy: 0, fps: 60, flowing: false });
    setResetKey((k) => k + 1);
  };

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-5 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-amber-700">
            DailyPour · v1 POC
          </p>
          <h1 className="font-display text-3xl font-black sm:text-4xl">
            Pour to the line. <span className="text-amber-700">Trust nothing.</span>
          </h1>
          <p className="mt-1 max-w-xl text-sm text-stone-600">
            Every refresh deals a random vessel + liquid. Thick glass and bulb shapes lie about
            volume. Watch the pour and stop at the target line.
          </p>
        </div>
      </header>

      <section className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <div className="flex min-w-0 flex-col gap-4">
          <div className="rounded-2xl bg-stone-900 p-4 text-white shadow">
            <div className="flex items-baseline justify-between">
              <h2 className="text-xs font-bold uppercase tracking-widest text-stone-400">Target</h2>
              <p className="text-2xl font-black text-amber-400">{puzzle.targetMl} ml</p>
            </div>
            <div
              role="progressbar"
              aria-label="Pour progress toward target"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={barPct}
              aria-valuetext={`${Math.round(pct)}% of target`}
              className="mt-2 h-3 overflow-hidden rounded-full bg-white/10"
            >
              <div
                className={`h-full rounded-full transition-[width] ${pct > 100 ? "bg-red-400" : "bg-amber-400"}`}
                style={{ width: `${barPct}%` }}
              />
            </div>
            <div className="mt-2 flex items-baseline justify-between text-sm">
              <span className="text-stone-300">
                Poured <span className="text-lg font-black text-white">{Math.round(stats.volumeMl)}</span> ml
              </span>
              <span className={`font-bold ${pct > 100 ? "text-red-300" : "text-amber-300"}`}>
                {pct.toFixed(0)}%
              </span>
            </div>
            <p className="mt-1 text-xs text-stone-400">
              Capacity {puzzle.capacityMl} ml · the dashed line on the glass is the target, not a percentage
              of height.
            </p>
          </div>

        <div className="overflow-hidden rounded-2xl bg-white shadow-xl ring-1 ring-stone-200">
          <GameCanvas
            vesselId={puzzle.vesselId}
            liquidId={puzzle.liquidId}
            targetMl={puzzle.targetMl}
            pouring={pouring}
            resetKey={resetKey}
            onPourChange={changePour}
            onTick={onTick}
          />
          <div className="flex flex-wrap items-center gap-3 border-t border-stone-200 bg-amber-50/60 px-4 py-3">
            <button
              type="button"
              disabled={pourUsed}
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                changePour(true);
              }}
              onPointerUp={() => changePour(false)}
              onPointerCancel={() => changePour(false)}
              onLostPointerCapture={() => changePour(false)}
              onContextMenu={(e) => e.preventDefault()}
              className={`select-none rounded-xl px-6 py-3 text-sm font-bold shadow transition active:scale-95 ${
                pourUsed
                  ? "cursor-not-allowed bg-stone-200 text-stone-500 shadow-none"
                  : pouring
                  ? "bg-amber-700 text-white"
                  : "bg-amber-500 text-white hover:bg-amber-600"
              }`}
            >
              {pourUsed ? "POUR COMPLETE" : pouring ? "POURING… (release)" : "HOLD TO POUR"}
            </button>
            <button
              type="button"
              onClick={newPour}
              className="rounded-xl bg-white px-5 py-3 text-sm font-bold text-stone-700 shadow ring-1 ring-stone-300 transition hover:bg-stone-100 active:scale-95"
            >
              New Pour
            </button>
            <p className="ml-auto hidden text-xs text-stone-500 sm:block">
              Hold <kbd className="rounded bg-white px-1.5 py-0.5 font-bold ring-1 ring-stone-300">Space</kbd> or
              press the canvas
            </p>
          </div>
        </div>

        </div>

        <aside className="flex flex-col gap-4">
          <div className="rounded-2xl bg-white p-4 shadow ring-1 ring-stone-200">
            <h2 className="text-xs font-bold uppercase tracking-widest text-stone-400">Today&apos;s pour</h2>
            <label className="mt-3 block text-xs font-semibold text-stone-500" htmlFor="container-choice">Container</label>
            <select
              id="container-choice"
              value={puzzle.vesselId}
              onChange={(event) => {
                const next = getVessel(event.target.value as VesselId);
                resetPour();
                setStats({ volumeMl: 0, settled: false, energy: 0, fps: 60, flowing: false });
                setPuzzle((current) => ({ ...current, vesselId: next.id, capacityMl: next.capacityMl, targetMl: Math.round(next.capacityMl * current.targetFraction) }));
                setResetKey((key) => key + 1);
              }}
              className="mt-1 w-full rounded-lg border border-stone-300 bg-amber-50 px-3 py-2 text-sm text-stone-800"
            >
              {VESSELS.map((choice) => <option key={choice.id} value={choice.id}>{choice.name}</option>)}
            </select>
            <p className="mt-1 text-xl font-black">{vessel.name}</p>
            <p className="text-sm text-stone-500">{vessel.blurb}</p>
            <div className="mt-3 flex items-center gap-3">
              <span
                className="h-10 w-10 rounded-full shadow-inner ring-1 ring-black/10"
                style={{ background: `linear-gradient(180deg, ${liquid.surfaceColor}, ${liquid.color} 55%, ${liquid.deepColor})` }}
              />
              <div>
                <p className="text-sm font-bold">{liquid.name}</p>
                <p className="text-xs text-stone-500">{liquid.blurb}</p>
              </div>
            </div>
          </div>

          <p className="px-1 text-sm text-stone-500">
            Release before the line: liquid still in the air keeps falling into the glass.
          </p>

        </aside>
      </section>

      <footer className="pb-4 text-center text-xs text-stone-400">
        DailyPour v1 · local POC — random puzzle per refresh · Next.js + Canvas 2D · microservices, daily
        seeds &amp; leaderboard arrive in v2
      </footer>
    </main>
  );
}
