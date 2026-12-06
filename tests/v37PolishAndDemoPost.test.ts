import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BOT_PRESETS } from '../src/shared/bots';
import { APP_VERSION } from '../src/shared/config';
import { getUtcDayKey } from '../src/shared/calendar';
import { ALPHABET } from '../src/shared/sequences';
import { computeAccuracy, createTypingState, processTypingKey } from '../src/shared/typingEngine';

const ROOT = resolve(__dirname, '..');

const kvStore = new Map<string, string>();
const hashStore = new Map<string, Record<string, string>>();
const zsetStore = new Map<string, Map<string, number>>();
let currentMockUser: { id: string; username: string; isMod: boolean } | null = {
  id: 't2_mod',
  username: 'sub_mod',
  isMod: true,
};
let mockPostData: Record<string, unknown> | undefined = undefined;
let mockPostId = 't3_demo1';

const submitCustomPostMock = vi.fn(async (opts: { title: string; postData?: Record<string, unknown> }) => ({
  id: mockPostId,
  authorName: 'atoz-1v1',
  title: opts.title,
  postData: opts.postData,
  sticky: vi.fn(async () => {}),
  unsticky: vi.fn(async () => {}),
}));

vi.mock('@devvit/web/server', () => {
  const getZ = (key: string) => {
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
      set: vi.fn(async (key: string, val: string) => {
        ops.push(() => kvStore.set(key, val));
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
      get postId() {
        return mockPostId;
      },
      get postData() {
        return mockPostData;
      },
      get userId() {
        return currentMockUser?.id;
      },
      get username() {
        return currentMockUser?.username;
      },
    },
    realtime: { send: vi.fn(async () => {}) },
    reddit: {
      submitCustomPost: submitCustomPostMock,
      getCurrentUsername: vi.fn(async () => currentMockUser?.username),
      getSnoovatarUrl: vi.fn(async () => undefined),
      getCurrentUser: vi.fn(async () => {
        if (!currentMockUser) return null;
        return {
          id: currentMockUser.id,
          username: currentMockUser.username,
          getModPermissionsForSubreddit: async () => (currentMockUser?.isMod ? ['all'] : []),
        };
      }),
    },
    redis: {
      watch: vi.fn(async () => makeTx()),
      get: vi.fn(async (k: string) => kvStore.get(k)),
      set: vi.fn(async (k: string, v: string) => {
        kvStore.set(k, v);
        return 'OK';
      }),
      del: vi.fn(async (...keys: string[]) => {
        for (const k of keys) {
          kvStore.delete(k);
          hashStore.delete(k);
          zsetStore.delete(k);
        }
        return keys.length;
      }),
      expire: vi.fn(async () => 1),
      incrBy: vi.fn(async (k: string, delta: number) => {
        const next = Number.parseInt(kvStore.get(k) ?? '0', 10) + delta;
        kvStore.set(k, String(next));
        return next;
      }),
      hGet: vi.fn(async (k: string, field: string) => hashStore.get(k)?.[field]),
      hGetAll: vi.fn(async (k: string) => hashStore.get(k) ?? {}),
      hSet: vi.fn(async (k: string, fields: Record<string, string>) => {
        hashStore.set(k, { ...(hashStore.get(k) ?? {}), ...fields });
        return Object.keys(fields).length;
      }),
      hIncrBy: vi.fn(async (k: string, field: string, delta: number) => {
        const h = hashStore.get(k) ?? {};
        const next = Number.parseInt(h[field] ?? '0', 10) + delta;
        h[field] = String(next);
        hashStore.set(k, h);
        return next;
      }),
      hDel: vi.fn(async () => 0),
      hKeys: vi.fn(async (k: string) => Object.keys(hashStore.get(k) ?? {})),
      mGet: vi.fn(async (keys: string[]) => keys.map((k) => kvStore.get(k) ?? null)),
      zAdd: vi.fn(async (k: string, ...entries: Array<{ member: string; score: number }>) => {
        const z = getZ(k);
        for (const e of entries) z.set(e.member, e.score);
        return entries.length;
      }),
      zRem: vi.fn(async (k: string, members: string[]) => {
        const z = getZ(k);
        let n = 0;
        for (const m of members) if (z.delete(m)) n++;
        return n;
      }),
      zRemRangeByScore: vi.fn(async () => 0),
      zCard: vi.fn(async (k: string) => getZ(k).size),
      zRange: vi.fn(async (k: string, start: number, stop: number) => {
        const sorted = [...getZ(k).entries()].sort((a, b) => a[1] - b[1]);
        const end = stop < 0 ? sorted.length : stop + 1;
        return sorted.slice(start, end).map(([member, score]) => ({ member, score }));
      }),
      zRank: vi.fn(async (k: string, member: string) => {
        const sorted = [...getZ(k).entries()].sort((a, b) => a[1] - b[1]);
        const idx = sorted.findIndex(([m]) => m === member);
        return idx >= 0 ? idx : undefined;
      }),
      zScore: vi.fn(async (k: string, member: string) => getZ(k).get(member)),
    },
  };
});

describe('v0.0.37 Bug fixes, version alignment, and evergreen demo post', () => {
  beforeEach(() => {
    kvStore.clear();
    hashStore.clear();
    zsetStore.clear();
    mockPostData = undefined;
    mockPostId = 't3_demo1';
    currentMockUser = { id: 't2_mod', username: 'sub_mod', isMod: true };
    submitCustomPostMock.mockClear();
  });

  it('aligns APP_VERSION and package.json version', () => {
    const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as {
      version: string;
    };
    expect(APP_VERSION).toBe('0.0.41');
    expect(pkg.version).toBe(APP_VERSION);
  });

  it('shows full Bot Dojo preset names without ellipsis and full usernames on Top 3 & Rankings', () => {
    const homeSrc = readFileSync(resolve(ROOT, 'src', 'client', 'views', 'HomeView.tsx'), 'utf8');
    const boardsSrc = readFileSync(
      resolve(ROOT, 'src', 'client', 'components', 'BoardsView.tsx'),
      'utf8'
    );
    const avatarSrc = readFileSync(
      resolve(ROOT, 'src', 'client', 'components', 'AvatarBadge.tsx'),
      'utf8'
    );

    expect(BOT_PRESETS.map((b) => b.name)).toContain('Rook_BRZ');
    expect(BOT_PRESETS.map((b) => b.name)).toContain('Vanguard_GLD');
    expect(BOT_PRESETS.map((b) => b.name)).toContain('Apex_Zero');

    // Bug #1: Bot Dojo cards no longer wrap bot.name or bot.tagline with truncate
    const dojoBlock = homeSrc.slice(homeSrc.indexOf('bot-dojo-presets'));
    expect(dojoBlock.slice(0, 800)).not.toContain('truncate');

    // Bug #2: AvatarBadge, BoardsView RankedPodium/Mini-boards, and HomeView main podium allow wrapping
    // (Compact More Top 3 cards intentionally use ellipsis truncation per Fix 2)
    expect(avatarSrc).not.toContain('truncate');
    expect(boardsSrc).not.toContain('truncate font-bold text-ink');
    expect(boardsSrc).not.toContain('truncate text-xs font-bold text-ink');
    const mainPodiumBlock = homeSrc.slice(0, homeSrc.indexOf('home-more-boards'));
    expect(mainPodiumBlock).not.toContain('min-w-0 truncate font-bold text-ink');
  });

  it('replaces hardcoded 1v1 corner badge on keyboard with modeBadge and hides/updates for Solo Sprint & Today Solo', () => {
    const kbSrc = readFileSync(
      resolve(ROOT, 'src', 'client', 'components', 'MechanicalKeyboard3D.tsx'),
      'utf8'
    );
    const arenaSrc = readFileSync(resolve(ROOT, 'src', 'client', 'views', 'ArenaView.tsx'), 'utf8');

    expect(kbSrc).toContain('modeBadge');
    expect(kbSrc).toContain('data-testid="keyboard-mode-badge"');
    expect(arenaSrc).toContain("session.race.mode === 'sprint' ? 'SPRINT' : 'SOLO'");
  });

  it('positions Vex / caption banner cleanly out of Home cards with Skip and auto-hides after audio ends', () => {
    const gameSrc = readFileSync(resolve(ROOT, 'src', 'client', 'game.tsx'), 'utf8');
    const soundSrc = readFileSync(
      resolve(ROOT, 'src', 'client', 'engine', 'soundEngine.ts'),
      'utf8'
    );

    expect(gameSrc).toContain('data-testid="voice-caption-banner"');
    expect(gameSrc).toContain('sticky top-0 z-40');
    expect(gameSrc).toContain('data-testid="caption-skip-btn"');
    expect(soundSrc).toContain('this.clearActiveCaption();');
  });

  it('ignores keys during 3-2-1 countdown with 0 errors and 100% accuracy and shows Too early flash', () => {
    const arenaSrc = readFileSync(resolve(ROOT, 'src', 'client', 'views', 'ArenaView.tsx'), 'utf8');
    expect(arenaSrc).toContain('data-testid="countdown-too-early-flash"');
    expect(arenaSrc).toContain('Too early! Wait for GO!');

    let state = createTypingState(ALPHABET, 'countdown');
    for (let i = 0; i < 12; i++) {
      const outcome = processTypingKey(state, ALPHABET[i]!, 100 + i * 50);
      expect(outcome.type).toBe('ignored');
    }
    expect(state.mistakes).toBe(0);
    expect(computeAccuracy(state.cursor, state.mistakes)).toBe(100);
  });

  it('adds clean separators for Placement/Elo, Top 3/played count, and Elo/today across screens', () => {
    const careerSrc = readFileSync(
      resolve(ROOT, 'src', 'client', 'components', 'CareerView.tsx'),
      'utf8'
    );
    const boardsSrc = readFileSync(
      resolve(ROOT, 'src', 'client', 'components', 'BoardsView.tsx'),
      'utf8'
    );

    expect(careerSrc).toContain('{profile.rating} Elo');
    expect(careerSrc).toContain("±0 today");
    expect(careerSrc).toContain('<span className="text-ink-3" aria-hidden="true">·</span>');
    expect(boardsSrc).toContain("{boards[box.id].totalPlayers} played");
    expect(boardsSrc).toContain('<span className="sr-only"> · </span>');
  });

  it('registers mod-only "AtoZ: create demo post" menu item creating an evergreen post that always opens today', async () => {
    const devvitJson = JSON.parse(readFileSync(resolve(ROOT, 'devvit.json'), 'utf8')) as {
      menu: { items: Array<{ label: string; endpoint: string; forUserType: string; location: string }> };
    };
    const demoItem = devvitJson.menu.items.find((i) => i.label === 'AtoZ: create demo post');
    expect(demoItem).toBeDefined();
    expect(demoItem?.forUserType).toBe('moderator');
    expect(demoItem?.location).toBe('subreddit');
    expect(demoItem?.endpoint).toBe('/internal/menu/create-demo');

    const { menu } = await import('../src/server/routes/menu');
    const { DEMO_POST_TITLE } = await import('../src/server/core/post');
    const { api } = await import('../src/server/routes/api');
    const { REDIS_KEYS } = await import('../src/server/core/redisStore');

    expect(DEMO_POST_TITLE).toBe("AtoZ 1v1: Race A to Z. Play today's challenge here");

    // Non-moderator rejected with 403
    currentMockUser = { id: 't2_nonmod', username: 'player_u', isMod: false };
    const forbidden = await menu.request('/create-demo', { method: 'POST' });
    expect(forbidden.status).toBe(403);
    expect(submitCustomPostMock).not.toHaveBeenCalled();

    // Moderator creates evergreen demo post without writing fixed dailyPost/postDay keys
    currentMockUser = { id: 't2_mod', username: 'sub_mod', isMod: true };
    const created = await menu.request('/create-demo', { method: 'POST' });
    expect(created.status).toBe(200);
    const createdJson = (await created.json()) as {
      showToast?: { appearance?: string; text?: string };
      navigateTo?: string;
    };
    expect(createdJson.showToast?.appearance).toBe('success');
    expect(createdJson.navigateTo).toBe('https://reddit.com/r/atoz_1v1_dev/comments/demo1');
    expect(submitCustomPostMock).toHaveBeenCalledTimes(1);
    const callArg = submitCustomPostMock.mock.calls[0]?.[0];
    expect(callArg?.title).toBe("AtoZ 1v1: Race A to Z. Play today's challenge here");
    expect(callArg?.postData).toEqual({ demoPost: true, evergreen: true });
    expect(kvStore.has(REDIS_KEYS.postDay('t3_demo1'))).toBe(false);

    // Even if a stale postDay key were in Redis, evergreen demo post always resolves to todayKey & isPastDayPost=false
    mockPostData = { demoPost: true, evergreen: true };
    kvStore.set(REDIS_KEYS.postDay('t3_demo1'), '2026-11-30');
    const initRes = await api.request('/init', { method: 'GET' });
    expect(initRes.status).toBe(200);
    const initJson = (await initRes.json()) as { postDayKey: string; isPastDayPost: boolean };
    expect(initJson.postDayKey).toBe(getUtcDayKey());
    expect(initJson.isPastDayPost).toBe(false);
  });
});
