import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildCustomChallengeView } from '../src/shared/customChallenge';
import { isMobileBrowserOutsideRedditApp } from '../src/shared/shareLinks';
import type { CustomChallenge, KeyLogEntry } from '../src/shared/types';

const kvStore = new Map<string, string>();
const kvExpiry = new Map<string, Date | undefined>();
const hashStore = new Map<string, Record<string, string>>();
const zsetStore = new Map<string, Map<string, number>>();
let currentMockUser: { id: string; username: string } | null = {
  id: 't2_host',
  username: 'host_u',
};
const submitCommentMock = vi.fn(async (opts: { id: string; text: string; runAs?: string }) => ({
  id: 't1_alert1',
  authorName: opts.runAs === 'APP' ? 'atoz-1v1' : currentMockUser?.username ?? 'host_u',
  delete: vi.fn(async () => {}),
  distinguish: vi.fn(async () => {}),
}));

vi.mock('@devvit/web/client', () => ({
  context: { subredditName: 'atoz_1v1_dev', userId: 't2_viewer', username: 'viewer_u' },
  canRunAsUser: vi.fn(async () => true),
  showToast: vi.fn(),
  navigateTo: vi.fn(),
  navigateToPost: vi.fn(),
  requestExpandedMode: vi.fn(),
  getShareData: vi.fn(() => undefined),
  connectRealtime: vi.fn(async () => ({ disconnect: vi.fn() })),
}));

vi.mock('@devvit/web/server', () => {
  const getMap = (key: string) => {
    let m = zsetStore.get(key);
    if (!m) {
      m = new Map<string, number>();
      zsetStore.set(key, m);
    }
    return m;
  };
  const makeTx = () => {
    const ops: Array<() => void> = [];
    return {
      multi: vi.fn(async () => {}),
      unwatch: vi.fn(async () => {}),
      set: vi.fn(async (key: string, val: string, opts?: { expiration?: Date }) => {
        ops.push(() => {
          kvStore.set(key, val);
          kvExpiry.set(key, opts?.expiration);
        });
      }),
      del: vi.fn(async (...keys: string[]) => {
        ops.push(() => {
          for (const k of keys) kvStore.delete(k);
        });
      }),
      exec: vi.fn(async () => {
        for (const op of ops) op();
        return ['OK'];
      }),
    };
  };
  return {
    context: {
      appName: 'atoz-1v1',
      subredditName: 'atoz_1v1_dev',
      postId: 't3_chalpost1',
      postData: {},
      get userId() {
        return currentMockUser?.id;
      },
      get username() {
        return currentMockUser?.username;
      },
    },
    realtime: { send: vi.fn(async () => {}) },
    reddit: {
      getCurrentUsername: vi.fn(async () => currentMockUser?.username),
      getSnoovatarUrl: vi.fn(async () => undefined),
      submitComment: (...args: unknown[]) =>
        submitCommentMock(...(args as [{ id: string; text: string; runAs?: string }])),
      submitCustomPost: vi.fn(async () => ({ id: 't3_chalpost1', authorName: 'host_u' })),
    },
    redis: {
      watch: vi.fn(async () => makeTx()),
      get: vi.fn(async (key: string) => kvStore.get(key)),
      set: vi.fn(async (key: string, val: string, opts?: { expiration?: Date }) => {
        kvStore.set(key, val);
        kvExpiry.set(key, opts?.expiration);
        return 'OK';
      }),
      del: vi.fn(async (...keys: string[]) => {
        for (const k of keys) {
          kvStore.delete(k);
          kvExpiry.delete(k);
          hashStore.delete(k);
          zsetStore.delete(k);
        }
        return keys.length;
      }),
      expire: vi.fn(async () => 1),
      incrBy: vi.fn(async (key: string, delta: number) => {
        const next = (Number.parseInt(kvStore.get(key) ?? '0', 10) || 0) + delta;
        kvStore.set(key, String(next));
        return next;
      }),
      hGetAll: vi.fn(async (key: string) => hashStore.get(key) ?? {}),
      hGet: vi.fn(async (key: string, field: string) => hashStore.get(key)?.[field]),
      hSet: vi.fn(async (key: string, fields: Record<string, string>) => {
        hashStore.set(key, { ...(hashStore.get(key) ?? {}), ...fields });
        return Object.keys(fields).length;
      }),
      hIncrBy: vi.fn(async (key: string, field: string, delta: number) => {
        const h = hashStore.get(key) ?? {};
        const next = (Number.parseInt(h[field] ?? '0', 10) || 0) + delta;
        h[field] = String(next);
        hashStore.set(key, h);
        return next;
      }),
      zAdd: vi.fn(async (key: string, ...items: Array<{ member: string; score: number }>) => {
        const m = getMap(key);
        for (const it of items) m.set(it.member, it.score);
        return items.length;
      }),
      zRem: vi.fn(async (key: string, members: string[]) => {
        const m = getMap(key);
        let n = 0;
        for (const mem of members) if (m.delete(mem)) n++;
        return n;
      }),
      zCard: vi.fn(async (key: string) => getMap(key).size),
      zScore: vi.fn(async (key: string, member: string) => getMap(key).get(member)),
      zRank: vi.fn(async (key: string, member: string) => {
        const entries = [...getMap(key).entries()].sort((a, b) => a[1] - b[1]);
        const idx = entries.findIndex(([mem]) => mem === member);
        return idx >= 0 ? idx : undefined;
      }),
      zRange: vi.fn(async (key: string, start: number, stop: number) => {
        const entries = [...getMap(key).entries()].sort((a, b) => a[1] - b[1]);
        const end = stop < 0 ? entries.length : stop + 1;
        return entries.slice(start, end).map(([member, score]) => ({ member, score }));
      }),
    },
  };
});

