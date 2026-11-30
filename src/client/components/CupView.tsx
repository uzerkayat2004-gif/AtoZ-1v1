import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  ChevronDown,
  ChevronRight,
  Clock,
  Crown,
  HelpCircle,
  Play,
  RefreshCw,
  Share2,
  Swords,
  Trophy,
  Users,
} from 'lucide-react';
import { formatLocalAndUtcTime } from '../../shared/calendar';
import { formatRemainingTimeShort } from '../../shared/cup';
import type {
  CupGroup,
  CupMatch,
  CupParticipant,
  CupTournamentView,
  PlayerProfile,
  ThemeMode,
} from '../../shared/types';
import { getServerNowMs } from '../engine/apiClient';
import { copyShareCardOrText, renderShareCardBlob, type ShareCardParams } from '../engine/shareCard';
import { AvatarCircle } from './AvatarBadge';
import { CupWatchModal } from './CupWatchModal';
import { ShareCardModal } from './ShareCardModal';

type CupViewProps = {
  cup: CupTournamentView | null;
  loading: boolean;
  joining: boolean;
  startingMatch: boolean;
  profile: PlayerProfile | null;
  loggedIn: boolean;
  postNumber: number;
  subredditName?: string | null | undefined;
  theme: ThemeMode;
  onRefresh: () => void;
  onJoinCup: () => void;
  onPlayMatch: (match: CupMatch) => void;
  onRequireLogin: () => void;
};

function PlayerNameChip({
  player,
  isSelf,
  isWinner,
}: {
  player: CupParticipant | null;
  isSelf: boolean;
  isWinner: boolean;
}) {
  if (!player) {
    return <span className="font-mono text-[11px] font-semibold text-ink-3">TBD</span>;
  }
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <AvatarCircle
        username={player.username}
        snoovatarUrl={player.snoovatarUrl}
        size="xs"
      />
      <span
        className={`truncate text-xs ${
          isWinner ? 'font-extrabold text-ink' : 'font-semibold text-ink-2'
        }`}
      >
        {player.isBot ? player.username : `u/${player.username}`}
      </span>
      {player.isBot && (
        <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-slate-500/15 px-1.5 py-0.5 font-mono text-[9px] font-extrabold uppercase text-ink-2">
          <Bot className="h-2.5 w-2.5" />
          Bot
        </span>
      )}
      {isSelf && (
        <span className="shrink-0 rounded-full bg-accent/15 px-1.5 py-0.5 font-mono text-[9px] font-extrabold text-accent">
          YOU
        </span>
      )}
    </div>
  );
}

function BracketMatchCard({
  match,
  viewerId,
  onWatch,
}: {
  match: CupMatch;
  viewerId: string | null;
  onWatch: (m: CupMatch) => void;
}) {
  const onYourPath = Boolean(
    viewerId && (match.p1?.userId === viewerId || match.p2?.userId === viewerId)
  );
  const p1Score = match.p1 ? (match.scores[match.p1.userId] ?? 0) : 0;
  const p2Score = match.p2 ? (match.scores[match.p2.userId] ?? 0) : 0;
  const isWaiting = match.status === 'waiting-p2';
  const watchable = match.status === 'finished' && match.canWatch;

  return (
    <div
      onClick={() => {
        if (watchable) onWatch(match);
      }}
      className={`rounded-2xl border p-2.5 transition ${
        watchable ? 'cursor-pointer hover:border-accent' : ''
      } ${
        onYourPath
          ? 'border-accent bg-accent/10 shadow-[0_0_16px_-4px_rgba(91,76,255,0.3)] dark:shadow-[0_0_16px_-4px_rgba(235,168,123,0.3)]'
          : 'border-line bg-white/85 dark:bg-[#1E1D1B]'
      }`}
    >
      <div className="mb-1.5 flex items-center justify-between gap-1.5">
        <span className="truncate font-mono text-[10px] font-bold uppercase text-ink-3">
          {match.roundLabel}
        </span>

        {watchable ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onWatch(match);
            }}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 font-mono text-[9.5px] font-extrabold text-accent"
          >
            <Play className="h-2.5 w-2.5 fill-current" />
            Watch
          </button>
        ) : isWaiting ? (
          <span className="inline-flex shrink-0 items-center rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[9.5px] font-extrabold text-amber-600 dark:text-amber-300">
            LIVE soon
          </span>
        ) : match.forfeitReason ? (
          <span className="shrink-0 font-mono text-[9.5px] font-bold text-ink-3">
            Advance
          </span>
        ) : null}
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <PlayerNameChip
            player={match.p1}
            isSelf={Boolean(viewerId && match.p1?.userId === viewerId)}
            isWinner={Boolean(match.winnerUserId && match.winnerUserId === match.p1?.userId)}
          />
          <span className="shrink-0 font-mono text-xs font-extrabold text-ink">
            {match.status === 'pending' ? '—' : p1Score}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <PlayerNameChip
            player={match.p2}
            isSelf={Boolean(viewerId && match.p2?.userId === viewerId)}
            isWinner={Boolean(match.winnerUserId && match.winnerUserId === match.p2?.userId)}
          />
          <span className="shrink-0 font-mono text-xs font-extrabold text-ink">
            {match.status === 'pending' ? '—' : p2Score}
          </span>
        </div>
      </div>
    </div>
  );
}

