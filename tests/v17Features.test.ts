import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { formatUtcDayKeyFromDate, parseDayKeyToUtcMs, getDuelChallengeForDay, getSoloChallengeForDay } from '../src/shared/calendar';
import {
  buildCustomChallengeView,
  CUSTOM_CHALLENGE_LIVE_HOST_TIMEOUT_MS,
  formatCustomTimeLeft,
  validateCustomPlayerLimit,
  validateCustomTimeOpen,
} from '../src/shared/customChallenge';
import {
  CUSTOM_RULES,
  DUEL_RULES,
  RULE_REGISTRY,
  SOLO_RULES,
  TWIST_RULES,
  generateSequenceForRule,
  getRuleById,
  pickNoRepeatRuleForDayNumber,
} from '../src/shared/rules';
import { ALPHABET } from '../src/shared/sequences';
import {
  FRIEND_INTRO_TAUNTS,
  FRIEND_RESPECT_TAUNTS,
  FRIEND_WIN_TAUNTS,
  sanitizeCustomTauntMessage,
} from '../src/shared/taunts';
import { createTypingState, beginRace, processTypingKey } from '../src/shared/typingEngine';
import { getTwistForDay } from '../src/shared/twists';
import type { CustomChallenge, GhostRun } from '../src/shared/types';
import { DAILY_ANNOUNCER_IDS, VOICE_CHARACTERS } from '../src/shared/voices';
import {
  detectShareImageCapabilities,
  getOrderedResultImageActions,
} from '../src/client/utils/shareImage';

const kvStore = new Map<string, string>();
const hashStore = new Map<string, Record<string, string>>();
const submitCustomPostMock = vi.fn();

vi.mock('@devvit/web/client', () => ({
  navigateTo: vi.fn(),
  showToast: vi.fn(),
  showShareSheet: vi.fn(),
  canRunAsUser: vi.fn(async () => true),
}));

vi.mock('@devvit/web/server', () => ({
  context: {
    appName: 'atoz-1v1',
    subredditName: 'atoz_1v1_dev',
  },
  reddit: {
    submitCustomPost: submitCustomPostMock,
    submitComment: vi.fn(),
    getCurrentUsername: vi.fn(async () => 'uzkay2525'),
  },
  redis: {
    get: vi.fn(async (k: string) => kvStore.get(k) ?? null),
    set: vi.fn(async (k: string, v: string) => {
      kvStore.set(k, String(v));
      return 'OK';
    }),
    del: vi.fn(async (k: string) => {
      const existed = kvStore.delete(k) ? 1 : 0;
      hashStore.delete(k);
      return existed;
    }),
    incrBy: vi.fn(async (k: string, delta: number) => {
      const next = Number(kvStore.get(k) ?? '0') + delta;
      kvStore.set(k, String(next));
      return next;
    }),
    hGet: vi.fn(async (k: string, f: string) => hashStore.get(k)?.[f] ?? undefined),
    hSet: vi.fn(async (k: string, obj: Record<string, string>) => {
      const cur = hashStore.get(k) ?? {};
      hashStore.set(k, { ...cur, ...obj });
      return Object.keys(obj).length;
    }),
    hGetAll: vi.fn(async (k: string) => hashStore.get(k) ?? {}),
    expire: vi.fn(async () => 1),
    zScore: vi.fn(async () => undefined),
    zCard: vi.fn(async () => 0),
    zRange: vi.fn(async () => []),
    zAdd: vi.fn(async () => 1),
    zRevRank: vi.fn(async () => undefined),
  },
}));

function addDays(dayKey: string, delta: number): string {
  return formatUtcDayKeyFromDate(new Date(parseDayKeyToUtcMs(dayKey) + delta * 86_400_000));
}

