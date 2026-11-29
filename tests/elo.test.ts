import { describe, expect, it } from 'vitest';
import { calculateEloDelta, getTierInfo } from '../src/shared/elo';

describe('Elo tier boundaries and math', () => {
  it('maps all 7 tier boundaries accurately', () => {
    expect(getTierInfo(850).tier.name).toBe('Bronze');
    expect(getTierInfo(900).tier.name).toBe('Silver');
    expect(getTierInfo(1099).tier.name).toBe('Silver');
    expect(getTierInfo(1100).tier.name).toBe('Gold');
    expect(getTierInfo(1300).tier.name).toBe('Platinum');
    expect(getTierInfo(1500).tier.name).toBe('Diamond');
    expect(getTierInfo(1700).tier.name).toBe('Master');
    expect(getTierInfo(1900).tier.name).toBe('Grandmaster');
    expect(getTierInfo(2200).nextTierElo).toBeNull();
  });

  it('uses K=40 during first 10 placement matches and K=32 afterwards', () => {
    const placementWin = calculateEloDelta(1000, 1000, true, 0);
    const standardWin = calculateEloDelta(1000, 1000, true, 12);
    expect(placementWin).toBe(20);
    expect(standardWin).toBe(16);
  });

  it('awards larger gains for upsets and enforces minimum +/-4 delta', () => {
    const upsetWin = calculateEloDelta(1000, 1400, true, 15);
    const expectedWin = calculateEloDelta(1500, 900, true, 15);
    const expectedLoss = calculateEloDelta(900, 1500, false, 15);

    expect(upsetWin).toBeGreaterThan(25);
    expect(expectedWin).toBe(4);
    expect(expectedLoss).toBe(-4);
  });
});
