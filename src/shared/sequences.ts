import type { SequenceMode } from './types';

export const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

export function generateSequence(mode: SequenceMode): string[] {
  if (mode === 'classic') {
    return [...ALPHABET];
  }
  if (mode === 'reverse') {
    return [...ALPHABET].reverse();
  }
  const copy = [...ALPHABET];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export const SEQUENCE_LABELS: Record<SequenceMode, string> = {
  classic: 'Classic A→Z',
  reverse: 'Reverse Z→A',
  shuffled: 'Shuffled 26',
};
