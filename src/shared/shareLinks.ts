import type { DevvitClientPlatform } from './types';
import { formatMs } from './typingEngine';

export const REDDIT_APP_STORE_LINKS = {
  android: 'https://play.google.com/store/apps/details?id=com.reddit.frontpage',
  ios: 'https://apps.apple.com/app/reddit/id1064216828',
} as const;

export const CHALLENGE_JOIN_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CHALLENGE_JOIN_CODE_LENGTH = 6;

const FORBIDDEN_SHARE_URL_RE = /(?:devvit\.net|webview|\/r\/_\/s\/)/i;

export function isForbiddenShareUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  return FORBIDDEN_SHARE_URL_RE.test(raw);
}

export function buildRedditPostPermalink(subredditName: string, postId: string): string {
  const cleanSub = subredditName.trim().replace(/^r\//i, '');
  const cleanPostId = postId.trim().replace(/^t3_/i, '');
  return `https://www.reddit.com/r/${cleanSub}/comments/${cleanPostId}/`;
}

export function sanitizeRedditPermalink(
  rawUrl: string | null | undefined,
  subredditName?: string | null | undefined
): string | null {
  const trimmed = rawUrl?.trim() ?? '';
  if (
    trimmed &&
    /^https:\/\/(?:www\.|old\.|new\.)?reddit\.com\/r\/[^/]+\/comments\/[^/?#]+/i.test(trimmed) &&
    !isForbiddenShareUrl(trimmed)
  ) {
    // Strip any query/hash parameters and normalize to www.reddit.com permalink with trailing slash
    const match = trimmed.match(/\/r\/([^/]+)\/comments\/([^/?#]+)/i);
    if (match?.[1] && match[2]) {
      return buildRedditPostPermalink(match[1], match[2]);
    }
  }
  if (subredditName?.trim()) {
    const cleanSub = subredditName.trim().replace(/^r\//i, '');
    return `https://www.reddit.com/r/${cleanSub}/`;
  }
  return null;
}

export function normalizeChallengeJoinCode(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, CHALLENGE_JOIN_CODE_LENGTH);
}

export function isValidChallengeJoinCode(raw: string | null | undefined): boolean {
  const clean = normalizeChallengeJoinCode(raw);
  return clean.length === CHALLENGE_JOIN_CODE_LENGTH && /^[A-Z0-9]{6}$/.test(clean);
}

export function generateChallengeJoinCode(seed?: string): string {
  const chars = CHALLENGE_JOIN_CODE_ALPHABET;
  let out = '';
  if (seed) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < seed.length; i++) {
      h ^= seed.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    for (let i = 0; i < CHALLENGE_JOIN_CODE_LENGTH; i++) {
      h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
      h = (h + 0x9e3779b9) >>> 0;
      out += chars[h % chars.length]!;
    }
    return out;
  }

  const bytes = new Uint8Array(CHALLENGE_JOIN_CODE_LENGTH);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
    for (let i = 0; i < CHALLENGE_JOIN_CODE_LENGTH; i++) {
      out += chars[bytes[i]! % chars.length]!;
    }
    return out;
  }

  for (let i = 0; i < CHALLENGE_JOIN_CODE_LENGTH; i++) {
    out += chars[Math.floor(Math.random() * chars.length)]!;
  }
  return out;
}

export type CustomChallengeSharePayload = {
  title: string;
  text: string;
  url: string;
  copyLink: string;
  fullShareText: string;
  isPostPermalink: boolean;
};

export function buildCustomChallengeSharePayload(params: {
  title: string;
  ruleLabel: string;
  hostUsername: string;
  hostTimeMs: number | null;
  timeLeftLabel: string;
  postUrl?: string | null | undefined;
  postId?: string | null | undefined;
  joinCode: string;
  mainPostUrl?: string | null | undefined;
  subredditName?: string | null | undefined;
}): CustomChallengeSharePayload {
  const sub = params.subredditName?.trim() || 'atoz_1v1_dev';
  const rawPostUrl =
    params.postUrl ??
    (params.postId ? buildRedditPostPermalink(sub, params.postId) : null);

  const challengePermalink =
    rawPostUrl && !isForbiddenShareUrl(rawPostUrl) && /\/comments\//i.test(rawPostUrl)
      ? sanitizeRedditPermalink(rawPostUrl, sub)
      : null;

  const isPostPermalink = Boolean(
    challengePermalink && /\/comments\/[^/?#]+/i.test(challengePermalink)
  );

  const mainPermalink =
    sanitizeRedditPermalink(params.mainPostUrl, sub) ?? `https://www.reddit.com/r/${sub}/`;

  const targetText =
    params.hostTimeMs !== null ? `${formatMs(params.hostTimeMs)} to beat` : 'Live lobby race';
  const timeLeft = params.timeLeftLabel || 'Open';
  const cleanCode = normalizeChallengeJoinCode(params.joinCode);

  if (isPostPermalink && challengePermalink) {
    const text = `${params.title} — ${params.ruleLabel} · ${targetText} · ${timeLeft}. Best in the Reddit app`;
    return {
      title: params.title,
      text,
      url: challengePermalink,
      copyLink: challengePermalink,
      fullShareText: `${text}\n${challengePermalink}`,
      isPostPermalink: true,
    };
  }

  const fallbackHeader = `Join my AtoZ challenge: code ${cleanCode}`;
  const text = `${fallbackHeader} (${params.ruleLabel} · ${targetText} · ${timeLeft}). Best in the Reddit app`;
  return {
    title: params.title,
    text,
    url: mainPermalink,
    copyLink: `${fallbackHeader}\n${mainPermalink}\nBest in the Reddit app`,
    fullShareText: `${text}\n${mainPermalink}`,
    isPostPermalink: false,
  };
}

export function buildFriendRoomSharePayload(params: {
  code: string;
  todayPostUrl?: string | null | undefined;
  subredditName?: string | null | undefined;
}): {
  title: string;
  text: string;
  url: string;
  copyLink: string;
} {
  const sub = params.subredditName?.trim() || 'atoz_1v1_dev';
  const url =
    sanitizeRedditPermalink(params.todayPostUrl, sub) ?? `https://www.reddit.com/r/${sub}/`;
  const cleanCode = params.code.trim().toUpperCase();
  const title = `AtoZ 1v1 Friend Duel (${cleanCode})`;
  const text = `Join my AtoZ 1v1 lobby: code ${cleanCode}. Best in the Reddit app`;
  return {
    title,
    text,
    url,
    copyLink: `${text}\n${url}`,
  };
}

export type MobileWebDetectionInput = {
  userAgent?: string | undefined;
  devvitClientName?: string | null | undefined;
  bridgeClientCode?: number | null | undefined;
  hasNativeVersion?: boolean | undefined;
  hasShredditVersion?: boolean | undefined;
  serverClientPlatform?: DevvitClientPlatform | null | undefined;
};

type BridgeInspectShape = {
  client?: number;
  nativeVersion?: unknown;
  shredditVersion?: unknown;
};

function readRawBridgeFromWindow(): BridgeInspectShape | null {
  const g = globalThis as {
    window?: { name?: string };
    location?: { hash?: string };
  };
  try {
    const winName = g.window?.name;
    if (typeof winName === 'string' && winName.trim().startsWith('{')) {
      const parsed = JSON.parse(winName) as BridgeInspectShape;
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // ignore malformed window.name
  }
  try {
    const hash = g.location?.hash;
    if (typeof hash === 'string' && hash.length > 1) {
      const decoded = decodeURIComponent(hash.slice(1));
      if (decoded.trim().startsWith('{')) {
        const parsed = JSON.parse(decoded) as BridgeInspectShape;
        if (parsed && typeof parsed === 'object') return parsed;
      }
    }
  } catch {
    // ignore malformed location.hash
  }
  return null;
}

export function readDevvitClientSignalsFromRuntime(
  serverClientPlatform?: DevvitClientPlatform | null | undefined
): MobileWebDetectionInput {
  const g = globalThis as {
    devvit?: {
      context?: {
        client?: { name?: string; version?: unknown } | undefined;
      };
    };
    navigator?: { userAgent?: string };
  };
  const bridge = readRawBridgeFromWindow();
  const ua = typeof g.navigator?.userAgent === 'string' ? g.navigator.userAgent : '';
  return {
    userAgent: ua,
    devvitClientName: g.devvit?.context?.client?.name ?? null,
    bridgeClientCode: typeof bridge?.client === 'number' ? bridge.client : null,
    hasNativeVersion: Boolean(g.devvit?.context?.client?.version || bridge?.nativeVersion),
    hasShredditVersion: Boolean(bridge?.shredditVersion),
    serverClientPlatform: serverClientPlatform ?? null,
  };
}

/**
 * Classifies Devvit's host runtime platform from official Devvit context & bridge signals.
 * Bridge client enum (@devvit/protos): 1 = ANDROID, 2 = IOS, 3 = SHREDDIT, 0 = UNSPECIFIED.
 */
export function resolveDevvitClientPlatform(
  signals: MobileWebDetectionInput
): DevvitClientPlatform {
  const name = signals.devvitClientName?.trim().toUpperCase();
  const ua = signals.userAgent ?? '';

  if (name === 'ANDROID' || signals.bridgeClientCode === 1 || signals.serverClientPlatform === 'android-app') {
    return 'android-app';
  }
  if (name === 'IOS' || signals.bridgeClientCode === 2 || signals.serverClientPlatform === 'ios-app') {
    return 'ios-app';
  }
  if (signals.hasNativeVersion || /Reddit(?:App)?/i.test(ua)) {
    return /Android/i.test(ua) ? 'android-app' : 'ios-app';
  }
  if (
    signals.bridgeClientCode === 3 ||
    signals.hasShredditVersion ||
    signals.serverClientPlatform === 'shreddit-web'
  ) {
    return 'shreddit-web';
  }
  return 'unknown';
}

/**
 * Shows the "Open in Reddit app" banner ONLY when we are certain the user is
 * viewing on a mobile web browser (e.g. Chrome/Safari on reddit.com Shreddit).
 * Returns false inside Reddit Android/iOS native apps, on desktop, or whenever
 * Devvit platform signals are absent/ambiguous.
 */
export function isMobileBrowserOutsideRedditApp(
  input?: string | MobileWebDetectionInput
): boolean {
  const signals: MobileWebDetectionInput =
    typeof input === 'string'
      ? { ...readDevvitClientSignalsFromRuntime(), userAgent: input }
      : input ?? readDevvitClientSignalsFromRuntime();

  const platform = resolveDevvitClientPlatform(signals);
  if (platform !== 'shreddit-web') {
    return false;
  }

  const ua = signals.userAgent ?? '';
  if (!ua) return false;
  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const isRedditAppUa = /Reddit(?:App)?/i.test(ua);
  return isMobileUa && !isRedditAppUa;
}
