import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildPastDaySplashConfig,
  findDeadEndScreens,
  NON_HOME_SCREEN_MANIFEST,
  resolveInitialAppLanding,
} from '../src/shared/navigation';

const kvStore = new Map<string, string>();
const submitCustomPostMock = vi.fn();

vi.mock('@devvit/web/server', () => ({
  context: {
    appName: 'atoz-1v1',
    subredditName: 'atoz_1v1_dev',
  },
  reddit: {
    submitCustomPost: (...args: unknown[]) => submitCustomPostMock(...args),
    submitComment: vi.fn(),
    getCurrentUsername: vi.fn(async () => 'uzkay2525'),
  },
  redis: {
    get: vi.fn(async (k: string) => kvStore.get(k) ?? null),
    set: vi.fn(async (k: string, v: string) => {
      kvStore.set(k, String(v));
      return 'OK';
    }),
    incrBy: vi.fn(async (k: string, delta: number) => {
      const next = Number(kvStore.get(k) ?? '0') + delta;
      kvStore.set(k, String(next));
      return next;
    }),
    del: vi.fn(async (k: string) => (kvStore.delete(k) ? 1 : 0)),
  },
}));

describe('AtoZ v0.0.22 — Past-day routing, No Dead-End Screens & Day Number Consistency', () => {
  beforeEach(() => {
    kvStore.clear();
    submitCustomPostMock.mockReset();
  });

  it('routes past-day post buttons cleanly: View final boards -> final-boards, Play today -> home today (never boards)', () => {
    const splash = buildPastDaySplashConfig('2026-12-01');
    expect(splash.statusLine).toBe('Final results · Dec 1');
    expect(splash.bottomLine).toBe('Final results · Dec 1');
    expect(splash.primaryButtonLabel).toBe('View final boards');
    expect(splash.secondaryButtonLabel).toBe("Play today's challenge");
    expect(splash.show1v1Button).toBe(false);

    // Default open or clicking "View final boards" on a past-day post opens final-boards
    const finalBoardsLanding = resolveInitialAppLanding({
      init: {
        isPastDayPost: true,
        customChallenge: null,
        postCustomChallengeId: null,
      },
      launchIntent: { tab: 'rankings', viewFinalBoards: true },
    });
    expect(finalBoardsLanding).toEqual({ screen: 'final-boards' });

    // Clicking "Play today's challenge" on a past-day post opens Home Today + starts today's run (never Final Boards)
    const playTodayLanding = resolveInitialAppLanding({
      init: {
        isPastDayPost: true,
        customChallenge: null,
        postCustomChallengeId: null,
      },
      launchIntent: { tab: 'today', playToday: true },
    });
    expect(playTodayLanding).toEqual({
      screen: 'home',
      tab: 'today',
      autoStartTodaySolo: true,
    });
  });

  it('walks every non-Home screen and verifies zero dead ends exist (manifest + real component source)', () => {
    expect(NON_HOME_SCREEN_MANIFEST.length).toBeGreaterThanOrEqual(18);
    expect(findDeadEndScreens(NON_HOME_SCREEN_MANIFEST)).toEqual([]);

    // Verify every non-Home view & modal component actually renders Back + Home escape controls
    const componentsRequiringHomeEscape = [
      'src/client/components/BoardsView.tsx',
      'src/client/components/MyChallengesView.tsx',
      'src/client/components/CustomChallengeView.tsx',
      'src/client/components/SettingsModal.tsx',
      'src/client/components/CountryPickerModal.tsx',
      'src/client/components/QueueAndFriendModal.tsx',
      'src/client/components/CupCeremonyModal.tsx',
      'src/client/components/CupWatchModal.tsx',
      'src/client/views/ArenaView.tsx',
      'src/client/views/HomeView.tsx',
      'src/client/game.tsx',
    ];

    for (const relPath of componentsRequiringHomeEscape) {
      const src = fs.readFileSync(path.resolve(relPath), 'utf8');
      const hasHomeNav =
        src.includes('nav-home-btn') || src.includes('ScreenNavBar');
      expect(hasHomeNav, `${relPath} must provide a Home escape button or ScreenNavBar`).toBe(true);
    }

    // Verify game.tsx no longer traps past-day posts in an early-return dead-end without Home
    const gameSrc = fs.readFileSync(path.resolve('src/client/game.tsx'), 'utf8');
    expect(gameSrc).toContain("screen.kind === 'final-boards'");
    expect(gameSrc).toContain('onHome={goHomeScreen}');
  });

  it('preserves existing day numbers so old post title "AtoZ Day 1" and card inside both show Day 1, and new posts match title & postData', async () => {
    const { getOrAssignPostNumber, ensureTodaysDailyPost } = await import(
      '../src/server/core/post'
    );
    const { REDIS_KEYS } = await import('../src/server/core/redisStore');

    // Old Dec 1 post had dayPostNumber('2026-12-01') = '1' (matching title "AtoZ Day 1")
    kvStore.set(REDIS_KEYS.dayPostNumber('2026-12-01'), '1');
    expect(await getOrAssignPostNumber('2026-12-01', false)).toBe(1);

    // New post for Dec 2 assigns a single postNumber shared by both title and postData.postNumber
    submitCustomPostMock.mockResolvedValueOnce({ id: 't3_dec2post' });
    const created = await ensureTodaysDailyPost({
      dayKey: '2026-12-02',
      subredditName: 'atoz_1v1_dev',
    });
    expect(created.created).toBe(true);
    expect(created.postTitle).toContain(`AtoZ Day ${created.postNumber}`);

    const callArg = submitCustomPostMock.mock.calls[0]?.[0] as {
      title: string;
      postData: { dayKey: string; postNumber: number };
    };
    expect(callArg.postData.postNumber).toBe(created.postNumber);
    expect(callArg.title).toContain(`AtoZ Day ${callArg.postData.postNumber}`);
    expect(await getOrAssignPostNumber('2026-12-02', false)).toBe(created.postNumber);
  });
});