describe('AtoZ v0.0.17 — Canonical Rules, Sequences & Voice Lockstep (Sections 7 & 8)', () => {
  beforeEach(() => {
    kvStore.clear();
    hashStore.clear();
    submitCustomPostMock.mockReset();
  });

  it('has 46 canonical rules with unique ruleId, unique explainerClipId, and exact manifest entries', () => {
    expect(RULE_REGISTRY).toHaveLength(46);
    expect(SOLO_RULES).toHaveLength(16);
    expect(DUEL_RULES).toHaveLength(10);
    expect(TWIST_RULES).toHaveLength(10);
    expect(CUSTOM_RULES).toHaveLength(7);

    const ruleIds = new Set(RULE_REGISTRY.map((r) => r.ruleId));
    const clipIds = new Set(RULE_REGISTRY.map((r) => r.explainerClipId));
    expect(ruleIds.size).toBe(RULE_REGISTRY.length);
    expect(clipIds.size).toBe(RULE_REGISTRY.length);

    // Explicitly verify Relay never aliases double_atoz
    const relay = getRuleById('duel:relay');
    expect(relay).toBeDefined();
    expect(relay!.explainerClipId).toBe('explain_duel_relay');
    expect(relay!.explainerClipId).not.toBe('explain_duel_double_atoz');

    const manifestPath = path.resolve(process.cwd(), 'public', 'audio', 'voice', 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      entries: Array<{
        characterId: string;
        category: string;
        caption: string;
        available: boolean;
      }>;
    };

    for (const rule of RULE_REGISTRY) {
      const targetChars = rule.voiceCharacter === 'gremlin' ? ['gremlin'] : DAILY_ANNOUNCER_IDS;
      for (const charId of targetChars) {
        const hit = manifest.entries.find(
          (e) =>
            e.characterId === charId &&
            e.category === rule.explainerClipId &&
            e.available
        );
        expect(hit, `Missing clip for ${rule.ruleId} on ${charId}`).toBeDefined();
        expect(hit!.caption).toBe(rule.explainerScript);
      }
    }
  });

  it('generates exact sequences for every Solo, 1v1, Twist, and Custom rule including all v0.0.17 rules', () => {
    for (const rule of RULE_REGISTRY) {
      const seq = generateSequenceForRule(rule.ruleId, { seed: '2026-12-01:test', roundNumber: 1 });
      expect(seq, `Length mismatch for ${rule.ruleId}`).toHaveLength(rule.letterCount);
    }

    // Spot-check exact shapes of key rules
    const sandwich = generateSequenceForRule('solo:alphabet-sandwich', { seed: '2026-12-01', roundNumber: 1 });
    expect(sandwich.slice(0, 6)).toEqual(['A', 'Z', 'B', 'Y', 'C', 'X']);
    expect(sandwich.slice(-2)).toEqual(['M', 'N']);

    const skipTwo = generateSequenceForRule('solo:skip-two', { seed: '2026-12-01', roundNumber: 1 });
    expect(skipTwo).toEqual(['A', 'D', 'G', 'J', 'M', 'P', 'S', 'V', 'Y']);

    const relay = generateSequenceForRule('duel:relay', { seed: '2026-12-01', roundNumber: 1 });
    expect(relay.slice(0, 26)).toEqual(ALPHABET);
    expect(relay.slice(26, 52)).toEqual([...ALPHABET].reverse());

    const countdownSprint = generateSequenceForRule('solo:countdown-sprint', {
      seed: '2026-12-01',
      roundNumber: 1,
    });
    expect(countdownSprint).toHaveLength(104);

    // Bo7 mixed varies across rounds 1..7 and declares Best of 7
    const bo7 = getRuleById('duel:bo7-mixed')!;
    expect(bo7.seriesFormat).toBe(7);
    expect(bo7.mixedBo7).toBe(true);
    const roundSeqs = [1, 2, 3, 4, 5, 6, 7].map((r) =>
      generateSequenceForRule('duel:bo7-mixed', { seed: '2026-12-01:m1', roundNumber: r }).join('')
    );
    expect(new Set(roundSeqs).size).toBe(7);

    // Check flag properties on new rules
    expect(getRuleById('solo:capitals-only')?.requireShift).toBe(true);
    expect(getRuleById('solo:typo-tax')?.typoTaxMs).toBe(500);
    expect(getRuleById('solo:memory-flash')?.memoryFlashMs).toBe(3000);
    expect(getRuleById('duel:tug-of-war')?.tugOfWar).toBe(true);
    expect(getRuleById('duel:steal')?.stealOnMistake).toBe(true);
    expect(getRuleById('duel:pressure')?.pressureShrink).toBe(true);
  });

  it('prevents any Solo, 1v1, or Twist rule from repeating inside a 7-day window and locks schedule:{dayKey}', async () => {
    const soloHist: string[] = [];
    const duelHist: string[] = [];
    const twistHist: string[] = [];
    for (let d = 0; d < 90; d++) {
      const dayKey = addDays('2026-11-26', d);
      const s = getSoloChallengeForDay(dayKey);
      const du = getDuelChallengeForDay(dayKey);
      const tw = getTwistForDay(dayKey);

      expect(soloHist.slice(-6)).not.toContain(s.ruleId);
      expect(duelHist.slice(-6)).not.toContain(du.ruleId);
      expect(twistHist.slice(-6)).not.toContain(tw.id);

      soloHist.push(s.ruleId);
      duelHist.push(du.ruleId);
      twistHist.push(tw.id);
    }

    // Verify pickNoRepeatRuleForDayNumber directly too
    const picked = pickNoRepeatRuleForDayNumber('test-salt', SOLO_RULES, 500);
    expect(picked.mode).toBe('solo');

    // Verify Redis schedule locking freezes the day's schedule
    const { getOrLockDailySchedule } = await import('../src/server/core/redisStore');
    const first = await getOrLockDailySchedule('2026-12-05');
    kvStore.set(
      'schedule:2026-12-05',
      JSON.stringify({ ...first, soloRuleId: 'solo:alphabet-sandwich' })
    );
    const second = await getOrLockDailySchedule('2026-12-05');
    expect(second.soloRuleId).toBe('solo:alphabet-sandwich');
  });

  it('supports Typo Tax zero-stun typingEngine option while still logging mistakes', () => {
    const startState = beginRace(createTypingState(['A', 'B', 'C'], 'countdown'), 1000);
    const miss = processTypingKey(startState, 'Z', 1100, { mistakeStunMs: 0 });
    expect(miss.type).toBe('miss');
    if (miss.type === 'miss') {
      expect(miss.state.mistakes).toBe(1);
      expect(miss.state.stunnedUntilMs).toBe(0);
      expect(miss.state.keyLog).toHaveLength(1);
      // Immediate next correct hit at 1110ms (no stun lock!)
      const hit = processTypingKey(miss.state, 'A', 1110, { mistakeStunMs: 0 });
      expect(hit.type).toBe('hit');
    }
  });
});

