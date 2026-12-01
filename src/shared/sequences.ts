import { hash32, mulberry32 } from './rng';
import type { DuelDailyKind, SequenceMode, SoloDailyKind } from './types';

export const ALPHABET: string[] = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

export type GenerateSequenceOptions = {
  seed?: string | undefined;
  runs?: number | undefined;
};

function generateSingleRun(mode: SequenceMode, seed?: string): string[] {
  if (mode === 'classic') {
    return [...ALPHABET];
  }
  if (mode === 'reverse') {
    return [...ALPHABET].reverse();
  }

  const copy = [...ALPHABET];
  const nextRand = seed !== undefined ? mulberry32(hash32(seed)) : Math.random;
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    const current = copy[i];
    const swap = copy[j];
    if (current !== undefined && swap !== undefined) {
      copy[i] = swap;
      copy[j] = current;
    }
  }
  return copy;
}

export function generateSequence(
  mode: SequenceMode,
  options?: GenerateSequenceOptions
): string[] {
  const runs = Math.max(1, options?.runs ?? 1);
  if (runs === 1) {
    return generateSingleRun(mode, options?.seed);
  }

  const out: string[] = [];
  for (let r = 0; r < runs; r++) {
    const runSeed = options?.seed !== undefined ? `${options.seed}:r${r}` : undefined;
    out.push(...generateSingleRun(mode, runSeed));
  }
  return out;
}

const VOWELS = new Set(['A', 'E', 'I', 'O', 'U']);

export function getDailySoloSequence(dayKey: string, kind: SoloDailyKind): string[] {
  if (kind === 'random-letters') {
    return generateSequence('shuffled', { seed: `${dayKey}:solo-random-letters`, runs: 1 });
  }
  if (kind === 'reverse') {
    return generateSequence('reverse', { runs: 1 });
  }
  if (kind === 'every-other') {
    return ALPHABET.filter((_, idx) => idx % 2 === 0);
  }
  if (kind === 'double-vowels') {
    const out: string[] = [];
    for (const ch of ALPHABET) {
      out.push(ch);
      if (VOWELS.has(ch)) out.push(ch);
    }
    return out;
  }
  if (kind === 'speed-ladder') {
    return [...ALPHABET.slice(0, 13), ...ALPHABET];
  }
  if (kind === 'triple-run') {
    return generateSequence('classic', { runs: 3 });
  }
  return generateSequence('classic', { runs: 1 });
}

export function getDailyDuelRoundSequence(
  dayKey: string,
  kind: DuelDailyKind,
  matchId: string,
  roundNumber: number
): string[] {
  if (kind === 'random-letters') {
    return generateSequence('shuffled', {
      seed: `${dayKey}:${matchId}:${roundNumber}`,
      runs: 1,
    });
  }
  if (kind === 'relay') {
    return [...ALPHABET, ...[...ALPHABET].reverse()];
  }
  if (kind === 'double-atoz') {
    return generateSequence('classic', { runs: 2 });
  }
  if (kind === 'reverse') {
    return generateSequence('reverse', { runs: 1 });
  }
  return generateSequence('classic', { runs: 1 });
}

export const SEQUENCE_LABELS: Record<SequenceMode, string> = {
  classic: 'Classic A→Z',
  reverse: 'Reverse Z→A',
  shuffled: 'Random Shuffle',
};
