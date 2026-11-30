import { describe, expect, it } from 'vitest';
import { ALPHABET } from '../src/shared/sequences';
import {
  analyzeKeyLogHeatmap,
  buildBotGhostOffsets,
  computeGhostCursorAtElapsed,
  countBeatenGhosts,
  extractOffsetsFromKeyLog,
} from '../src/shared/ghosts';
import type { KeyLogEntry } from '../src/shared/types';

describe('Ghost replay, beaten count, and letter heatmap helpers', () => {
  it('extracts cumulative offsets, evaluates cursor progress, and counts beaten ghosts', () => {
    const log: KeyLogEntry[] = [
      [0, 120, true],
      [1, 250, true],
      [2, 310, false],
      [2, 600, true],
    ];
    const offsets = extractOffsetsFromKeyLog(log);
    expect(offsets).toEqual([120, 250, 600]);
    expect(computeGhostCursorAtElapsed(offsets, 0)).toBe(0);
    expect(computeGhostCursorAtElapsed(offsets, 250)).toBe(2);
    expect(computeGhostCursorAtElapsed(offsets, 999)).toBe(3);

    const ghosts = [
      { userId: '1', username: 'Fast', snoovatarUrl: null, totalMs: 4200, offsetsMs: [] },
      { userId: '2', username: 'Mid', snoovatarUrl: null, totalMs: 5500, offsetsMs: [] },
      { userId: '3', username: 'Slow', snoovatarUrl: null, totalMs: 7100, offsetsMs: [] },
    ];
    expect(countBeatenGhosts(5000, true, ghosts)).toEqual({ beaten: 2, total: 3 });
    expect(countBeatenGhosts(null, false, ghosts)).toEqual({ beaten: 0, total: 3 });

    expect(buildBotGhostOffsets(5200, 26)).toHaveLength(26);
  });

  it('finds the top 3 slowest letters for result callouts and Career aggregation', () => {
    const log: KeyLogEntry[] = ALPHABET.map((_, i) => {
      const base = (i + 1) * 150;
      const extra = i === 16 ? 700 : i === 23 ? 450 : 0; // Q (+700) and X (+450)
      const prevShift = i > 16 ? 700 : 0;
      const prevShift2 = i > 23 ? 450 : 0;
      return [i, base + extra + prevShift + prevShift2, true] as const;
    });
    const res = analyzeKeyLogHeatmap(ALPHABET, log);
    expect(res.top3Slowest[0]?.letter).toBe('Q');
    expect(res.top3Slowest[0]?.gapMs).toBe(850);
    expect(res.top3Slowest[1]?.letter).toBe('X');
    expect(res.top3Slowest[1]?.gapMs).toBe(600);
    expect(res.aggregatedByLetter['Q']?.totalMs).toBe(850);
  });
});
