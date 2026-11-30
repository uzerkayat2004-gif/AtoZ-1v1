export const QWERTY_ROWS = [
  ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
  ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
  ['Z', 'X', 'C', 'V', 'B', 'N', 'M'],
] as const;

export function getQwertyRowsForDisplay(mirrored = false): string[][] {
  return QWERTY_ROWS.map((row) => (mirrored ? [...row].reverse() : [...row]));
}

export const QWERTY_PHONE_LAYOUT = {
  keyHeightPx: 42,
  gapPx: 4,
  /** Horizontal left/right row insets (%) creating authentic staggered QWERTY offsets */
  rowSideInsetPct: [0, 5, 15] as const,
} as const;

export type QwertyKeyVisualState =
  | 'active'
  | 'next'
  | 'just-hit'
  | 'done'
  | 'wrong'
  | 'idle';

export function getRunSliceInfo(sequence: readonly string[], cursor: number): {
  totalRuns: number;
  currentRun: number;
  sliceStart: number;
  visibleSlice: string[];
  localCursor: number;
  total: number;
} {
  const total = sequence.length;
  const totalRuns = Math.max(1, Math.ceil(total / 26));
  const currentRunZero = Math.min(totalRuns - 1, Math.floor(cursor / 26));
  const sliceStart = currentRunZero * 26;
  return {
    totalRuns,
    currentRun: currentRunZero + 1,
    sliceStart,
    visibleSlice: sequence.slice(sliceStart, sliceStart + 26),
    localCursor: Math.max(0, cursor - sliceStart),
    total,
  };
}

export function computeQwertyKeyStates(params: {
  sequence: readonly string[];
  cursor: number;
  active: boolean;
  running: boolean;
  stunned: boolean;
  wrongLetter?: string | null | undefined;
  recentHitLetter?: string | null | undefined;
}): Map<string, QwertyKeyVisualState> {
  const { sequence, cursor, active, running, stunned, wrongLetter, recentHitLetter } = params;
  const slice = getRunSliceInfo(sequence, cursor);
  const completedSet = new Set(slice.visibleSlice.slice(0, slice.localCursor));
  const targetLetter = active ? sequence[cursor] : undefined;
  const nextLetter = running && active ? sequence[cursor + 1] : undefined;
  const normalizedWrong = wrongLetter ? wrongLetter.toUpperCase() : null;
  const normalizedHit = recentHitLetter ? recentHitLetter.toUpperCase() : null;

  const states = new Map<string, QwertyKeyVisualState>();
  for (const row of QWERTY_ROWS) {
    for (const letter of row) {
      if (stunned && (normalizedWrong === letter || (!normalizedWrong && targetLetter === letter))) {
        states.set(letter, 'wrong');
      } else if (running && normalizedHit === letter && letter !== targetLetter) {
        states.set(letter, 'just-hit');
      } else if (letter === targetLetter) {
        states.set(letter, 'active');
      } else if (completedSet.has(letter)) {
        states.set(letter, 'done');
      } else if (letter === nextLetter) {
        states.set(letter, 'next');
      } else {
        states.set(letter, 'idle');
      }
    }
  }
  return states;
}
