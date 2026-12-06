import type { MusicTrackId } from '../../shared/musicTracks';
import type {
  BoardTabId,
  BotDojoSession,
  ChallengeSuggestRequest,
  ChallengeSuggestResponse,
  CupFinishMatchRequest,
  CupFinishMatchResponse,
  CupMatch,
  CupParticipant,
  CupStartMatchResponse,
  CupTournamentView,
  CustomChallengeDurationUnit,
  CustomChallengeMode,
  CustomChallengeRuleId,
  CustomChallengeView,
  FriendRoom,
  FriendRoomCreateRequest,
  FriendTauntConfig,
  GhostRun,
  InitPayload,
  KeyLogEntry,
  LeaderboardResponse,
  MatchEmote,
  MatchState,
  MyChallengesResponse,
  PlayerProfile,
  QueueStatusResponse,
  QueueType,
  RaceInputMode,
  RaceStartRequest,
  RaceStartResponse,
  RankedStanding,
  RankingScope,
  SequenceMode,
  SeriesFormat,
  ShareRequest,
  ShareResponse,
  SoloFinishRequest,
  SoloFinishResponse,
  TrollFinishRequest,
  TrollFinishResponse,
  TrollStartResponse,
  TwistFinishRequest,
  TwistFinishResponse,
  TwistStartResponse,
  UserRulePbGhost,
} from '../../shared/types';

let serverClockOffsetMs = 0;

export function getServerNowMs(): number {
  return Date.now() + serverClockOffsetMs;
}

export function getClockOffsetMs(): number {
  return serverClockOffsetMs;
}

export async function syncServerClock(): Promise<number> {
  let bestRtt = Number.POSITIVE_INFINITY;
  let bestOffset = serverClockOffsetMs;

  for (let i = 0; i < 3; i++) {
    const clientSend = Date.now();
    try {
      const res = await fetch('/api/time', { cache: 'no-store' });
      const clientRecv = Date.now();
      if (!res.ok) continue;
      const data = (await res.json()) as { serverNow?: number };
      if (typeof data.serverNow !== 'number') continue;
      const rtt = Math.max(0, clientRecv - clientSend);
      if (rtt < bestRtt) {
        bestRtt = rtt;
        bestOffset = data.serverNow - (clientSend + rtt / 2);
      }
    } catch {
      // Ignore single transient sample failure
    }
  }

  serverClockOffsetMs = Math.round(bestOffset);
  return serverClockOffsetMs;
}

