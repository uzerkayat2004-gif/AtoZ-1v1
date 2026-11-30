import { useState, type MouseEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Crown,
  Flame,
  RotateCcw,
  Share2,
  Trophy,
} from 'lucide-react';
import { canRunAsUser, showToast } from '@devvit/web/client';
import { getTierInfo } from '../../shared/elo';
import type { MatchState, SoloFinishResponse } from '../../shared/types';
import { AvatarBadge } from '../components/AvatarBadge';
import { TierBadge } from '../components/TierBadge';
import { apiClient } from '../engine/apiClient';
import { formatLimitSeconds, formatMs } from '../engine/typingEngine';

export type SoloResultPayload = {
  kind: 'solo';
  mode: 'solo-daily' | 'sprint';
  challengeName: string;
  data: SoloFinishResponse;
  dayKey: string;
};

export type MatchResultPayload = {
  kind: 'match';
  match: MatchState;
  viewerUserId: string;
  streakAfter: number;
};

export type DojoResultPayload = {
  kind: 'dojo';
  botName: string;
  botElo: number;
  won: boolean;
  playerScore: number;
  opponentScore: number;
  bestSplitMs: number;
  avgAccuracyPct: number;
};

export type AnyResultPayload =
  | SoloResultPayload
  | MatchResultPayload
  | DojoResultPayload;

type ResultViewProps = {
  result: AnyResultPayload;
  onPlayAgain: () => void;
  onNextOpponent?: (() => void) | undefined;
  onOpenBoards: () => void;
  onBackHome: () => void;
};

