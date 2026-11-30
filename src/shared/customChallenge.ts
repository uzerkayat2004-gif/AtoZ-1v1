import { formatLocalAndUtcTime } from './calendar';
import { PAR_MS } from './par';
import { ALPHABET } from './sequences';
import { evaluateTwistKeyLog } from './twists';
import type {
  CustomChallenge,
  CustomChallengeDurationHours,
  CustomChallengeJoinStatus,
  CustomChallengeLimit,
  CustomChallengeParticipant,
  CustomChallengeRuleId,
  CustomChallengeRuleSpec,
  CustomChallengeView,
  KeyLogEntry,
} from './types';

export const CUSTOM_CHALLENGE_DAILY_LIMIT = 3;
export const CUSTOM_CHALLENGE_HOST_ONLINE_MS = 90_000;

export const CUSTOM_CHALLENGE_LIMIT_OPTIONS: readonly CustomChallengeLimit[] = [
  5,
  10,
  25,
  null,
] as const;

export const CUSTOM_CHALLENGE_DURATION_OPTIONS: readonly CustomChallengeDurationHours[] = [
  1,
  6,
  24,
] as const;

export const CUSTOM_CHALLENGE_RULES: readonly CustomChallengeRuleSpec[] = [
  {
    id: 'classic',
    label: 'A–Z',
    description: 'Classic A to Z sprint.',
    clickOnly: false,
    suddenDeath: false,
    blackoutImmediate: false,
    mirrored: false,
    limitMs: 30_000,
    parMs: PAR_MS.classic,
  },
  {
    id: 'reverse',
    label: 'Z–A',
    description: 'Type Z to A backward.',
    clickOnly: false,
    suddenDeath: false,
    blackoutImmediate: false,
    mirrored: false,
    limitMs: 30_000,
    parMs: PAR_MS.reverse,
  },
  {
    id: 'skip',
    label: 'Skip',
    description: 'Every second letter (A C E G ... Y).',
    clickOnly: false,
    suddenDeath: false,
    blackoutImmediate: false,
    mirrored: false,
    limitMs: 25_000,
    parMs: PAR_MS.skip,
  },
  {
    id: 'vowel-free',
    label: 'Vowel-free',
    description: 'Consonants only — skip A E I O U.',
    clickOnly: false,
    suddenDeath: false,
    blackoutImmediate: false,
    mirrored: false,
    limitMs: 30_000,
    parMs: PAR_MS['vowel-free'],
  },
  {
    id: 'blackout',
    label: 'No letters visible',
    description: 'Click/tap only — blank keycaps from memory.',
    clickOnly: true,
    suddenDeath: false,
    blackoutImmediate: true,
    mirrored: false,
    limitMs: 45_000,
    parMs: PAR_MS.blackout,
  },
  {
    id: 'mirror',
    label: 'Mirror',
    description: 'Click/tap only — keyboard flipped left to right.',
    clickOnly: true,
    suddenDeath: false,
    blackoutImmediate: false,
    mirrored: true,
    limitMs: 45_000,
    parMs: PAR_MS.mirror,
  },
  {
    id: 'sudden-death',
    label: 'Sudden Death',
    description: 'Classic A to Z — one wrong key ends the run.',
    clickOnly: false,
    suddenDeath: true,
    blackoutImmediate: false,
    mirrored: false,
    limitMs: 30_000,
    parMs: PAR_MS['sudden-death'],
  },
] as const;

export function getCustomChallengeRule(ruleId: CustomChallengeRuleId): CustomChallengeRuleSpec {
  return CUSTOM_CHALLENGE_RULES.find((r) => r.id === ruleId) ?? CUSTOM_CHALLENGE_RULES[0]!;
}

export function getCustomChallengeSequence(ruleId: CustomChallengeRuleId): string[] {
  if (ruleId === 'reverse') return [...ALPHABET].reverse();
  if (ruleId === 'skip') return ALPHABET.filter((_, idx) => idx % 2 === 0);
  if (ruleId === 'vowel-free') return ALPHABET.filter((ch) => !'AEIOU'.includes(ch));
  return [...ALPHABET];
}

