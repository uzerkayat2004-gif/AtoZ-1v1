import { redis } from '@devvit/web/server';
import { getUtcDayKey, getYesterdayDayKey } from '../../shared/calendar';
import { ALPHABET } from '../../shared/sequences';
import { extractOffsetsFromKeyLog } from '../../shared/ghosts';
import { validateKeyLog } from '../../shared/validation';
import {
  buildBotCupSitting,
  buildBotRoundScheduleForCup,
  buildInitialCupGroups,
  canReceiveCupChampionRewards,
  createPlayoffScaffold,
  determineCupBracketSize,
  determineCupGroupCount,
  extractOffsetsFromBotSchedule,
  getCupPhaseAtTime,
  getCupWindowSchedule,
  resolveCupSeriesMatch,
  resolveGslGroupStep,
  resolvePlayoffBracketStep,
} from '../../shared/cup';
import { computeAccuracy } from '../../shared/typingEngine';
import type {
  CupBracketSize,
  CupFinishMatchRequest,
  CupFinishMatchResponse,
  CupGroup,
  CupMatch,
  CupParticipant,
  CupPhase,
  CupSittingRecord,
  CupStartMatchResponse,
  CupSummary,
  CupTournamentView,
  GhostRun,
  PlayerProfile,
} from '../../shared/types';
import { BOARD_CONFIG } from '../../shared/config';
import { awardCupChampionFlair } from './redditHelpers';
import {
  REDIS_KEYS,
  createRandomId,
  incrementCupChampionWin,
  incrementCupPodium,
  markPlayerRacedToday,
  recordFlaggedRun,
  tryAcquireAtomicLock,
} from './redisStore';

type StoredCupDay = {
  dayKey: string;
  phase: CupPhase;
  bracketSize: CupBracketSize;
  groupsLocked: boolean;
  entrants: Omit<CupParticipant, 'seed' | 'groupIndex'>[];
  groups: CupGroup[];
  playoffMatches: CupMatch[];
  sittings: Record<string, CupSittingRecord>;
  champion: CupParticipant | null;
  championRewardApplied: boolean;
  updatedAt: number;
};

type YesterdayChampRecord = {
  dayKey: string;
  username: string;
  isBot: boolean;
};

const CUP_TTL_SEC = BOARD_CONFIG.dailyKeyTtlSec;

async function getBestHumanMsToday(dayKey: string): Promise<number | null> {
  try {
    const top = await redis.zRange(REDIS_KEYS.lbSolo(dayKey), 0, 0, { by: 'rank' });
    const score = top[0]?.score;
    return typeof score === 'number' && Number.isFinite(score) && score > 0
      ? Math.floor(score)
      : null;
  } catch {
    return null;
  }
}

async function readStoredCupDay(dayKey: string): Promise<StoredCupDay | null> {
  const raw = await redis.get(REDIS_KEYS.cupState(dayKey));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredCupDay;
  } catch {
    return null;
  }
}

async function writeStoredCupDay(state: StoredCupDay): Promise<void> {
  await redis.set(REDIS_KEYS.cupState(state.dayKey), JSON.stringify(state), {
    expiration: new Date(Date.now() + CUP_TTL_SEC * 1000),
  });
}

async function acquireCupLock(dayKey: string): Promise<boolean> {
  const lockKey = REDIS_KEYS.cupLock(dayKey);
  for (let i = 0; i < 12; i++) {
    const acquired = await tryAcquireAtomicLock(lockKey, 12);
    if (acquired) return true;
    await new Promise((r) => setTimeout(r, 60));
  }
  return false;
}

async function releaseCupLock(dayKey: string): Promise<void> {
  await redis.del(REDIS_KEYS.cupLock(dayKey)).catch(() => undefined);
}

function makeInitialStoredCup(dayKey: string, nowMs: number): StoredCupDay {
  const bracketSize: CupBracketSize = 4;
  const info = getCupPhaseAtTime(dayKey, nowMs, bracketSize);
  return {
    dayKey,
    phase: info.phase,
    bracketSize,
    groupsLocked: false,
    entrants: [],
    groups: [],
    playoffMatches: [],
    sittings: {},
    champion: null,
    championRewardApplied: false,
    updatedAt: nowMs,
  };
}

