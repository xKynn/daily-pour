"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import GameCanvas, { type Tick } from "@/components/GameCanvas";
import { randomPuzzle, type Puzzle } from "@/lib/game";
import { getLiquid } from "@/lib/liquids";
import { getVessel, VESSELS, type VesselId } from "@/lib/vessels";
import { loadDailyPuzzle, submitPour, type DailyPuzzle, type ScoreReceipt } from "@/lib/api";

const FALLBACK: Puzzle = {
  vesselId: "tumbler",
  liquidId: "water",
  targetFraction: 0.65,
  targetMl: 228,
  capacityMl: 350,
  seed: 0
};

export default function Home(): React.JSX.Element {
  // Fixed first paint avoids hydration mismatch while the daily puzzle loads.
  const [puzzle, setPuzzle] = useState<Puzzle>(FALLBACK);
  const [daily, setDaily] = useState<DailyPuzzle | null>(null);
  const [dailyActive, setDailyActive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [receipt, setReceipt] = useState<ScoreReceipt | null>(null);
  const [apiMessage, setApiMessage] = useState("Loading today’s pour…");
  const inputBlocked = useRef(true);
  inputBlocked.current = loading || saving;
  const submission = useRef<{ puzzleId: string; submissionId: string; settledMl: number } | null>(null);
  const [pouring, setPouring] = useState(false);
  const [pourUsed, setPourUsed] = useState(false);
  const pourPhase = useRef<"ready" | "pouring" | "complete">("ready");
  const changePour = useCallback((active: boolean): void => {
    if (active) {
      if (inputBlocked.current) return;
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
    let active = true;
    loadDailyPuzzle().then(next => {
      if (!active) return;
      setDaily(next); setPuzzle(next); setDailyActive(true);
      const stored = window.localStorage.getItem(`dailypour:${next.id}:receipt`);
      if (stored) {
        try {
          setReceipt(JSON.parse(stored) as ScoreReceipt);
          setPourUsed(true);
          pourPhase.current = "complete";
          setApiMessage("Today’s score is already saved.");
        } catch { window.localStorage.removeItem(`dailypour:${next.id}:receipt`); }
      } else setApiMessage("Today’s challenge is ready. Your first saved attempt counts.");
    }).catch(() => {
      if (!active) return;
      setPuzzle(randomPuzzle());
      setApiMessage("Daily challenge unavailable. Practice pours are still available.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const down = (e: KeyboardEvent): void => {
      if (e.code === "Space" && !e.repeat) {
        const tag = (document.activeElement?.tagName || "").toLowerCase();
        if (!["button", "input", "select", "textarea"].includes(tag)) {
          e.preventDefault();
          if (!loading && !saving) changePour(true);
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
  }, [changePour, loading, saving]);

  const onTick = useCallback((t: Tick) => {
    setStats(t);
  }, []);

  const vessel = getVessel(puzzle.vesselId);
  const liquid = getLiquid(puzzle.liquidId);
  const pct = Math.min(999, (stats.volumeMl / puzzle.targetMl) * 100);
  const barPct = Math.max(0, Math.min(100, pct));

  const newPour = (): void => {
    setPuzzle(randomPuzzle());
    setDailyActive(false); submission.current = null;
    setApiMessage("Practice pour. Return to today’s challenge to save a score.");
    resetPour();
    setStats({ volumeMl: 0, settled: false, energy: 0, fps: 60, flowing: false });
    setResetKey((k) => k + 1);
  };

  const savePour = async (): Promise<void> => {
    if (!dailyActive || !daily || !pourUsed || !stats.settled || saving || receipt) return;
    submission.current ??= { puzzleId: daily.id, submissionId: crypto.randomUUID(), settledMl: Math.min(puzzle.capacityMl, Math.max(0, stats.volumeMl)) };
    setSaving(true);
    setApiMessage("Saving your pour…");
    try {
      const saved = await submitPour(submission.current);
      setReceipt(saved);
      window.localStorage.setItem(`dailypour:${submission.current.puzzleId}:receipt`, JSON.stringify(saved));
      setApiMessage(saved.ranked ? "Saved as today’s ranked attempt." : "Saved as an additional attempt.");
    } catch { setApiMessage("Couldn’t save your pour. Retry uses the same submission, so it won’t save twice."); }
    finally { setSaving(false); }
  };

  useEffect(() => {
    if (dailyActive && pourUsed && stats.settled && !saving && !receipt) void savePour();
  }, [dailyActive, pourUsed, stats.settled, saving, receipt]);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-5 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-black sm:text-4xl">DailyPour</h1>
          <p className="mt-1 max-w-xl text-sm text-stone-600">
            Play today&apos;s challenge or try a practice pour. Release before liquid hits the fill line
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
              disabled={pourUsed || loading || saving}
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
              disabled={loading || saving}
              className="rounded-xl bg-white px-5 py-3 text-sm font-bold text-stone-700 shadow ring-1 ring-stone-300 transition hover:bg-stone-100 active:scale-95"
            >
              Practice Pour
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
            <p className="mt-2 text-sm text-stone-600" role="status">{apiMessage}</p>
            {daily && !dailyActive && !receipt && <button type="button" disabled={saving || loading}
              onClick={() => {
                setPuzzle(daily); setDailyActive(true); setReceipt(null); submission.current = null;
                resetPour(); setStats({ volumeMl: 0, settled: false, energy: 0, fps: 60, flowing: false });
                setResetKey(k => k + 1); setApiMessage("Today’s challenge. Your first saved attempt counts.");
              }} className="mt-3 rounded-lg bg-amber-100 px-3 py-2 text-sm font-bold text-amber-900">
              Today’s challenge
            </button>}
            {dailyActive && <p className="mt-3 text-sm font-bold text-amber-800" role="status">
              {saving ? "Saving your score…" : receipt ? "Score saved" : "Complete the pour to save your score automatically."}
            </p>}
            {receipt && <p className="mt-2 text-lg font-bold">{receipt.score}/100 · {receipt.verdict}</p>}
            {!dailyActive && <>
              <label className="mt-3 block text-xs font-semibold text-stone-500" htmlFor="container-choice">Container</label>
              <select
                id="container-choice"
                value={puzzle.vesselId}
                disabled={loading || saving}
                onChange={(event) => {
                  const next = getVessel(event.target.value as VesselId);
                  setDailyActive(false); submission.current = null;
                  setApiMessage("Practice pour. Return to today’s challenge to save a score.");
                  resetPour();
                  setStats({ volumeMl: 0, settled: false, energy: 0, fps: 60, flowing: false });
                  setPuzzle((current) => ({ ...current, vesselId: next.id, capacityMl: next.capacityMl, targetMl: Math.round(next.capacityMl * current.targetFraction) }));
                  setResetKey((key) => key + 1);
                }}
                className="mt-1 w-full rounded-lg border border-stone-300 bg-amber-50 px-3 py-2 text-sm text-stone-800"
              >
                {VESSELS.map((choice) => <option key={choice.id} value={choice.id}>{choice.name}</option>)}
              </select>
            </>}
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

        </aside>
      </section>
    </main>
  );
}