export function ResultView({
  result,
  onPlayAgain,
  onNextOpponent,
  onOpenBoards,
  onBackHome,
}: ResultViewProps) {
  const [sharing, setSharing] = useState(false);
  const [sharedComment, setSharedComment] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);

  if (result.kind === 'solo') {
    const { data, challengeName, mode, dayKey } = result;
    const canShowShare =
      mode === 'solo-daily' &&
      data.passed &&
      !data.unverified &&
      data.canShare &&
      !data.sharedToday &&
      !sharedComment;

    const handleShare = async (e: MouseEvent<HTMLButtonElement>) => {
      setSharing(true);
      setShareError(null);
      try {
        let allowRunAsUser = false;
        try {
          allowRunAsUser = await canRunAsUser(e.nativeEvent);
        } catch {
          allowRunAsUser = false;
        }
        const res = await apiClient.shareResult({
          challengeKind: 'solo-daily',
          dayKey,
          allowRunAsUser,
        });
        if (res.ok) {
          setSharedComment(res.commentText);
          showToast({ appearance: 'success', text: 'Shared result comment on today’s post!' });
        } else {
          setShareError(res.error ?? 'Already shared today.');
        }
      } catch (err) {
        setShareError(err instanceof Error ? err.message : 'Unable to share right now.');
      } finally {
        setSharing(false);
      }
    };

    return (
      <div className="mx-auto flex min-h-dvh w-full max-w-md items-center justify-center p-3 sm:p-5">
        <div className="glass-bezel w-full">
          <div className="glass-chamber dot-matrix space-y-4 p-5 text-center sm:p-6">
            <div className="space-y-1">
              <div
                className={`inline-flex items-center gap-1.5 font-mono text-xs font-extrabold uppercase tracking-wider ${
                  data.passed ? 'text-win' : 'text-danger'
                }`}
              >
                {data.passed ? <Crown className="h-3.5 w-3.5 text-amber-500" /> : null}
                {mode === 'solo-daily'
                  ? data.passed
                    ? 'Passed Target'
                    : 'Not Finished'
                  : data.completed
                    ? 'Sprint Complete'
                    : 'Incomplete'}
              </div>
              <h1 className="text-xl font-extrabold text-ink">{challengeName}</h1>
            </div>

            <div className="subtile space-y-1.5 rounded-2xl p-4">
              <div className="font-mono text-4xl font-extrabold tracking-tight text-ink">
                {data.timeMs !== null
                  ? formatMs(data.timeMs)
                  : `${data.reachedIndex} / ${data.totalLetters}`}
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2 text-xs font-bold">
                {data.limitMs !== null && (
                  <span className="text-ink-2">{formatLimitSeconds(data.limitMs)} limit</span>
                )}
                <span className="text-ink-3">·</span>
                <span className="text-ink-2">{data.accuracyPct}% acc</span>
                {mode === 'solo-daily' && data.isOfficialFirstFinish && (
                  <span className="rounded-full bg-win/15 px-2.5 py-0.5 text-win">
                    Official time locked in
                  </span>
                )}
                {mode === 'solo-daily' && data.isPractice && (
                  <span className="rounded-full bg-black/8 px-2.5 py-0.5 text-ink-2 dark:bg-white/10">
                    Practice
                  </span>
                )}
                {data.isNewPb && (
                  <span className="rounded-full bg-accent/15 px-2.5 py-0.5 text-accent">
                    New Personal Best!
                  </span>
                )}
              </div>

              {data.unverified && (
                <div className="mt-2 inline-flex items-center gap-1.5 rounded-xl bg-amber-500/15 px-3 py-1 text-xs font-bold text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Sub-2.6s pace flagged as unverified for mod review
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 text-left">
              <div className="subtile rounded-xl px-3 py-2.5">
                <div className="text-[11px] font-bold uppercase text-ink-3">Rank &amp; Pace</div>
                <div className="mt-0.5 font-mono text-sm font-extrabold text-ink">
                  {data.rank !== null ? `#${data.rank} of ${data.totalPlayers}` : 'Unranked'}
                </div>
                {data.percentileFaster !== null && data.rank !== null && (
                  <div className="text-[11px] font-semibold text-ink-2">
                    Faster than {data.percentileFaster}% today
                  </div>
                )}
              </div>

              <div className="subtile rounded-xl px-3 py-2.5">
                <div className="text-[11px] font-bold uppercase text-ink-3">Daily Streak</div>
                <div className="mt-0.5 flex items-center gap-1 font-mono text-sm font-extrabold text-ink">
                  <Flame className="h-4 w-4 text-amber-500" />
                  {data.streak} {data.streak === 1 ? 'day' : 'days'}
                </div>
                <div className="text-[11px] font-semibold text-ink-2">
                  Best: {data.bestStreak}d
                </div>
              </div>
            </div>

            {canShowShare && (
              <button
                type="button"
                disabled={sharing}
                onClick={(e) => void handleShare(e)}
                className="btn btn-secondary w-full"
              >
                <Share2 className="h-4 w-4" />
                {sharing ? 'Sharing...' : 'Share my time'}
              </button>
            )}

            {(sharedComment || data.sharedToday) && (
              <div className="rounded-xl bg-win/12 px-3 py-2 text-xs font-semibold text-win">
                <span className="inline-flex items-center gap-1">
                  <Check className="h-3.5 w-3.5" />
                  {sharedComment ? `Posted: ${sharedComment}` : 'Already shared on today’s post'}
                </span>
              </div>
            )}

            {shareError && <div className="text-xs font-semibold text-danger">{shareError}</div>}

            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={onPlayAgain} className="btn btn-primary">
                  <RotateCcw className="h-4 w-4" />
                  {mode === 'solo-daily' ? 'Play again (practice)' : 'Sprint again'}
                </button>
                <button type="button" onClick={onOpenBoards} className="btn btn-secondary">
                  <Trophy className="h-4 w-4" />
                  Boards
                </button>
              </div>
              <button type="button" onClick={onBackHome} className="btn btn-ghost w-full">
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (result.kind === 'dojo') {
    const tier = getTierInfo(result.botElo).tier.name;
    return (
      <div className="mx-auto flex min-h-dvh w-full max-w-md items-center justify-center p-3 sm:p-5">
        <div className="glass-bezel w-full">
          <div className="glass-chamber dot-matrix space-y-4 p-5 text-center sm:p-6">
            <div
              className={`inline-flex items-center gap-1.5 font-mono text-xs font-extrabold uppercase tracking-wider ${
                result.won ? 'text-win' : 'text-danger'
              }`}
            >
              {result.won && <Crown className="h-3.5 w-3.5 text-amber-500" />}
              {result.won ? 'Dojo Victory' : 'Dojo Defeat'} · {result.playerScore}–
              {result.opponentScore}
            </div>
            <div className="flex items-center justify-center gap-2">
              <AvatarBadge username={result.botName} isBot size="sm" />
              <TierBadge tier={tier} size="xs" />
            </div>
            <div className="subtile grid grid-cols-2 gap-2 rounded-2xl p-3">
              <div>
                <div className="text-[11px] font-bold uppercase text-ink-3">Best Split</div>
                <div className="font-mono text-lg font-extrabold text-ink">
                  {result.bestSplitMs > 0 ? formatMs(result.bestSplitMs) : '--'}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-bold uppercase text-ink-3">Accuracy</div>
                <div className="font-mono text-lg font-extrabold text-ink">
                  {result.avgAccuracyPct}%
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={onBackHome} className="btn btn-secondary">
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
              <button type="button" onClick={onPlayAgain} className="btn btn-primary">
                <RotateCcw className="h-4 w-4" />
                Rematch Bot
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Live 1v1 Match result (duel-daily, ranked, friend)
  const { match, viewerUserId, streakAfter } = result;
  const selfPlayer = match.players.find((p) => p.userId === viewerUserId) ?? match.players[0];
  const oppPlayer = match.players.find((p) => p.userId !== selfPlayer.userId) ?? match.players[1];
  const won = match.winnerUserId === selfPlayer.userId;
  const selfScore = match.scores[selfPlayer.userId] ?? 0;
  const oppScore = match.scores[oppPlayer.userId] ?? 0;
  const eloChange = match.eloChanges?.[selfPlayer.userId];
  const dailyMeta = match.dailyCompletedBy?.[selfPlayer.userId];
  const isWinStreakMode = match.mode === 'duel-daily' && match.duelKind === 'win-streak';
  const streakTotal = match.streakUpdate?.streak ?? streakAfter;

  const canShareMatchDaily =
    match.mode === 'duel-daily' &&
    Boolean(dailyMeta && dailyMeta.officialTimeMs !== null) &&
    !sharedComment;

  const handleShareDuel = async (e: MouseEvent<HTMLButtonElement>) => {
    setSharing(true);
    setShareError(null);
    try {
      let allowRunAsUser = false;
      try {
        allowRunAsUser = await canRunAsUser(e.nativeEvent);
      } catch {
        allowRunAsUser = false;
      }
      const res = await apiClient.shareResult({
        challengeKind: 'duel-daily',
        dayKey: match.dayKey,
        allowRunAsUser,
      });
      if (res.ok) {
        setSharedComment(res.commentText);
        showToast({ appearance: 'success', text: 'Shared 1v1 result on today’s post!' });
      } else {
        setShareError(res.error ?? 'Already shared today.');
      }
    } catch (err) {
      setShareError(err instanceof Error ? err.message : 'Unable to share right now.');
    } finally {
      setSharing(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md items-center justify-center p-3 sm:p-5">
      <div className="glass-bezel w-full">
        <div className="glass-chamber dot-matrix space-y-4 p-5 text-center sm:p-6">
          <div className="space-y-1.5">
            <div
              className={`inline-flex items-center gap-1.5 font-mono text-xs font-extrabold uppercase tracking-wider ${
                won ? 'text-win' : 'text-danger'
              }`}
            >
              {won && <Crown className="h-3.5 w-3.5 text-amber-500" />}
              {won ? 'Victory' : 'Defeat'} · {selfScore}–{oppScore}
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2">
              <AvatarBadge
                username={selfPlayer.username}
                snoovatarUrl={selfPlayer.snoovatarUrl}
                size="sm"
              />
              <span className="text-xs font-bold text-ink-2">vs</span>
              <AvatarBadge
                username={oppPlayer.username}
                snoovatarUrl={oppPlayer.snoovatarUrl}
                isBot={oppPlayer.isBot}
                size="sm"
              />
            </div>

            {match.unrankedBotFallback && (
              <div className="inline-block rounded-full bg-amber-500/15 px-2.5 py-0.5 font-mono text-[11px] font-bold text-amber-700 dark:text-amber-300">
                Unranked: practice vs bot
              </div>
            )}
            {match.reason && (
              <div className="text-xs font-semibold text-ink-2">
                {match.reason === 'opponent-disconnected' || match.reason === 'player-forfeit'
                  ? 'Ended early by disconnect / forfeit'
                  : match.reason}
              </div>
            )}
          </div>

          {/* Elo / Win Streak / Official Daily Summary */}
          {eloChange && (
            <div className="subtile flex items-center justify-center gap-3 rounded-2xl px-4 py-3">
              <TierBadge tier={getTierInfo(eloChange.after).tier.name} size="sm" />
              <div className="text-left">
                <div className="font-mono text-lg font-extrabold text-ink">{eloChange.after} Elo</div>
                <div
                  className={`font-mono text-xs font-extrabold ${
                    eloChange.delta >= 0 ? 'text-win' : 'text-danger'
                  }`}
                >
                  {eloChange.delta >= 0 ? `+${eloChange.delta}` : eloChange.delta} Ranked
                </div>
              </div>
            </div>
          )}

          {isWinStreakMode && dailyMeta && dailyMeta.officialTimeMs === null && (
            <div className="subtile rounded-2xl px-4 py-3 text-xs font-bold text-ink">
              {won
                ? `Win Streak Progress: ${dailyMeta.streakCount} / 3 wins today (${
                    dailyMeta.streakClean ? 'Clean run!' : 'Late streak'
                  })`
                : 'Streak reset to 0 — win 3 straight to lock today’s board!'}
            </div>
          )}

          {dailyMeta && dailyMeta.officialTimeMs !== null && (
            <div className="grid grid-cols-2 gap-2 text-left">
              <div className="subtile rounded-xl px-3 py-2">
                <div className="text-[10px] font-bold uppercase text-ink-3">1v1 Daily Rank</div>
                <div className="font-mono text-sm font-extrabold text-win">
                  {dailyMeta.rank !== null ? `#${dailyMeta.rank} · ` : ''}
                  {formatMs(dailyMeta.officialTimeMs)}
                </div>
                {dailyMeta.percentileFaster !== null && dailyMeta.rank !== null && (
                  <div className="text-[11px] font-semibold text-ink-2">
                    Faster than {dailyMeta.percentileFaster}% today
                  </div>
                )}
              </div>
              <div className="subtile rounded-xl px-3 py-2">
                <div className="text-[10px] font-bold uppercase text-ink-3">Daily Streak</div>
                <div className="flex items-center gap-1 font-mono text-sm font-extrabold text-ink">
                  <Flame className="h-4 w-4 text-amber-500" />
                  {streakTotal}d
                </div>
                <div className="text-[11px] font-semibold text-ink-2">Official time locked in</div>
              </div>
            </div>
          )}

          {/* Round-by-round breakdown */}
          {match.roundHistory.length > 0 && (
            <div className="subtile space-y-1.5 rounded-2xl p-3 text-left">
              <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-3">
                Rounds
              </div>
              {match.roundHistory.map((r, i) => {
                const s = r.players[selfPlayer.userId];
                const o = r.players[oppPlayer.userId];
                const rWon = r.winnerUserId === selfPlayer.userId;
                return (
                  <div
                    key={`${r.roundNumber}-${i}`}
                    className="flex items-center justify-between text-xs font-mono"
                  >
                    <span className="font-bold text-ink-2">
                      R{r.roundNumber} {r.replayed ? '(Tie)' : ''}
                    </span>
                    <span className={`font-extrabold ${rWon ? 'text-win' : 'text-ink'}`}>
                      You: {s?.validTimeMs ? formatMs(s.validTimeMs) : `${s?.cursor ?? 0}/${r.letterCount}`}
                    </span>
                    <span className="text-ink-2">
                      {o?.validTimeMs ? formatMs(o.validTimeMs) : `${o?.cursor ?? 0}/${r.letterCount}`}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {canShareMatchDaily && (
            <button
              type="button"
              disabled={sharing}
              onClick={(e) => void handleShareDuel(e)}
              className="btn btn-secondary w-full"
            >
              <Share2 className="h-4 w-4" />
              {sharing ? 'Sharing...' : 'Share my time'}
            </button>
          )}

          {sharedComment && (
            <div className="rounded-xl bg-win/12 px-3 py-2 text-xs font-semibold text-win">
              Posted: {sharedComment}
            </div>
          )}
          {shareError && <div className="text-xs font-semibold text-danger">{shareError}</div>}

          <div className="flex flex-col gap-2">
            {onNextOpponent && (
              <button type="button" onClick={onNextOpponent} className="btn btn-primary w-full">
                {isWinStreakMode ? 'Next Opponent' : 'Queue Again'}
                <ArrowRight className="h-4 w-4" />
              </button>
            )}
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={onOpenBoards} className="btn btn-secondary">
                <Trophy className="h-4 w-4" />
                Boards
              </button>
              <button type="button" onClick={onBackHome} className="btn btn-secondary">
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