async function applyCupProgression(
  state: StoredCupDay,
  nowMs: number
): Promise<StoredCupDay> {
  const next: StoredCupDay = {
    ...state,
    entrants: [...state.entrants],
    groups: [...state.groups],
    playoffMatches: [...state.playoffMatches],
    sittings: { ...state.sittings },
  };

  const preLockSchedule = getCupWindowSchedule(next.dayKey, next.bracketSize);
  const joinEndAt = preLockSchedule.find((w) => w.phase === 'joining')!.endAt;

  // Lock sign-ups and build GSL groups + adaptive playoff bracket at reset +6h
  if (!next.groupsLocked && nowMs >= joinEndAt) {
    const { groups, bracketSize } = buildInitialCupGroups({
      dayKey: next.dayKey,
      humans: next.entrants,
    });
    next.groups = groups;
    next.bracketSize = bracketSize;
    next.playoffMatches = createPlayoffScaffold(next.dayKey, bracketSize);
    next.groupsLocked = true;
    console.info(
      `[cup] Groups locked for ${next.dayKey}: humans=${next.entrants.length} groups=${groups.length} playoffSize=${bracketSize}`
    );
  } else if (!next.groupsLocked) {
    next.bracketSize = determineCupBracketSize(
      determineCupGroupCount(next.entrants.length)
    );
  }

  const bestHumanMsToday = await getBestHumanMsToday(next.dayKey);

  if (next.groupsLocked) {
    const postLockSchedule = getCupWindowSchedule(next.dayKey, next.bracketSize);
    const groupEndAt = postLockSchedule.find((w) => w.phase === 'groups')!.endAt;
    const forceCloseGroups = nowMs >= groupEndAt;

    next.groups = next.groups.map((g) =>
      resolveGslGroupStep({
        group: g,
        forceCloseForfeits: forceCloseGroups,
        bestHumanMsToday,
        sittings: next.sittings,
        onAdvanceLog: (msg) => console.info(msg),
      })
    );

    const playoffRes = resolvePlayoffBracketStep({
      groups: next.groups,
      playoffMatches: next.playoffMatches,
      bracketSize: next.bracketSize,
      nowMs,
      bestHumanMsToday,
      sittings: next.sittings,
      onAdvanceLog: (msg) => console.info(msg),
    });
    next.playoffMatches = playoffRes.playoffMatches;
    next.champion = playoffRes.champion;
  }

  let pendingChampFlair: { userId: string; username: string } | null = null;

  if (next.champion && !next.championRewardApplied) {
    const wonRewardLock = await tryAcquireAtomicLock(
      `cup:rewardLock:${next.dayKey}`,
      BOARD_CONFIG.dailyKeyTtlSec * 4
    );
    next.championRewardApplied = true;
    if (wonRewardLock) {
      const champRecord: YesterdayChampRecord = {
        dayKey: next.dayKey,
        username: next.champion.username,
        isBot: next.champion.isBot,
      };
      await redis.set(REDIS_KEYS.cupYesterdayChamp(next.dayKey), JSON.stringify(champRecord), {
        expiration: new Date(Date.now() + BOARD_CONFIG.dailyKeyTtlSec * 4 * 1000),
      });

      if (canReceiveCupChampionRewards(next.champion)) {
        await incrementCupChampionWin(next.champion.userId, nowMs);
        await incrementCupPodium(next.champion.userId);
        pendingChampFlair = {
          userId: next.champion.userId,
          username: next.champion.username,
        };
        console.info(`[cup] Champion crowned for ${next.dayKey}: u/${next.champion.username}`);
      } else {
        console.info(
          `[cup] Bots took the Cup for ${next.dayKey} (${next.champion.username}); no Champion flair/win awarded`
        );
      }

      // Credit Top-3 podium finishes for runner-up and semifinalists
      const finalMatch = next.playoffMatches.find((m) => m.roundKind === 'final');
      const semiMatches = next.playoffMatches.filter((m) => m.roundKind === 'semis');
      const podiumIds = new Set<string>();
      if (finalMatch?.p1 && finalMatch.p2 && finalMatch.winnerUserId) {
        const runnerUp =
          finalMatch.p1.userId === finalMatch.winnerUserId ? finalMatch.p2 : finalMatch.p1;
        if (!runnerUp.isBot) podiumIds.add(runnerUp.userId);
      }
      for (const sm of semiMatches) {
        if (sm.p1 && sm.p2 && sm.winnerUserId) {
          const loser = sm.p1.userId === sm.winnerUserId ? sm.p2 : sm.p1;
          if (!loser.isBot) podiumIds.add(loser.userId);
        }
      }
      for (const uid of podiumIds) {
        await incrementCupPodium(uid);
      }
    }
  }

  const windowPhase = getCupPhaseAtTime(next.dayKey, nowMs, next.bracketSize);
  next.phase = next.champion ? 'finished' : windowPhase.phase;
  next.updatedAt = nowMs;
  if (pendingChampFlair) {
    // External Reddit flair call runs non-blocking so lock release isn't delayed
    void awardCupChampionFlair({
      userId: pendingChampFlair.userId,
      username: pendingChampFlair.username,
      isBot: false,
    }).catch(() => undefined);
  }
  return next;
}