export class ApiRequestError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function fetchJson<T>(
  url: string,
  init?: RequestInit,
  maxRetries = 1
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      const res = await fetch(url, init);
      const rawText = await res.text();
      let parsed: Record<string, unknown> = {};
      if (rawText) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = {};
        }
      }
      if (!res.ok) {
        const msg =
          typeof parsed['error'] === 'string'
            ? parsed['error']
            : typeof parsed['message'] === 'string'
              ? parsed['message']
              : `Request failed (${res.status})`;
        // Do not retry 4xx client/validation responses
        if (res.status >= 400 && res.status < 500) {
          throw new ApiRequestError(msg, res.status);
        }
        throw new ApiRequestError(msg, res.status);
      }
      return parsed as T;
    } catch (err) {
      lastErr = err;
      if (err instanceof ApiRequestError && err.status >= 400 && err.status < 500) {
        throw err;
      }
      if (attempt < maxRetries - 1) {
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Network error');
}

export const apiClient = {
  getInit(postDataChallengeId?: string | null): Promise<InitPayload> {
    const qs = new URLSearchParams();
    try {
      if (typeof window !== 'undefined' && window.location?.search) {
        const sp = new URLSearchParams(window.location.search);
        const ch = sp.get('challenge')?.trim();
        const rm = sp.get('room')?.trim();
        if (ch) qs.set('challenge', ch);
        if (rm) qs.set('room', rm);
      }
    } catch {
      // ignore query errors
    }
    if (!qs.has('challenge') && postDataChallengeId?.trim()) {
      qs.set('challenge', postDataChallengeId.trim());
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<InitPayload>(`/api/init${suffix}`, { cache: 'no-store' }, 2);
  },
  getBoards(dayKey: string): Promise<Record<BoardTabId, LeaderboardResponse>> {
    return fetchJson<Record<BoardTabId, LeaderboardResponse>>(
      `/api/boards?dayKey=${encodeURIComponent(dayKey)}`,
      { cache: 'no-store' },
      2
    );
  },
  getScopedBoard(params: {
    tab: BoardTabId;
    dayKey: string;
    scope?: RankingScope | undefined;
    filter?: string | undefined;
  }): Promise<LeaderboardResponse> {
    const qs = new URLSearchParams({
      tab: params.tab,
      dayKey: params.dayKey,
    });
    if (params.scope) qs.set('scope', params.scope);
    if (params.filter) qs.set('filter', params.filter);
    return fetchJson<LeaderboardResponse>(
      `/api/boards?${qs.toString()}`,
      { cache: 'no-store' },
      2
    );
  },
  updateCountry(countryCode: string): Promise<{ profile: PlayerProfile; standing: RankedStanding }> {
    return fetchJson<{ profile: PlayerProfile; standing: RankedStanding }>('/api/profile/country', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ countryCode }),
    });
  },
  startRace(body: RaceStartRequest): Promise<RaceStartResponse> {
    return fetchJson<RaceStartResponse>('/api/race/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  },
  triggerRaceGo(raceId: string): Promise<{ serverStartAt: number }> {
    return fetchJson<{ serverStartAt: number }>('/api/race/go', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ raceId }),
    });
  },
  finishSoloRace(body: SoloFinishRequest): Promise<SoloFinishResponse> {
    return fetchJson<SoloFinishResponse>(
      '/api/solo/finish',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      3
    );
  },
  joinQueue(queue: QueueType, opts?: { away?: boolean | undefined }): Promise<QueueStatusResponse> {
    return fetchJson<QueueStatusResponse>('/api/queue/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ queue, ...(typeof opts?.away === 'boolean' ? { away: opts.away } : {}) }),
    });
  },
  getQueueStatus(opts?: { away?: boolean | undefined }): Promise<QueueStatusResponse> {
    const qs = typeof opts?.away === 'boolean' ? `?away=${opts.away ? '1' : '0'}` : '';
    return fetchJson<QueueStatusResponse>(`/api/queue/status${qs}`, { cache: 'no-store' });
  },
  leaveQueueKeepalive(): void {
    try {
      void fetch('/api/queue/leave', {
        method: 'POST',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
    } catch {
      // Ignore keepalive unload errors
    }
  },
  acceptBotMatch(): Promise<{ match: MatchState }> {
    return fetchJson<{ match: MatchState }>('/api/queue/accept-bot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
  },
  leaveQueue(): Promise<{ ok: boolean }> {
    return fetchJson<{ ok: boolean }>('/api/queue/leave', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
  },
  createRoom(body: FriendRoomCreateRequest): Promise<FriendRoom> {
    return fetchJson<FriendRoom>('/api/room/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  },
  getRoomStatus(code: string): Promise<{ room: FriendRoom | null; match: MatchState | null }> {
    return fetchJson<{ room: FriendRoom | null; match: MatchState | null }>(
      `/api/room/status?code=${encodeURIComponent(code)}`,
      { cache: 'no-store' }
    );
  },
  joinRoom(code: string): Promise<{ match: MatchState }> {
    return fetchJson<{ match: MatchState }>('/api/room/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
  },
  getMatchState(matchId: string): Promise<{ match: MatchState; serverNow: number }> {
    return fetchJson<{ match: MatchState; serverNow: number }>(
      `/api/match/state?matchId=${encodeURIComponent(matchId)}`,
      { cache: 'no-store' },
      2
    );
  },
  sendProgress(matchId: string, index: number): Promise<{ ok: boolean }> {
    return fetchJson<{ ok: boolean }>('/api/match/progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ matchId, index }),
    });
  },
  sendHeartbeat(matchId: string): Promise<{ match: MatchState; serverNow: number }> {
    return fetchJson<{ match: MatchState; serverNow: number }>('/api/match/heartbeat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ matchId }),
    });
  },
  finishMatchRound(body: {
    matchId: string;
    round: number;
    keyLog: KeyLogEntry[];
    falseStarted: boolean;
    timedOut: boolean;
    inputMode?: RaceInputMode | undefined;
  }): Promise<{ match: MatchState; serverNow: number }> {
    return fetchJson<{ match: MatchState; serverNow: number }>(
      '/api/match/finish',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      3
    );
  },
  forfeitMatch(matchId: string): Promise<{ match: MatchState }> {
    return fetchJson<{ match: MatchState }>('/api/match/forfeit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ matchId }),
    });
  },
  readyMatch(matchId: string): Promise<{ match: MatchState; serverNow: number }> {
    return fetchJson<{ match: MatchState; serverNow: number }>('/api/match/ready', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ matchId }),
    });
  },
  setMatchPresence(
    matchId: string,
    hidden: boolean
  ): Promise<{ match: MatchState; serverNow: number }> {
    return fetchJson<{ match: MatchState; serverNow: number }>('/api/match/presence', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ matchId, hidden }),
    });
  },
  sendEmote(matchId: string, emote: MatchEmote): Promise<{ ok: boolean }> {
    return fetchJson<{ ok: boolean }>('/api/match/emote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ matchId, emote }),
    });
  },
  requestRematch(
    matchId: string
  ): Promise<{ match: MatchState; rematchMatch?: MatchState | undefined; serverNow: number }> {
    return fetchJson<{ match: MatchState; rematchMatch?: MatchState | undefined; serverNow: number }>(
      '/api/match/rematch',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ matchId }),
      }
    );
  },
  shareResult(body: ShareRequest): Promise<ShareResponse> {
    return fetchJson<ShareResponse>('/api/share', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  },
  suggestChallenge(body: ChallengeSuggestRequest): Promise<ChallengeSuggestResponse> {
    return fetchJson<ChallengeSuggestResponse>('/api/challenge/suggest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  },
  updatePreferences(
    prefs:
      | boolean
      | {
          showRankFlair?: boolean;
          challengeLeadAlerts?: boolean;
          musicTrackId?: MusicTrackId;
          musicVolume?: number;
          musicEnabled?: boolean;
          battleMusicInMatches?: boolean;
        }
  ): Promise<{ profile: PlayerProfile | null }> {
    const body = typeof prefs === 'boolean' ? { showRankFlair: prefs } : prefs;
    return fetchJson<{ profile: PlayerProfile | null }>('/api/profile/preferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  },
  getCupState(dayKey?: string): Promise<CupTournamentView> {
    const qs = dayKey ? `?dayKey=${encodeURIComponent(dayKey)}` : '';
    return fetchJson<CupTournamentView>(`/api/cup/state${qs}`, { cache: 'no-store' }, 2);
  },
  getCupReminder(): Promise<{
    reminded: boolean;
    targetDayKey: string | null;
    fireAtMs: number | null;
    preFireAtMs: number | null;
  }> {
    return fetchJson('/api/cup/reminder', { cache: 'no-store' });
  },
  setCupReminder(enabled: boolean): Promise<{
    ok: boolean;
    reminded: boolean;
    targetDayKey: string;
    fireAtMs: number;
    preFireAtMs: number | null;
  }> {
    return fetchJson('/api/cup/reminder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    });
  },
  joinCup(dayKey?: string): Promise<CupTournamentView> {
    return fetchJson<CupTournamentView>('/api/cup/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dayKey }),
    });
  },
  startCupMatch(matchId: string, dayKey?: string): Promise<CupStartMatchResponse> {
    return fetchJson<CupStartMatchResponse>('/api/cup/match/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ matchId, dayKey }),
    });
  },
  finishCupMatch(body: CupFinishMatchRequest): Promise<CupFinishMatchResponse> {
    return fetchJson<CupFinishMatchResponse>(
      '/api/cup/match/finish',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      3
    );
  },
  getCupMatchState(
    matchId: string,
    dayKey?: string
  ): Promise<{ session: CupStartMatchResponse; serverNow: number }> {
    const qs = new URLSearchParams({ matchId });
    if (dayKey) qs.set('dayKey', dayKey);
    return fetchJson<{ session: CupStartMatchResponse; serverNow: number }>(
      `/api/cup/match/state?${qs.toString()}`,
      { cache: 'no-store' }
    );
  },
  startCupRound(
    matchId: string,
    round: number,
    dayKey?: string
  ): Promise<{ session: CupStartMatchResponse; serverNow: number }> {
    return fetchJson<{ session: CupStartMatchResponse; serverNow: number }>(
      '/api/cup/match/round/start',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ matchId, round, dayKey }),
      }
    );
  },
  readyCupMatch(
    matchId: string,
    dayKey?: string
  ): Promise<{ session: CupStartMatchResponse; serverNow: number }> {
    return fetchJson<{ session: CupStartMatchResponse; serverNow: number }>(
      '/api/cup/match/ready',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ matchId, dayKey }),
      }
    );
  },
  finishCupRound(body: {
    dayKey: string;
    matchId: string;
    round: number;
    keyLog: KeyLogEntry[];
    falseStarted: boolean;
    timedOut: boolean;
    practiceGuideUsed?: boolean;
  }): Promise<{
    finished: boolean;
    session: CupStartMatchResponse;
    finishResponse?: CupFinishMatchResponse | undefined;
    serverNow: number;
  }> {
    return fetchJson(
      '/api/cup/match/round/finish',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      3
    );
  },
  abandonCupMatch(): Promise<{ ok: boolean }> {
    return fetchJson<{ ok: boolean }>('/api/cup/match/abandon', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
  },
  startDojo(body: {
    botId: string;
    sequenceMode: SequenceMode;
    seriesFormat: SeriesFormat;
  }): Promise<{ session: BotDojoSession; serverNow: number }> {
    return fetchJson<{ session: BotDojoSession; serverNow: number }>('/api/dojo/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  },
  getDojoState(dojoId: string): Promise<{ session: BotDojoSession; serverNow: number }> {
    return fetchJson<{ session: BotDojoSession; serverNow: number }>(
      `/api/dojo/state?dojoId=${encodeURIComponent(dojoId)}`,
      { cache: 'no-store' }
    );
  },
  startDojoRound(
    dojoId: string,
    round: number
  ): Promise<{ session: BotDojoSession; serverNow: number }> {
    return fetchJson<{ session: BotDojoSession; serverNow: number }>('/api/dojo/round/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dojoId, round }),
    });
  },
  readyDojo(dojoId: string): Promise<{ session: BotDojoSession; serverNow: number }> {
    return fetchJson<{ session: BotDojoSession; serverNow: number }>('/api/dojo/ready', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dojoId }),
    });
  },
  finishDojoRound(body: {
    dojoId: string;
    round: number;
    keyLog: KeyLogEntry[];
    falseStarted: boolean;
    timedOut: boolean;
  }): Promise<{
    finished: boolean;
    session: BotDojoSession;
    summary?: {
      won: boolean;
      playerScore: number;
      opponentScore: number;
      bestSplitMs: number;
      avgAccuracyPct: number;
    };
    serverNow: number;
  }> {
    return fetchJson(
      '/api/dojo/round/finish',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      3
    );
  },
  abandonDojo(): Promise<{ ok: boolean }> {
    return fetchJson<{ ok: boolean }>('/api/dojo/abandon', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
  },
  getCupWatch(
    matchId: string,
    dayKey?: string
  ): Promise<{ ok: true; match: CupMatch; champion: CupParticipant | null; serverNow: number }> {
    const qs = new URLSearchParams({ matchId });
    if (dayKey) qs.set('dayKey', dayKey);
    return fetchJson<{
      ok: true;
      match: CupMatch;
      champion: CupParticipant | null;
      serverNow: number;
    }>(`/api/cup/watch?${qs.toString()}`, { cache: 'no-store' }, 2);
  },
  startTwist(dayKey?: string): Promise<TwistStartResponse> {
    return fetchJson<TwistStartResponse>('/api/twist/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dayKey }),
    });
  },
  finishTwist(body: TwistFinishRequest): Promise<TwistFinishResponse> {
    return fetchJson<TwistFinishResponse>(
      '/api/twist/finish',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      3
    );
  },
  saveRoomGhost(body: {
    code: string;
    timeMs: number;
    keyLog: KeyLogEntry[];
    letterCount?: number;
  }): Promise<{ ok: true; room: FriendRoom; ghost: GhostRun }> {
    return fetchJson<{ ok: true; room: FriendRoom; ghost: GhostRun }>('/api/room/ghost', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  },
  getRoomGhostMatch(body: {
    code?: string | undefined;
    opponentUserId?: string | undefined;
    opponentUsername?: string | undefined;
    opponentSnoovatarUrl?: string | null | undefined;
    sequenceMode?: SequenceMode | undefined;
  }): Promise<{
    ghost: GhostRun;
    hasRealGhost: boolean;
    taunts?: FriendTauntConfig | undefined;
  }> {
    return fetchJson<{
      ghost: GhostRun;
      hasRealGhost: boolean;
      taunts?: FriendTauntConfig | undefined;
    }>('/api/room/ghost-match', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  },
  getPbGhosts(ruleIds?: readonly string[]): Promise<{ ghosts: Record<string, UserRulePbGhost> }> {
    const qs =
      ruleIds && ruleIds.length > 0 ? `?ruleIds=${encodeURIComponent(ruleIds.join(','))}` : '';
    return fetchJson<{ ghosts: Record<string, UserRulePbGhost> }>(`/api/pb-ghosts${qs}`, {
      cache: 'no-store',
    });
  },
  startTroll(dayKey?: string): Promise<TrollStartResponse> {
    return fetchJson<TrollStartResponse>('/api/troll/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dayKey }),
    });
  },
  finishTroll(body: TrollFinishRequest): Promise<TrollFinishResponse> {
    return fetchJson<TrollFinishResponse>(
      '/api/troll/finish',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      3
    );
  },
  getCustomQuota(): Promise<{ remainingDailyQuota: number }> {
    return fetchJson<{ remainingDailyQuota: number }>('/api/custom/quota', { cache: 'no-store' });
  },
  getCustomChallenge(id: string): Promise<{ view: CustomChallengeView }> {
    return fetchJson<{ view: CustomChallengeView }>(
      `/api/custom/get?id=${encodeURIComponent(id)}`,
      { cache: 'no-store' }
    );
  },
  getCustomChallengeByCode(code: string): Promise<{ view: CustomChallengeView }> {
    return fetchJson<{ view: CustomChallengeView }>(
      `/api/custom/by-code?code=${encodeURIComponent(code.trim().toUpperCase())}`,
      { cache: 'no-store' }
    );
  },
  getMyChallenges(): Promise<MyChallengesResponse> {
    return fetchJson<MyChallengesResponse>('/api/custom/my', { cache: 'no-store' });
  },
  createCustomChallenge(body: {
    mode: CustomChallengeMode;
    ruleId: CustomChallengeRuleId;
    customTitle?: string | null | undefined;
    customDescription?: string | null | undefined;
    limitSec?: number | null | undefined;
    customLetters?: string | undefined;
    playerLimit: number | null;
    playerNoLimit: boolean;
    durationValue: number | null;
    durationUnit: CustomChallengeDurationUnit;
    durationNoLimit: boolean;
    approveJoiners: boolean;
    usePbGhost?: boolean | undefined;
    skipGhost?: boolean | undefined;
    allowRunAsUser?: boolean | undefined;
    taunts?: FriendTauntConfig | undefined;
  }): Promise<{ view: CustomChallengeView; challengeId: string }> {
    return fetchJson<{ view: CustomChallengeView; challengeId: string }>('/api/custom/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  },
  editCustomChallenge(body: {
    challengeId: string;
    customTitle?: string | null | undefined;
    customDescription?: string | null | undefined;
    mode: CustomChallengeMode;
    ruleId: CustomChallengeRuleId;
    limitSec?: number | null | undefined;
    customLetters?: string | undefined;
    playerLimit: number | null;
    playerNoLimit: boolean;
    durationValue: number | null;
    durationUnit: CustomChallengeDurationUnit;
    durationNoLimit: boolean;
    updateDuration?: boolean | undefined;
    approveJoiners: boolean;
    taunts?: FriendTauntConfig | undefined;
    confirmBoardReset?: boolean | undefined;
  }): Promise<{
    view: CustomChallengeView;
    challengeId: string;
    boardReset: boolean;
    needsHostSetupRun: boolean;
    reopened: boolean;
  }> {
    return fetchJson('/api/custom/edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  },
  closeCustomChallenge(challengeId: string): Promise<{ view: CustomChallengeView }> {
    return fetchJson<{ view: CustomChallengeView }>('/api/custom/close', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challengeId }),
    });
  },
  startLiveCustomChallenge(challengeId: string): Promise<{ view: CustomChallengeView }> {
    return fetchJson<{ view: CustomChallengeView }>('/api/custom/live-start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challengeId }),
    });
  },
  startCustomChallenge(
    challengeId: string,
    isHostSetup?: boolean
  ): Promise<{
    raceId: string;
    challengeId: string;
    isHostSetup: boolean;
    mode: CustomChallengeMode;
    ruleId: CustomChallengeRuleId;
    canonicalRuleId: string;
    explainerClipId: string;
    ruleLabel: string;
    ruleDescription: string;
    sequence: string[];
    limitMs: number;
    clickOnly: boolean;
    suddenDeath: boolean;
    blackoutImmediate: boolean;
    mirrored: boolean;
    hostUsername: string;
    hostTimeMs: number | null;
    hostGhost: GhostRun | null;
    taunts?: FriendTauntConfig | undefined;
  }> {
    return fetchJson('/api/custom/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challengeId, isHostSetup }),
    });
  },
  finishCustomChallenge(body: {
    raceId: string;
    keyLog: KeyLogEntry[];
    mistakes: number;
    falseStarted: boolean;
    timedOut?: boolean | undefined;
    inputMode?: RaceInputMode | undefined;
  }): Promise<{
    accepted: boolean;
    isHostSetup: boolean;
    isHostReplay?: boolean | undefined;
    hostReclaimedCrown?: boolean | undefined;
    tookLead?: boolean | undefined;
    timeMs: number | null;
    completed: boolean;
    passed: boolean;
    beatHost: boolean;
    deadAtLetter: string | null;
    reachedIndex: number;
    totalLetters: number;
    accuracyPct: number;
    view: CustomChallengeView;
  }> {
    return fetchJson(
      '/api/custom/finish',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      3
    );
  },
  publishCustomChallengePost(body: {
    challengeId: string;
    allowRunAsUser?: boolean | undefined;
  }): Promise<{
    postedAs: 'USER' | 'APP' | 'LINK_FALLBACK';
    postId: string | null;
    postUrl: string | null;
    authorName?: string | null | undefined;
    view: CustomChallengeView;
  }> {
    return fetchJson('/api/custom/publish-post', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  },
  joinCustomChallenge(challengeId: string): Promise<{
    joinStatus: 'approved' | 'pending';
    view: CustomChallengeView;
  }> {
    return fetchJson('/api/custom/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challengeId }),
    });
  },
  decideCustomChallenge(body: {
    challengeId: string;
    targetUserId: string;
    decision: 'approve' | 'decline';
  }): Promise<{ view: CustomChallengeView }> {
    return fetchJson('/api/custom/decide', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  },
  requestLiveCustomChallenge(
    challengeId: string
  ): Promise<{ roomCode: string; view: CustomChallengeView }> {
    return fetchJson('/api/custom/request-live', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challengeId }),
    });
  },
  markVoiceWelcomeSeen(): Promise<{ ok: boolean; persisted: boolean }> {
    return fetchJson('/api/voice/welcome-seen', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
  },
  markVoiceExplainerSeen(
    dayKey: string,
    ruleId: string
  ): Promise<{ ok: boolean; persisted: boolean }> {
    return fetchJson('/api/voice/explainer-seen', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dayKey, ruleId }),
    });
  },
  markVoiceFeatureExplainerSeen(
    featureId: string
  ): Promise<{ ok: boolean; persisted: boolean }> {
    return fetchJson('/api/voice/feature-explainer-seen', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ featureId }),
    });
  },
};