function GslGroupCard({
  group,
  viewerId,
  onWatch,
}: {
  group: CupGroup;
  viewerId: string | null;
  onWatch: (m: CupMatch) => void;
}) {
  return (
    <div className="card space-y-3 rounded-3xl p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-mono text-sm font-extrabold uppercase tracking-wider text-accent">
          {group.name} · GSL
        </h3>
        <span className="font-mono text-[10px] font-bold text-ink-3">Top 2 advance · Bo3</span>
      </div>

      {/* 4 Player Seed Roster */}
      <div className="grid grid-cols-2 gap-1.5">
        {group.participants.map((p) => {
          const is1st = group.firstSeedUserId === p.userId;
          const is2nd = group.secondSeedUserId === p.userId;
          const isElim = group.eliminatedUserIds.includes(p.userId);
          return (
            <div
              key={p.userId}
              className={`subtile flex items-center justify-between gap-1.5 rounded-xl px-2.5 py-1.5 ${
                p.userId === viewerId ? 'border border-accent bg-accent/10' : ''
              } ${isElim ? 'opacity-55' : ''}`}
            >
              <PlayerNameChip
                player={p}
                isSelf={p.userId === viewerId}
                isWinner={is1st || is2nd}
              />
              {is1st && (
                <span className="shrink-0 rounded-full bg-win/15 px-1.5 py-0.5 font-mono text-[9px] font-extrabold text-win">
                  1st
                </span>
              )}
              {is2nd && (
                <span className="shrink-0 rounded-full bg-accent/15 px-1.5 py-0.5 font-mono text-[9px] font-extrabold text-accent">
                  2nd
                </span>
              )}
            </div>
          );
        })}
      </div>

      {/* GSL Matches: Opening A/B, Winners/Elim, Decider */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {group.matches.map((m) => (
          <BracketMatchCard key={m.matchId} match={m} viewerId={viewerId} onWatch={onWatch} />
        ))}
      </div>
    </div>
  );
}

export function CupView({
  cup,
  loading,
  joining,
  startingMatch,
  profile,
  loggedIn,
  postNumber,
  subredditName,
  theme,
  onRefresh,
  onJoinCup,
  onPlayMatch,
  onRequireLogin,
}: CupViewProps) {
  const [nowMs, setNowMs] = useState(() => getServerNowMs());
  const [watchingMatch, setWatchingMatch] = useState<CupMatch | null>(null);
  const [mobileRoundIdx, setMobileRoundIdx] = useState(0);
  const [showHowItWorks, setShowHowItWorks] = useState(false);
  const [showFullBracket, setShowFullBracket] = useState(false);
  const mobileCarouselRef = useRef<HTMLDivElement | null>(null);

  const [shareOpen, setShareOpen] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [shareStatus, setShareStatus] = useState<string | null>(null);
  const [copyingCard, setCopyingCard] = useState(false);

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(getServerNowMs()), 15_000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    return () => {
      if (shareUrl) URL.revokeObjectURL(shareUrl);
    };
  }, [shareUrl]);

  const viewerId = profile?.userId ?? null;
  const activeWindow = useMemo(() => {
    if (!cup) return null;
    return cup.windows.find((w) => w.phase === cup.phase) ?? null;
  }, [cup]);

  const timeLeftText = activeWindow
    ? formatRemainingTimeShort(activeWindow.endAt - nowMs)
    : cup?.champion
      ? 'Tournament Complete'
      : 'Closed';

  const playoffColumns = useMemo(() => {
    if (!cup) return [];
    const cols: Array<{ title: string; matches: CupMatch[] }> = [];
    const r16 = cup.playoffMatches.filter((m) => m.roundKind === 'r16');
    const qf = cup.playoffMatches.filter((m) => m.roundKind === 'quarters');
    const sf = cup.playoffMatches.filter((m) => m.roundKind === 'semis');
    const fn = cup.playoffMatches.filter((m) => m.roundKind === 'final');
    if (r16.length > 0) cols.push({ title: 'Round of 16', matches: r16 });
    if (qf.length > 0) cols.push({ title: 'Quarterfinals', matches: qf });
    if (sf.length > 0) cols.push({ title: 'Semifinals', matches: sf });
    if (fn.length > 0) cols.push({ title: 'Grand Final (Bo5)', matches: fn });
    return cols;
  }, [cup]);

  const handleOpenWatchMatch = (m: CupMatch) => {
    setWatchingMatch(m);
  };

  const handleWatchGrandFinal = () => {
    if (!cup) return;
    const finalM = cup.playoffMatches.find((m) => m.roundKind === 'final');
    if (finalM && finalM.canWatch) {
      setWatchingMatch(finalM);
    }
  };

  const handleShareChampCard = async () => {
    if (!profile || !cup?.champion) return;
    setCopyingCard(true);
    setShareOpen(true);
    const params: ShareCardParams = {
      variant: 'cup',
      username: profile.username,
      snoovatarUrl: profile.snoovatarUrl,
      countryCode: profile.countryCode,
      challengeName: 'Daily Cup Champion',
      timeMs: profile.sprintPbMs,
      streak: profile.streak,
      cupWinsCount: (profile.cupWins ?? 0) || 1,
      postNumber,
      subredditName,
      theme,
    };
    try {
      const res = await copyShareCardOrText(params);
      let blob = res.blob;
      if (!blob) {
        try {
          blob = await renderShareCardBlob(params);
        } catch {
          blob = null;
        }
      }
      if (blob) {
        const nextUrl = URL.createObjectURL(blob);
        setShareUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return nextUrl;
        });
      }
      setShareStatus(res.message);
    } finally {
      setCopyingCard(false);
    }
  };

  if (loading && !cup) {
    return (
      <div className="flex w-full items-center justify-center py-12 text-xs font-bold text-ink-2">
        Loading Daily Cup bracket...
      </div>
    );
  }

  if (!cup) {
    return (
      <div className="card rounded-3xl p-6 text-center">
        <p className="text-sm font-bold text-ink">Unable to load Daily Cup right now.</p>
        <button type="button" onClick={onRefresh} className="btn btn-secondary btn-sm mt-3">
          Retry
        </button>
      </div>
    );
  }

  const activeMatch = cup.viewerActiveMatch;
  const activeOpp = activeMatch
    ? activeMatch.p1?.userId === viewerId
      ? activeMatch.p2
      : activeMatch.p1
    : null;
  const activeMatchPlayable = Boolean(
    activeMatch &&
      viewerId &&
      activeMatch.p1 &&
      activeMatch.p2 &&
      !activeMatch.playedBy.includes(viewerId) &&
      nowMs >= activeMatch.windowStartAt &&
      nowMs < activeMatch.windowEndAt
  );
  const viewerAlreadySubmittedActive = Boolean(
    activeMatch && viewerId && activeMatch.playedBy.includes(viewerId)
  );
  const finalMatch = cup.playoffMatches.find((m) => m.roundKind === 'final') ?? null;
  const isViewerChampion = Boolean(
    viewerId && cup.champion && !cup.champion.isBot && cup.champion.userId === viewerId
  );
  const noHumanInFinal = Boolean(
    cup.champion?.isBot ||
      (finalMatch && finalMatch.p1?.isBot && finalMatch.p2?.isBot)
  );

  const stageSteps: Array<{ key: string; label: string; active: boolean }> = [
    { key: 'groups', label: 'Groups', active: cup.phase === 'groups' },
    ...(cup.bracketSize === 16
      ? [{ key: 'r16', label: 'R16', active: cup.phase === 'r16' }]
      : []),
    { key: 'quarters', label: 'Quarters', active: cup.phase === 'quarters' },
    { key: 'semis', label: 'Semis', active: cup.phase === 'semis' },
    {
      key: 'final',
      label: 'Final',
      active: cup.phase === 'final' || cup.phase === 'finished',
    },
  ];

  return (
    <div className="flex w-full flex-col gap-4 px-1 py-2 sm:px-2 sm:py-3">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="eyebrow">Async Daily Tournament · {cup.dayKey}</div>
          <h1 className="flex items-center gap-2 text-xl font-extrabold tracking-tight text-ink sm:text-2xl">
            <Trophy className="h-5 w-5 text-amber-500" />
            Daily Cup
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/35 bg-accent/10 px-3 py-1 font-mono text-xs font-extrabold text-accent">
            <Clock className="h-3.5 w-3.5" />
            {cup.phase === 'joining' ? 'Sign-ups open' : cup.phaseLabel} · {timeLeftText}
          </span>

          <button
            type="button"
            onClick={onRefresh}
            className="btn btn-ghost btn-sm"
            aria-label="Refresh Cup"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 1. Stage Strip: Groups > Quarters > Semis > Final */}
      <div
        className="card flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3 py-2.5"
        data-testid="cup-stage-strip"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {stageSteps.map((step, idx) => (
            <div key={step.key} className="flex items-center gap-1.5">
              {idx > 0 && <ChevronRight className="h-3.5 w-3.5 text-ink-3" />}
              <span
                className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-extrabold ${
                  step.active
                    ? 'border-accent bg-accent/15 text-accent'
                    : 'border-line bg-white/70 text-ink-2 dark:bg-[#1E1D1B]/70'
                }`}
              >
                {step.label}
              </span>
            </div>
          ))}
        </div>

        {activeWindow && (
          <span className="font-mono text-[11px] font-bold text-ink-2">
            Deadline: {formatLocalAndUtcTime(activeWindow.endAt)}
          </span>
        )}
      </div>

      {/* Champion / Bots Won Banner */}
      {(cup.champion || noHumanInFinal) && (
        <div className="glass-bezel" data-testid="cup-champion-banner">
          <div className="glass-chamber dot-matrix flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-400/20 text-amber-500">
                {noHumanInFinal ? <Bot className="h-6 w-6" /> : <Crown className="h-6 w-6" />}
              </div>
              <div>
                <div className="font-mono text-[10px] font-extrabold uppercase tracking-wider text-amber-500">
                  {noHumanInFinal ? 'Bots Took the Crown' : 'Daily Cup Champion'}
                </div>
                <div className="text-base font-extrabold text-ink sm:text-lg">
                  {noHumanInFinal
                    ? "Bots won today's Cup, beat them tomorrow"
                    : `🏆 u/${cup.champion?.username ?? 'Champion'} won today's Cup!`}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {finalMatch?.canWatch && (
                <button
                  type="button"
                  onClick={handleWatchGrandFinal}
                  className="btn btn-primary btn-sm"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  Watch the Grand Final
                </button>
              )}
              {isViewerChampion && (
                <button
                  type="button"
                  disabled={copyingCard}
                  onClick={() => void handleShareChampCard()}
                  className="btn btn-secondary btn-sm"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  Daily Cup Champion Card
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 2. Single Primary Action Card: Join (before +6h), Your next match, or Eliminated */}
      {cup.phase === 'joining' ? (
        <div className="glass-bezel">
          <div className="glass-chamber dot-matrix flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 font-mono text-[11px] font-extrabold uppercase tracking-wider text-accent">
                <Users className="h-3.5 w-3.5" />
                Sign-ups Open ({cup.entrants.length} entered)
              </div>
              <h2 className="text-base font-extrabold text-ink sm:text-lg">
                {cup.joined
                  ? "You're in today's Daily Cup!"
                  : 'Async GSL Groups + Playoff Bracket'}
              </h2>
              <p className="text-xs text-ink-2">
                {activeWindow
                  ? `Groups lock ${formatLocalAndUtcTime(activeWindow.endAt)} (${timeLeftText}).`
                  : 'Groups lock at reset +6h. Play each match anytime inside its window.'}
              </p>
            </div>

            {!cup.joined ? (
              <button
                type="button"
                disabled={joining}
                onClick={loggedIn ? onJoinCup : onRequireLogin}
                className="btn btn-primary btn-lg"
              >
                <Trophy className="h-4 w-4" />
                {!loggedIn ? 'Log in to Join' : joining ? 'Joining...' : "Join today's Cup"}
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-win/15 px-3 py-1.5 font-mono text-xs font-extrabold text-win">
                ✓ Registered · Awaiting Group Lock
              </span>
            )}
          </div>
        </div>
      ) : activeMatch ? (
        <div className="glass-bezel" data-testid="cup-next-match-card">
          <div className="glass-chamber dot-matrix flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 font-mono text-[11px] font-extrabold uppercase tracking-wider text-accent">
                <Swords className="h-3.5 w-3.5" />
                Your next match · {activeMatch.roundLabel} (Bo{activeMatch.seriesFormat})
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-ink-2">vs</span>
                {activeOpp ? (
                  <PlayerNameChip player={activeOpp} isSelf={false} isWinner={false} />
                ) : (
                  <span className="font-mono text-xs font-bold text-ink-3">Waiting on feeder match</span>
                )}
                <span className="rounded-full bg-black/6 px-2 py-0.5 font-mono text-[11px] font-extrabold text-ink dark:bg-white/10">
                  Score {activeMatch.p1 ? activeMatch.scores[activeMatch.p1.userId] ?? 0 : 0}-
                  {activeMatch.p2 ? activeMatch.scores[activeMatch.p2.userId] ?? 0 : 0}
                </span>
              </div>

              <div className="font-mono text-[11px] font-semibold text-ink-2">
                Play by {formatLocalAndUtcTime(activeMatch.windowEndAt)} (
                {formatRemainingTimeShort(activeMatch.windowEndAt - nowMs)})
              </div>
            </div>

            {activeMatchPlayable ? (
              <button
                type="button"
                disabled={startingMatch}
                onClick={() => onPlayMatch(activeMatch)}
                className="btn btn-primary btn-lg"
              >
                <Play className="h-4 w-4 fill-current" />
                {startingMatch ? 'Starting...' : 'Play match'}
              </button>
            ) : viewerAlreadySubmittedActive ? (
              <span className="rounded-full bg-amber-500/15 px-3 py-1.5 font-mono text-xs font-extrabold text-amber-600 dark:text-amber-300">
                Ghost submitted · Waiting on opponent
              </span>
            ) : (
              <span className="rounded-full bg-black/6 px-3 py-1.5 font-mono text-xs font-bold text-ink-2 dark:bg-white/8">
                Opens {formatLocalAndUtcTime(activeMatch.windowStartAt)}
              </span>
            )}
          </div>
        </div>
      ) : cup.viewerEliminated ? (
        <div className="glass-bezel" data-testid="cup-eliminated-card">
          <div className="glass-chamber dot-matrix flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
            <div>
              <div className="font-mono text-[11px] font-extrabold uppercase tracking-wider text-ink-3">
                Eliminated
              </div>
              <div className="text-base font-extrabold text-ink">
                You&apos;re out, watch the rest
              </div>
            </div>
            {finalMatch?.canWatch && (
              <button
                type="button"
                onClick={handleWatchGrandFinal}
                className="btn btn-secondary btn-sm"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Watch the Final
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="card rounded-2xl px-4 py-3 text-xs font-semibold text-ink-2">
          Sign-ups closed for today&apos;s Cup — open the full bracket below to watch any match.
        </div>
      )}

      {/* 3. How the Cup works (3 short lines, collapsed by default) */}
      <div className="card rounded-2xl p-3">
        <button
          type="button"
          aria-expanded={showHowItWorks}
          onClick={() => setShowHowItWorks((v) => !v)}
          className="flex w-full cursor-pointer items-center justify-between text-left"
          data-testid="cup-how-it-works-toggle"
        >
          <span className="inline-flex items-center gap-1.5 font-mono text-xs font-extrabold uppercase tracking-wider text-ink-2">
            <HelpCircle className="h-3.5 w-3.5 text-accent" />
            How the Cup works
          </span>
          <ChevronDown
            className={`h-4 w-4 text-ink-3 transition-transform ${showHowItWorks ? 'rotate-180' : ''}`}
          />
        </button>

        {showHowItWorks && (
          <ul className="mt-2.5 space-y-1 border-t border-line/70 pt-2.5 text-xs text-ink-2">
            <li>1. Join before reset +6h to get placed into a random 4-player GSL group.</li>
            <li>2. Play your Bo3 match (Grand Final is Bo5) anytime before its round deadline.</li>
            <li>3. Top 2 per group advance to single-elimination playoffs for the crown.</li>
          </ul>
        )}
      </div>

      {/* 4. Full Bracket + Round Deadlines (collapsed by default) */}
      <div className="space-y-3">
        <button
          type="button"
          aria-expanded={showFullBracket}
          onClick={() => setShowFullBracket((v) => !v)}
          className="btn btn-secondary w-full justify-between"
          data-testid="cup-bracket-toggle"
        >
          <span>{showFullBracket ? 'Hide full bracket' : 'Show full bracket'}</span>
          <ChevronDown
            className={`h-4 w-4 transition-transform ${showFullBracket ? 'rotate-180' : ''}`}
          />
        </button>

        {showFullBracket && (
          <div className="space-y-4">
            {/* Round Windows with Local Time + Zone + UTC */}
            <div className="card rounded-2xl p-3">
              <div className="mb-2 font-mono text-[10px] font-extrabold uppercase tracking-wider text-ink-3">
                Round Deadlines (Your Local Time + UTC)
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                {cup.windows.map((w) => {
                  const isCur = cup.phase === w.phase;
                  return (
                    <div
                      key={w.phase}
                      className={`rounded-xl border px-2.5 py-1.5 ${
                        isCur
                          ? 'border-accent bg-accent/12'
                          : 'border-line bg-white/60 dark:bg-[#1E1D1B]/60'
                      }`}
                    >
                      <div className="truncate font-mono text-[10px] font-extrabold text-ink">
                        {w.label}
                      </div>
                      <div className="font-mono text-[10px] text-ink-2">
                        Ends {formatLocalAndUtcTime(w.endAt)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Groups Section */}
            {cup.groups.length > 0 && (
              <section className="space-y-2.5">
                <h2 className="font-mono text-xs font-extrabold uppercase tracking-wider text-ink-2">
                  Group Stage (GSL · Top 2 Advance)
                </h2>
                <div className={`grid grid-cols-1 gap-3 ${cup.groups.length > 1 ? 'lg:grid-cols-2' : ''}`}>
                  {cup.groups.map((g) => (
                    <GslGroupCard
                      key={g.groupIndex}
                      group={g}
                      viewerId={viewerId}
                      onWatch={handleOpenWatchMatch}
                    />
                  ))}
                </div>
              </section>
            )}

            {/* Playoff Bracket Tree */}
            {playoffColumns.length > 0 && (
              <section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-mono text-xs font-extrabold uppercase tracking-wider text-ink-2">
                    Playoffs ({cup.bracketSize}-Player Single Elimination)
                  </h2>
                  {cup.yesterdayChampion && (
                    <span className="font-mono text-[11px] font-bold text-ink-3">
                      Yesterday&apos;s champ:{' '}
                      {cup.yesterdayChampion.isBot
                        ? cup.yesterdayChampion.username
                        : `u/${cup.yesterdayChampion.username}`}
                    </span>
                  )}
                </div>

                {/* Desktop Full Tree with Connector Lines (>= 640px) */}
                <div className="hidden overflow-x-auto pb-2 sm:block" data-testid="cup-desktop-bracket">
                  <div className="flex min-w-[680px] items-stretch gap-6">
                    {playoffColumns.map((col, colIdx) => {
                      const hasNext = colIdx < playoffColumns.length - 1;
                      return (
                        <div key={col.title} className="relative flex flex-1 flex-col">
                          <div className="mb-2 text-center font-mono text-[11px] font-extrabold uppercase tracking-wider text-accent">
                            {col.title}
                          </div>
                          <div className="flex flex-1 flex-col justify-around gap-3">
                            {col.matches.map((m) => (
                              <div key={m.matchId} className="relative flex items-center">
                                <div className="w-full">
                                  <BracketMatchCard
                                    match={m}
                                    viewerId={viewerId}
                                    onWatch={handleOpenWatchMatch}
                                  />
                                </div>
                                {hasNext && (
                                  <span
                                    aria-hidden="true"
                                    className="pointer-events-none -right-6 hidden h-0.5 w-6 bg-line lg:absolute lg:block"
                                  />
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Phone Horizontal Swipe by Round (< 640px) */}
                <div className="space-y-2 sm:hidden" data-testid="cup-mobile-bracket">
                  <div className="flex gap-1 overflow-x-auto pb-1">
                    {playoffColumns.map((col, idx) => (
                      <button
                        key={col.title}
                        type="button"
                        onClick={() => {
                          setMobileRoundIdx(idx);
                          const el = mobileCarouselRef.current?.children[idx] as HTMLElement | undefined;
                          el?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
                        }}
                        className={`shrink-0 rounded-full px-3 py-1 font-mono text-[11px] font-bold ${
                          mobileRoundIdx === idx
                            ? 'bg-accent text-[var(--color-accent-ink)]'
                            : 'subtile text-ink-2'
                        }`}
                      >
                        {col.title}
                      </button>
                    ))}
                  </div>

                  <div
                    ref={mobileCarouselRef}
                    className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2"
                  >
                    {playoffColumns.map((col) => (
                      <div
                        key={col.title}
                        className="w-[86vw] shrink-0 snap-center space-y-2"
                      >
                        <div className="font-mono text-[11px] font-extrabold uppercase text-accent">
                          {col.title}
                        </div>
                        {col.matches.map((m) => (
                          <BracketMatchCard
                            key={m.matchId}
                            match={m}
                            viewerId={viewerId}
                            onWatch={handleOpenWatchMatch}
                          />
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            )}
          </div>
        )}
      </div>

      <CupWatchModal
        open={Boolean(watchingMatch)}
        match={watchingMatch}
        champion={watchingMatch?.roundKind === 'final' ? cup.champion : null}
        onClose={() => setWatchingMatch(null)}
      />

      <ShareCardModal
        open={shareOpen}
        previewUrl={shareUrl}
        statusMessage={shareStatus}
        copying={copyingCard}
        onCopyAgain={() => void handleShareChampCard()}
        onClose={() => setShareOpen(false)}
      />
    </div>
  );
}