async function mutateCupAtomic(
  dayKey: string,
  nowMs: number,
  mutator: (state: StoredCupDay) => StoredCupDay | Promise<StoredCupDay>
): Promise<StoredCupDay> {
  const locked = await acquireCupLock(dayKey);
  if (!locked) {
    throw new Error('Daily Cup is busy updating — please retry in a moment.');
  }
  try {
    const existing = (await readStoredCupDay(dayKey)) ?? makeInitialStoredCup(dayKey, nowMs);
    const updated = await mutator(existing);
    const progressed = await applyCupProgression(updated, nowMs);
    await writeStoredCupDay(progressed);
    return progressed;
  } finally {
    await releaseCupLock(dayKey);
  }
}

export async function syncCupStateForDay(
  dayKey: string,
  nowMs: number = Date.now()
): Promise<StoredCupDay> {
  const existing = await readStoredCupDay(dayKey);
  const todayKey = getUtcDayKey(nowMs);
  if (!existing) {
    // Do NOT create/write fake past or future bot Cups on GET requests for non-today dates
    if (dayKey !== todayKey) {
      return makeInitialStoredCup(dayKey, nowMs);
    }
    return mutateCupAtomic(dayKey, nowMs, (s) => s);
  }
  if (dayKey !== todayKey) {
    return existing;
  }
  const expectedWindow = getCupPhaseAtTime(dayKey, nowMs, existing.bracketSize);
  const preLockSchedule = getCupWindowSchedule(dayKey, existing.bracketSize);
  const joinEndAt = preLockSchedule.find((w) => w.phase === 'joining')!.endAt;
  const needsLock = !existing.groupsLocked && nowMs >= joinEndAt;
  const needsAdvance =
    needsLock ||
    (!existing.champion && expectedWindow.phase !== existing.phase) ||
    (!existing.champion && expectedWindow.phase === 'finished');

  if (!needsAdvance) {
    return existing;
  }
  return mutateCupAtomic(dayKey, nowMs, (s) => s);
}

async function readYesterdayChamp(dayKey: string): Promise<YesterdayChampRecord | null> {
  const yesterdayKey = getYesterdayDayKey(dayKey);
  const raw = await redis.get(REDIS_KEYS.cupYesterdayChamp(yesterdayKey));
  if (raw) {
    try {
      return JSON.parse(raw) as YesterdayChampRecord;
    } catch {
      return null;
    }
  }
  // Fallback: check stored cup state for yesterday if champion existed
  const yCup = await readStoredCupDay(yesterdayKey);
  if (yCup?.champion) {
    return {
      dayKey: yesterdayKey,
      username: yCup.champion.username,
      isBot: yCup.champion.isBot,
    };
  }
  return null;
}

function findMatchInState(state: StoredCupDay, matchId: string): CupMatch | null {
  for (const g of state.groups) {
    const m = g.matches.find((item) => item.matchId === matchId);
    if (m) return m;
  }
  return state.playoffMatches.find((item) => item.matchId === matchId) ?? null;
}

function replaceMatchInState(state: StoredCupDay, updatedMatch: CupMatch): StoredCupDay {
  const groups = state.groups.map((g) => {
    const idx = g.matches.findIndex((item) => item.matchId === updatedMatch.matchId);
    if (idx < 0) return g;
    const nextMatches = [...g.matches] as CupGroup['matches'];
    nextMatches[idx] = updatedMatch;
    return { ...g, matches: nextMatches };
  });
  const playoffMatches = state.playoffMatches.map((m) =>
    m.matchId === updatedMatch.matchId ? updatedMatch : m
  );
  return { ...state, groups, playoffMatches };
}

