import { BOT_PRESETS } from './bots';
import { GAME_CONFIG } from './config';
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

/**
 * Builds up to 3 lanes for the live feed & desktop preview:
 * uses real stored runs first sorted fastest->slowest, and only fills
 * empty lanes with bots guaranteed to be slower than the slowest real run shown.
 */
export function buildFeedPreviewGhosts(
  realRuns: readonly GhostRun[],
  letterCount: number,
  maxLanes = 3
): GhostRun[] {
  const normalizedReal = [...realRuns]
    .filter((g) => !g.isBot && Array.isArray(g.offsetsMs) && g.offsetsMs.length > 0 && g.totalMs > 0)
    .sort((a, b) => a.totalMs - b.totalMs)
    .slice(0, maxLanes);

  if (normalizedReal.length >= maxLanes) {
    return normalizedReal;
  }

  const slowestRealMs =
    normalizedReal.length > 0
      ? normalizedReal[normalizedReal.length - 1]!.totalMs
      : 0;

  const botPool = [BOT_PRESETS[2]!, BOT_PRESETS[1]!, BOT_PRESETS[0]!];
  const out: GhostRun[] = [...normalizedReal];
  let botIdx = 0;

  while (out.length < maxLanes && botIdx < botPool.length) {
    const preset = botPool[botIdx]!;
    const scaledMs = Math.round((preset.targetMs / GAME_CONFIG.alphabetLength) * letterCount);
    const botMs =
      normalizedReal.length > 0
        ? Math.max(scaledMs, slowestRealMs + (botIdx + 1) * 1100)
        : scaledMs;

    out.push({
      userId: preset.id,
      username: preset.name,
      snoovatarUrl: null,
      totalMs: botMs,
      offsetsMs: buildBotGhostOffsets(botMs, letterCount),
      isBot: true,
    });
    botIdx++;
  }

  return out;
}
