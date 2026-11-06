export interface Score {
  settledMl: number;
  errorMl: number;
  errorPct: number;
  score: number;
  verdict: string;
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