function findViewerActiveMatch(
  state: StoredCupDay,
  viewerId: string | null,
  nowMs: number
): CupMatch | null {
  if (!viewerId) return null;
  const allMatches: CupMatch[] = [
    ...state.groups.flatMap((g) => g.matches),
    ...state.playoffMatches,
  ];

  // Prioritize matches ready to play right now inside open window
  const playable = allMatches.find(
    (m) =>
      m.status !== 'finished' &&
      (m.p1?.userId === viewerId || m.p2?.userId === viewerId) &&
      !m.playedBy.includes(viewerId) &&
      nowMs >= m.windowStartAt &&
      nowMs < m.windowEndAt
  );
  if (playable) return playable;

  // Otherwise show waiting-p2 or upcoming pending match involving viewer
  return (
    allMatches.find(
      (m) =>
        m.status !== 'finished' &&
        (m.p1?.userId === viewerId || m.p2?.userId === viewerId)
    ) ?? null
  );
}

function isViewerEliminated(state: StoredCupDay, viewerId: string | null): boolean {
  if (!viewerId || !state.groupsLocked) return false;
  const joined = state.entrants.some((e) => e.userId === viewerId);
  if (!joined) return false;
  if (state.champion?.userId === viewerId) return false;

  const hasActiveOrPending = [...state.groups.flatMap((g) => g.matches), ...state.playoffMatches].some(
    (m) => m.status !== 'finished' && (m.p1?.userId === viewerId || m.p2?.userId === viewerId)
  );
  if (hasActiveOrPending) return false;

  return true;
}

export async function getCupSummaryForInit(
  dayKey: string,
  viewerId: string | null,
  nowMs: number = Date.now()
): Promise<CupSummary> {
  const [state, yesterdayChamp] = await Promise.all([
    syncCupStateForDay(dayKey, nowMs),
    readYesterdayChamp(dayKey),
  ]);
  const windows = getCupWindowSchedule(dayKey, state.bracketSize);
  const currentWindow =
    state.phase !== 'finished'
      ? windows.find((w) => w.phase === state.phase) ?? getCupPhaseAtTime(dayKey, nowMs, state.bracketSize)
      : getCupPhaseAtTime(dayKey, nowMs, state.bracketSize);
  const finalMatch = state.playoffMatches.find((m) => m.roundKind === 'final') ?? null;
  const activeMatch = findViewerActiveMatch(state, viewerId, nowMs);
  const viewerHasPlayableMatch = Boolean(
    activeMatch &&
      viewerId &&
      activeMatch.p1 &&
      activeMatch.p2 &&
      !activeMatch.playedBy.includes(viewerId) &&
      nowMs >= activeMatch.windowStartAt &&
      nowMs < activeMatch.windowEndAt
  );

  const topPodium: NonNullable<CupSummary['topPodium']> = [];
  const seenPodium = new Set<string>();
  const pushPodium = (p: CupParticipant | null | undefined, placeLabel: string, displayValue: string) => {
    if (!p || seenPodium.has(p.userId)) return;
    seenPodium.add(p.userId);
    topPodium.push({
      placeLabel,
      userId: p.userId,
      username: p.username,
      snoovatarUrl: p.snoovatarUrl,
      isBot: p.isBot,
      displayValue,
    });
  };

  if (state.champion) {
    pushPodium(state.champion, '#1', 'Champion');
  }
  if (finalMatch?.winnerUserId && finalMatch.p1 && finalMatch.p2) {
    const runnerUp =
      finalMatch.winnerUserId === finalMatch.p1.userId ? finalMatch.p2 : finalMatch.p1;
    pushPodium(runnerUp, '#2', 'Finalist');
  }
  for (const sf of state.playoffMatches) {
    if (sf.roundKind !== 'semis' || !sf.winnerUserId || !sf.p1 || !sf.p2) continue;
    const semiLoser = sf.winnerUserId === sf.p1.userId ? sf.p2 : sf.p1;
    pushPodium(semiLoser, '#3', 'Semifinalist');
  }

  return {
    dayKey,
    phase: state.phase,
    phaseLabel: state.champion ? 'Cup Decided' : currentWindow.label,
    bracketSize: state.bracketSize,
    entrantCount: state.entrants.length,
    joined: viewerId ? state.entrants.some((e) => e.userId === viewerId) : false,
    canJoin: state.phase === 'joining' && !state.groupsLocked,
    windowStartAt: currentWindow.startAt,
    windowEndAt: currentWindow.endAt,
    champion: state.champion,
    yesterdayChampion: yesterdayChamp,
    grandFinalMatchId: finalMatch?.matchId ?? null,
    grandFinalReadyToWatch: Boolean(finalMatch && finalMatch.status === 'finished' && finalMatch.canWatch),
    viewerHasPlayableMatch,
    topPodium: topPodium.slice(0, 4),
  };
}

