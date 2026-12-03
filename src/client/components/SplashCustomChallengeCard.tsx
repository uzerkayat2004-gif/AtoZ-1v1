import { useState, type MouseEvent as ReactMouseEvent } from 'react';
import { canRunAsUser, showToast } from '@devvit/web/client';
import {
  Check,
  Clock,
  Copy,
  Crown,
  Ghost,
  Lock,
  Play,
  Radio,
  Swords,
  Trophy,
  Users,
} from 'lucide-react';
import { formatLimitSeconds, formatMs } from '../../shared/formatTime';
import { buildCustomChallengeSharePayload, generateChallengeJoinCode } from '../../shared/shareLinks';
import { formatLocalTimeShort } from '../../shared/timeFormat';
import type { CustomChallengeView, InitPayload } from '../../shared/types';
import { AvatarCircle } from './AvatarBadge';
import { Logo } from './Logo';
import { OpenInRedditAppCard } from './OpenInRedditAppCard';
import { copyTextToClipboard } from '../utils/clipboard';

export type SplashLaunchIntent = {
  tab: 'today' | '1v1' | 'cup' | 'rankings';
  autoStartSolo?: boolean | undefined;
  startTwist?: boolean | undefined;
  cupAction?: 'join' | 'watch-final' | undefined;
  inviteRoomCode?: string | undefined;
  inviteFriendAutoCreate?: boolean | undefined;
  customChallengeId?: string | undefined;
  autoStartChallenge?: boolean | undefined;
  autoJoinChallenge?: boolean | undefined;
  focusResults?: boolean | undefined;
  openChallengesHub?: boolean | undefined;
  viewFinalBoards?: boolean | undefined;
  playToday?: boolean | undefined;
};

type SplashCustomChallengeCardProps = {
  init: InitPayload;
  customChallenge: CustomChallengeView;
  resolvedSubreddit: string;
  mobileBrowserOutsideApp: boolean;
  expandFailed: boolean;
  initFailed: boolean;
  onUpdateCustomChallenge: (view: CustomChallengeView) => void;
  onSetLaunchIntent: (intent: SplashLaunchIntent) => void;
  onExpandGame: (nativeEvent: MouseEvent) => void;
  fetchJson: <T>(url: string, init?: RequestInit) => Promise<T>;
};

