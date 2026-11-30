import { describe, expect, it } from 'vitest';
import {
  formatUtcPostDate,
  formatUtcResetCountdown,
  getDailyMetadata,
  getDayNumber,
  getDuelChallengeForDay,
  getSoloChallengeForDay,
  getUtcDayKey,
  getYesterdayDayKey,
} from '../src/shared/calendar';
import {
  ALPHABET,
  generateSequence,
  getDailyDuelRoundSequence,
  getDailySoloSequence,
} from '../src/shared/sequences';

describe('Seeded sequences and daily calendar math', () => {
  it('returns identical shuffled order for the same seed and differs across seeds', () => {
    const a1 = generateSequence('shuffled', { seed: '2026-12-01:solo-random-letters' });
    const a2 = generateSequence('shuffled', { seed: '2026-12-01:solo-random-letters' });
    const b1 = generateSequence('shuffled', { seed: '2026-12-02:solo-random-letters' });

    expect(a1).toEqual(a2);
    expect(a1).not.toEqual(b1);
    expect([...a1].sort().join('')).toBe(ALPHABET.join(''));
    expect(a1).not.toEqual(ALPHABET);
  });

  it('generates 52-letter Double A->Z and 78-letter Triple Run sequences', () => {
    const doubleSeq = generateSequence('classic', { runs: 2 });
    const tripleSeq = getDailySoloSequence('2026-12-01', 'triple-run');

    expect(doubleSeq).toHaveLength(52);
    expect(doubleSeq.slice(0, 26)).toEqual(ALPHABET);
    expect(doubleSeq.slice(26, 52)).toEqual(ALPHABET);

    expect(tripleSeq).toHaveLength(78);
    expect(tripleSeq.slice(52, 78)).toEqual(ALPHABET);
  });

  it('seeds daily 1v1 random-letters deterministically by dayKey + matchId + roundNumber', () => {
    const r1 = getDailyDuelRoundSequence('2026-12-01', 'random-letters', 'm-abc', 1);
    const r1Again = getDailyDuelRoundSequence('2026-12-01', 'random-letters', 'm-abc', 1);
    const r2 = getDailyDuelRoundSequence('2026-12-01', 'random-letters', 'm-abc', 2);

    expect(r1).toEqual(r1Again);
    expect(r1).not.toEqual(r2);
  });

  it('cycles solo & 1v1 daily challenges every 4 days and Beat the Clock every 12 days', () => {
    const baseMs = Date.UTC(2026, 10, 30); // find a day where dayNumber % 4 === 0
    const baseKey = getUtcDayKey(baseMs, null);
    const baseNum = getDayNumber(baseKey);
    const offsetToZero = (4 - (baseNum % 4)) % 4;

    const day0Key = getUtcDayKey(baseMs + offsetToZero * 86_400_000, null);
    const day1Key = getUtcDayKey(baseMs + (offsetToZero + 1) * 86_400_000, null);
    const day2Key = getUtcDayKey(baseMs + (offsetToZero + 2) * 86_400_000, null);
    const day3Key = getUtcDayKey(baseMs + (offsetToZero + 3) * 86_400_000, null);
    const day4Key = getUtcDayKey(baseMs + (offsetToZero + 4) * 86_400_000, null);
    const day8Key = getUtcDayKey(baseMs + (offsetToZero + 8) * 86_400_000, null);

    expect(getSoloChallengeForDay(day0Key).kind).toBe('beat-the-clock');
    expect(getDuelChallengeForDay(day0Key).kind).toBe('random-letters');

    expect(getSoloChallengeForDay(day1Key).kind).toBe('random-letters');
    expect(getDuelChallengeForDay(day1Key).kind).toBe('double-atoz');
    expect(getDuelChallengeForDay(day1Key).roundLimitMs).toBe(60000);

    expect(getSoloChallengeForDay(day2Key).kind).toBe('reverse');
    expect(getDuelChallengeForDay(day2Key).kind).toBe('reverse');

    expect(getSoloChallengeForDay(day3Key).kind).toBe('triple-run');
    expect(getSoloChallengeForDay(day3Key).letterCount).toBe(78);
    expect(getDuelChallengeForDay(day3Key).kind).toBe('win-streak');
    expect(getDuelChallengeForDay(day3Key).streakTarget).toBe(3);

    // Beat the Clock rotates targets [12000, 10000, 9000] every 4 days
    const targets = [
      getSoloChallengeForDay(day0Key).limitMs,
      getSoloChallengeForDay(day4Key).limitMs,
      getSoloChallengeForDay(day8Key).limitMs,
    ];
    expect(new Set(targets)).toEqual(new Set([12000, 10000, 9000]));
  });

  it('formats UTC dates and post titles deterministically', () => {
    expect(getUtcDayKey(Date.UTC(2026, 10, 29, 23, 59), null)).toBe('2026-11-29');
    expect(getUtcDayKey(Date.UTC(2026, 10, 29, 23, 59), '2026-12-03')).toBe('2026-12-03');
    expect(getYesterdayDayKey('2026-12-01')).toBe('2026-11-30');
    expect(formatUtcPostDate('2026-11-05')).toBe('Nov 5, 2026');

    const meta = getDailyMetadata('2026-11-29', 7);
    expect(meta.postTitle).toContain('AtoZ Day 7: ');
    expect(meta.postTitle).toContain(meta.trollLine);
    expect(meta.postTitle).toContain(`• ${meta.solo.name} + ${meta.duel.name}`);
    expect(meta.postTitle.length).toBeLessThanOrEqual(300);
    expect(meta.postTitle).not.toContain('Nov 29');
    expect(meta.formattedDate).toBe('Nov 29, 2026');
  });

  it('formats live UTC reset countdown with local timezone and UTC reference', () => {
    const start = Date.UTC(2026, 10, 30, 0, 0, 0);
    expect(formatUtcResetCountdown(start, false)).toBe('Resets in 24h 0m');
    expect(formatUtcResetCountdown(start)).toContain('Resets in 24h 0m');
    expect(formatUtcResetCountdown(start)).toContain('(00:00 UTC)');
    expect(formatUtcResetCountdown(Date.UTC(2026, 10, 30, 18, 45, 0), false)).toBe(
      'Resets in 5h 15m'
    );
    expect(formatUtcResetCountdown(Date.UTC(2026, 10, 30, 23, 59, 30), false)).toBe(
      'Resets in 0h 0m'
    );
  });
});