export async function getCupTournamentView(
  dayKey: string,
  viewerId: string | null,
  nowMs: number = Date.now()
): Promise<CupTournamentView> {
  const [state, yesterdayChamp] = await Promise.all([
    syncCupStateForDay(dayKey, nowMs),
    readYesterdayChamp(dayKey),
  ]);
  const windows = getCupWindowSchedule(dayKey, state.bracketSize);
  const currentWindow = getCupPhaseAtTime(dayKey, nowMs, state.bracketSize);
  const finalMatch = state.playoffMatches.find((m) => m.roundKind === 'final') ?? null;

  return {
    dayKey,
    serverNow: nowMs,
    phase: state.phase,
    phaseLabel: state.champion ? 'Cup Decided' : currentWindow.label,
    bracketSize: state.bracketSize,
    entrants: state.entrants.map((e, i) => ({
      ...e,
      seed: i + 1,
      isBot: false,
    })),
    groups: state.groups,
    playoffMatches: state.playoffMatches,
    windows,
    joined: viewerId ? state.entrants.some((e) => e.userId === viewerId) : false,
    canJoin: state.phase === 'joining' && !state.groupsLocked,
    viewerActiveMatch: findViewerActiveMatch(state, viewerId, nowMs),
    viewerEliminated: isViewerEliminated(state, viewerId),
    champion: state.champion,
    yesterdayChampion: yesterdayChamp,
    grandFinalReadyToWatch: Boolean(finalMatch && finalMatch.status === 'finished' && finalMatch.canWatch),
    grandFinalMatchId: finalMatch?.matchId ?? null,
  };
}

export async function joinTodaysCup(
  dayKey: string,
  profile: PlayerProfile,
  nowMs: number = Date.now()
): Promise<{ ok: true; view: CupTournamentView } | { ok: false; error: string }> {
  if (dayKey !== getUtcDayKey(nowMs)) {
    return {
      ok: false,
      error: "You can only join today's Daily Cup.",
    };
  }
  const state = await syncCupStateForDay(dayKey, nowMs);
  if (state.groupsLocked || state.phase !== 'joining') {
    return {
      ok: false,
      error: "Today's Cup groups are already locked. Join tomorrow after 00:00 UTC!",
    };
  }

  await mutateCupAtomic(dayKey, nowMs, (current) => {
    if (current.groupsLocked) return current;
    if (current.entrants.some((e) => e.userId === profile.userId)) {
      return current;
    }
    return {
      ...current,
      entrants: [
        ...current.entrants,
        {
          userId: profile.userId,
          username: profile.username,
          snoovatarUrl: profile.snoovatarUrl,
          countryCode: profile.countryCode,
          rating: profile.rating,
          isBot: false,
        },
      ],
    };
  });

  const view = await getCupTournamentView(dayKey, profile.userId, nowMs);
  return { ok: true, view };
}