describe('AtoZ v0.0.17 — Ghost-or-Live Custom Challenges, PB Ghosts & Safety (Sections 1-6)', () => {
  beforeEach(() => {
    kvStore.clear();
    hashStore.clear();
    submitCustomPostMock.mockReset();
  });

  it('saves PB ghost once per user per rule and overwrites only when strictly faster', async () => {
    const { getUserRulePbGhost, saveUserRulePbGhostIfFaster } = await import(
      '../src/server/core/redisStore'
    );
    const offsets1 = ALPHABET.map((_, i) => (i + 1) * 350);
    const r1 = await saveUserRulePbGhostIfFaster({
      userId: 'u_pb1',
      username: 'Alice',
      snoovatarUrl: null,
      ruleId: 'custom:classic',
      timeMs: 9100,
      offsetsMs: offsets1,
    });
    expect(r1.updated).toBe(true);
    expect(r1.ghost.timeMs).toBe(9100);

    // Slower run does not overwrite
    const rSlower = await saveUserRulePbGhostIfFaster({
      userId: 'u_pb1',
      username: 'Alice',
      snoovatarUrl: null,
      ruleId: 'custom:classic',
      timeMs: 9500,
      offsetsMs: offsets1,
    });
    expect(rSlower.updated).toBe(false);
    expect((await getUserRulePbGhost('u_pb1', 'custom:classic'))?.timeMs).toBe(9100);

    // Faster run overwrites cleanly
    const rFaster = await saveUserRulePbGhostIfFaster({
      userId: 'u_pb1',
      username: 'Alice',
      snoovatarUrl: null,
      ruleId: 'custom:classic',
      timeMs: 8748,
      offsetsMs: ALPHABET.map((_, i) => (i + 1) * 330),
    });
    expect(rFaster.updated).toBe(true);
    expect((await getUserRulePbGhost('u_pb1', 'custom:classic'))?.timeMs).toBe(8748);
  });

  it('validates typeable Player Limit (1-999 / No limit) and Time Open (5m-30d / No limit)', () => {
    expect(validateCustomPlayerLimit('0', false).ok).toBe(false);
    expect(validateCustomPlayerLimit('-5', false).ok).toBe(false);
    expect(validateCustomPlayerLimit('1000', false).ok).toBe(false);
    expect(validateCustomPlayerLimit('12.5', false).ok).toBe(false);
    expect(validateCustomPlayerLimit('abc', false).ok).toBe(false);
    expect(validateCustomPlayerLimit('', false).ok).toBe(false);
    expect(validateCustomPlayerLimit('1', false)).toEqual({ ok: true, value: 1 });
    expect(validateCustomPlayerLimit('999', false)).toEqual({ ok: true, value: 999 });
    expect(validateCustomPlayerLimit('', true)).toEqual({ ok: true, value: null });

    expect(validateCustomTimeOpen('4', 'minutes', false).ok).toBe(false);
    expect(validateCustomTimeOpen('0', 'hours', false).ok).toBe(false);
    expect(validateCustomTimeOpen('31', 'days', false).ok).toBe(false);
    expect(validateCustomTimeOpen('721', 'hours', false).ok).toBe(false);
    expect(validateCustomTimeOpen('1.5', 'hours', false).ok).toBe(false);
    expect(validateCustomTimeOpen('5', 'minutes', false)).toMatchObject({
      ok: true,
      value: { durationMs: 300_000 },
    });
    expect(validateCustomTimeOpen('30', 'days', false)).toMatchObject({
      ok: true,
      value: { durationMs: 30 * 86_400_000 },
    });
    expect(validateCustomTimeOpen('', 'hours', true)).toMatchObject({
      ok: true,
      value: { durationMs: null, label: 'Open, no time limit' },
    });
    expect(formatCustomTimeLeft(null, 1000)).toBe('Open, no time limit');
  });

  it('falls back to Ghost after 5m host absence on Live challenges with a ghost, or closes without one', () => {
    const sampleGhost: GhostRun = {
      userId: 'u_host',
      username: 'HostUser',
      snoovatarUrl: null,
      totalMs: 8800,
      offsetsMs: [340],
      isBot: false,
    };
    const baseChallenge: CustomChallenge = {
      id: 'c_live_1',
      dayKey: '2026-12-01',
      hostUserId: 'u_host',
      hostUsername: 'HostUser',
      hostSnoovatarUrl: null,
      hostCountryCode: 'US',
      mode: 'live',
      ruleId: 'classic',
      ruleLabel: 'Classic A→Z',
      ruleDescription: 'Standard A to Z.',
      limitMs: 30_000,
      clickOnly: false,
      suddenDeath: false,
      blackoutImmediate: false,
      mirrored: false,
      sequence: ALPHABET,
      playerLimit: 10,
      durationHours: 1,
      durationMs: 3_600_000,
      approveJoiners: false,
      status: 'open',
      hostTimeMs: 8800,
      hostGhost: sampleGhost,
      hostLastActiveAt: 1_000_000,
      participants: {},
      entries: [],
      createdAt: 1_000_000,
      expiresAt: 10_000_000,
    };

    const withGhostView = buildCustomChallengeView({
      challenge: baseChallenge,
      viewerUserId: 'u_guest',
      remainingDailyQuota: 3,
      nowMs: 1_000_000 + CUSTOM_CHALLENGE_LIVE_HOST_TIMEOUT_MS + 1000,
    });
    expect(withGhostView.hostAbsentFallbackTriggered).toBe(true);
    expect(withGhostView.isClosed).toBe(false);

    const withoutGhostView = buildCustomChallengeView({
      challenge: { ...baseChallenge, hostTimeMs: null, hostGhost: null },
      viewerUserId: 'u_guest',
      remainingDailyQuota: 3,
      nowMs: 1_000_000 + CUSTOM_CHALLENGE_LIVE_HOST_TIMEOUT_MS + 1000,
    });
    expect(withoutGhostView.hostAbsentFallbackTriggered).toBe(true);
    expect(withoutGhostView.isClosed).toBe(true);
  });

  it('ships 50 Reddit-safe Friend Trash Talk clips (20 intro, 20 win, 10 respect) and enforces note safety filter', () => {
    expect(FRIEND_INTRO_TAUNTS).toHaveLength(20);
    expect(FRIEND_WIN_TAUNTS).toHaveLength(20);
    expect(FRIEND_RESPECT_TAUNTS).toHaveLength(10);
    expect(VOICE_CHARACTERS.some((c) => c.id === 'friend')).toBe(true);

    const manifestPath = path.resolve(process.cwd(), 'public', 'audio', 'voice', 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      entries: Array<{ characterId: string; id: string; available: boolean }>;
    };
    const friendEntries = manifest.entries.filter((e) => e.characterId === 'friend' && e.available);
    expect(friendEntries.length).toBeGreaterThanOrEqual(50);

    expect(sanitizeCustomTauntMessage('Wait till you see my split!')).toEqual({
      ok: true,
      value: 'Wait till you see my split!',
    });
    expect(sanitizeCustomTauntMessage('a'.repeat(81)).ok).toBe(false);
    expect(sanitizeCustomTauntMessage('check https://example.com').ok).toBe(false);
    expect(sanitizeCustomTauntMessage('ping u/someone now').ok).toBe(false);
    expect(sanitizeCustomTauntMessage('check r/all').ok).toBe(false);
    expect(sanitizeCustomTauntMessage('hey @someone').ok).toBe(false);
    expect(sanitizeCustomTauntMessage('you suck shit').ok).toBe(false);
  });

  it('posts Custom Challenge strictly via runAs USER and returns user authorName (zero app fallback)', async () => {
    const { submitUserOnlyCustomChallengePost } = await import('../src/server/core/redditHelpers');
    const calls: Array<{ runAs: string; subredditName: string; title: string }> = [];

    const userPost = await submitUserOnlyCustomChallengePost({
      challengeId: 'ch_user1',
      hostUsername: 'uzkay2525',
      ruleLabel: 'Classic A→Z',
      ruleDescription: 'Standard A to Z.',
      hostTimeDisplay: '8.748s',
      allowRunAsUser: true,
      executor: async (opts) => {
        calls.push({
          runAs: opts.runAs,
          subredditName: opts.subredditName,
          title: opts.title,
        });
        return { id: 't3_custom999', authorName: 'uzkay2525' };
      },
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]!.runAs).toBe('USER');
    expect(userPost.postedAs).toBe('USER');
    expect(userPost.authorName).toBe('uzkay2525');
    expect(userPost.postId).toBe('t3_custom999');

    // When allowRunAsUser is false, returns LINK_FALLBACK cleanly without posting as app
    const blockedExec = vi.fn();
    const blockedRes = await submitUserOnlyCustomChallengePost({
      challengeId: 'ch_user2',
      hostUsername: 'uzkay2525',
      ruleLabel: 'Classic A→Z',
      ruleDescription: 'Standard A to Z.',
      hostTimeDisplay: '8.748s',
      allowRunAsUser: false,
      executor: blockedExec,
    });
    expect(blockedExec).not.toHaveBeenCalled();
    expect(blockedRes.postedAs).toBe('LINK_FALLBACK');
    expect(blockedRes.postId).toBeNull();
  });
});

