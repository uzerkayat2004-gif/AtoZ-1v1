import { useState, type MouseEvent } from 'react';
import {
  ArrowLeft,
  Check,
  Clock,
  Copy,
  Play,
  RefreshCw,
  Share2,
  ShieldCheck,
  Swords,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { canRunAsUser, showShareSheet, showToast } from '@devvit/web/client';
import { formatCustomChallengeExpiryLabel } from '../../shared/customChallenge';
import type { CustomChallengeView, PlayerProfile } from '../../shared/types';
import { apiClient } from '../engine/apiClient';
import { copyTextToClipboard } from '../engine/shareCard';
import { formatLimitSeconds, formatMs } from '../engine/typingEngine';
import { AvatarCircle } from './AvatarBadge';
import { CountryFlag } from './CountryFlag';
import { TopAudioControls } from './TopAudioControls';

type CustomChallengeViewPanelProps = {
  view: CustomChallengeView;
  profile: PlayerProfile | null;
  loggedIn: boolean;
  musicEnabled: boolean;
  onToggleMusic: () => void;
  soundMuted: boolean;
  onToggleSound: () => void;
  onUpdateView: (next: CustomChallengeView) => void;
  onPlayRun: (challengeId: string, isHostSetup: boolean) => void;
  onJoinedLiveRoom: (roomCode: string) => void;
  onBack: () => void;
  onRequireLogin: () => void;
};

export function CustomChallengeViewPanel({
  view,
  loggedIn,
  musicEnabled,
  onToggleMusic,
  soundMuted,
  onToggleSound,
  onUpdateView,
  onPlayRun,
  onJoinedLiveRoom,
  onBack,
  onRequireLogin,
}: CustomChallengeViewPanelProps) {
  const { challenge } = view;
  const [busy, setBusy] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [copied, setCopied] = useState(false);

  const shareUrl =
    challenge.postUrl ??
    (typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}?challenge=${encodeURIComponent(challenge.id)}`
      : `?challenge=${challenge.id}`);

  const handleRefresh = async () => {
    setBusy(true);
    try {
      const res = await apiClient.getCustomChallenge(challenge.id);
      onUpdateView(res.view);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to refresh challenge.');
    } finally {
      setBusy(false);
    }
  };

  const handleJoinOrRequest = async () => {
    if (!loggedIn) {
      onRequireLogin();
      return;
    }
    setBusy(true);
    try {
      const res = await apiClient.joinCustomChallenge(challenge.id);
      onUpdateView(res.view);
      showToast({
        appearance: 'success',
        text:
          res.joinStatus === 'pending'
            ? 'Join request sent to host!'
            : 'Joined challenge! Race when ready.',
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to join challenge.');
    } finally {
      setBusy(false);
    }
  };

  const handleDecide = async (targetUserId: string, decision: 'approve' | 'decline') => {
    setBusy(true);
    try {
      const res = await apiClient.decideCustomChallenge({
        challengeId: challenge.id,
        targetUserId,
        decision,
      });
      onUpdateView(res.view);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update joiner.');
    } finally {
      setBusy(false);
    }
  };

  const handlePublishPost = async (e: MouseEvent<HTMLButtonElement>) => {
    setPublishing(true);
    try {
      let allowRunAsUser = true;
      try {
        allowRunAsUser = await canRunAsUser(e.nativeEvent);
      } catch {
        allowRunAsUser = false;
      }
      const res = await apiClient.publishCustomChallengePost({
        challengeId: challenge.id,
        allowRunAsUser,
      });
      onUpdateView(res.view);
      if (res.postedAs === 'USER' && res.postUrl) {
        await copyTextToClipboard(res.postUrl);
        showToast({ appearance: 'success', text: 'Posted to subreddit! Link copied.' });
      } else {
        await copyTextToClipboard(shareUrl);
        showToast('Challenge link copied! Share it with players.');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to publish challenge post.');
    } finally {
      setPublishing(false);
    }
  };

  const handleAskLiveDuel = async () => {
    if (!loggedIn) {
      onRequireLogin();
      return;
    }
    setBusy(true);
    try {
      const res = await apiClient.requestLiveCustomChallenge(challenge.id);
      onUpdateView(res.view);
      showToast({ appearance: 'success', text: `Live 1v1 request sent! Room ${res.roomCode}` });
      onJoinedLiveRoom(res.roomCode);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to start live 1v1.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-3 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <button type="button" onClick={onBack} className="btn btn-ghost btn-sm px-2 text-xs">
          <ArrowLeft className="h-4 w-4" />
          Back
        </button>

        <div className="flex items-center gap-1">
          <TopAudioControls
            musicEnabled={musicEnabled}
            onToggleMusic={onToggleMusic}
            soundMuted={soundMuted}
            onToggleSound={onToggleSound}
            compact
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRefresh()}
            className="btn btn-ghost btn-sm px-2 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Main Challenge Header Card */}
      <div className="glass-bezel" data-testid="custom-challenge-card">
        <div className="glass-chamber dot-matrix space-y-3 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-extrabold uppercase tracking-wider text-accent">
              <Swords className="h-3.5 w-3.5" />
              Custom Challenge · {challenge.ruleLabel}
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-extrabold ${
                view.isClosed
                  ? 'bg-rose-500/15 text-danger'
                  : 'bg-emerald-500/15 text-win'
              }`}
            >
              {view.isExpired
                ? 'Expired'
                : view.isFull
                  ? 'Full'
                  : challenge.status === 'awaiting-host'
                    ? 'Host Setting Time'
                    : 'Open'}
            </span>
          </div>

          <h1 className="text-xl font-extrabold text-ink sm:text-2xl">{view.title}</h1>
          <p className="text-xs font-medium text-ink-2">
            {challenge.ruleDescription} · {formatLimitSeconds(challenge.limitMs)} limit
          </p>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="subtile rounded-xl px-3 py-2">
              <div className="text-[10px] font-bold uppercase text-ink-3">Target Time</div>
              <div className="font-mono text-base font-extrabold text-ink">
                {challenge.hostTimeMs !== null ? formatMs(challenge.hostTimeMs) : 'Pending'}
              </div>
            </div>
            <div className="subtile rounded-xl px-3 py-2">
              <div className="text-[10px] font-bold uppercase text-ink-3">Players</div>
              <div className="font-mono text-base font-extrabold text-ink">
                {view.slotsLabel}
              </div>
            </div>
            <div className="subtile rounded-xl px-3 py-2">
              <div className="text-[10px] font-bold uppercase text-ink-3">Closes</div>
              <div className="font-mono text-[11px] font-bold text-ink">
                {formatCustomChallengeExpiryLabel(challenge.expiresAt)}
              </div>
            </div>
          </div>

          {/* Action Row */}
          <div className="flex flex-wrap gap-2 pt-1">
            {view.viewerIsHost ? (
              <>
                {challenge.status === 'awaiting-host' && (
                  <button
                    type="button"
                    onClick={() => onPlayRun(challenge.id, true)}
                    className="btn btn-primary flex-1"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    Set Your Time First
                  </button>
                )}
                {challenge.status !== 'awaiting-host' && !challenge.postId && (
                  <button
                    type="button"
                    disabled={publishing}
                    onClick={(e) => void handlePublishPost(e)}
                    className="btn btn-primary flex-1"
                  >
                    <Share2 className="h-4 w-4" />
                    {publishing ? 'Publishing...' : 'Post Challenge to Subreddit'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    void copyTextToClipboard(shareUrl);
                    setCopied(true);
                    showToast('Challenge link copied!');
                    setTimeout(() => setCopied(false), 1800);
                  }}
                  className="btn btn-secondary"
                >
                  {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  {copied ? 'Copied' : 'Copy Link'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void showShareSheet({
                      data: `challenge:${challenge.id}`,
                      title: view.title,
                      text: `${view.title} — ${
                        challenge.hostTimeMs !== null ? formatMs(challenge.hostTimeMs) : 'Open'
                      } to beat!`,
                    }).catch(() => undefined);
                  }}
                  className="btn btn-secondary"
                >
                  <Share2 className="h-4 w-4" />
                  Share
                </button>
              </>
            ) : view.isClosed && view.viewerJoinStatus !== 'approved' ? (
              <div className="w-full rounded-xl bg-black/5 px-3 py-2 text-center text-xs font-bold text-ink-2 dark:bg-white/8">
                {view.isFull
                  ? 'Challenge is full.'
                  : view.isExpired
                    ? 'This challenge has expired.'
                    : 'This challenge is closed.'}
              </div>
            ) : view.viewerJoinStatus === 'none' ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleJoinOrRequest()}
                className="btn btn-primary btn-lg w-full"
              >
                <Users className="h-4 w-4" />
                {challenge.approveJoiners ? 'Request to join' : 'Join challenge'}
              </button>
            ) : view.viewerJoinStatus === 'pending' ? (
              <div className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500/15 px-3 py-2.5 text-xs font-extrabold text-amber-700 dark:text-amber-300">
                <Clock className="h-4 w-4" />
                Requested · Waiting for u/{challenge.hostUsername} to accept
              </div>
            ) : view.viewerJoinStatus === 'declined' ? (
              <div className="w-full rounded-xl bg-rose-500/15 px-3 py-2.5 text-center text-xs font-extrabold text-danger">
                Request declined by host.
              </div>
            ) : (
              <>
                <button
                  type="button"
                  disabled={view.isExpired}
                  onClick={() => onPlayRun(challenge.id, false)}
                  className="btn btn-primary flex-1"
                >
                  <Play className="h-4 w-4 fill-current" />
                  {view.viewerBestTimeMs !== null
                    ? `Race Ghost Again (PB ${formatMs(view.viewerBestTimeMs)})`
                    : `Race u/${challenge.hostUsername}'s Ghost`}
                </button>

                {view.hostOnline && !view.isExpired && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleAskLiveDuel()}
                    className="btn btn-secondary"
                  >
                    <Swords className="h-4 w-4" />
                    Ask for live 1v1
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Host Approval Queue */}
      {view.viewerIsHost && view.pendingParticipants.length > 0 && (
        <div className="card space-y-2.5 rounded-2xl p-4" data-testid="custom-approval-queue">
          <div className="flex items-center gap-1.5 font-mono text-xs font-extrabold uppercase tracking-wider text-accent">
            <ShieldCheck className="h-3.5 w-3.5" />
            Pending Join Requests ({view.pendingParticipants.length})
          </div>
          <div className="space-y-1.5">
            {view.pendingParticipants.map((p) => (
              <div
                key={p.userId}
                className="subtile flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <CountryFlag code={p.countryCode} size="inline" />
                  <AvatarCircle username={p.username} snoovatarUrl={p.snoovatarUrl} size="xs" />
                  <span className="truncate font-bold text-ink">u/{p.username}</span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy || view.isFull}
                    onClick={() => void handleDecide(p.userId, 'approve')}
                    className="btn btn-primary btn-sm px-2.5"
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDecide(p.userId, 'decline')}
                    className="btn btn-ghost btn-sm px-2 text-danger"
                    aria-label="Decline"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Live Standings */}
      <div className="card space-y-2.5 rounded-2xl p-4" data-testid="custom-standings">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-mono text-xs font-extrabold uppercase tracking-wider text-accent">
            <Trophy className="h-3.5 w-3.5" />
            Live Standings
          </span>
          <span className="font-mono text-[11px] font-bold text-ink-2">{view.slotsLabel}</span>
        </div>

        {view.standings.length === 0 ? (
          <div className="subtile rounded-xl px-3 py-3 text-xs font-semibold text-ink-2">
            No runs completed yet.
          </div>
        ) : (
          <div className="space-y-1.5">
            {view.standings.map((entry) => {
              const isHost = entry.userId === challenge.hostUserId;
              return (
                <div
                  key={entry.userId}
                  className="subtile flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="w-5 shrink-0 font-mono font-extrabold text-amber-500">
                      #{entry.rank}
                    </span>
                    <CountryFlag code={entry.countryCode} size="inline" />
                    <AvatarCircle
                      username={entry.username}
                      snoovatarUrl={entry.snoovatarUrl}
                      size="xs"
                    />
                    <span className="truncate font-bold text-ink">u/{entry.username}</span>
                    {isHost && (
                      <span className="rounded-full bg-accent/15 px-1.5 py-0.5 font-mono text-[9px] font-extrabold text-accent">
                        HOST
                      </span>
                    )}
                    {entry.beatHost && (
                      <span className="rounded-full bg-win/15 px-1.5 py-0.5 font-mono text-[9px] font-extrabold text-win">
                        BEAT HOST
                      </span>
                    )}
                  </div>
                  <span className="shrink-0 font-mono font-extrabold text-ink">
                    {entry.bestTimeMs !== null ? formatMs(entry.bestTimeMs) : 'DNF'}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