export async function startCupMatchSession(
  dayKey: string,
  matchId: string,
  profile: PlayerProfile,
  nowMs: number = Date.now()
): Promise<{ ok: true; session: CupStartMatchResponse } | { ok: false; error: string }> {
  if (dayKey !== getUtcDayKey(nowMs)) {
    return { ok: false, error: 'You can only play matches in today\'s Daily Cup.' };
  }
  const state = await syncCupStateForDay(dayKey, nowMs);
  const match = findMatchInState(state, matchId);
  if (!match) {
    return { ok: false, error: 'Cup match not found.' };
  }
  if (!match.p1 || !match.p2) {
    return { ok: false, error: 'Opponent not seeded yet.' };
  }
  const isP1 = match.p1.userId === profile.userId;
  const isP2 = match.p2.userId === profile.userId;
  if (!isP1 && !isP2) {
    return { ok: false, error: 'You are not a participant in this match.' };
  }
  if (match.status === 'finished') {
    return { ok: false, error: 'This Cup match has already finished.' };
  }
  if (match.playedBy.includes(profile.userId)) {
    return { ok: false, error: 'You already played your sitting for this match.' };
  }
  if (nowMs < match.windowStartAt) {
    return { ok: false, error: 'This Cup round window is not open yet.' };
  }
  if (nowMs >= match.windowEndAt) {
    return { ok: false, error: 'This Cup round window has already closed.' };
  }

  const opponent = isP1 ? match.p2 : match.p1;
  const bestHumanMsToday = await getBestHumanMsToday(dayKey);
  const oppSittingKey = `${match.matchId}:${opponent.userId}`;
  const existingOppSitting = state.sittings[oppSittingKey];
  const oppIsBot = opponent.isBot;

  let oppSitting: CupSittingRecord | null = existingOppSitting ?? null;
  if (!oppSitting && oppIsBot) {
    oppSitting = buildBotCupSitting({
      botUserId: opponent.userId,
      matchId: match.matchId,
      roundKind: match.roundKind,
      seriesFormat: match.seriesFormat,
      bestHumanMsToday,
      limitMs: match.limitMs,
    });
  }

  const againstPacer = !oppIsBot && oppSitting === null;
  const roundsData: CupStartMatchResponse['roundsData'] = [];

  for (let r = 1; r <= match.seriesFormat; r++) {
    let ghost: GhostRun;
    if (oppSitting) {
      const roundEntry = oppSitting.rounds.find((item) => item.roundNumber === r) ?? oppSitting.rounds[0];
      const offsets = roundEntry?.offsetsMs ?? [];
      const totalMs = roundEntry?.timeMs ?? (offsets[offsets.length - 1] ?? 7500);
      ghost = {
        userId: opponent.userId,
        username: opponent.username,
        snoovatarUrl: opponent.snoovatarUrl,
        totalMs,
        offsetsMs: offsets,
        isBot: opponent.isBot,
      };
    } else {
      // P1 sets their ghost while racing a round-calibrated bot pacer
      const schedule = buildBotRoundScheduleForCup({
        roundKind: match.roundKind,
        roundNumber: r,
        bestHumanMsToday,
        seed: `${match.matchId}:pacer:${profile.userId}:r${r}`,
      });
      ghost = {
        userId: 'cup-pacer',
        username: 'Cup Pacer',
        snoovatarUrl: null,
        totalMs: schedule.totalMs,
        offsetsMs: extractOffsetsFromBotSchedule(schedule),
        isBot: true,
      };
    }

    roundsData.push({
      roundNumber: r,
      sequence: [...ALPHABET],
      ghost,
    });
  }

  // Record a server-issued session start timestamp so /cup/match/finish cannot skip /start or forge elapsed time
  const sessionKey = REDIS_KEYS.cupSession(dayKey, match.matchId, profile.userId);
  const existingSessionRaw = await redis.get(sessionKey);
  if (!existingSessionRaw) {
    const ttlMs = match.limitMs * match.seriesFormat + 180_000;
    await redis.set(
      sessionKey,
      JSON.stringify({
        issuedAtMs: nowMs,
        matchId: match.matchId,
        userId: profile.userId,
        used: false,
      }),
      { expiration: new Date(nowMs + ttlMs) }
    );
  }

  return {
    ok: true,
    session: {
      cupDayKey: dayKey,
      match,
      role: isP1 ? 'p1' : 'p2',
      opponent,
      againstPacer,
      roundsData,
      limitMs: match.limitMs,
      seriesFormat: match.seriesFormat,
    },
  };
}