export default function SplashCustomChallengeCard({
  init,
  customChallenge,
  resolvedSubreddit,
  mobileBrowserOutsideApp,
  expandFailed,
  initFailed,
  onUpdateCustomChallenge,
  onSetLaunchIntent,
  onExpandGame,
  fetchJson,
}: SplashCustomChallengeCardProps) {
  const [hostBusy, setHostBusy] = useState(false);
  const [hostCopied, setHostCopied] = useState(false);

  const ch = customChallenge.challenge;
  const isLiveMode = ch.mode === 'live';
  const viewerInChallenge =
    customChallenge.viewerIsHost || customChallenge.viewerJoinStatus === 'approved';
  const showFullToViewer = customChallenge.isFull && !viewerInChallenge;
  const isUnavailable =
    customChallenge.isClosed || customChallenge.isExpired || showFullToViewer;
  const closedStatusText = customChallenge.isExpired
    ? 'This challenge has expired.'
    : showFullToViewer
      ? 'This challenge is full.'
      : 'This challenge is closed.';
  const joinCode = ch.joinCode ?? generateChallengeJoinCode(ch.id);

  const handleSplashCopyLink = async (e: ReactMouseEvent<HTMLButtonElement>) => {
    setHostBusy(true);
    try {
      let targetPostId = ch.postId;
      let targetPostUrl = ch.postUrl;
      if (!targetPostId && customChallenge.viewerIsHost) {
        let allowRunAsUser = true;
        try {
          allowRunAsUser = await canRunAsUser(e.nativeEvent);
        } catch {
          allowRunAsUser = false;
        }
        const pub = await fetchJson<{
          postId: string | null;
          postUrl: string | null;
          view?: CustomChallengeView | undefined;
        }>('/api/custom/publish-post', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            challengeId: ch.id,
            allowRunAsUser,
          }),
        });
        targetPostId = pub.postId;
        targetPostUrl = pub.postUrl;
        if (pub.view) {
          onUpdateCustomChallenge(pub.view);
        }
      }
      const payload = buildCustomChallengeSharePayload({
        title: customChallenge.title,
        ruleLabel: ch.ruleLabel,
        hostUsername: ch.hostUsername,
        hostTimeMs: ch.hostTimeMs,
        timeLeftLabel: customChallenge.timeLeftLabel,
        postId: targetPostId,
        postUrl: targetPostUrl,
        joinCode,
        mainPostUrl: init.todayPostUrl,
        subredditName: init.subredditName,
      });
      await copyTextToClipboard(payload.copyLink);
      setHostCopied(true);
      showToast({
        appearance: 'success',
        text: payload.isPostPermalink
          ? 'Challenge Reddit link copied!'
          : `Join code ${joinCode} copied!`,
      });
      window.setTimeout(() => setHostCopied(false), 1800);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to copy challenge link.');
    } finally {
      setHostBusy(false);
    }
  };

  const handleSplashCloseChallenge = async () => {
    setHostBusy(true);
    try {
      const res = await fetchJson<{ view: CustomChallengeView }>('/api/custom/close', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeId: ch.id }),
      });
      onUpdateCustomChallenge(res.view);
      showToast('Challenge closed.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to close challenge.');
    } finally {
      setHostBusy(false);
    }
  };

  return (
    <div
      className="dot-matrix flex min-h-dvh w-full flex-col justify-between gap-2 bg-[var(--color-bg)] px-4 py-3 text-ink"
      data-testid="splash-custom-challenge"
    >
      {/* Top bar: Logo + Mode & Status */}
      <div className="mx-auto flex w-full max-w-lg items-center justify-between gap-2">
        <Logo compact />
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-full border border-line bg-white/80 px-2 py-0.5 font-mono text-[10px] font-bold text-ink-2 dark:bg-[#22201D]">
            {isLiveMode ? (
              <Radio className="h-3 w-3 text-accent" />
            ) : (
              <Ghost className="h-3 w-3 text-accent" />
            )}
            {isLiveMode ? 'Live' : 'Ghost'}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-extrabold ${
              isUnavailable
                ? 'bg-rose-500/15 text-danger'
                : ch.status === 'live-racing'
                  ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                  : 'bg-emerald-500/15 text-win'
            }`}
            data-testid="splash-challenge-status"
          >
            {customChallenge.isExpired
              ? 'Expired'
              : customChallenge.isClosed
                ? 'Closed'
                : showFullToViewer
                  ? 'Full'
                  : customChallenge.isFull &&
                      !customChallenge.viewerIsHost &&
                      customChallenge.viewerJoinStatus === 'approved'
                    ? "You're in"
                    : ch.status === 'live-racing'
                      ? 'Live Now'
                      : 'Open'}
          </span>
        </div>
      </div>

      {/* Challenge Card: Host name, Rule, Time left, Players */}
      <div className="mx-auto w-full max-w-lg space-y-2.5 rounded-2xl border border-line bg-white/90 p-3.5 shadow-2xs dark:bg-[#1E1D1B]">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <AvatarCircle
              username={ch.hostUsername}
              snoovatarUrl={ch.hostSnoovatarUrl}
              size="xs"
            />
            <span
              className="truncate text-xs font-extrabold text-ink"
              data-testid="splash-challenge-host"
            >
              u/{ch.hostUsername}
            </span>
            <span className="rounded-full bg-accent/15 px-1.5 py-0.5 font-mono text-[9px] font-extrabold text-accent">
              HOST
            </span>
          </div>
          <span className="shrink-0 font-mono text-[10px] font-bold text-ink-3">
            Code {joinCode}
          </span>
        </div>

        <div>
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div
              className="font-mono text-[11px] font-extrabold uppercase tracking-wider text-accent"
              data-testid="splash-challenge-rule"
            >
              ⚔️ {ch.ruleLabel} · {formatLimitSeconds(ch.limitMs)} limit
            </div>
            {ch.editedAt && (
              <span
                className="rounded-full bg-black/5 px-2 py-0.5 font-mono text-[9.5px] font-bold text-ink-3 dark:bg-white/8"
                data-testid="splash-challenge-edited-label"
              >
                Edited · {formatLocalTimeShort(ch.editedAt)}
              </span>
            )}
          </div>
          <h1
            className="mt-0.5 text-sm font-extrabold text-ink sm:text-base"
            data-testid="splash-challenge-title"
          >
            {customChallenge.title}
          </h1>
          <p className="mt-0.5 text-xs font-medium text-ink-2">
            {ch.customDescription ? `${ch.customDescription} · ` : ''}
            {ch.ruleDescription}
            {ch.hostTimeMs !== null ? (
              <>
                {' '}
                · Target:{' '}
                <strong className="font-mono text-ink">{formatMs(ch.hostTimeMs)}</strong>
              </>
            ) : isLiveMode ? (
              ' · Real-time lobby race'
            ) : null}
          </p>
          {ch.rulesChangedResetAt && (
            <div
              className="mt-1 inline-flex rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-extrabold text-amber-700 dark:text-amber-300"
              data-testid="splash-challenge-board-reset-badge"
            >
              Rules changed · board reset
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="subtile flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-bold text-ink">
            <Clock className="h-3.5 w-3.5 shrink-0 text-accent" />
            <span className="font-mono text-[11px]" data-testid="splash-challenge-time-left">
              {customChallenge.timeLeftLabel}
            </span>
          </div>
          <div className="subtile flex flex-1 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-bold text-ink">
            <Users className="h-3.5 w-3.5 shrink-0 text-accent" />
            <span
              className="font-mono text-[10.5px] leading-tight sm:text-[11px]"
              data-testid="splash-challenge-players"
            >
              {customChallenge.slotsLabel}
            </span>
          </div>
        </div>

        {customChallenge.leaderBannerText && (
          <div
            className="flex items-center justify-between gap-2 rounded-xl border border-amber-400/35 bg-amber-500/12 px-2.5 py-1.5 text-[11px] font-extrabold text-amber-800 dark:text-amber-200"
            data-testid="splash-challenge-leader-banner"
          >
            <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
              <Crown className="h-3.5 w-3.5 shrink-0 text-amber-500" />
              <span className="truncate">{customChallenge.leaderBannerText}</span>
            </span>
            {customChallenge.isNewLeaderRecent && (
              <span className="shrink-0 rounded-full bg-amber-500/20 px-1.5 py-0.5 font-mono text-[9px] font-extrabold text-amber-700 dark:text-amber-300">
                New leader
              </span>
            )}
          </div>
        )}

        {customChallenge.viewerIsHost &&
          customChallenge.hostBeatenByUsername &&
          customChallenge.hostBeatenByTimeMs !== null && (
            <div
              className="rounded-xl border border-amber-500/35 bg-amber-500/12 px-2.5 py-1.5 text-center text-[11px] font-extrabold text-amber-900 dark:text-amber-200"
              data-testid="splash-host-beaten-banner"
            >
              You&apos;ve been beaten by u/{customChallenge.hostBeatenByUsername} (
              {formatMs(customChallenge.hostBeatenByTimeMs)})
            </div>
          )}

        {!customChallenge.viewerIsHost &&
          customChallenge.viewerJoinStatus === 'approved' &&
          !customChallenge.isClosed &&
          !customChallenge.isExpired && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-extrabold text-emerald-800 dark:text-emerald-200"
              data-testid="splash-joined-status"
            >
              <span>
                You&apos;re in ·{' '}
                {customChallenge.viewerBestTimeMs !== null
                  ? formatMs(customChallenge.viewerBestTimeMs)
                  : 'Ready to play'}
              </span>
              {customChallenge.viewerRank !== null && (
                <span className="font-mono">Rank #{customChallenge.viewerRank}</span>
              )}
            </div>
          )}

        {isUnavailable && (
          <div
            className="rounded-xl bg-rose-500/12 px-3 py-1.5 text-center text-xs font-extrabold text-danger"
            data-testid="splash-challenge-closed-banner"
          >
            {closedStatusText}
          </div>
        )}
      </div>

      {/* Actions */}
      <div className="mx-auto flex w-full max-w-lg flex-col gap-2">
        {customChallenge.viewerIsHost ? (
          <>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={hostBusy}
                onClick={(e) => void handleSplashCopyLink(e)}
                className="btn btn-secondary w-full"
                data-testid="splash-host-copy-link-btn"
              >
                {hostCopied ? <Check className="h-4 w-4 text-win" /> : <Copy className="h-4 w-4" />}
                {hostCopied ? 'Copied' : 'Copy Link'}
              </button>
              {ch.status !== 'closed' && !customChallenge.isExpired ? (
                <button
                  type="button"
                  disabled={hostBusy}
                  onClick={() => void handleSplashCloseChallenge()}
                  className="btn btn-secondary w-full text-danger"
                  data-testid="splash-host-close-btn"
                >
                  <Lock className="h-4 w-4" />
                  Close
                </button>
              ) : (
                <button
                  type="button"
                  onClick={(e) => {
                    onSetLaunchIntent({
                      tab: 'today',
                      customChallengeId: ch.id,
                      focusResults: true,
                    });
                    onExpandGame(e.nativeEvent);
                  }}
                  className="btn btn-primary w-full"
                  data-testid="splash-see-results-btn"
                >
                  <Trophy className="h-4 w-4" />
                  See results
                </button>
              )}
            </div>

            {ch.status !== 'closed' && !customChallenge.isExpired && (
              <button
                type="button"
                onClick={(e) => {
                  onSetLaunchIntent({
                    tab: 'today',
                    customChallengeId: ch.id,
                  });
                  onExpandGame(e.nativeEvent);
                }}
                className="btn btn-primary btn-lg w-full"
                data-testid="splash-host-open-btn"
              >
                <Swords className="h-4 w-4" />
                {customChallenge.hostBeatenByUsername && !isLiveMode
                  ? 'Take it back'
                  : isLiveMode
                    ? 'Open Live Lobby'
                    : ch.status === 'awaiting-host'
                      ? 'Set Your Time'
                      : 'Open Challenge'}
              </button>
            )}
          </>
        ) : isUnavailable ? (
          <button
            type="button"
            onClick={(e) => {
              onSetLaunchIntent({
                tab: 'today',
                customChallengeId: ch.id,
                focusResults: true,
              });
              onExpandGame(e.nativeEvent);
            }}
            className="btn btn-primary btn-lg w-full"
            data-testid="splash-see-results-btn"
          >
            <Trophy className="h-4 w-4" />
            See results
          </button>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              onSetLaunchIntent({
                tab: 'today',
                customChallengeId: ch.id,
                autoStartChallenge:
                  !isLiveMode &&
                  (!ch.approveJoiners || customChallenge.viewerJoinStatus === 'approved'),
                autoJoinChallenge:
                  isLiveMode &&
                  (!ch.approveJoiners || customChallenge.viewerJoinStatus === 'approved'),
              });
              onExpandGame(e.nativeEvent);
            }}
            className="btn btn-primary btn-lg w-full"
            data-testid="splash-start-challenge-btn"
          >
            <Play className="h-4 w-4 fill-current" />
            {customChallenge.viewerJoinStatus === 'approved' &&
            customChallenge.viewerBestTimeMs !== null
              ? 'Play again'
              : 'Start challenge'}
          </button>
        )}

        {mobileBrowserOutsideApp && (
          <OpenInRedditAppCard
            postUrl={ch.postUrl ?? init.todayPostUrl}
            subredditName={resolvedSubreddit}
            compact={!expandFailed && !initFailed}
          />
        )}
        {!mobileBrowserOutsideApp && (expandFailed || initFailed) && (
          <p
            className="text-center text-[11px] font-semibold text-ink-3"
            data-testid="splash-retry-hint"
          >
            Tap Open / Start again if the challenge view did not expand.
          </p>
        )}
      </div>
    </div>
  );
}
