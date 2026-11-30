import type {
  BoardTabId,
  ChallengeSuggestRequest,
  ChallengeSuggestResponse,
  CupFinishMatchRequest,
  CupFinishMatchResponse,
  CupMatch,
  CupParticipant,
  CupStartMatchResponse,
  CupTournamentView,
  FriendRoom,
  FriendRoomCreateRequest,
  InitPayload,
  KeyLogEntry,
  LeaderboardResponse,
  MatchEmote,
  MatchState,
  PlayerProfile,
  QueueStatusResponse,
  QueueType,
  RaceStartRequest,
  RaceStartResponse,
  RankedStanding,
  RankingScope,
  ShareRequest,
  ShareResponse,
  SoloFinishRequest,
  SoloFinishResponse,
  TwistFinishRequest,
  TwistFinishResponse,
  TwistStartResponse,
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
  getInit(): Promise<InitPayload> {
    return fetchJson<InitPayload>('/api/init', { cache: 'no-store' }, 2);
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
  joinQueue(queue: QueueType): Promise<QueueStatusResponse> {
    return fetchJson<QueueStatusResponse>('/api/queue/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ queue }),
    });
  },
  getQueueStatus(): Promise<QueueStatusResponse> {
    return fetchJson<QueueStatusResponse>('/api/queue/status', { cache: 'no-store' });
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
  updatePreferences(showRankFlair: boolean): Promise<{ profile: PlayerProfile | null }> {
    return fetchJson<{ profile: PlayerProfile | null }>('/api/profile/preferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ showRankFlair }),
    });
  },
  getCupState(dayKey?: string): Promise<CupTournamentView> {
    const qs = dayKey ? `?dayKey=${encodeURIComponent(dayKey)}` : '';
    return fetchJson<CupTournamentView>(`/api/cup/state${qs}`, { cache: 'no-store' }, 2);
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
};