export async function submitCupMatchFinish(
  req: CupFinishMatchRequest,
  profile: PlayerProfile,
  nowMs: number = Date.now()
): Promise<{ ok: true; response: CupFinishMatchResponse } | { ok: false; error: string }> {
  if (req.practiceGuideUsed) {
    return { ok: false, error: 'Keyboard guide is disabled in Daily Cup matches.' };
  }
  if (req.dayKey !== getUtcDayKey(nowMs)) {
    return { ok: false, error: 'You can only submit results for today\'s Daily Cup.' };
  }
  if (!Array.isArray(req.rounds) || req.rounds.length === 0) {
    return { ok: false, error: 'Missing Cup match rounds.' };
  }

  const preState = await syncCupStateForDay(req.dayKey, nowMs);
  const preMatch = findMatchInState(preState, req.matchId);
  if (!preMatch || !preMatch.p1 || !preMatch.p2) {
    return { ok: false, error: 'Cup match not found.' };
  }
  if (![preMatch.p1.userId, preMatch.p2.userId].includes(profile.userId)) {
    return { ok: false, error: 'You are not in this Cup match.' };
  }
  if (preMatch.status === 'finished') {
    return { ok: false, error: 'Cup match already completed.' };
  }
  if (preMatch.playedBy.includes(profile.userId)) {
    return { ok: false, error: 'Sitting already recorded for this match.' };
  }
  if (nowMs < preMatch.windowStartAt) {
    return { ok: false, error: 'This Cup round window is not open yet.' };
  }
  if (nowMs >= preMatch.windowEndAt) {
    return { ok: false, error: 'This Cup round window has already closed.' };
  }

  // Require and atomically consume the server-issued Cup session token from /cup/match/start
  const sessionKey = REDIS_KEYS.cupSession(req.dayKey, preMatch.matchId, profile.userId);
  const sessionRaw = await redis.get(sessionKey);
  if (!sessionRaw) {
    return { ok: false, error: 'Cup match session not started or expired.' };
  }
  let sessionData: { issuedAtMs: number; userId: string; used: boolean };
  try {
    sessionData = JSON.parse(sessionRaw) as { issuedAtMs: number; userId: string; used: boolean };
  } catch {
    return { ok: false, error: 'Invalid Cup match session.' };
  }
  if (sessionData.used || sessionData.userId !== profile.userId) {
    return { ok: false, error: 'Cup match session already used.' };
  }

  const minRoundsRequired = Math.ceil(preMatch.seriesFormat / 2);
  if (req.rounds.length < minRoundsRequired || req.rounds.length > preMatch.seriesFormat) {
    return {
      ok: false,
      error: `Expected at least ${minRoundsRequired} rounds for this Bo${preMatch.seriesFormat} Cup match.`,
    };
  }

  const seenRoundNumbers = new Set<number>();
  // Validate every round's key log cleanly before mutating tournament state
  const validatedRounds: CupSittingRecord['rounds'] = [];
  let cumulativeRoundTimeMs = 0;
  for (const r of req.rounds) {
    if (
      typeof r.roundNumber !== 'number' ||
      !Number.isInteger(r.roundNumber) ||
      r.roundNumber < 1 ||
      r.roundNumber > preMatch.seriesFormat ||
      seenRoundNumbers.has(r.roundNumber) ||
      !Array.isArray(r.keyLog)
    ) {
      return { ok: false, error: 'Invalid round payload.' };
    }
    seenRoundNumbers.add(r.roundNumber);
    const validation = validateKeyLog({
      keyLog: r.keyLog,
      expectedLength: ALPHABET.length,
      startedAtMs: sessionData.issuedAtMs,
      serverNowMs: nowMs,
      falseStarted: Boolean(r.falseStarted),
      allowIncomplete: Boolean(r.timedOut),
      wallClockToleranceMs: 1_500,
      maxKeyTimestampMs: preMatch.limitMs + 2_000,
    });
    if (!validation.valid) {
      return { ok: false, error: `Rejected keyLog in R${r.roundNumber}: ${validation.reason}` };
    }
    if (validation.timeMs !== null) {
      cumulativeRoundTimeMs += validation.timeMs;
    }
    if (validation.flaggedUnverified && validation.timeMs !== null) {
      await recordFlaggedRun({
        id: createRandomId('flag'),
        userId: profile.userId,
        username: profile.username,
        dayKey: req.dayKey,
        mode: 'solo-daily',
        timeMs: validation.timeMs,
        equivalent26Ms: validation.equivalent26Ms ?? validation.timeMs,
        letterCount: ALPHABET.length,
        scoreValue: validation.timeMs,
        boardKey: REDIS_KEYS.lbCupWins,
        matchId: preMatch.matchId,
        createdAt: nowMs,
        status: 'pending',
      }).catch(() => undefined);
    }

    // Flagged (< 2.6s equivalent) runs cannot count as valid Cup round wins
    const withinLimit =
      !validation.flaggedUnverified &&
      validation.completed &&
      validation.timeMs !== null &&
      validation.timeMs <= preMatch.limitMs;

    validatedRounds.push({
      roundNumber: r.roundNumber,
      timeMs: withinLimit ? validation.timeMs : null,
      completed: withinLimit,
      cursor: validation.reachedIndex,
      mistakes: validation.mistakesInLog,
      accuracyPct: computeAccuracy(validation.reachedIndex, validation.mistakesInLog),
      offsetsMs: extractOffsetsFromKeyLog(r.keyLog),
      keyLog: r.keyLog,
    });
  }

  // Real wall clock since /cup/match/start must cover the total time of all submitted rounds
  const realSeriesElapsedMs = nowMs - sessionData.issuedAtMs;
  if (cumulativeRoundTimeMs > 0 && realSeriesElapsedMs < cumulativeRoundTimeMs - 1_500) {
    return { ok: false, error: 'Rejected Cup sitting: wall-clock-mismatch.' };
  }

  const wonSessionConsume = await tryAcquireAtomicLock(`${sessionKey}:used`, 300);
  if (!wonSessionConsume) {
    return { ok: false, error: 'Cup match session already used.' };
  }
  await redis.set(
    sessionKey,
    JSON.stringify({ ...sessionData, used: true }),
    { expiration: new Date(nowMs + 60_000) }
  );

  await markPlayerRacedToday(req.dayKey, profile.userId);

  const bestHumanMsToday = await getBestHumanMsToday(req.dayKey);
  let resolvedMatchOut: CupMatch | null = null;
  let playedFirstOut = false;

  const updatedState = await mutateCupAtomic(req.dayKey, nowMs, (current) => {
    const match = findMatchInState(current, req.matchId);
    if (!match || !match.p1 || !match.p2) return current;
    if (match.status === 'finished' || match.playedBy.includes(profile.userId)) {
      resolvedMatchOut = match;
      return current;
    }

    const mySitting: CupSittingRecord = {
      userId: profile.userId,
      submittedAt: nowMs,
      rounds: validatedRounds,
    };
    const nextSittings = {
      ...current.sittings,
      [`${match.matchId}:${profile.userId}`]: mySitting,
    };

    const opp = match.p1.userId === profile.userId ? match.p2 : match.p1;
    let oppSitting: CupSittingRecord | undefined = nextSittings[`${match.matchId}:${opp.userId}`];
    if (!oppSitting && opp.isBot) {
      oppSitting = buildBotCupSitting({
        botUserId: opp.userId,
        matchId: match.matchId,
        roundKind: match.roundKind,
        seriesFormat: match.seriesFormat,
        bestHumanMsToday,
        limitMs: match.limitMs,
      });
      nextSittings[`${match.matchId}:${opp.userId}`] = oppSitting;
    }

    const playedBy = match.playedBy.includes(profile.userId)
      ? [...match.playedBy]
      : [...match.playedBy, profile.userId];
    if (opp.isBot && !playedBy.includes(opp.userId)) {
      playedBy.push(opp.userId);
    }

    let updatedMatch: CupMatch;
    if (oppSitting) {
      const p1Sitting = match.p1.userId === profile.userId ? mySitting : oppSitting;
      const p2Sitting = match.p2.userId === profile.userId ? mySitting : oppSitting;
      const series = resolveCupSeriesMatch({ match, p1Sitting, p2Sitting });
      updatedMatch = {
        ...match,
        status: 'finished',
        scores: series.scores,
        winnerUserId: series.winnerUserId,
        playedBy,
        rounds: series.rounds,
        canWatch: true,
      };
      playedFirstOut = false;
      console.info(
        `[cup] Match ${match.matchId} complete (${match.p1.username} vs ${match.p2.username}) -> winner ${series.winnerUserId}`
      );
    } else {
      updatedMatch = {
        ...match,
        status: 'waiting-p2',
        playedBy,
      };
      playedFirstOut = true;
      console.info(
        `[cup] Match ${match.matchId}: u/${profile.username} posted ghost, waiting on u/${opp.username}`
      );
    }

    resolvedMatchOut = updatedMatch;
    return replaceMatchInState({ ...current, sittings: nextSittings }, updatedMatch);
  });

  const view = await getCupTournamentView(req.dayKey, profile.userId, nowMs);
  const finalMatch = resolvedMatchOut ?? findMatchInState(updatedState, req.matchId) ?? preMatch;
  const finalWon = finalMatch.status === 'finished' ? finalMatch.winnerUserId === profile.userId : null;
  const isChamp = Boolean(
    finalMatch.roundKind === 'final' &&
      updatedState.champion?.userId === profile.userId &&
      canReceiveCupChampionRewards(updatedState.champion)
  );
  const botTookCup = Boolean(
    finalMatch.roundKind === 'final' &&
      updatedState.champion?.isBot
  );

  return {
    ok: true,
    response: {
      cup: view,
      match: finalMatch,
      playedFirst: playedFirstOut,
      seriesWon: finalWon,
      isChampion: isChamp,
      botTookCup,
    },
  };
}

export async function getCupMatchWatchData(
  dayKey: string,
  matchId: string,
  nowMs: number = Date.now()
): Promise<{ ok: true; match: CupMatch; champion: CupParticipant | null } | { ok: false; error: string }> {
  const state = await syncCupStateForDay(dayKey, nowMs);
  const match = findMatchInState(state, matchId);
  if (!match) {
    return { ok: false, error: 'Cup match not found.' };
  }
  if (match.status !== 'finished' || !match.canWatch || match.rounds.length === 0) {
    return { ok: false, error: 'Replay becomes available once both players have played this match.' };
  }
  return {
    ok: true,
    match,
    champion: match.roundKind === 'final' ? state.champion : null,
  };
}