describe('AtoZ v0.0.17 — Result Image Capabilities & Layout (Section 10)', () => {
  it('orders Share first, Save image second, Copy text third on Phone and hides Copy image when unsupported', () => {
    const mobileShareCaps = detectShareImageCapabilities({
      innerWidth: 390,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile Reddit',
      hasCoarsePointer: true,
      hasFileCtor: true,
      navigatorShare: async () => undefined,
      navigatorCanShare: () => true,
      hasClipboardItem: false,
      hasAnchorDownload: true,
    });
    expect(mobileShareCaps.isMobile).toBe(true);
    expect(mobileShareCaps.canWebShareFile).toBe(true);
    expect(mobileShareCaps.canCopyImage).toBe(false);
    expect(getOrderedResultImageActions(mobileShareCaps)).toEqual([
      'share',
      'download',
      'copy-text',
    ]);

    const mobileNoShareCaps = detectShareImageCapabilities({
      innerWidth: 390,
      userAgent: 'Android Reddit',
      hasCoarsePointer: true,
      hasFileCtor: true,
      hasClipboardItem: true,
      clipboardWrite: async () => undefined,
      hasAnchorDownload: true,
    });
    expect(getOrderedResultImageActions(mobileNoShareCaps, { runtimeCopyImageBlocked: true })).toEqual([
      'download',
      'copy-text',
    ]);
  });

  it('orders Copy image, Download, Share (when supported), Copy text in one PC row', () => {
    const pcCaps = detectShareImageCapabilities({
      innerWidth: 1440,
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0',
      hasCoarsePointer: false,
      hasFileCtor: true,
      hasClipboardItem: true,
      clipboardWrite: async () => undefined,
      navigatorShare: async () => undefined,
      navigatorCanShare: () => true,
      hasAnchorDownload: true,
    });
    expect(pcCaps.isMobile).toBe(false);
    expect(getOrderedResultImageActions(pcCaps)).toEqual([
      'copy-image',
      'download',
      'share',
      'copy-text',
    ]);
  });
});