function makeKeyLog(length = 26, totalMs = 8230): KeyLogEntry[] {
  const step = Math.floor((totalMs - 200) / Math.max(1, length - 1));
  return Array.from({ length }, (_, idx) => [
    idx,
    idx === length - 1 ? totalMs : 200 + idx * step,
    true,
  ] as const);
}

describe('AtoZ v0.0.24 — Full challenge view, Open-in-Reddit detection & Beat the Host', () => {
  beforeEach(() => {
    kvStore.clear();
    kvExpiry.clear();
    hashStore.clear();
    zsetStore.clear();
    submitCommentMock.mockClear();
    currentMockUser = { id: 't2_host', username: 'host_u' };
  });

  it('BUG 1: shows host view, joined-player view, and new-player view cleanly on a 1/1 full challenge', async () => {
    const now = Date.UTC(2026, 11, 2, 10, 0, 0);
    const {
      createCustomChallenge,
      joinOrRequestCustomChallenge,
      recordHostCustomFinishWithMeta,
      recordCustomChallengerFinishWithMeta,
    } = await import('../src/server/core/customChallengeStore');

    const created = await createCustomChallenge({
      host: {
        userId: 't2_host',
        username: 'host_u',
        snoovatarUrl: null,
        countryCode: 'US',
      },
      mode: 'ghost',
      ruleId: 'classic',
      playerLimit: 1,
      durationMs: 24 * 3_600_000,
      approveJoiners: false,
      dayKey: '2026-12-02',
      nowMs: now,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    await recordHostCustomFinishWithMeta({
      challengeId: created.challenge.id,
      hostProfile: {
        userId: 't2_host',
        username: 'host_u',
        snoovatarUrl: null,
        countryCode: 'US',
      },
      timeMs: 8230,
      accuracyPct: 100,
      keyLog: makeKeyLog(26, 8230),
      dayKey: '2026-12-02',
      nowMs: now + 1000,
    });

    // Joined challenger enters (1/1 challengers joined)
    const joined = await joinOrRequestCustomChallenge({
      challengeId: created.challenge.id,
      user: {
        userId: 't2_joiner',
        username: 'joiner_u',
        snoovatarUrl: null,
        countryCode: 'GB',
      },
      nowMs: now + 2000,
    });
    expect(joined.ok).toBe(true);

    // Server never rejects already-joined challenger or host with "full" error
    const replayJoin = await joinOrRequestCustomChallenge({
      challengeId: created.challenge.id,
      user: {
        userId: 't2_joiner',
        username: 'joiner_u',
        snoovatarUrl: null,
        countryCode: 'GB',
      },
      nowMs: now + 3000,
    });
    expect(replayJoin.ok).toBe(true);

    // New outsider IS blocked as full
    const outsiderJoin = await joinOrRequestCustomChallenge({
      challengeId: created.challenge.id,
      user: {
        userId: 't2_outsider',
        username: 'outsider_u',
        snoovatarUrl: null,
        countryCode: 'CA',
      },
      nowMs: now + 4000,
    });
    expect(outsiderJoin.ok).toBe(false);
    if (!outsiderJoin.ok) {
      expect(outsiderJoin.error).toContain('full');
    }

    const finRes = await recordCustomChallengerFinishWithMeta({
      challengeId: created.challenge.id,
      user: {
        userId: 't2_joiner',
        username: 'joiner_u',
        snoovatarUrl: null,
        countryCode: 'GB',
      },
      timeMs: 8950,
      completed: true,
      accuracyPct: 100,
      keyLog: makeKeyLog(26, 8950),
      nowMs: now + 5000,
    });
    const ch: CustomChallenge = finRes.challenge!;

    const { CustomChallengeViewPanel } = await import(
      '../src/client/components/CustomChallengeView'
    );

    const commonProps = {
      loggedIn: true,
      musicEnabled: false,
      onToggleMusic: vi.fn(),
      soundMuted: false,
      onToggleSound: vi.fn(),
      onUpdateView: vi.fn(),
      onPlayRun: vi.fn(),
      onJoinedLiveRoom: vi.fn(),
      onBack: vi.fn(),
      onRequireLogin: vi.fn(),
    };

    // 1. Host view on full 1/1 challenge
    const hostView = buildCustomChallengeView({
      challenge: ch,
      viewerUserId: 't2_host',
      remainingDailyQuota: 2,
      nowMs: now + 6000,
    });
    expect(hostView.isFull).toBe(true);
    expect(hostView.isClosed).toBe(false);
    expect(hostView.slotsLabel).toBe('1/1 challengers joined');
    const hostHtml = renderToStaticMarkup(
      createElement(CustomChallengeViewPanel, {
        ...commonProps,
        view: hostView,
        profile: null,
      })
    );
    expect(hostHtml).not.toContain('This challenge is full');
    expect(hostHtml).toContain('1/1 challengers joined');
    expect(hostHtml).toContain('Your time: 8.230s');
    expect(hostHtml).toContain('Play again to improve your time');

    // 2. Joined player view on full 1/1 challenge
    const joinedView = buildCustomChallengeView({
      challenge: ch,
      viewerUserId: 't2_joiner',
      remainingDailyQuota: 3,
      nowMs: now + 6000,
    });
    expect(joinedView.isFull).toBe(true);
    expect(joinedView.isClosed).toBe(false);
    expect(joinedView.viewerRank).toBe(2);
    const joinedHtml = renderToStaticMarkup(
      createElement(CustomChallengeViewPanel, {
        ...commonProps,
        view: joinedView,
        profile: null,
      })
    );
    expect(joinedHtml).not.toContain('This challenge is full');
    expect(joinedHtml).toContain("You&#x27;re in");
    expect(joinedHtml).toContain('Your time: 8.950s');
    expect(joinedHtml).toContain('Rank #2');
    expect(joinedHtml).toContain('Play again');
    expect(joinedHtml).toContain('See results');

    // 3. New player (non-joined) view on full 1/1 challenge
    const outsiderView = buildCustomChallengeView({
      challenge: ch,
      viewerUserId: 't2_outsider',
      remainingDailyQuota: 3,
      nowMs: now + 6000,
    });
    const outsiderHtml = renderToStaticMarkup(
      createElement(CustomChallengeViewPanel, {
        ...commonProps,
        view: outsiderView,
        profile: null,
      })
    );
    expect(outsiderHtml).toContain('This challenge is full.');
    expect(outsiderHtml).toContain('See results');
  });

  it('BUG 2: shows Open-in-Reddit-app banner ONLY on confirmed mobile web (hides on Android app, iOS app, desktop & unknown)', () => {
    const androidWebViewUa =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36';
    const iosSafariUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
    const desktopUa =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

    // Reddit Android app (Devvit client=ANDROID even with generic WebView Chrome UA lacking "Reddit") -> HIDE
    expect(
      isMobileBrowserOutsideRedditApp({
        userAgent: androidWebViewUa,
        devvitClientName: 'ANDROID',
        bridgeClientCode: 1,
        hasNativeVersion: true,
      })
    ).toBe(false);

    // Reddit iOS app (Devvit client=IOS even without "Reddit" in UA) -> HIDE
    expect(
      isMobileBrowserOutsideRedditApp({
        userAgent: iosSafariUa,
        devvitClientName: 'IOS',
        bridgeClientCode: 2,
        hasNativeVersion: true,
      })
    ).toBe(false);

    // Mobile Chrome on reddit.com (Shreddit web bridge=3, no native app client) -> SHOW
    expect(
      isMobileBrowserOutsideRedditApp({
        userAgent: androidWebViewUa,
        bridgeClientCode: 3,
        hasShredditVersion: true,
      })
    ).toBe(true);

    // Desktop Chrome on reddit.com -> HIDE
    expect(
      isMobileBrowserOutsideRedditApp({
        userAgent: desktopUa,
        bridgeClientCode: 3,
        hasShredditVersion: true,
      })
    ).toBe(false);

    // Unknown/ambiguous context (no Devvit Shreddit confirmation) -> HIDE
    expect(
      isMobileBrowserOutsideRedditApp({
        userAgent: androidWebViewUa,
        bridgeClientCode: 0,
      })
    ).toBe(false);
  });

  it('FEATURE: Beat-the-Host celebration, share card, crown/gaps/New-leader UI, host Take-it-back, and max-1 APP lead alerts with bot & opt-out guards', async () => {
    const t0 = Date.UTC(2026, 11, 2, 10, 0, 0);
    const {
      createCustomChallenge,
      joinOrRequestCustomChallenge,
      recordHostCustomFinishWithMeta,
      recordCustomChallengerFinishWithMeta,
    } = await import('../src/server/core/customChallengeStore');
    const { submitCustomChallengeLeadAlertComment } = await import(
      '../src/server/core/redditHelpers'
    );
    const { getOrCreateProfile, updatePlayerPreferences } = await import(
      '../src/server/core/redisStore'
    );

    const hostProf = await getOrCreateProfile({
      userId: 't2_host2',
      username: 'host_u',
      snoovatarUrl: null,
    });
    const challengerProf = await getOrCreateProfile({
      userId: 't2_chal2',
      username: 'speed_u',
      snoovatarUrl: null,
    });
    const thirdProf = await getOrCreateProfile({
      userId: 't2_chal3',
      username: 'turbo_u',
      snoovatarUrl: null,
    });

    const created = await createCustomChallenge({
      host: hostProf,
      mode: 'ghost',
      ruleId: 'classic',
      playerLimit: 5,
      durationMs: 24 * 3_600_000,
      approveJoiners: false,
      dayKey: '2026-12-02',
      nowMs: t0,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    created.challenge.postId = 't3_chalpost2';
    created.challenge.postUrl = 'https://www.reddit.com/r/atoz_1v1_dev/comments/chalpost2/';
    const { saveCustomChallenge } = await import('../src/server/core/customChallengeStore');
    await saveCustomChallenge(created.challenge, t0);

    await recordHostCustomFinishWithMeta({
      challengeId: created.challenge.id,
      hostProfile: hostProf,
      timeMs: 8230,
      accuracyPct: 100,
      keyLog: makeKeyLog(26, 8230),
      dayKey: '2026-12-02',
      nowMs: t0 + 1000,
    });

    await joinOrRequestCustomChallenge({
      challengeId: created.challenge.id,
      user: challengerProf,
      nowMs: t0 + 2000,
    });

    // Challenger beats host: 7.458s vs 8.230s -> 0.772s faster
    const beatRes = await recordCustomChallengerFinishWithMeta({
      challengeId: created.challenge.id,
      user: challengerProf,
      timeMs: 7458,
      completed: true,
      accuracyPct: 100,
      keyLog: makeKeyLog(26, 7458),
      nowMs: t0 + 10_000,
    });
    expect(beatRes.tookLead).toBe(true);
    expect(beatRes.leadChangedToChallenger).toBe(true);
    expect(beatRes.leaderChangedAt).toBe(t0 + 10_000);

    // Host alert fires once as APP mentioning u/host_u; duplicate for same lead change is blocked
    const alert1 = await submitCustomChallengeLeadAlertComment({
      challengeId: created.challenge.id,
      postId: 't3_chalpost2',
      hostUserId: hostProf.userId,
      hostUsername: hostProf.username,
      challengerUserId: challengerProf.userId,
      challengerUsername: challengerProf.username,
      ruleLabel: 'Classic',
      challengerTimeMs: 7458,
      hostTimeMs: 8230,
      leaderChangedAt: beatRes.leaderChangedAt!,
    });
    expect(alert1.posted).toBe(true);
    expect(submitCommentMock).toHaveBeenCalledTimes(1);
    expect(submitCommentMock.mock.calls[0]?.[0]).toMatchObject({
      id: 't3_chalpost2',
      runAs: 'APP',
    });
    expect(submitCommentMock.mock.calls[0]?.[0].text).toContain('u/host_u');
    expect(submitCommentMock.mock.calls[0]?.[0].text).toContain('0.772s');

    const alertDup = await submitCustomChallengeLeadAlertComment({
      challengeId: created.challenge.id,
      postId: 't3_chalpost2',
      hostUserId: hostProf.userId,
      hostUsername: hostProf.username,
      challengerUserId: challengerProf.userId,
      challengerUsername: challengerProf.username,
      ruleLabel: 'Classic',
      challengerTimeMs: 7458,
      hostTimeMs: 8230,
      leaderChangedAt: beatRes.leaderChangedAt!,
    });
    expect(alertDup.posted).toBe(false);
    expect(alertDup.reason).toBe('already_alerted_this_lead');

    // Same #1 improving own time does NOT count as a new lead change
    const improveOwnLead = await recordCustomChallengerFinishWithMeta({
      challengeId: created.challenge.id,
      user: challengerProf,
      timeMs: 7400,
      completed: true,
      accuracyPct: 100,
      keyLog: makeKeyLog(26, 7400),
      nowMs: t0 + 15_000,
    });
    expect(improveOwnLead.leadChangedToChallenger).toBe(false);

    // Bots never trigger alert
    const botAlert = await submitCustomChallengeLeadAlertComment({
      challengeId: created.challenge.id,
      postId: 't3_chalpost2',
      hostUserId: hostProf.userId,
      hostUsername: hostProf.username,
      challengerUserId: 'bot_blitz',
      challengerUsername: 'blitz_bot',
      ruleLabel: 'Classic',
      challengerTimeMs: 6500,
      hostTimeMs: 8230,
      leaderChangedAt: t0 + 20_000,
    });
    expect(botAlert.posted).toBe(false);
    expect(botAlert.reason).toBe('skipped_bot_or_host');

    // Host opt-out in Settings suppresses future lead alerts
    await updatePlayerPreferences({ userId: hostProf.userId, challengeLeadAlerts: false });
    await joinOrRequestCustomChallenge({
      challengeId: created.challenge.id,
      user: thirdProf,
      nowMs: t0 + 25_000,
    });
    const thirdLead = await recordCustomChallengerFinishWithMeta({
      challengeId: created.challenge.id,
      user: thirdProf,
      timeMs: 7120,
      completed: true,
      accuracyPct: 100,
      keyLog: makeKeyLog(26, 7120),
      nowMs: t0 + 30_000,
    });
    expect(thirdLead.leadChangedToChallenger).toBe(true);
    const optedOutAlert = await submitCustomChallengeLeadAlertComment({
      challengeId: created.challenge.id,
      postId: 't3_chalpost2',
      hostUserId: hostProf.userId,
      hostUsername: hostProf.username,
      challengerUserId: thirdProf.userId,
      challengerUsername: thirdProf.username,
      ruleLabel: 'Classic',
      challengerTimeMs: 7120,
      hostTimeMs: 8230,
      leaderChangedAt: thirdLead.leaderChangedAt!,
    });
    expect(optedOutAlert.posted).toBe(false);
    expect(optedOutAlert.reason).toBe('opted_out');

    // Challenge card view within 1h shows banner, New leader tag, gaps, and host beaten view
    const beatenViewWithin1h = buildCustomChallengeView({
      challenge: thirdLead.challenge!,
      viewerUserId: hostProf.userId,
      remainingDailyQuota: 2,
      nowMs: t0 + 40_000,
    });
    expect(beatenViewWithin1h.leaderBannerText).toBe("u/turbo_u beat the host by 1.110s");
    expect(beatenViewWithin1h.isNewLeaderRecent).toBe(true);
    expect(beatenViewWithin1h.standings[0]?.rank).toBe(1);
    expect(beatenViewWithin1h.standings[1]?.gapToFirstMs).toBe(280);
    expect(beatenViewWithin1h.standings[2]?.gapToFirstMs).toBe(1110);

    const { CustomChallengeViewPanel } = await import(
      '../src/client/components/CustomChallengeView'
    );
    const hostBeatenHtml = renderToStaticMarkup(
      createElement(CustomChallengeViewPanel, {
        view: beatenViewWithin1h,
        profile: null,
        loggedIn: true,
        musicEnabled: false,
        onToggleMusic: vi.fn(),
        soundMuted: false,
        onToggleSound: vi.fn(),
        onUpdateView: vi.fn(),
        onPlayRun: vi.fn(),
        onJoinedLiveRoom: vi.fn(),
        onBack: vi.fn(),
        onRequireLogin: vi.fn(),
      })
    );
    expect(hostBeatenHtml).toContain("u/turbo_u beat the host by 1.110s");
    expect(hostBeatenHtml).toContain("You&#x27;ve been beaten by u/turbo_u (7.120s)");
    expect(hostBeatenHtml).toContain('Take it back');
    expect(hostBeatenHtml).toContain('New leader');
    expect(hostBeatenHtml).toContain('+0.280s');
    expect(hostBeatenHtml).toContain('+1.110s');
    expect(hostBeatenHtml).toContain('BEAT HOST');

    // After 1 hour, "New leader" badge disappears
    const beatenViewAfter1h = buildCustomChallengeView({
      challenge: thirdLead.challenge!,
      viewerUserId: hostProf.userId,
      remainingDailyQuota: 2,
      nowMs: t0 + 30_000 + 3_600_001,
    });
    expect(beatenViewAfter1h.isNewLeaderRecent).toBe(false);

    // Challenger ResultView celebration & share text
    const { ResultView } = await import('../src/client/views/ResultView');
    const resultHtml = renderToStaticMarkup(
      createElement(ResultView, {
        result: {
          kind: 'custom-challenge',
          customSession: {
            raceId: 'rc_1',
            challengeId: created.challenge.id,
            mode: 'ghost',
            isHostSetup: false,
            ruleId: 'classic',
            ruleLabel: 'Classic',
            ruleDescription: 'Type A to Z',
            sequence: Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ'),
            limitMs: 30_000,
            clickOnly: false,
            suddenDeath: false,
            blackoutImmediate: false,
            mirrored: false,
            hostUsername: 'host_u',
            hostTimeMs: 8230,
            hostGhost: null,
          },
          data: {
            accepted: true,
            isHostSetup: false,
            isHostReplay: false,
            tookLead: true,
            timeMs: 7458,
            completed: true,
            passed: true,
            beatHost: true,
            deadAtLetter: null,
            reachedIndex: 26,
            totalLetters: 26,
            accuracyPct: 100,
            view: buildCustomChallengeView({
              challenge: beatRes.challenge!,
              viewerUserId: challengerProf.userId,
              remainingDailyQuota: 3,
              nowMs: t0 + 11_000,
            }),
          },
        },
        theme: 'dark',
        audioProfile: 'thock',
        todayPostUrl: 'https://www.reddit.com/r/atoz_1v1_dev/',
        postedResultToday: false,
        onResultPostedToday: vi.fn(),
        onPlayAgain: vi.fn(),
        onOpenBoards: vi.fn(),
        onBackHome: vi.fn(),
      })
    );
    expect(resultHtml).toContain('YOU BEAT THE HOST');
    expect(resultHtml).toContain('7.458s vs 8.230s');
    expect(resultHtml).toContain('0.772s faster');

    // Host retakes #1 -> top banner flips to "Host took the crown back"
    const hostRetake = await recordHostCustomFinishWithMeta({
      challengeId: created.challenge.id,
      hostProfile: hostProf,
      timeMs: 6950,
      accuracyPct: 100,
      keyLog: makeKeyLog(26, 6950),
      dayKey: '2026-12-02',
      nowMs: t0 + 50_000,
    });
    expect(hostRetake.reclaimedCrown).toBe(true);
    const reclaimedView = buildCustomChallengeView({
      challenge: hostRetake.challenge!,
      viewerUserId: hostProf.userId,
      remainingDailyQuota: 2,
      nowMs: t0 + 51_000,
    });
    expect(reclaimedView.leaderBannerText).toBe('Host took the crown back');
    expect(reclaimedView.leaderUserId).toBe(hostProf.userId);
    expect(reclaimedView.hostBeatenByUsername).toBeNull();
  });

  it('AUDIT v0.0.25: prevents sub-2.6s flagged runs and exact-ms ties from misreporting Beat-the-Host gaps', async () => {
    const t0 = Date.UTC(2026, 11, 2, 11, 0, 0);
    const {
      createCustomChallenge,
      joinOrRequestCustomChallenge,
      recordHostCustomFinishWithMeta,
      recordCustomChallengerFinishWithMeta,
    } = await import('../src/server/core/customChallengeStore');
    const { v14Routes } = await import('../src/server/routes/v14Routes');
    const { getOrCreateProfile } = await import('../src/server/core/redisStore');

    const hostProf = await getOrCreateProfile({
      userId: 't2_audit_host',
      username: 'audit_host',
      snoovatarUrl: null,
    });
    const cheaterProf = await getOrCreateProfile({
      userId: 't2_audit_fast',
      username: 'audit_fast',
      snoovatarUrl: null,
    });

    const created = await createCustomChallenge({
      host: hostProf,
      mode: 'ghost',
      ruleId: 'classic',
      playerLimit: 5,
      durationMs: 24 * 3_600_000,
      approveJoiners: false,
      dayKey: '2026-12-02',
      nowMs: t0,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    await recordHostCustomFinishWithMeta({
      challengeId: created.challenge.id,
      hostProfile: hostProf,
      timeMs: 8000,
      accuracyPct: 100,
      keyLog: makeKeyLog(26, 8000),
      dayKey: '2026-12-02',
      nowMs: t0 + 1000,
    });

    await joinOrRequestCustomChallenge({
      challengeId: created.challenge.id,
      user: cheaterProf,
      nowMs: t0 + 2000,
    });

    // Sub-2.6s run via /custom/finish -> flaggedUnverified -> NOT counted as beatHost or #1 alert
    vi.useFakeTimers();
    vi.setSystemTime(t0 + 2500);
    let finRes: Response;
    try {
      currentMockUser = { id: cheaterProf.userId, username: cheaterProf.username };
      const startRes = await v14Routes.request('/custom/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeId: created.challenge.id, isHostSetup: false }),
      });
      expect(startRes.status).toBe(200);
      const { raceId } = (await startRes.json()) as { raceId: string };

      vi.setSystemTime(t0 + 4400);
      finRes = await v14Routes.request('/custom/finish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          raceId,
          keyLog: makeKeyLog(26, 1850),
          mistakes: 0,
          falseStarted: false,
        }),
      });
    } finally {
      vi.useRealTimers();
    }
    expect(finRes.status).toBe(200);
    const finJson = (await finRes.json()) as { beatHost: boolean; passed: boolean; tookLead: boolean };
    expect(finJson.passed).toBe(false);
    expect(finJson.beatHost).toBe(false);
    expect(finJson.tookLead).toBe(false);
    expect(submitCommentMock).not.toHaveBeenCalled();

    // Exact tie at 8000ms renders "Tied #1" instead of "+0.001s"
    const tieFinish = await recordCustomChallengerFinishWithMeta({
      challengeId: created.challenge.id,
      user: cheaterProf,
      timeMs: 8000,
      completed: true,
      accuracyPct: 100,
      keyLog: makeKeyLog(26, 8000),
      nowMs: t0 + 5000,
    });
    const tieView = buildCustomChallengeView({
      challenge: tieFinish.challenge!,
      viewerUserId: hostProf.userId,
      remainingDailyQuota: 2,
      nowMs: t0 + 6000,
    });
    expect(tieView.standings[1]?.gapToFirstMs).toBe(0);
    expect(tieView.hostBeatenByUsername).toBeNull();
    const { CustomChallengeViewPanel } = await import(
      '../src/client/components/CustomChallengeView'
    );
    const tieHtml = renderToStaticMarkup(
      createElement(CustomChallengeViewPanel, {
        view: tieView,
        profile: null,
        loggedIn: true,
        musicEnabled: false,
        onToggleMusic: vi.fn(),
        soundMuted: false,
        onToggleSound: vi.fn(),
        onUpdateView: vi.fn(),
        onPlayRun: vi.fn(),
        onJoinedLiveRoom: vi.fn(),
        onBack: vi.fn(),
        onRequireLogin: vi.fn(),
      })
    );
    expect(tieHtml).toContain('Tied #1');
    expect(tieHtml).not.toContain('+0.001s');
  });
});
