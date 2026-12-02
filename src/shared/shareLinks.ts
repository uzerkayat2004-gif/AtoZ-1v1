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

export function isMobileBrowserOutsideRedditApp(
  userAgent?: string
): boolean {
  const ua =
    userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  if (!ua) return false;
  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const isRedditApp = /Reddit/i.test(ua);
  return isMobileUa && !isRedditApp;
}
