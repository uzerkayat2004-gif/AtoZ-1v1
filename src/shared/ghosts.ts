import type { GhostRun, KeyLogEntry } from './types';

export function extractOffsetsFromKeyLog(keyLog: readonly KeyLogEntry[]): number[] {
  const offsets: number[] = [];
  for (const entry of keyLog) {
    if (entry[2]) {
      offsets.push(Math.max(0, Math.round(entry[1])));
    }
  }
  return offsets;
}

export function computeGhostCursorAtElapsed(
  offsetsMs: readonly number[],
  elapsedMs: number
): number {
  if (elapsedMs < 0 || offsetsMs.length === 0) return 0;
  let lo = 0;
  let hi = offsetsMs.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const val = offsetsMs[mid];
    if (val !== undefined && val <= elapsedMs) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

export function countBeatenGhosts(
  playerTimeMs: number | null,
  playerCompleted: boolean,
  ghosts: readonly GhostRun[]
): { beaten: number; total: number } {
  const total = ghosts.length;
  if (!playerCompleted || playerTimeMs === null || total === 0) {
    return { beaten: 0, total };
  }
  let beaten = 0;
  for (const g of ghosts) {
    if (playerTimeMs < g.totalMs) {
      beaten += 1;
    }
  }
  return { beaten, total };
}

export type SlowLetterStat = {
  index: number;
  letter: string;
  gapMs: number;
};

export function analyzeKeyLogHeatmap(
  sequence: readonly string[],
  keyLog: readonly KeyLogEntry[]
): {
  perStep: SlowLetterStat[];
  top3Slowest: SlowLetterStat[];
  aggregatedByLetter: Record<string, { totalMs: number; count: number }>;
} {
  const perStep: SlowLetterStat[] = [];
  const aggregatedByLetter: Record<string, { totalMs: number; count: number }> = {};

  let prevMs = 0;
  for (const entry of keyLog) {
    const [idx, msSinceGo, correct] = entry;
    if (!correct) continue;
    const gapMs = Math.max(0, Math.round(msSinceGo - prevMs));
    prevMs = msSinceGo;
    const letter = (sequence[idx] ?? '').toUpperCase() || '?';
    perStep.push({ index: idx, letter, gapMs });

    const existing = aggregatedByLetter[letter];
    if (existing) {
      existing.totalMs += gapMs;
      existing.count += 1;
    } else {
      aggregatedByLetter[letter] = { totalMs: gapMs, count: 1 };
    }
  }

  const top3Slowest = [...perStep]
    .sort((a, b) => b.gapMs - a.gapMs)
    .slice(0, 3);

  return {
    perStep,
    top3Slowest,
    aggregatedByLetter,
  };
}

export function buildBotGhostOffsets(
  totalMs: number,
  letterCount: number
): number[] {
  const safeCount = Math.max(1, letterCount);
  const step = totalMs / safeCount;
  const out: number[] = [];
  for (let i = 0; i < safeCount; i++) {
    out.push(Math.round((i + 1) * step));
  }
  return out;
}
