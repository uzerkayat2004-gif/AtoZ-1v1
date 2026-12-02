import { describe, expect, it } from 'vitest';
import { getDailyMetadata } from '../src/shared/calendar';
import {
  applyCommunityChallengeToMetadata,
  buildWordleEmojiGrid,
  formatChallengeSuggestionComment,
  formatWordleResultComment,
  parseAndValidateChallengeComment,
} from '../src/shared/communityChallenge';
import { TIERS, formatRankedUserFlair } from '../src/shared/elo';
import { ALPHABET } from '../src/shared/sequences';
import type { KeyLogEntry } from '../src/shared/types';

describe('Community + Retention (v0.0.10)', () => {
  it('builds a 26-square Wordle emoji grid (green fast, yellow slow, red mistake)', () => {
    const keyLog: KeyLogEntry[] = [];
    let ms = 0;
    for (let i = 0; i < 26; i++) {
      if (i === 4) {
        // Mistake on E (index 4)
        keyLog.push([i, ms + 140, false]);
        ms += 410;
      } else if (i === 16) {
        // Very slow on Q (index 16): 950ms vs ~150ms normal
        ms += 950;
      } else {
        ms += 150;
      }
      keyLog.push([i, ms, true]);
    }

    const res = buildWordleEmojiGrid({ sequence: ALPHABET, keyLog });
    expect(res.tiles).toHaveLength(26);
    expect([...res.rows[0]].length).toBe(13);
    expect([...res.rows[1]].length).toBe(13);
    expect(res.tiles[0]).toBe('🟩');
    expect(res.tiles[4]).toBe('🟥');
    expect(res.tiles[16]).toBe('🟨');

    const comment = formatWordleResultComment({
      postNumber: 12,
      challengeName: 'Triple Run',
      timeMs: 27161,
      rank: 3,
      streak: 5,
      gridString: res.gridString,
    });
    expect(comment).toContain('AtoZ Day 12 · Triple Run');
    expect(comment).toContain('⏱ 27.161s · #3 today · 🔥 5');
    expect(comment).toContain(res.rows[0]);
    expect(comment).toContain(res.rows[1]);
  });

  it('parses and validates !challenge comments and rejects unsafe words or invalid rules', () => {
    const formatted = formatChallengeSuggestionComment({
      kind: 'solo',
      rule: 'reverse',
      limitSec: 18,
      name: 'Backwards Blitz',
    });
    const ok = parseAndValidateChallengeComment({
      body: formatted,
      authorUsername: 'uzkay2525',
      score: 42,
    });
    expect(ok.valid).toBe(true);
    if (ok.valid) {
      expect(ok.spec.kind).toBe('solo');
      expect(ok.spec.rule).toBe('reverse');
      expect(ok.spec.limitSec).toBe(18);
      expect(ok.spec.name).toBe('Backwards Blitz');
      expect(ok.spec.authorUsername).toBe('uzkay2525');

      const overridden = applyCommunityChallengeToMetadata(
        getDailyMetadata('2026-12-01', 12),
        ok.spec
      );
      expect(overridden.communityAuthorUsername).toBe('uzkay2525');
      expect(overridden.postTitle).toContain('u/uzkay2525');
      expect(overridden.solo.sequenceMode).toBe('reverse');
      expect(overridden.solo.limitMs).toBe(18000);
    }

    const badPrefix = parseAndValidateChallengeComment({
      body: 'reverse 20s please',
      authorUsername: 'user1',
    });
    expect(badPrefix).toEqual({ valid: false, reason: 'missing-prefix' });

    const profanity = parseAndValidateChallengeComment({
      body: '!challenge rule=classic | limit=20s | name=fuck this',
      authorUsername: 'troll',
    });
    expect(profanity).toEqual({ valid: false, reason: 'unsafe-language' });

    const badRule = parseAndValidateChallengeComment({
      body: '!challenge rule=telepathy | limit=20s',
      authorUsername: 'user2',
    });
    expect(badRule).toEqual({ valid: false, reason: 'invalid-rule' });

    const badLimit = parseAndValidateChallengeComment({
      body: '!challenge rule=classic | limit=2s',
      authorUsername: 'user3',
    });
    expect(badLimit).toEqual({ valid: false, reason: 'invalid-limit' });
  });

  it('formats ranked and cup trophy user flair matching tier ladder colors and 24h cup champ', () => {
    const diamondTier = TIERS.find((t) => t.name === 'Diamond')!;
    const flair = formatRankedUserFlair({
      rating: 1580,
      rankedGamesPlayed: 12,
      cupWins: 3,
      isCupChamp: false,
    });
    expect(flair.text).toBe('💎 Diamond II · 🏆 3');
    expect(flair.backgroundColor).toBe(diamondTier.color);

    const champFlair = formatRankedUserFlair({
      rating: 1580,
      rankedGamesPlayed: 12,
      cupWins: 3,
      isCupChamp: true,
    });
    expect(champFlair.text).toBe('🏆 Cup Champ · 💎 Diamond II · 🏆 3');
    expect(champFlair.text.length).toBeLessThanOrEqual(64);
  });

  it('locks daily result comment keys deterministically once per user per day', async () => {
    const { REDIS_KEYS } = await import('../src/server/core/redisStore');
    const lockA = REDIS_KEYS.postResultLock('2026-11-30', 't2_userA');
    const lockB = REDIS_KEYS.postResultLock('2026-11-30', 't2_userB');
    const nextDay = REDIS_KEYS.postResultLock('2026-12-01', 't2_userA');
    expect(lockA).toBe('share:resultComment:2026-11-30:t2_userA');
    expect(lockA).not.toBe(lockB);
    expect(lockA).not.toBe(nextDay);
  });
});