export function formatCustomChallengeTitle(hostUsername: string, ruleLabel: string): string {
  return `u/${hostUsername} challenges you: ${ruleLabel}`;
}

export function getCustomChallengeJoinedCount(challenge: CustomChallenge): number {
  return Object.values(challenge.participants).filter(
    (p) => p.userId !== challenge.hostUserId && p.status === 'approved'
  ).length;
}

export function formatCustomChallengeSlotsLabel(
  joinedCount: number,
  playerLimit: CustomChallengeLimit
): string {
  return playerLimit !== null ? `${joinedCount}/${playerLimit} joined` : `${joinedCount} joined`;
}

export function evaluateCustomChallengeKeyLog(params: {
  rule: CustomChallengeRuleSpec;
  sequence: readonly string[];
  keyLog: KeyLogEntry[];
}): { suddenDeathDied: boolean; deadAtLetter: string | null; reachedIndex: number } {
  return evaluateTwistKeyLog({
    twist: { suddenDeath: params.rule.suddenDeath },
    sequence: params.sequence,
    keyLog: params.keyLog,
  });
}

export function buildCustomChallengeView(params: {
  challenge: CustomChallenge;
  viewerUserId: string | null;
  remainingDailyQuota: number;
  nowMs?: number | undefined;
}): CustomChallengeView {
  const { challenge, viewerUserId, remainingDailyQuota } = params;
  const nowMs = params.nowMs ?? Date.now();
  const joinedCount = getCustomChallengeJoinedCount(challenge);
  const isFull =
    challenge.playerLimit !== null && joinedCount >= challenge.playerLimit;
  const isExpired = nowMs >= challenge.expiresAt;
  const isClosed = challenge.status === 'closed' || isFull || isExpired;
  const hostOnline =
    challenge.status !== 'closed' &&
    nowMs - challenge.hostLastActiveAt <= CUSTOM_CHALLENGE_HOST_ONLINE_MS;

  const viewerIsHost = Boolean(viewerUserId && viewerUserId === challenge.hostUserId);
  const participant = viewerUserId ? challenge.participants[viewerUserId] : undefined;
  const viewerJoinStatus: CustomChallengeJoinStatus = participant ? participant.status : 'none';

  const pendingParticipants: CustomChallengeParticipant[] = Object.values(challenge.participants)
    .filter((p) => p.status === 'pending')
    .sort((a, b) => a.requestedAt - b.requestedAt);

  const sortedEntries = [...challenge.entries].sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? -1 : 1;
    const at = a.bestTimeMs ?? Number.MAX_SAFE_INTEGER;
    const bt = b.bestTimeMs ?? Number.MAX_SAFE_INTEGER;
    if (at !== bt) return at - bt;
    return a.updatedAt - b.updatedAt;
  });

  const standings = sortedEntries.map((entry, idx) => ({
    ...entry,
    rank: idx + 1,
  }));

  const viewerEntry = viewerUserId
    ? challenge.entries.find((e) => e.userId === viewerUserId)
    : undefined;

  const rest = { ...challenge };
  delete (rest as { entries?: unknown }).entries;

  return {
    challenge: rest,
    title: formatCustomChallengeTitle(challenge.hostUsername, challenge.ruleLabel),
    slotsLabel: formatCustomChallengeSlotsLabel(joinedCount, challenge.playerLimit),
    joinedCount,
    isFull,
    isExpired,
    isClosed,
    hostOnline,
    viewerIsHost,
    viewerJoinStatus,
    viewerBestTimeMs: viewerEntry?.bestTimeMs ?? null,
    viewerLiveInviteRoomCode:
      viewerUserId && challenge.liveInviteRoomByUser
        ? (challenge.liveInviteRoomByUser[viewerUserId] ?? null)
        : null,
    pendingParticipants,
    standings,
    remainingDailyQuota: Math.max(0, remainingDailyQuota),
  };
}

export function formatCustomChallengeExpiryLabel(expiresAt: number): string {
  return formatLocalAndUtcTime(expiresAt);
}
