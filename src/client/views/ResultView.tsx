import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Crown,
  Flame,
  Image as ImageIcon,
  Lightbulb,
  MessageSquare,
  RotateCcw,
  Sparkles,
  Swords,
  Trophy,
  X,
} from 'lucide-react';
import { canRunAsUser, connectRealtime, showToast } from '@devvit/web/client';
import {
  buildWordleEmojiGrid,
  formatWordleResultComment,
} from '../../shared/communityChallenge';
import { LIVE_MATCH_CONFIG, MATCH_EMOTES, getMatchRealtimeChannel } from '../../shared/config';
import { formatChallengeGapSeconds } from '../../shared/customChallenge';
import { formatPlacementLabel, getTierInfo, isPlaced } from '../../shared/elo';
import { analyzeKeyLogHeatmap } from '../../shared/ghosts';
import { ALPHABET } from '../../shared/sequences';
import { pickRandomRespectTaunt } from '../../shared/taunts';
import type {
  AudioProfile,
  CupFinishMatchResponse,
  CustomChallengeView,
  FriendTauntConfig,
  GhostRun,
  KeyLogEntry,
  MatchEmote,
  MatchState,
  PlayerProfile,
  RealtimeMatchEvent,
  ShareRequest,
  SoloFinishResponse,
  ThemeMode,
  TrollFinishResponse,
  TrollStartResponse,
  TwistFinishResponse,
  TwistStartResponse,
} from '../../shared/types';
import type {
  CustomChallengeFinishPayload,
  CustomChallengeStartPayload,
} from './ArenaView';
import { AvatarBadge } from '../components/AvatarBadge';
import { ResultImageActions } from '../components/ResultImageActions';
import { ShareCardModal } from '../components/ShareCardModal';
import { SuggestChallengeModal } from '../components/SuggestChallengeModal';
import { TierBadge } from '../components/TierBadge';
import { apiClient, getServerNowMs } from '../engine/apiClient';
import {
  copyShareCardOrText,
  copyTextToClipboard,
  renderShareCardBlob,
  type ShareCardParams,
} from '../engine/shareCard';
import { soundEngine } from '../engine/soundEngine';
import { formatLimitSeconds, formatMs } from '../engine/typingEngine';

export type SoloResultPayload = {
  kind: 'solo';
  mode: 'solo-daily' | 'sprint';
  challengeName: string;
  data: SoloFinishResponse;
  dayKey: string;
  postNumber: number;
  subredditName?: string | null | undefined;
  sequence?: string[] | undefined;
  keyLog?: KeyLogEntry[] | undefined;
  viewer?: PlayerProfile | null | undefined;
};

export type MatchResultPayload = {
  kind: 'match';
  match: MatchState;
  viewerUserId: string;
  streakAfter: number;
  postNumber: number;
  subredditName?: string | null | undefined;
  lastRoundSequence?: string[] | undefined;
  lastRoundKeyLog?: KeyLogEntry[] | undefined;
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

export type CupResultPayload = {
  kind: 'cup';
  response: CupFinishMatchResponse;
  viewer: PlayerProfile;
  postNumber: number;
  subredditName?: string | null | undefined;
  bestSplitMs: number;
  avgAccuracyPct: number;
  lastRoundSequence?: string[] | undefined;
  lastRoundKeyLog?: KeyLogEntry[] | undefined;
};

export type TwistResultPayload = {
  kind: 'twist';
  data: TwistFinishResponse;
  twistSession: TwistStartResponse;
  dayKey: string;
  postNumber: number;
  subredditName?: string | null | undefined;
  sequence?: string[] | undefined;
  keyLog?: KeyLogEntry[] | undefined;
  viewer?: PlayerProfile | null | undefined;
};

export type TrollResultPayload = {
  kind: 'troll';
  data: TrollFinishResponse;
  trollSession: TrollStartResponse;
  dayKey: string;
  postNumber: number;
  subredditName?: string | null | undefined;
  sequence?: string[] | undefined;
  keyLog?: KeyLogEntry[] | undefined;
  viewer?: PlayerProfile | null | undefined;
};

export type CustomChallengeResultPayload = {
  kind: 'custom-challenge';
  data: CustomChallengeFinishPayload;
  customSession: CustomChallengeStartPayload;
};

export type FriendGhostResultPayload = {
  kind: 'friend-ghost';
  code: string;
  mode: 'race' | 'record';
  friendName: string;
  friendGhost: GhostRun | null;
  timeMs: number | null;
  won: boolean | null;
  accuracyPct: number;
  completed: boolean;
  taunts?: FriendTauntConfig | undefined;
};

export type AnyResultPayload =
  | SoloResultPayload
  | MatchResultPayload
  | DojoResultPayload
  | CupResultPayload
  | TwistResultPayload
  | TrollResultPayload
  | CustomChallengeResultPayload
  | FriendGhostResultPayload;

type ResultViewProps = {
  result: AnyResultPayload;
  theme: ThemeMode;
  audioProfile: AudioProfile;
  todayPostUrl?: string | null | undefined;
  postedResultToday?: boolean | undefined;
  onResultPostedToday?: (() => void) | undefined;
  onRematchReady?: ((newMatch: MatchState) => void) | undefined;
  onOpenCustomChallenge?: ((view: CustomChallengeView) => void) | undefined;
  onPlayAgain: () => void;
  onNextOpponent?: (() => void) | undefined;
  onOpenBoards: () => void;
  onBackHome: () => void;
};

function TomorrowChallengePromptCard({ onOpen }: { onOpen: () => void }) {
  return (
    <div className="subtile space-y-2 rounded-2xl p-3 text-left">
      <div className="flex items-start gap-2 text-xs font-semibold text-ink-2">
        <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
        <span>
          Pick tomorrow&apos;s challenge 👇 Comment your idea starting with{' '}
          <code className="rounded bg-black/8 px-1 py-0.5 font-mono text-[11px] font-bold text-ink dark:bg-white/10">
            !challenge
          </code>{' '}
          , the top-voted one becomes tomorrow&apos;s AtoZ.
        </span>
      </div>
      <button type="button" onClick={onOpen} className="btn btn-secondary btn-sm w-full">
        <Lightbulb className="h-3.5 w-3.5 text-amber-500" />
        Suggest a challenge
      </button>
    </div>
  );
}

export function ResultView({
  result,
  theme,
  audioProfile,
  todayPostUrl,
  postedResultToday = false,
  onResultPostedToday,
  onRematchReady,
  onOpenCustomChallenge,
  onPlayAgain,
  onNextOpponent,
  onOpenBoards,
  onBackHome,
}: ResultViewProps) {
  const [sharing, setSharing] = useState(false);
  const [sharedComment, setSharedComment] = useState<string | null>(null);
  const [clipboardFallbackText, setClipboardFallbackText] = useState<string | null>(null);
  const [pendingShare, setPendingShare] = useState<{
    payload: Omit<ShareRequest, 'allowRunAsUser' | 'userNote'>;
    postNumber: number;
    streak: number;
    username: string;
  } | null>(null);
  const [shareUserNote, setShareUserNote] = useState('');
  const [postedTodayState, setPostedTodayState] = useState(postedResultToday);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [cardCopyMsg, setCardCopyMsg] = useState<string | null>(null);
  const [copyingCard, setCopyingCard] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [sharePreviewUrl, setSharePreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }, []);

  useEffect(() => {
    return () => {
      if (sharePreviewUrl) URL.revokeObjectURL(sharePreviewUrl);
    };
  }, [sharePreviewUrl]);

  const [pbShake, setPbShake] = useState(
    () => result.kind === 'solo' && result.data.isNewPb && result.data.passed
  );
  const [promoModalOpen, setPromoModalOpen] = useState(() =>
    result.kind === 'match'
      ? Boolean(result.match.eloChanges?.[result.viewerUserId]?.promoted)
      : false
  );

  const initialMatch = result.kind === 'match' ? result.match : null;
  const [liveMatch, setLiveMatch] = useState<MatchState | null>(initialMatch);
  const [rematchRequested, setRematchRequested] = useState(false);
  const [rematchLeftSec, setRematchLeftSec] = useState<number>(() =>
    initialMatch?.rematchDeadlineAt
      ? Math.max(0, Math.ceil((initialMatch.rematchDeadlineAt - getServerNowMs()) / 1000))
      : Math.round(LIVE_MATCH_CONFIG.rematchWindowMs / 1000)
  );
  const [activeEmotes, setActiveEmotes] = useState<
    Record<string, { emote: MatchEmote; seq: number }>
  >({});
  const [emoteCoolingDown, setEmoteCoolingDown] = useState(false);

  const matchEloSummary =
    result.kind === 'match' ? result.match.eloChanges?.[result.viewerUserId] : undefined;
  const eloBeforePct = matchEloSummary ? getTierInfo(matchEloSummary.before).progressPct : 0;
  const eloAfterPct = matchEloSummary ? getTierInfo(matchEloSummary.after).progressPct : 0;
  const [animatedBarPct, setAnimatedBarPct] = useState(eloBeforePct);

  const emoteSeqRef = useRef(0);
  const rematchEnteredRef = useRef(false);

  const showEmoteBubble = useCallback((userId: string, emote: MatchEmote) => {
    const seq = ++emoteSeqRef.current;
    setActiveEmotes((prev) => ({ ...prev, [userId]: { emote, seq } }));
    window.setTimeout(() => {
      setActiveEmotes((prev) => {
        if (prev[userId]?.seq !== seq) return prev;
        const copy = { ...prev };
        delete copy[userId];
        return copy;
      });
    }, 2200);
  }, []);

  // Trigger ordered audio sequence: result sting (win/lose/pb) -> wait end + 300ms -> single voice -> lobby music resumes
  useEffect(() => {
    soundEngine.preloadAfterFirstRace();

    if (result.kind === 'solo') {
      const { data } = result;
      const soloFailed = !data.passed || !data.completed;
      const closeSoloLoss =
        soloFailed &&
        data.reachedIndex >= Math.max(1, data.totalLetters - 4) &&
        data.reachedIndex < data.totalLetters;
      if (data.isNewPb && data.passed) {
        window.setTimeout(() => setPbShake(false), 750);
      }
      const sting = audioProfile === 'mute' ? null : soloFailed ? 'lose' : data.isNewPb ? 'pb' : 'win';
      void soundEngine.playResultAudioSequence({
        sting,
        voice: {
          tookRank1: data.tookRank1Today,
          enteredTop5: data.enteredTop5Today,
          isNewPb: data.isNewPb,
          closeLoss: closeSoloLoss,
          soloFailed: soloFailed && !closeSoloLoss,
          keptStreak: data.streak,
          lossDeckKey: `solo:${result.mode}:${result.dayKey ?? 'daily'}`,
        },
        gapMs: 300,
        resumeLobbyAfter: true,
      });
    } else if (result.kind === 'dojo') {
      const closeDojoLoss = !result.won && result.opponentScore - result.playerScore === 1;
      void soundEngine.playResultAudioSequence({
        sting: audioProfile === 'mute' ? null : result.won ? 'win' : 'lose',
        voice: {
          wonDuel: result.won,
          closeLoss: closeDojoLoss,
          lostToBot: !result.won && !closeDojoLoss,
          lossDeckKey: `dojo:${result.botName.toLowerCase()}`,
        },
        gapMs: 300,
        resumeLobbyAfter: true,
      });
    } else if (result.kind === 'cup') {
      const { response, viewer } = result;
      const m = response.match;
      const opp = m.p1?.userId === viewer.userId ? m.p2 : m.p1;
      const myScore = m.scores?.[viewer.userId] ?? 0;
      const oppScore = opp ? (m.scores?.[opp.userId] ?? 0) : 0;
      const closeCupLoss = response.seriesWon === false && oppScore - myScore === 1;
      const sting =
        audioProfile === 'mute'
          ? null
          : response.botTookCup || response.seriesWon === false
            ? 'lose'
            : response.isChampion
              ? 'pb'
              : 'win';
      void soundEngine.playResultAudioSequence({
        sting,
        voice: response.botTookCup
          ? { lostToBot: true, lossDeckKey: `cup:${result.postNumber}:bot` }
          : response.isChampion
            ? { tookRank1: true }
            : response.seriesWon === true
              ? { wonDuel: true }
              : response.seriesWon === false
                ? closeCupLoss
                  ? { closeLoss: true, lossDeckKey: `cup:${result.postNumber}:${opp?.isBot ? 'bot' : 'human'}` }
                  : {
                      lostToBot: Boolean(opp?.isBot),
                      lostToHuman: !opp?.isBot,
                      lossDeckKey: `cup:${result.postNumber}:${opp?.isBot ? 'bot' : 'human'}`,
                    }
                : { isNewPb: false },
        gapMs: 300,
        resumeLobbyAfter: true,
      });
    } else if (result.kind === 'twist') {
      const { data } = result;
      const sting =
        audioProfile === 'mute' ? null : data.beatBoss ? 'pb' : data.passed ? 'win' : 'lose';
      void soundEngine.playResultAudioSequence({
        sting,
        voice: data.beatBoss
          ? { beatBoss: true }
          : data.deadAtLetter
            ? { suddenDeathDied: true, lossDeckKey: `twist:${result.dayKey ?? data.twist.id}` }
            : { lostToBoss: true, lossDeckKey: `twist:${result.dayKey ?? data.twist.id}` },
        gapMs: 300,
        resumeLobbyAfter: true,
      });
    } else if (result.kind === 'troll') {
      const { data } = result;
      const sting =
        audioProfile === 'mute' ? null : data.beatGremlin ? 'pb' : data.passed ? 'win' : 'lose';
      void soundEngine.playResultAudioSequence({
        sting,
        voice: data.beatGremlin
          ? { beatGremlin: true }
          : { lostToGremlin: true, lossDeckKey: `troll:${result.dayKey}` },
        gapMs: 300,
        resumeLobbyAfter: true,
      });
    } else if (result.kind === 'custom-challenge') {
      const won = result.data.isHostSetup
        ? result.data.passed
        : result.data.isHostReplay
          ? Boolean(result.data.hostReclaimedCrown || result.data.passed)
          : result.data.beatHost;
      const sting = audioProfile === 'mute' ? null : won ? 'win' : 'lose';
      const taunts = result.customSession.taunts ?? result.data.view.challenge.taunts;
      if (result.data.isHostReplay) {
        if (result.data.hostReclaimedCrown) {
          soundEngine.playCrowdCheer(audioProfile);
        }
        void soundEngine.playResultAudioSequence({
          sting,
          voice: result.data.hostReclaimedCrown
            ? { tookRank1: true }
            : result.data.passed
              ? { wonDuel: true }
              : { soloFailed: true, lossDeckKey: `custom-replay:${result.customSession.challengeId}` },
          gapMs: 300,
          resumeLobbyAfter: true,
        });
        return () => {
          soundEngine.cancelResultSequence();
        };
      }
      if (!result.data.isHostSetup && !won && taunts?.winId) {
        let cancelled = false;
        void (async () => {
          if (sting) await soundEngine.playMusicJingle(sting);
          await new Promise((r) => setTimeout(r, 300));
          if (!cancelled) {
            await soundEngine.playFriendLossTaunt({
              contextKey: `custom:${result.customSession.challengeId}`,
              initialWinId: taunts.winId,
              senderUsername: result.customSession.hostUsername,
              customNote: taunts.customNote,
            });
          }
        })();
        return () => {
          cancelled = true;
          soundEngine.cancelResultSequence();
        };
      }
      if (!result.data.isHostSetup && won) {
        let cancelled = false;
        soundEngine.playCrowdCheer(audioProfile);
        const respect = pickRandomRespectTaunt(result.customSession.challengeId);
        void (async () => {
          if (sting) await soundEngine.playMusicJingle(sting);
          await new Promise((r) => setTimeout(r, 250));
          if (!cancelled) {
            if (result.data.tookLead || !taunts || soundEngine.getTrashTalkMuted()) {
              await soundEngine.playVoiceLine('hype_rank1');
            } else {
              await soundEngine.playFriendTauntById(
                respect.id === 'friend_respect_01' ? 'friend_respect_04' : respect.id,
                result.customSession.hostUsername
              );
            }
          }
        })();
        return () => {
          cancelled = true;
          soundEngine.cancelResultSequence();
        };
      }
      void soundEngine.playResultAudioSequence({
        sting,
        voice: won
          ? { wonDuel: true }
          : result.data.deadAtLetter
            ? { suddenDeathDied: true, lossDeckKey: `custom:${result.customSession.challengeId}` }
            : { lostToHuman: true, lossDeckKey: `custom:${result.customSession.challengeId}` },
        gapMs: 300,
        resumeLobbyAfter: true,
      });
    } else if (result.kind === 'friend-ghost') {
      const won = result.mode === 'record' ? result.completed : Boolean(result.won);
      const sting = audioProfile === 'mute' ? null : won ? 'win' : 'lose';
      if (result.mode === 'race' && !won && result.taunts?.winId) {
        let cancelled = false;
        void (async () => {
          if (sting) await soundEngine.playMusicJingle(sting);
          await new Promise((r) => setTimeout(r, 300));
          if (!cancelled) {
            await soundEngine.playFriendLossTaunt({
              contextKey: `friend-ghost:${result.code}`,
              initialWinId: result.taunts!.winId,
              senderUsername: result.friendName,
              customNote: result.taunts!.customNote,
            });
          }
        })();
        return () => {
          cancelled = true;
          soundEngine.cancelResultSequence();
        };
      }
      if (result.mode === 'race' && won && result.taunts) {
        let cancelled = false;
        const respect = pickRandomRespectTaunt(result.code);
        void (async () => {
          if (sting) await soundEngine.playMusicJingle(sting);
          await new Promise((r) => setTimeout(r, 300));
          if (!cancelled) {
            await soundEngine.playFriendTauntById(respect.id, result.friendName);
          }
        })();
        return () => {
          cancelled = true;
          soundEngine.cancelResultSequence();
        };
      }
      void soundEngine.playResultAudioSequence({
        sting,
        voice: won
          ? { wonDuel: true }
          : { lostToHuman: true, lossDeckKey: `friend-ghost:${result.code}` },
        gapMs: 300,
        resumeLobbyAfter: true,
      });
    } else if (result.kind === 'match') {
      const { match, viewerUserId, streakAfter } = result;
      const selfP = match.players.find((p) => p.userId === viewerUserId) ?? match.players[0];
      const oppP = match.players.find((p) => p.userId !== selfP.userId) ?? match.players[1];
      const won = match.winnerUserId === selfP.userId;
      const eloChange = match.eloChanges?.[selfP.userId];
      const streakTotal = match.streakUpdate?.streak ?? streakAfter;
      const myScore = match.scores?.[selfP.userId] ?? 0;
      const oppScore = match.scores?.[oppP.userId] ?? 0;
      const closeMatchLoss = !won && oppScore - myScore === 1 && myScore > 0;
      const sting = audioProfile === 'mute' ? null : won ? 'win' : 'lose';

      if (match.mode === 'friend' && match.taunts && !won && match.taunts.winId) {
        let cancelled = false;
        void (async () => {
          if (sting) await soundEngine.playMusicJingle(sting);
          await new Promise((r) => setTimeout(r, 300));
          if (!cancelled) {
            await soundEngine.playFriendLossTaunt({
              contextKey: `friend-duel:${oppP.userId}:${match.taunts!.winId}`,
              initialWinId: match.taunts!.winId,
              senderUsername: oppP.username,
              customNote: match.taunts!.customNote,
            });
          }
        })();
        return () => {
          cancelled = true;
          soundEngine.cancelResultSequence();
        };
      }

      void soundEngine.playResultAudioSequence({
        sting,
        voice: {
          promotedTier: eloChange?.promoted ? eloChange.tierAfter : undefined,
          demoted: eloChange?.demoted,
          wonTug: won && Boolean(match.tugOfWar),
          lostTug: !won && Boolean(match.tugOfWar),
          wonSteal: won && Boolean(match.stealOnMistake),
          lostSteal: !won && Boolean(match.stealOnMistake),
          matchWon: won,
          // Bypass the 1-line `match_lose` bucket in ResultView so normal 1v1 losses
          // rotate cleanly across the 8-line `roast_close_loss` / `roast_lost_bot` / `roast_lost_player` pools.
          matchLost: false,
          wonDuel: won,
          closeLoss: closeMatchLoss,
          lostToBot: !won && !closeMatchLoss && oppP.isBot,
          lostToHuman: !won && !closeMatchLoss && !oppP.isBot,
          keptStreak: streakTotal,
          lossDeckKey: `match:${match.mode}:${match.dayKey ?? 'daily'}:${oppP.isBot ? 'bot' : 'human'}`,
        },
        gapMs: 300,
        resumeLobbyAfter: true,
      });
    }

    return () => {
      soundEngine.cancelResultSequence();
    };
  }, [audioProfile, result]);

  // Smoothly animate Elo bar from before -> after
  useEffect(() => {
    if (result.kind !== 'match') return;
    const raf = requestAnimationFrame(() => {
      setAnimatedBarPct(eloAfterPct);
    });
    return () => cancelAnimationFrame(raf);
  }, [eloAfterPct, result.kind]);

  // Post-match realtime for Rematch votes & Quick Emotes + countdown timer
  useEffect(() => {
    if (result.kind !== 'match') return;
    const matchId = result.match.matchId;
    const viewerUserId = result.viewerUserId;
    let active = true;

    const conn = connectRealtime({
      channel: getMatchRealtimeChannel(matchId),
      onMessage: (raw) => {
        if (!active) return;
        const msg = raw as RealtimeMatchEvent;
        if (!msg) return;

        if (msg.type === 'match_emote') {
          if (msg.userId !== viewerUserId) {
            showEmoteBubble(msg.userId, msg.emote);
          }
        } else if (msg.type === 'rematch_update') {
          setLiveMatch(msg.match);
        } else if (msg.type === 'rematch_ready' && !rematchEnteredRef.current) {
          rematchEnteredRef.current = true;
          onRematchReady?.(msg.newMatch);
        }
      },
    });

    const secTimer = window.setInterval(() => {
      if (!active) return;
      const deadline = liveMatch?.rematchDeadlineAt ?? result.match.rematchDeadlineAt ?? 0;
      if (deadline > 0) {
        const left = Math.max(0, Math.ceil((deadline - getServerNowMs()) / 1000));
        setRematchLeftSec(left);
      } else {
        setRematchLeftSec(0);
      }
    }, 500);

    return () => {
      active = false;
      window.clearInterval(secTimer);
      void conn.disconnect();
    };
  }, [liveMatch?.rematchDeadlineAt, onRematchReady, result, showEmoteBubble]);

  const soloAnalysis = useMemo(() => {
    if (result.kind !== 'solo' || !result.sequence?.length || !result.keyLog?.length) return null;
    return analyzeKeyLogHeatmap(result.sequence, result.keyLog);
  }, [result]);
  const soloHeatmap = soloAnalysis?.top3Slowest ?? [];

  const matchAnalysis = useMemo(() => {
    if (
      result.kind !== 'match' ||
      !result.lastRoundSequence?.length ||
      !result.lastRoundKeyLog?.length
    ) {
      return null;
    }
    return analyzeKeyLogHeatmap(result.lastRoundSequence, result.lastRoundKeyLog);
  }, [result]);
  const matchHeatmap = matchAnalysis?.top3Slowest ?? [];

  const runShareCardAction = async (cardParams: ShareCardParams) => {
    setCopyingCard(true);
    setShareModalOpen(true);
    try {
      const res = await copyShareCardOrText(cardParams);
      let blob = res.blob;
      if (!blob) {
        try {
          blob = await renderShareCardBlob(cardParams);
        } catch {
          blob = null;
        }
      }
      if (blob) {
        const nextUrl = URL.createObjectURL(blob);
        setSharePreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return nextUrl;
        });
      }
      setCardCopyMsg(res.message);
      showToast({ appearance: 'success', text: res.message });
    } finally {
      setCopyingCard(false);
    }
  };

  const sharePreviewText = useMemo(() => {
    if (!pendingShare) return '';
    const { gridString } = buildWordleEmojiGrid({
      sequence:
        pendingShare.payload.sequence && pendingShare.payload.sequence.length > 0
          ? pendingShare.payload.sequence
          : ALPHABET,
      keyLog: pendingShare.payload.keyLog ?? [],
    });
    const note = shareUserNote.replace(/[\r\n]+/g, ' ').trim().slice(0, 140) || undefined;
    return formatWordleResultComment({
      postNumber: pendingShare.postNumber,
      challengeName: pendingShare.payload.challengeName ?? 'AtoZ',
      timeMs: pendingShare.payload.timeMs ?? null,
      rank: pendingShare.payload.rank ?? null,
      streak: pendingShare.streak,
      gridString,
      userNote: note,
    });
  }, [pendingShare, shareUserNote]);

  const openPostResultPreview = (
    payload: Omit<ShareRequest, 'allowRunAsUser' | 'userNote'>,
    meta: { postNumber: number; streak: number; username: string }
  ) => {
    if (postedTodayState || sharing) return;
    setShareError(null);
    setShareUserNote('');
    setPendingShare({ payload, ...meta });
  };

  const confirmPostMyResult = async (e: MouseEvent<HTMLButtonElement>) => {
    if (!pendingShare || postedTodayState || sharing) return;
    setSharing(true);
    setShareError(null);
    try {
      let allowRunAsUser = false;
      try {
        allowRunAsUser = await canRunAsUser(e.nativeEvent);
      } catch {
        allowRunAsUser = false;
      }
      const cleanNote =
        shareUserNote.replace(/[\r\n]+/g, ' ').trim().slice(0, 140) || undefined;
      const res = await apiClient.shareResult({
        ...pendingShare.payload,
        userNote: cleanNote,
        allowRunAsUser,
      });
      if (res.ok && res.postedAs === 'USER') {
        setSharedComment(res.commentText);
        setClipboardFallbackText(null);
        setPostedTodayState(true);
        onResultPostedToday?.();
        setPendingShare(null);
        showToast({
          appearance: 'success',
          text:
            res.targetType === 'top-level'
              ? 'Posted your comment on today’s post!'
              : 'Posted as a reply under the pinned results comment!',
        });
      } else if (res.alreadyShared) {
        setPostedTodayState(true);
        onResultPostedToday?.();
        setPendingShare(null);
        setShareError(res.error ?? 'Already posted today.');
      } else if (res.postedAs === 'CLIPBOARD' && res.commentText) {
        await copyTextToClipboard(res.commentText);
        setClipboardFallbackText(res.commentText);
        setPendingShare(null);
        showToast({
          appearance: 'neutral',
          text: 'Copied, paste it as a reply under the pinned results comment',
        });
      } else {
        setShareError(res.error ?? 'Unable to post right now.');
      }
    } catch (err) {
      setShareError(err instanceof Error ? err.message : 'Unable to post right now.');
    } finally {
      setSharing(false);
    }
  };

  const postPreviewModal = pendingShare ? (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Preview and post your result"
    >
      <div className="glass-bezel w-full max-w-md">
        <div className="glass-chamber dot-matrix space-y-3.5 p-5 text-left">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-mono text-[11px] font-extrabold uppercase tracking-wider text-accent">
                Posting as u/{pendingShare.username}
              </div>
              <h2 className="mt-0.5 text-base font-extrabold text-ink">
                {shareUserNote.trim()
                  ? 'Top-level comment (with your message)'
                  : 'Reply under pinned results comment'}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setPendingShare(null)}
              className="btn btn-ghost btn-sm px-2"
              aria-label="Cancel post preview"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="subtile space-y-1 rounded-2xl p-3">
            <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-3">
              Exact comment preview
            </div>
            <pre
              className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-ink"
              data-testid="post-result-preview-text"
            >
              {sharePreviewText}
            </pre>
          </div>

          <label className="block space-y-1 text-xs">
            <span className="font-bold text-ink-2">
              Short personal message (optional — posts top-level instead of reply)
            </span>
            <input
              type="text"
              maxLength={140}
              value={shareUserNote}
              onChange={(e) => setShareUserNote(e.target.value)}
              placeholder="e.g. Almost choked on Q!"
              className="subtile h-9 w-full rounded-xl px-3 font-semibold text-ink outline-none focus:border-accent"
            />
          </label>

          {shareError && <div className="text-xs font-semibold text-danger">{shareError}</div>}

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={() => setPendingShare(null)}
              className="btn btn-secondary flex-1"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={sharing}
              onClick={(e) => void confirmPostMyResult(e)}
              className="btn btn-primary flex-1"
              data-testid="confirm-post-result-btn"
            >
              <MessageSquare className="h-4 w-4" />
              {sharing ? 'Posting...' : 'Confirm & Post'}
            </button>
          </div>
        </div>
      </div>
    </div>
  ) : null;

  if (result.kind === 'solo') {
    const { data, challengeName, mode, dayKey, postNumber, viewer, subredditName } = result;
    const isDailySolo = mode === 'solo-daily';
    const canPostDailyResult =
      isDailySolo && data.passed && !data.unverified && data.canShare;

    const handleShare = () => {
      openPostResultPreview(
        {
          challengeKind: 'solo-daily',
          dayKey,
          sequence: result.sequence,
          keyLog: result.keyLog,
          timeMs: data.timeMs,
          challengeName,
          rank: data.rank,
        },
        {
          postNumber,
          streak: data.streak,
          username: data.profile?.username ?? viewer?.username ?? 'You',
        }
      );
    };

    const buildSoloRichCardParams = (): ShareCardParams => {
      const avgMap: Record<string, number> = {};
      if (soloAnalysis) {
        for (const [k, st] of Object.entries(soloAnalysis.aggregatedByLetter)) {
          if (st.count > 0) avgMap[k] = Math.round(st.totalMs / st.count);
        }
      }
      return {
        variant: 'solo',
        username: data.profile?.username ?? viewer?.username ?? 'You',
        snoovatarUrl: data.profile?.snoovatarUrl ?? viewer?.snoovatarUrl ?? null,
        countryCode: data.profile?.countryCode ?? viewer?.countryCode,
        challengeName,
        timeMs: data.timeMs,
        accuracyPct: data.accuracyPct,
        rankToday: data.rank,
        totalPlayers: data.totalPlayers,
        streak: data.streak,
        ghostsBeaten: data.ghostsBeaten,
        ghostsTotal: data.ghostsTotal,
        letterAvgMs: Object.keys(avgMap).length > 0 ? avgMap : undefined,
        slowestKey: soloHeatmap[0] ? { letter: soloHeatmap[0].letter, ms: soloHeatmap[0].gapMs } : undefined,
        postNumber,
        subredditName,
        theme,
      };
    };

    const soloImageSpec = {
      resultKey: `solo:${dayKey}:${challengeName}:${data.timeMs ?? data.reachedIndex}`,
      badge: challengeName,
      headline: data.timeMs !== null ? formatMs(data.timeMs) : `${data.reachedIndex}/${data.totalLetters}`,
      subheadline: data.rank ? `#${data.rank} of ${data.totalPlayers} today` : `${data.accuracyPct}% accuracy`,
      stats: [
        { label: 'Time', value: data.timeMs !== null ? formatMs(data.timeMs) : 'DNF' },
        { label: 'Accuracy', value: `${data.accuracyPct}%` },
        ...(data.rank ? [{ label: 'Rank', value: `#${data.rank}` }] : []),
        ...(data.streak > 0 ? [{ label: 'Streak', value: `${data.streak}d` }] : []),
      ],
      shareText: `AtoZ Day ${postNumber} · ${challengeName}${
        data.timeMs !== null ? ` ${formatMs(data.timeMs)}` : ''
      }${data.rank ? ` · #${data.rank}` : ''}`,
      postUrl: todayPostUrl,
      subredditName,
      richCardParams: buildSoloRichCardParams(),
    };

    const handleCopyCard = async () => {
      await runShareCardAction(buildSoloRichCardParams());
    };

    return (
      <div className="mx-auto flex min-h-dvh w-full max-w-md items-center justify-center p-3 sm:p-5">
        <div className={`glass-bezel w-full ${pbShake ? 'animate-pb-shake' : ''}`}>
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
                {mode === 'solo-daily' && data.isOfficialFirstFinish && !data.unverified && (
                  <span className="rounded-full bg-win/15 px-2.5 py-0.5 text-win">
                    Official time locked in
                  </span>
                )}
                {mode === 'solo-daily' &&
                  data.improvedToday &&
                  !data.isOfficialFirstFinish &&
                  !data.unverified && (
                    <span className="rounded-full bg-win/15 px-2.5 py-0.5 text-win">
                      New best today!
                    </span>
                  )}
                {mode === 'solo-daily' && data.isPractice && (
                  <span className="rounded-full bg-black/8 px-2.5 py-0.5 text-ink-2 dark:bg-white/10">
                    {typeof data.officialBestTimeMs === 'number'
                      ? `Best today stays ${formatMs(data.officialBestTimeMs)}`
                      : 'Practice'}
                  </span>
                )}
                {data.isNewPb && (
                  <span className="rounded-full bg-accent/15 px-2.5 py-0.5 text-accent">
                    New Personal Best!
                  </span>
                )}
              </div>

              {data.ghostsTotal > 0 && (
                <div className="pt-1 font-mono text-xs font-extrabold text-accent">
                  You beat {data.ghostsBeaten} of {data.ghostsTotal} ghosts
                </div>
              )}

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

            {/* 3 Slowest Letters Callouts */}
            {soloHeatmap.length > 0 && (
              <div className="subtile rounded-2xl p-3 text-left">
                <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-3">
                  Slowest Keys
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {soloHeatmap.map((item) => (
                    <span
                      key={`${item.letter}-${item.index}`}
                      className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-2 py-1 font-mono text-xs font-bold text-ink"
                    >
                      <strong>{item.letter}</strong> cost {(item.gapMs / 1000).toFixed(2)}s
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-col gap-2" data-testid="result-primary-actions">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={onPlayAgain}
                  className="btn btn-primary"
                  data-testid="result-play-again-btn"
                >
                  <RotateCcw className="h-4 w-4" />
                  Play again
                </button>
                <button
                  type="button"
                  onClick={onOpenBoards}
                  className="btn btn-secondary"
                  data-testid="result-boards-btn"
                >
                  <Trophy className="h-4 w-4" />
                  Boards
                </button>
              </div>
              <button
                type="button"
                onClick={onBackHome}
                className="btn btn-primary w-full"
                data-testid="result-back-btn"
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
            </div>

            <div className="flex flex-col gap-2" data-testid="result-share-actions">
              {canPostDailyResult && (
                <button
                  type="button"
                  disabled={sharing || postedTodayState || data.sharedToday}
                  onClick={handleShare}
                  className="btn btn-secondary w-full"
                  data-testid="result-post-btn"
                >
                  {postedTodayState || data.sharedToday ? (
                    <>
                      <Check className="h-4 w-4 text-win" />
                      Posted ✓
                    </>
                  ) : (
                    <>
                      <MessageSquare className="h-4 w-4" />
                      {sharing ? 'Posting...' : 'Post my result'}
                    </>
                  )}
                </button>
              )}
              <button
                type="button"
                disabled={copyingCard}
                onClick={() => void handleCopyCard()}
                className="btn btn-secondary w-full"
                data-testid="result-preview-card-btn"
              >
                <ImageIcon className="h-4 w-4" />
                {copyingCard ? 'Preparing card...' : 'Preview Result Card (1080×1350)'}
              </button>
              <ResultImageActions spec={soloImageSpec} />
            </div>

            {cardCopyMsg && (
              <div className="rounded-xl bg-accent/12 px-3 py-2 text-xs font-semibold text-accent">
                {cardCopyMsg}
              </div>
            )}

            {(sharedComment || data.sharedToday) && (
              <div className="rounded-xl bg-win/12 px-3 py-2 text-xs font-semibold text-win">
                <span className="inline-flex items-center gap-1">
                  <Check className="h-3.5 w-3.5" />
                  {sharedComment ? `Posted: ${sharedComment}` : 'Already shared on today’s post'}
                </span>
              </div>
            )}
            {clipboardFallbackText && (
              <div
                className="subtile space-y-1.5 rounded-xl p-2.5 text-left text-xs"
                data-testid="clipboard-fallback-box"
              >
                <div className="font-bold text-accent">
                  Copied, paste it as a reply under the pinned results comment
                </div>
                <pre className="whitespace-pre-wrap break-words font-mono text-[11px] text-ink">
                  {clipboardFallbackText}
                </pre>
              </div>
            )}

            {shareError && <div className="text-xs font-semibold text-danger">{shareError}</div>}

            {isDailySolo && (
              <div data-testid="result-tomorrow-challenge-box">
                <TomorrowChallengePromptCard onOpen={() => setSuggestOpen(true)} />
              </div>
            )}

            <SuggestChallengeModal open={suggestOpen} onClose={() => setSuggestOpen(false)} />
          </div>
        </div>

        {postPreviewModal}

        <ShareCardModal
          open={shareModalOpen}
          previewUrl={sharePreviewUrl}
          statusMessage={cardCopyMsg}
          copying={copyingCard}
          imageSpec={soloImageSpec}
          onCopyAgain={() => void handleCopyCard()}
          onClose={() => setShareModalOpen(false)}
        />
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
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={onPlayAgain} className="btn btn-primary">
                  <RotateCcw className="h-4 w-4" />
                  Play again
                </button>
                <button type="button" onClick={onOpenBoards} className="btn btn-secondary">
                  <Trophy className="h-4 w-4" />
                  Boards
                </button>
              </div>
              <button type="button" onClick={onBackHome} className="btn btn-primary w-full">
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (result.kind === 'cup') {
    const { response, viewer, postNumber, subredditName, bestSplitMs, avgAccuracyPct } = result;
    const cm = response.match;
    const opp = cm.p1?.userId === viewer.userId ? cm.p2 : cm.p1;
    const myScore = cm.scores[viewer.userId] ?? 0;
    const oppScore = opp ? (cm.scores[opp.userId] ?? 0) : 0;

    const buildCupRichCardParams = (): ShareCardParams => ({
      variant: response.isChampion ? 'cup' : 'match',
      username: viewer.username,
      snoovatarUrl: viewer.snoovatarUrl,
      countryCode: viewer.countryCode,
      challengeName: response.isChampion
        ? 'Daily Cup Champion'
        : `${cm.roundLabel} · Daily Cup`,
      timeMs: bestSplitMs > 0 ? bestSplitMs : null,
      accuracyPct: avgAccuracyPct,
      streak: viewer.streak,
      cupWinsCount: response.isChampion ? (viewer.cupWins ?? 0) + 1 : viewer.cupWins,
      won: response.seriesWon ?? true,
      selfScore: myScore,
      oppScore,
      opponent:
        !response.isChampion && opp
          ? {
              username: opp.username,
              snoovatarUrl: opp.snoovatarUrl,
              countryCode: opp.countryCode,
              isBot: opp.isBot,
            }
          : undefined,
      postNumber,
      subredditName,
      theme,
    });

    const cupImageSpec = {
      resultKey: `cup:${response.cup.dayKey}:${cm.matchId}:${myScore}-${oppScore}:${bestSplitMs}`,
      badge: response.isChampion ? '🏆 Daily Cup Champion' : `${cm.roundLabel} · Daily Cup`,
      headline: bestSplitMs > 0 ? formatMs(bestSplitMs) : `${myScore}–${oppScore}`,
      subheadline: response.isChampion
        ? `Champion · ${myScore}–${oppScore}`
        : `${myScore}–${oppScore}${opp ? ` vs ${opp.username}` : ''}`,
      stats: [
        { label: 'Best Split', value: bestSplitMs > 0 ? formatMs(bestSplitMs) : '--' },
        { label: 'Accuracy', value: `${avgAccuracyPct}%` },
        { label: 'Score', value: `${myScore}–${oppScore}` },
      ],
      shareText: `AtoZ Day ${postNumber} · ${
        response.isChampion ? '🏆 Daily Cup Champion' : `${cm.roundLabel} · Daily Cup`
      }${bestSplitMs > 0 ? ` (${formatMs(bestSplitMs)})` : ''}`,
      postUrl: todayPostUrl,
      subredditName,
      richCardParams: buildCupRichCardParams(),
    };

    const handleShareCupCard = async () => {
      await runShareCardAction(buildCupRichCardParams());
    };

    return (
      <div className="mx-auto flex min-h-dvh w-full max-w-md items-center justify-center p-3 sm:p-5">
        <div className="glass-bezel w-full">
          <div className="glass-chamber dot-matrix space-y-4 p-5 text-center sm:p-6">
            <div className="space-y-1">
              <div
                className={`inline-flex items-center gap-1.5 font-mono text-xs font-extrabold uppercase tracking-wider ${
                  response.botTookCup
                    ? 'text-danger'
                    : response.isChampion
                      ? 'text-amber-500'
                      : response.seriesWon === false
                        ? 'text-danger'
                        : 'text-win'
                }`}
              >
                {response.isChampion && <Crown className="h-4 w-4 text-amber-500" />}
                {response.isChampion
                  ? '🏆 Daily Cup Champion!'
                  : response.botTookCup
                    ? 'The bots took the Cup today'
                    : response.playedFirst
                      ? 'Ghost Set · Waiting on Opponent'
                      : response.seriesWon
                        ? `Advanced! (${myScore}–${oppScore})`
                        : `Eliminated (${myScore}–${oppScore})`}
              </div>
              <h1 className="text-xl font-extrabold text-ink">{cm.roundLabel}</h1>
              {response.isChampion && (
                <p className="text-xs font-bold text-amber-500">
                  +1 Cup Win &amp; 🏆 Cup Champ Flair unlocked (24h)
                </p>
              )}
              {response.botTookCup && (
                <p className="text-xs font-semibold text-ink-2">
                  The bots took the Cup today — no human Champion crowned.
                </p>
              )}
            </div>

            <div className="subtile grid grid-cols-2 gap-2 rounded-2xl p-3">
              <div>
                <div className="text-[11px] font-bold uppercase text-ink-3">Best Split</div>
                <div className="font-mono text-lg font-extrabold text-ink">
                  {bestSplitMs > 0 ? formatMs(bestSplitMs) : '--'}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-bold uppercase text-ink-3">Accuracy</div>
                <div className="font-mono text-lg font-extrabold text-ink">
                  {avgAccuracyPct}%
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={onBackHome}
                className="btn btn-primary w-full"
                data-testid="result-back-btn"
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
              <button
                type="button"
                disabled={sharing || postedTodayState}
                onClick={() =>
                  openPostResultPreview(
                    {
                      challengeKind: 'cup-daily',
                      dayKey: response.cup.dayKey,
                      sequence: result.lastRoundSequence,
                      keyLog: result.lastRoundKeyLog,
                      timeMs: bestSplitMs > 0 ? bestSplitMs : null,
                      challengeName: response.isChampion ? 'Daily Cup Champion' : cm.roundLabel,
                      rank: response.isChampion ? 1 : null,
                    },
                    {
                      postNumber,
                      streak: viewer.streak,
                      username: viewer.username,
                    }
                  )
                }
                className="btn btn-secondary w-full"
              >
                {postedTodayState ? (
                  <>
                    <Check className="h-4 w-4 text-win" />
                    Posted ✓
                  </>
                ) : (
                  <>
                    <MessageSquare className="h-4 w-4" />
                    {sharing ? 'Posting...' : 'Post my result'}
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={copyingCard}
                onClick={() => void handleShareCupCard()}
                className="btn btn-secondary w-full"
              >
                <ImageIcon className="h-4 w-4" />
                {response.isChampion ? 'Preview Champion Card (1080×1350)' : 'Preview Result Card (1080×1350)'}
              </button>
              <ResultImageActions spec={cupImageSpec} />
            </div>

            {clipboardFallbackText && (
              <div
                className="subtile space-y-1.5 rounded-xl p-2.5 text-left text-xs"
                data-testid="clipboard-fallback-box"
              >
                <div className="font-bold text-accent">
                  Copied, paste it as a reply under the pinned results comment
                </div>
                <pre className="whitespace-pre-wrap break-words font-mono text-[11px] text-ink">
                  {clipboardFallbackText}
                </pre>
              </div>
            )}

            <TomorrowChallengePromptCard onOpen={() => setSuggestOpen(true)} />
          </div>
        </div>

        <SuggestChallengeModal open={suggestOpen} onClose={() => setSuggestOpen(false)} />

        {postPreviewModal}

        <ShareCardModal
          open={shareModalOpen}
          previewUrl={sharePreviewUrl}
          statusMessage={cardCopyMsg}
          copying={copyingCard}
          imageSpec={cupImageSpec}
          onCopyAgain={() => void handleShareCupCard()}
          onClose={() => setShareModalOpen(false)}
        />
      </div>
    );
  }

  if (result.kind === 'twist') {
    const { data, dayKey, postNumber, subredditName, viewer } = result;
    const bossLine = data.beatBoss ? data.boss.playerWinLine : data.boss.playerLoseLine;
    const challengeLabel = `${data.twist.name} Twist`;
    const activeProfile = viewer ?? data.profile;

    const buildTwistRichCardParams = (): ShareCardParams => ({
      variant: 'twist',
      username: activeProfile.username,
      snoovatarUrl: activeProfile.snoovatarUrl,
      countryCode: activeProfile.countryCode,
      challengeName: challengeLabel,
      timeMs: data.timeMs,
      accuracyPct: data.accuracyPct,
      rankToday: data.rank,
      totalPlayers: data.totalPlayers,
      streak: data.twistStreak,
      bossName: data.boss.name,
      beatBoss: data.beatBoss,
      postNumber,
      subredditName,
      theme,
    });

    const twistImageSpec = {
      resultKey: `twist:${dayKey}:${data.twist.id}:${data.timeMs ?? data.reachedIndex}`,
      badge: `🌀 ${challengeLabel}`,
      headline: data.deadAtLetter
        ? `DEAD at ${data.deadAtLetter}`
        : data.completed && data.timeMs !== null
          ? formatMs(data.timeMs)
          : 'TIME UP',
      subheadline: data.beatBoss
        ? `Beat ${data.boss.name}`
        : data.rank !== null
          ? `#${data.rank} of ${data.totalPlayers} today`
          : `${data.accuracyPct}% accuracy`,
      stats: [
        {
          label: 'Time',
          value: data.completed && data.timeMs !== null ? formatMs(data.timeMs) : 'DNF',
        },
        { label: 'Accuracy', value: `${data.accuracyPct}%` },
        ...(data.rank !== null ? [{ label: 'Rank', value: `#${data.rank}` }] : []),
        { label: 'Boss', value: data.beatBoss ? 'Defeated' : data.boss.name },
      ],
      shareText: `AtoZ Day ${postNumber} · ${challengeLabel}${
        data.completed && data.timeMs !== null ? ` ${formatMs(data.timeMs)}` : ''
      }${data.beatBoss ? ` · Beat ${data.boss.name}` : ''}`,
      postUrl: todayPostUrl,
      subredditName,
      richCardParams: buildTwistRichCardParams(),
    };

    const handleShareTwistCard = async () => {
      await runShareCardAction(buildTwistRichCardParams());
    };

    return (
      <div className="mx-auto flex min-h-dvh w-full max-w-md items-center justify-center p-3 sm:p-5">
        <div className="glass-bezel w-full">
          <div className="glass-chamber dot-matrix space-y-4 p-5 text-center sm:p-6">
            <div className="space-y-1">
              <div className="font-mono text-xs font-extrabold uppercase tracking-wider text-accent">
                🌀 {challengeLabel}
                {data.isPractice ? ' · Practice' : ''}
              </div>

              <div
                className={`font-mono text-4xl font-extrabold tracking-tight ${
                  data.deadAtLetter
                    ? 'text-danger'
                    : data.passed && data.completed
                      ? 'text-ink'
                      : 'text-danger'
                }`}
                data-testid="twist-result-headline"
              >
                {data.deadAtLetter
                  ? `DEAD at ${data.deadAtLetter}`
                  : data.completed && data.timeMs !== null
                    ? formatMs(data.timeMs)
                    : 'TIME UP'}
              </div>

              <div className="text-xs font-semibold text-ink-2">
                {data.deadAtLetter
                  ? `Reached ${data.reachedIndex} / ${data.totalLetters} letters before missing ${data.deadAtLetter}`
                  : data.completed
                    ? `${data.accuracyPct}% accuracy · ${formatLimitSeconds(data.limitMs)} limit`
                    : `${data.reachedIndex} / ${data.totalLetters} letters reached`}
              </div>
            </div>

            {/* Boss Duel Outcome */}
            <div
              className={`rounded-2xl border p-3.5 text-left ${
                data.beatBoss
                  ? 'border-win/40 bg-win/10'
                  : 'border-rose-400/35 bg-rose-500/8'
              }`}
              data-testid="twist-boss-outcome"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-extrabold uppercase tracking-wider text-ink">
                  Boss: {data.boss.name}
                </span>
                <span
                  className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-extrabold ${
                    data.beatBoss ? 'bg-win text-white' : 'bg-rose-500/20 text-danger'
                  }`}
                >
                  {data.beatBoss ? 'BOSS BEATEN 🏆' : `Target ${formatMs(data.bossTargetMs)}`}
                </span>
              </div>
              <p className="mt-1.5 text-xs italic text-ink-2">“{bossLine}”</p>
            </div>

            {/* Independent Twist Rank & Streak */}
            <div className="grid grid-cols-2 gap-2 text-left">
              <div className="subtile rounded-xl px-3 py-2.5">
                <div className="text-[11px] font-bold uppercase text-ink-3">Twist Rank</div>
                <div className="mt-0.5 font-mono text-sm font-extrabold text-ink">
                  {data.rank !== null ? `#${data.rank} of ${data.totalPlayers}` : 'Unranked'}
                </div>
                {data.beatenByCount >= 5 && (
                  <div className="text-[11px] font-semibold text-ink-2">
                    Boss beaten by {data.beatenByCount}
                  </div>
                )}
              </div>

              <div className="subtile rounded-xl px-3 py-2.5">
                <div className="text-[11px] font-bold uppercase text-ink-3">Twist Streak</div>
                <div className="mt-0.5 flex items-center gap-1 font-mono text-sm font-extrabold text-ink">
                  <Flame className="h-4 w-4 text-amber-500" />
                  {data.twistStreak}d
                </div>
                <div className="text-[11px] font-semibold text-ink-2">
                  Best: {data.bestTwistStreak}d
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={onPlayAgain} className="btn btn-primary">
                  <RotateCcw className="h-4 w-4" />
                  Play again
                </button>
                <button type="button" onClick={onOpenBoards} className="btn btn-secondary">
                  <Trophy className="h-4 w-4" />
                  Boards
                </button>
              </div>
              <button
                type="button"
                onClick={onBackHome}
                className="btn btn-primary w-full"
                data-testid="result-back-btn"
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
            </div>

            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={sharing || postedTodayState}
                onClick={() =>
                  openPostResultPreview(
                    {
                      challengeKind: 'twist-daily',
                      dayKey,
                      sequence: result.sequence,
                      keyLog: result.keyLog,
                      timeMs: data.timeMs,
                      challengeName: challengeLabel,
                      rank: data.rank,
                    },
                    {
                      postNumber,
                      streak: data.twistStreak,
                      username: activeProfile.username,
                    }
                  )
                }
                className="btn btn-secondary w-full"
              >
                {postedTodayState ? (
                  <>
                    <Check className="h-4 w-4 text-win" />
                    Posted ✓
                  </>
                ) : (
                  <>
                    <MessageSquare className="h-4 w-4" />
                    {sharing ? 'Posting...' : 'Post my result'}
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={copyingCard}
                onClick={() => void handleShareTwistCard()}
                className="btn btn-secondary w-full"
              >
                <ImageIcon className="h-4 w-4" />
                {copyingCard ? 'Preparing card...' : 'Preview Result Card (1080×1350)'}
              </button>
              <ResultImageActions spec={twistImageSpec} />
            </div>

            {sharedComment && (
              <div className="rounded-xl bg-win/12 px-3 py-2 text-xs font-semibold text-win">
                Posted: {sharedComment}
              </div>
            )}
            {clipboardFallbackText && (
              <div
                className="subtile space-y-1.5 rounded-xl p-2.5 text-left text-xs"
                data-testid="clipboard-fallback-box"
              >
                <div className="font-bold text-accent">
                  Copied, paste it as a reply under the pinned results comment
                </div>
                <pre className="whitespace-pre-wrap break-words font-mono text-[11px] text-ink">
                  {clipboardFallbackText}
                </pre>
              </div>
            )}
            {shareError && <div className="text-xs font-semibold text-danger">{shareError}</div>}

            <TomorrowChallengePromptCard onOpen={() => setSuggestOpen(true)} />
          </div>
        </div>

        <SuggestChallengeModal open={suggestOpen} onClose={() => setSuggestOpen(false)} />

        {postPreviewModal}

        <ShareCardModal
          open={shareModalOpen}
          previewUrl={sharePreviewUrl}
          statusMessage={cardCopyMsg}
          copying={copyingCard}
          imageSpec={twistImageSpec}
          onCopyAgain={() => void handleShareTwistCard()}
          onClose={() => setShareModalOpen(false)}
        />
      </div>
    );
  }

  if (result.kind === 'troll') {
    const { data, trollSession, dayKey, postNumber, viewer, subredditName } = result;
    const activeProfile = viewer ?? data.profile;
    const trollImageSpec = {
      resultKey: `troll:${dayKey}:${data.timeMs ?? data.reachedIndex}:${data.beatGremlin ? 1 : 0}`,
      badge: '👹 Daily Troll · The Gremlin',
      headline: data.completed && data.timeMs !== null ? formatMs(data.timeMs) : 'TIME UP',
      subheadline: data.beatGremlin
        ? `Gremlin Slayer · Survived ${trollSession.pranks.length} pranks`
        : `Target ${formatMs(data.gremlinTargetMs)} · ${data.accuracyPct}% accuracy`,
      stats: [
        {
          label: 'Time',
          value: data.completed && data.timeMs !== null ? formatMs(data.timeMs) : 'DNF',
        },
        { label: 'Accuracy', value: `${data.accuracyPct}%` },
        ...(data.rank !== null ? [{ label: 'Rank', value: `#${data.rank}` }] : []),
        { label: 'Gremlin', value: data.beatGremlin ? 'Slain' : 'Won' },
      ],
      shareText: `AtoZ Day ${postNumber} · Daily Troll${
        data.completed && data.timeMs !== null ? ` ${formatMs(data.timeMs)}` : ''
      }${data.beatGremlin ? ' · GREMLIN SLAYER 👹' : ''}`,
      postUrl: todayPostUrl,
      subredditName,
      richCardParams: {
        variant: 'twist' as const,
        username: activeProfile.username,
        snoovatarUrl: activeProfile.snoovatarUrl,
        countryCode: activeProfile.countryCode,
        challengeName: 'Daily Troll · The Gremlin',
        timeMs: data.timeMs,
        accuracyPct: data.accuracyPct,
        rankToday: data.rank,
        totalPlayers: data.totalPlayers,
        streak: data.trollStreak,
        bossName: 'The Gremlin',
        beatBoss: data.beatGremlin,
        postNumber,
        subredditName,
        theme,
      },
    };

    return (
      <div className="mx-auto flex min-h-dvh w-full max-w-md items-center justify-center p-3 sm:p-5">
        <div className="glass-bezel w-full">
          <div className="glass-chamber dot-matrix space-y-4 p-5 text-center sm:p-6">
            <div className="space-y-1">
              <div className="font-mono text-xs font-extrabold uppercase tracking-wider text-lime-600 dark:text-lime-300">
                👹 Daily Troll · The Gremlin
                {data.isPractice ? ' · Practice' : ''}
              </div>

              <div
                className={`font-mono text-4xl font-extrabold tracking-tight ${
                  data.passed && data.completed ? 'text-ink' : 'text-danger'
                }`}
                data-testid="troll-result-headline"
              >
                {data.completed && data.timeMs !== null ? formatMs(data.timeMs) : 'TIME UP'}
              </div>

              <div className="text-xs font-semibold text-ink-2">
                {data.completed
                  ? `${data.accuracyPct}% accuracy${
                      data.penaltyMs > 0
                        ? ` · includes +${(data.penaltyMs / 1000).toFixed(1)}s Fake GO penalty`
                        : ''
                    }`
                  : `${data.reachedIndex} / ${data.totalLetters} letters reached`}
              </div>
            </div>

            <div
              className={`rounded-2xl border p-3.5 text-left ${
                data.beatGremlin
                  ? 'border-win/40 bg-win/10'
                  : 'border-rose-400/35 bg-rose-500/8'
              }`}
              data-testid="troll-gremlin-outcome"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-extrabold uppercase tracking-wider text-ink">
                  The Gremlin
                </span>
                <span
                  className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-extrabold ${
                    data.beatGremlin ? 'bg-win text-white' : 'bg-rose-500/20 text-danger'
                  }`}
                >
                  {data.beatGremlin ? 'GREMLIN SLAYER 👹' : `Target ${formatMs(data.gremlinTargetMs)}`}
                </span>
              </div>
              <p className="mt-1.5 text-xs italic text-ink-2">“{data.gremlinLine}”</p>
            </div>

            {/* Post-run "You survived" prank recap */}
            <div className="subtile space-y-1.5 rounded-2xl p-3 text-left" data-testid="troll-survived-recap">
              <div className="font-mono text-[10px] font-extrabold uppercase tracking-wider text-lime-600 dark:text-lime-300">
                {data.completed
                  ? `You survived ${trollSession.pranks.length} pranks`
                  : `Pranks faced (${(data.pranksSurvived ?? []).length}/${trollSession.pranks.length})`}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {trollSession.pranks.map((p) => {
                  const survived =
                    data.completed || (data.pranksSurvived ?? []).includes(p.label);
                  return (
                    <span
                      key={p.kind}
                      className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold ${
                        survived
                          ? 'bg-lime-500/15 text-lime-700 dark:text-lime-300'
                          : 'bg-black/5 text-ink-3 dark:bg-white/8'
                      }`}
                    >
                      {survived ? '✓ ' : ''}
                      {p.label} ({p.triggerLetter})
                    </span>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-left">
              <div className="subtile rounded-xl px-3 py-2.5">
                <div className="text-[11px] font-bold uppercase text-ink-3">Troll Rank</div>
                <div className="mt-0.5 font-mono text-sm font-extrabold text-ink">
                  {data.rank !== null ? `#${data.rank} of ${data.totalPlayers}` : 'Unranked'}
                </div>
              </div>

              <div className="subtile rounded-xl px-3 py-2.5">
                <div className="text-[11px] font-bold uppercase text-ink-3">Troll Streak</div>
                <div className="mt-0.5 flex items-center gap-1 font-mono text-sm font-extrabold text-ink">
                  <Flame className="h-4 w-4 text-amber-500" />
                  {data.trollStreak}d
                </div>
                <div className="text-[11px] font-semibold text-ink-2">
                  Best: {data.bestTrollStreak}d
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={onPlayAgain} className="btn btn-primary">
                  <RotateCcw className="h-4 w-4" />
                  Play again
                </button>
                <button type="button" onClick={onOpenBoards} className="btn btn-secondary">
                  <Trophy className="h-4 w-4" />
                  Boards
                </button>
              </div>
              <button
                type="button"
                onClick={onBackHome}
                className="btn btn-primary w-full"
                data-testid="result-back-btn"
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
            </div>

            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={sharing || postedTodayState}
                onClick={() =>
                  openPostResultPreview(
                    {
                      challengeKind: 'troll-daily',
                      dayKey,
                      sequence: result.sequence,
                      keyLog: result.keyLog,
                      timeMs: data.timeMs,
                      challengeName: 'Daily Troll (Gremlin)',
                      rank: data.rank,
                    },
                    {
                      postNumber,
                      streak: data.trollStreak,
                      username: activeProfile.username,
                    }
                  )
                }
                className="btn btn-secondary w-full"
              >
                {postedTodayState ? (
                  <>
                    <Check className="h-4 w-4 text-win" />
                    Posted ✓
                  </>
                ) : (
                  <>
                    <MessageSquare className="h-4 w-4" />
                    {sharing ? 'Posting...' : 'Post my result'}
                  </>
                )}
              </button>

              <ResultImageActions spec={trollImageSpec} />
            </div>

            {sharedComment && (
              <div className="rounded-xl bg-win/12 px-3 py-2 text-xs font-semibold text-win">
                Posted: {sharedComment}
              </div>
            )}
            {clipboardFallbackText && (
              <div className="subtile space-y-1.5 rounded-xl p-2.5 text-left text-xs">
                <div className="font-bold text-accent">
                  Copied, paste it as a reply under the pinned results comment
                </div>
                <pre className="whitespace-pre-wrap break-words font-mono text-[11px] text-ink">
                  {clipboardFallbackText}
                </pre>
              </div>
            )}
            {shareError && <div className="text-xs font-semibold text-danger">{shareError}</div>}
          </div>
        </div>

        {postPreviewModal}
      </div>
    );
  }

  if (result.kind === 'custom-challenge') {
    const { data, customSession } = result;
    const hostTime = customSession.hostTimeMs ?? data.view.challenge.hostTimeMs;
    const beatHostFasterMs =
      !data.isHostSetup &&
      !data.isHostReplay &&
      data.beatHost &&
      data.timeMs !== null &&
      hostTime !== null &&
      hostTime > data.timeMs
        ? hostTime - data.timeMs
        : null;
    const beatHostFasterLabel =
      beatHostFasterMs !== null ? formatChallengeGapSeconds(beatHostFasterMs) : null;
    const beatHostLine = beatHostFasterLabel
      ? `I beat u/${customSession.hostUsername}'s challenge by ${beatHostFasterLabel}`
      : null;

    const customImageSpec = {
      resultKey: `custom-result:${customSession.challengeId}:${data.timeMs ?? 'dnf'}:${data.beatHost ? 1 : 0}:${data.hostReclaimedCrown ? 1 : 0}`,
      badge: beatHostLine
        ? `👑 BEAT THE HOST · ${customSession.ruleLabel}`
        : data.hostReclaimedCrown
          ? `👑 CROWN RECLAIMED · ${customSession.ruleLabel}`
          : `⚔️ ${customSession.ruleLabel} · Custom Challenge`,
      headline: data.deadAtLetter
        ? `DEAD at ${data.deadAtLetter}`
        : data.completed && data.timeMs !== null
          ? formatMs(data.timeMs)
          : 'TIME UP',
      subheadline: data.isHostSetup
        ? data.passed
          ? `Host time locked by u/${customSession.hostUsername}`
          : 'Attempt incomplete'
        : data.isHostReplay
          ? data.hostReclaimedCrown
            ? 'Host took the crown back!'
            : data.view.challenge.hostTimeMs !== null
              ? `Your best target: ${formatMs(data.view.challenge.hostTimeMs)}`
              : 'Challenge replay'
          : beatHostLine
            ? beatHostLine
            : data.beatHost
              ? `Beat u/${customSession.hostUsername}`
              : `Target: ${hostTime !== null ? formatMs(hostTime) : '—'}`,
      stats: [
        {
          label: beatHostLine ? 'Your Time' : 'Run',
          value: data.completed && data.timeMs !== null ? formatMs(data.timeMs) : 'DNF',
        },
        ...(hostTime !== null
          ? [{ label: beatHostLine ? 'Host' : 'Target', value: formatMs(hostTime) }]
          : []),
        ...(beatHostFasterLabel
          ? [{ label: 'Faster By', value: beatHostFasterLabel }]
          : [{ label: 'Mode', value: customSession.mode === 'live' ? 'Live' : 'Ghost' }]),
      ],
      shareText: beatHostLine && data.timeMs !== null && hostTime !== null
        ? `${beatHostLine} (${formatMs(data.timeMs)} vs ${formatMs(hostTime)}) on AtoZ 1v1!`
        : `AtoZ 1v1 · ${customSession.ruleLabel} Custom Challenge${
            data.completed && data.timeMs !== null ? ` · ${formatMs(data.timeMs)}` : ''
          }`,
      postUrl: data.view.challenge.postUrl ?? todayPostUrl,
    };
    return (
      <div className="mx-auto flex min-h-dvh w-full max-w-md items-center justify-center p-3 sm:p-5">
        <div className="glass-bezel w-full">
          <div className="glass-chamber dot-matrix space-y-4 p-5 text-center sm:p-6">
            {!data.isHostSetup && !data.isHostReplay && data.beatHost && data.timeMs !== null && hostTime !== null && (
              <div
                className="space-y-1.5 rounded-2xl border border-amber-400/50 bg-gradient-to-b from-amber-500/20 to-amber-500/8 px-3 py-3.5 shadow-sm"
                data-testid="beat-host-banner"
              >
                <div className="flex justify-center">
                  <span className="animate-crown-pop inline-flex h-11 w-11 items-center justify-center rounded-full bg-amber-500/20 ring-2 ring-amber-400/50">
                    <Crown className="h-6 w-6 text-amber-500" aria-hidden="true" />
                  </span>
                </div>
                <div className="font-mono text-base font-black tracking-tight text-amber-700 dark:text-amber-300">
                  YOU BEAT THE HOST
                </div>
                <div
                  className="font-mono text-xs font-extrabold text-ink"
                  data-testid="beat-host-comparison"
                >
                  {formatMs(data.timeMs)} vs {formatMs(hostTime)}
                  {beatHostFasterLabel ? ` · ${beatHostFasterLabel} faster` : ''}
                </div>
                {data.tookLead && (
                  <div className="inline-flex rounded-full bg-win/15 px-2.5 py-0.5 font-mono text-[10px] font-extrabold text-win">
                    NEW #1 LEADER
                  </div>
                )}
              </div>
            )}

            {data.isHostReplay && data.hostReclaimedCrown && (
              <div
                className="space-y-1.5 rounded-2xl border border-amber-400/50 bg-gradient-to-b from-amber-500/20 to-amber-500/8 px-3 py-3 shadow-sm"
                data-testid="host-reclaimed-crown-banner"
              >
                <div className="flex justify-center">
                  <span className="animate-crown-pop inline-flex h-10 w-10 items-center justify-center rounded-full bg-amber-500/20 ring-2 ring-amber-400/50">
                    <Crown className="h-5 w-5 text-amber-500" aria-hidden="true" />
                  </span>
                </div>
                <div className="font-mono text-sm font-black tracking-tight text-amber-700 dark:text-amber-300">
                  Host took the crown back
                </div>
                <div className="font-mono text-xs font-bold text-ink-2">
                  You reclaimed #1 in Standings!
                </div>
              </div>
            )}

            <div className="space-y-1">
              <div className="font-mono text-xs font-extrabold uppercase tracking-wider text-accent">
                ⚔️ {customSession.ruleLabel} · Custom Challenge
              </div>
              <div
                className={`font-mono text-4xl font-extrabold tracking-tight ${
                  data.passed ? 'text-ink' : 'text-danger'
                }`}
              >
                {data.deadAtLetter
                  ? `DEAD at ${data.deadAtLetter}`
                  : data.completed && data.timeMs !== null
                    ? formatMs(data.timeMs)
                    : 'TIME UP'}
              </div>
              <div className="text-xs font-semibold text-ink-2">
                {data.isHostSetup
                  ? data.passed
                    ? 'Time locked! Publish & share your challenge below.'
                    : 'You must complete within the limit to open the challenge.'
                  : data.isHostReplay
                    ? data.hostReclaimedCrown
                      ? `New host best locked at ${data.timeMs !== null ? formatMs(data.timeMs) : '—'}`
                      : data.view.hostBeatenByUsername && data.view.hostBeatenByTimeMs !== null
                        ? `Leader to beat: u/${data.view.hostBeatenByUsername} (${formatMs(data.view.hostBeatenByTimeMs)})`
                        : 'Your best host time stays #1.'
                    : data.beatHost
                      ? `${formatMs(data.timeMs ?? 0)} vs ${
                          hostTime !== null ? formatMs(hostTime) : '—'
                        }${beatHostFasterLabel ? ` · ${beatHostFasterLabel} faster!` : ''}`
                      : `Target to beat: ${hostTime !== null ? formatMs(hostTime) : '—'}`}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <div className={onOpenCustomChallenge ? 'grid grid-cols-2 gap-2' : 'flex flex-col gap-2'}>
                <button type="button" onClick={onPlayAgain} className="btn btn-primary">
                  <RotateCcw className="h-4 w-4" />
                  Play again
                </button>
                {onOpenCustomChallenge && (
                  <button
                    type="button"
                    onClick={() => onOpenCustomChallenge(data.view)}
                    className="btn btn-secondary"
                  >
                    <Trophy className="h-4 w-4" />
                    {data.isHostSetup && data.passed ? 'Open & Share' : 'Standings'}
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={onBackHome}
                className="btn btn-primary w-full"
                data-testid="result-back-btn"
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
              <ResultImageActions spec={customImageSpec} />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (result.kind === 'friend-ghost') {
    const friendGhostImageSpec = {
      resultKey: `friend-ghost:${result.code}:${result.mode}:${result.timeMs ?? 'dnf'}`,
      badge: result.mode === 'record' ? '🤝 Friend Ghost Saved' : `🤝 Ghost 1v1 vs ${result.friendName}`,
      headline: result.completed && result.timeMs !== null ? formatMs(result.timeMs) : 'TIME UP',
      subheadline:
        result.mode === 'record'
          ? `Room ${result.code}`
          : result.won
            ? `Beat u/${result.friendName}`
            : `vs u/${result.friendName}`,
      stats: [
        {
          label: 'Your Time',
          value: result.completed && result.timeMs !== null ? formatMs(result.timeMs) : 'DNF',
        },
        { label: 'Accuracy', value: `${result.accuracyPct}%` },
        ...(result.friendGhost
          ? [{ label: 'Ghost', value: formatMs(result.friendGhost.totalMs) }]
          : []),
      ],
      shareText: `AtoZ 1v1 · Friend Ghost Room ${result.code}${
        result.completed && result.timeMs !== null ? ` · ${formatMs(result.timeMs)}` : ''
      }`,
      postUrl: todayPostUrl,
    };
    return (
      <div className="mx-auto flex min-h-dvh w-full max-w-md items-center justify-center p-3 sm:p-5">
        <div className="glass-bezel w-full">
          <div className="glass-chamber dot-matrix space-y-4 p-5 text-center sm:p-6">
            <div className="space-y-1">
              <div className="font-mono text-xs font-extrabold uppercase tracking-wider text-accent">
                🤝 {result.mode === 'record' ? 'Friend Ghost Saved' : `Ghost 1v1 vs ${result.friendName}`}
              </div>
              <div className="font-mono text-4xl font-extrabold tracking-tight text-ink">
                {result.completed && result.timeMs !== null ? formatMs(result.timeMs) : 'TIME UP'}
              </div>
              <div className="text-xs font-semibold text-ink-2">
                {result.mode === 'record'
                  ? result.completed
                    ? `Saved on Room ${result.code}! Share the room link so u/${result.friendName === 'Friend' ? 'your friend' : result.friendName} can race it anytime.`
                    : 'Finish A–Z within 30s to save your ghost for your friend.'
                  : result.won
                    ? `You beat u/${result.friendName}'s ghost (${
                        result.friendGhost ? formatMs(result.friendGhost.totalMs) : '—'
                      })!`
                    : `u/${result.friendName}'s ghost ran ${
                        result.friendGhost ? formatMs(result.friendGhost.totalMs) : '—'
                      }.`}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <button type="button" onClick={onPlayAgain} className="btn btn-primary w-full">
                <RotateCcw className="h-4 w-4" />
                Play again
              </button>
              <button
                type="button"
                onClick={onBackHome}
                className="btn btn-primary w-full"
                data-testid="result-back-btn"
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
              <ResultImageActions spec={friendGhostImageSpec} />
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Live 1v1 Match result (duel-daily, ranked, friend)
  const match = liveMatch ?? result.match;
  const { viewerUserId, streakAfter, postNumber } = result;
  const selfPlayer = match.players.find((p) => p.userId === viewerUserId) ?? match.players[0];
  const oppPlayer = match.players.find((p) => p.userId !== selfPlayer.userId) ?? match.players[1];
  const won = match.winnerUserId === selfPlayer.userId;
  const selfScore = match.scores[selfPlayer.userId] ?? 0;
  const oppScore = match.scores[oppPlayer.userId] ?? 0;
  const eloChange = match.eloChanges?.[selfPlayer.userId];
  const dailyMeta = match.dailyCompletedBy?.[selfPlayer.userId];
  const isWinStreakMode = match.mode === 'duel-daily' && match.duelKind === 'win-streak';
  const streakTotal = match.streakUpdate?.streak ?? streakAfter;
  const afterInfo = eloChange ? getTierInfo(eloChange.after) : null;

  const isDailyMatch = match.mode === 'duel-daily';
  const canShareMatchDaily =
    isDailyMatch && Boolean(dailyMeta && dailyMeta.officialTimeMs !== null);

  const canRematch = rematchLeftSec > 0 && !match.rematchMatchId;
  const oppRematched = Boolean(match.rematchVotes?.[oppPlayer.userId]);
  const selfRematched = rematchRequested || Boolean(match.rematchVotes?.[selfPlayer.userId]);

  const handleShareDuel = () => {
    openPostResultPreview(
      {
        challengeKind: 'duel-daily',
        dayKey: match.dayKey,
        sequence: result.lastRoundSequence,
        keyLog: result.lastRoundKeyLog,
        timeMs: dailyMeta?.officialTimeMs ?? null,
        challengeName: '1v1 Daily',
        rank: dailyMeta?.rank ?? null,
      },
      {
        postNumber,
        streak: streakTotal,
        username: selfPlayer.username,
      }
    );
  };

  const buildMatchRichCardParams = (): ShareCardParams => {
    const bestSelfMs = match.roundHistory
      .map((r) => r.players[selfPlayer.userId]?.validTimeMs)
      .filter((v): v is number => typeof v === 'number')
      .sort((a, b) => a - b)[0];

    const avgMap: Record<string, number> = {};
    if (matchAnalysis) {
      for (const [k, st] of Object.entries(matchAnalysis.aggregatedByLetter)) {
        if (st.count > 0) avgMap[k] = Math.round(st.totalMs / st.count);
      }
    }

    return {
      variant: 'match',
      username: selfPlayer.username,
      snoovatarUrl: selfPlayer.snoovatarUrl,
      countryCode: selfPlayer.countryCode,
      challengeName:
        match.mode === 'ranked'
          ? 'Ranked 1v1'
          : match.mode === 'friend'
            ? 'Friend Duel'
            : 'Daily 1v1',
      timeMs: bestSelfMs ?? dailyMeta?.officialTimeMs ?? null,
      rankToday: dailyMeta?.rank,
      totalPlayers: dailyMeta?.totalPlayers,
      won,
      selfScore,
      oppScore,
      opponent: {
        username: oppPlayer.username,
        snoovatarUrl: oppPlayer.snoovatarUrl,
        countryCode: oppPlayer.countryCode,
        isBot: oppPlayer.isBot,
      },
      isRanked: match.mode === 'ranked',
      eloAfter: match.mode === 'ranked' ? eloChange?.after : undefined,
      eloDelta: match.mode === 'ranked' ? eloChange?.delta : undefined,
      rankedMatchesPlayed: match.mode === 'ranked' ? eloChange?.matchesAfter : undefined,
      streak: streakTotal,
      letterAvgMs: Object.keys(avgMap).length > 0 ? avgMap : undefined,
      slowestKey: matchHeatmap[0] ? { letter: matchHeatmap[0].letter, ms: matchHeatmap[0].gapMs } : undefined,
      postNumber,
      subredditName: result.subredditName,
      theme,
    };
  };

  const matchRichCardParams = buildMatchRichCardParams();
  const matchImageSpec = {
    resultKey: `match:${match.dayKey}:${match.matchId}:${selfScore}-${oppScore}`,
    badge: matchRichCardParams.challengeName,
    headline: won ? `VICTORY ${selfScore}–${oppScore}` : `FINAL ${selfScore}–${oppScore}`,
    subheadline: `vs u/${oppPlayer.username}${
      matchRichCardParams.timeMs ? ` · Best ${formatMs(matchRichCardParams.timeMs)}` : ''
    }`,
    stats: [
      { label: 'Score', value: `${selfScore}–${oppScore}` },
      ...(matchRichCardParams.timeMs
        ? [{ label: 'Best Split', value: formatMs(matchRichCardParams.timeMs) }]
        : []),
      ...(match.mode === 'ranked' && eloChange
        ? [{ label: 'Elo', value: `${eloChange.after} (${eloChange.delta >= 0 ? '+' : ''}${eloChange.delta})` }]
        : []),
      ...(dailyMeta?.rank ? [{ label: 'Rank', value: `#${dailyMeta.rank}` }] : []),
    ],
    shareText: `AtoZ Day ${postNumber} · ${matchRichCardParams.challengeName} ${selfScore}–${oppScore} vs u/${oppPlayer.username}${
      matchRichCardParams.timeMs ? ` (${formatMs(matchRichCardParams.timeMs)})` : ''
    }`,
    postUrl: todayPostUrl,
    subredditName: result.subredditName,
    richCardParams: matchRichCardParams,
  };

  const handleCopyMatchCard = async () => {
    await runShareCardAction(matchRichCardParams);
  };

  const handleSendResultEmote = async (emote: MatchEmote) => {
    if (emoteCoolingDown) return;
    soundEngine.unlockFromGesture();
    setEmoteCoolingDown(true);
    window.setTimeout(() => setEmoteCoolingDown(false), LIVE_MATCH_CONFIG.emoteCooldownMs);
    showEmoteBubble(selfPlayer.userId, emote);
    try {
      await apiClient.sendEmote(match.matchId, emote);
    } catch {
      // Ignore transient error
    }
  };

  const handleRematchClick = async () => {
    if (!canRematch || selfRematched) return;
    soundEngine.unlockFromGesture();
    setRematchRequested(true);
    try {
      const res = await apiClient.requestRematch(match.matchId);
      setLiveMatch(res.match);
      if (res.rematchMatch && !rematchEnteredRef.current) {
        rematchEnteredRef.current = true;
        onRematchReady?.(res.rematchMatch);
      }
    } catch (err) {
      setRematchRequested(false);
      showToast({
        appearance: 'neutral',
        text: err instanceof Error ? err.message : 'Rematch window expired.',
      });
    }
  };

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md items-center justify-center p-3 sm:p-5">
      {/* Full-screen Tier-Up celebration modal */}
      {promoModalOpen && eloChange?.promoted && afterInfo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md">
          <div className="card-glass relative w-full max-w-sm space-y-4 p-6 text-center shadow-2xl">
            <button
              type="button"
              onClick={() => setPromoModalOpen(false)}
              className="btn btn-ghost btn-sm absolute right-3 top-3 px-2"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
            <div className="inline-flex items-center gap-1.5 font-mono text-xs font-extrabold uppercase tracking-wider text-win">
              <Sparkles className="h-4 w-4" />
              Rank Promotion!
            </div>
            <div className="flex justify-center">
              <TierBadge tier={afterInfo.tier.name} labelOverride={afterInfo.label} size="lg" />
            </div>
            <h2 className="text-2xl font-extrabold text-ink">
              Welcome to {afterInfo.label}!
            </h2>
            <p className="text-xs font-semibold text-ink-2">
              {eloChange.after} Elo · Keep climbing toward the top!
            </p>
            <button
              type="button"
              onClick={() => setPromoModalOpen(false)}
              className="btn btn-primary w-full"
            >
              Awesome!
            </button>
          </div>
        </div>
      )}

      <div className="glass-bezel w-full">
        <div className="glass-chamber dot-matrix space-y-4 p-5 text-center sm:p-6">
          <div className="space-y-2">
            <h1
              className={`inline-flex items-center justify-center gap-2 font-mono text-2xl font-black uppercase tracking-tight sm:text-3xl ${
                won ? 'text-win' : 'text-danger'
              }`}
              data-testid="match-result-headline"
            >
              {won && <Crown className="h-6 w-6 shrink-0 text-amber-500" />}
              {won ? 'YOU WIN THE MATCH' : 'YOU LOST THE MATCH'}
            </h1>
            <div className="flex items-center justify-center gap-2 font-mono text-xs font-extrabold text-ink-2">
              <span>
                {selfScore}–{oppScore}
              </span>
              <span className="rounded-full bg-black/6 px-2 py-0.5 text-[10px] font-bold text-ink-2 dark:bg-white/10">
                {match.seriesFormat === 1 ? '1 round' : `Bo${match.seriesFormat}`}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3">
              <div className="relative">
                {activeEmotes[selfPlayer.userId] && (
                  <span className="absolute -top-5 left-1/2 -translate-x-1/2 rounded-full border border-white/15 bg-[var(--color-surface)] px-2 py-0.5 text-sm shadow">
                    {activeEmotes[selfPlayer.userId]?.emote}
                  </span>
                )}
                <AvatarBadge
                  username={selfPlayer.username}
                  snoovatarUrl={selfPlayer.snoovatarUrl}
                  size="sm"
                />
              </div>
              <span className="text-xs font-bold text-ink-2">vs</span>
              <div className="relative">
                {activeEmotes[oppPlayer.userId] && (
                  <span className="absolute -top-5 left-1/2 -translate-x-1/2 rounded-full border border-white/15 bg-[var(--color-surface)] px-2 py-0.5 text-sm shadow">
                    {activeEmotes[oppPlayer.userId]?.emote}
                  </span>
                )}
                <AvatarBadge
                  username={oppPlayer.username}
                  snoovatarUrl={oppPlayer.snoovatarUrl}
                  isBot={oppPlayer.isBot}
                  size="sm"
                />
              </div>
            </div>

            {oppPlayer.isBot && (
              <div className="inline-block rounded-full bg-amber-500/15 px-2.5 py-0.5 font-mono text-[11px] font-bold text-amber-700 dark:text-amber-300">
                {match.unrankedBotFallback ? 'Unranked: vs Bot' : 'vs Bot'}
              </div>
            )}

            {eloChange?.demoted && afterInfo && (
              <div className="rounded-xl border border-danger/35 bg-rose-500/12 px-3 py-1.5 text-xs font-extrabold text-danger">
                Demoted to {afterInfo.label}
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

          {/* Animated Elo Card */}
          {eloChange && afterInfo && (
            <div className="subtile space-y-2.5 rounded-2xl p-4 text-left">
              <div className="flex items-center justify-between gap-2">
                <TierBadge
                  tier={afterInfo.tier.name}
                  labelOverride={
                    isPlaced(eloChange.matchesAfter)
                      ? afterInfo.label
                      : formatPlacementLabel(eloChange.matchesAfter - 1)
                  }
                  size="sm"
                />
                <span
                  className={`font-mono text-2xl font-extrabold ${
                    eloChange.delta > 0
                      ? 'text-win'
                      : eloChange.delta < 0
                        ? 'text-danger animate-elo-shake'
                        : 'text-ink-2'
                  }`}
                >
                  {eloChange.delta >= 0 ? `+${eloChange.delta}` : eloChange.delta} Elo
                </span>
              </div>

              <div className="flex items-center justify-between font-mono text-xs font-bold text-ink-2">
                <span>
                  {isPlaced(eloChange.matchesAfter)
                    ? `${eloChange.after} Elo`
                    : `${eloChange.matchesAfter}/5 Placements`}
                </span>
                {eloChange.botCutoffZero && (
                  <span className="text-[10px] text-amber-500">0 Elo vs Bot (1500+)</span>
                )}
                {!eloChange.botCutoffZero && eloChange.botHalfK && (
                  <span className="text-[10px] text-ink-3">Half Elo vs Bot</span>
                )}
              </div>

              <div className="h-2 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                <div
                  className="h-full rounded-full transition-all duration-700 ease-out"
                  style={{
                    width: `${animatedBarPct}%`,
                    backgroundColor: afterInfo.tier.color,
                  }}
                />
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

          {/* Quick Emotes Strip */}
          <div className="flex items-center justify-center gap-2">
            {MATCH_EMOTES.map((emote) => (
              <button
                key={emote}
                type="button"
                disabled={emoteCoolingDown}
                onClick={() => void handleSendResultEmote(emote)}
                className="rounded-xl border border-black/8 bg-white/75 px-3 py-1 text-base transition hover:scale-110 active:scale-95 disabled:opacity-40 dark:border-white/10 dark:bg-white/5"
                title={`Send ${emote}`}
              >
                {emote}
              </button>
            ))}
          </div>

          {/* 3 Slowest Letters */}
          {matchHeatmap.length > 0 && (
            <div className="subtile rounded-2xl p-3 text-left">
              <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-3">
                Last Round Slowest Keys
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {matchHeatmap.map((item) => (
                  <span
                    key={`${item.letter}-${item.index}`}
                    className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-2 py-1 font-mono text-xs font-bold text-ink"
                  >
                    <strong>{item.letter}</strong> cost {(item.gapMs / 1000).toFixed(2)}s
                  </span>
                ))}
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
                    className="flex items-center justify-between font-mono text-xs"
                  >
                    <span className="font-bold text-ink-2">
                      R{r.roundNumber} {r.replayed ? '(Tie)' : ''}
                    </span>
                    <span className={`font-extrabold ${rWon ? 'text-win' : 'text-ink'}`}>
                      You:{' '}
                      {s?.validTimeMs
                        ? formatMs(s.validTimeMs)
                        : `${s?.cursor ?? 0}/${r.letterCount}`}
                    </span>
                    <span className="text-ink-2">
                      {o?.validTimeMs
                        ? formatMs(o.validTimeMs)
                        : `${o?.cursor ?? 0}/${r.letterCount}`}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex flex-col gap-2">
            {canRematch && onRematchReady && (
              <button
                type="button"
                disabled={selfRematched}
                onClick={() => void handleRematchClick()}
                className="btn btn-primary w-full"
              >
                <Swords className="h-4 w-4" />
                {selfRematched
                  ? oppRematched
                    ? 'Starting Rematch...'
                    : `Rematch Requested (${rematchLeftSec}s)`
                  : oppRematched
                    ? `Accept Rematch (${rematchLeftSec}s)`
                    : `Rematch (${rematchLeftSec}s)`}
              </button>
            )}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onNextOpponent ?? onPlayAgain}
                className="btn btn-primary"
                data-testid="result-play-again-btn"
              >
                {onNextOpponent ? (
                  <>
                    {isWinStreakMode ? 'Next Opponent' : 'Play again'}
                    <ArrowRight className="h-4 w-4" />
                  </>
                ) : (
                  <>
                    <RotateCcw className="h-4 w-4" />
                    Play again
                  </>
                )}
              </button>
              <button type="button" onClick={onOpenBoards} className="btn btn-secondary">
                <Trophy className="h-4 w-4" />
                Boards
              </button>
            </div>
            <button
              type="button"
              onClick={onBackHome}
              className="btn btn-primary w-full"
              data-testid="result-back-btn"
            >
              <ArrowLeft className="h-4 w-4" />
              Back
            </button>
          </div>

          <div className="flex flex-col gap-2">
            {canShareMatchDaily && (
              <button
                type="button"
                disabled={sharing || postedTodayState}
                onClick={handleShareDuel}
                className="btn btn-secondary w-full"
              >
                {postedTodayState ? (
                  <>
                    <Check className="h-4 w-4 text-win" />
                    Posted ✓
                  </>
                ) : (
                  <>
                    <MessageSquare className="h-4 w-4" />
                    {sharing ? 'Posting...' : 'Post my result'}
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              disabled={copyingCard}
              onClick={() => void handleCopyMatchCard()}
              className="btn btn-secondary w-full"
            >
              <ImageIcon className="h-4 w-4" />
              {copyingCard ? 'Preparing card...' : 'Preview Result Card (1080×1350)'}
            </button>
            <ResultImageActions spec={matchImageSpec} />
          </div>

          {cardCopyMsg && (
            <div className="rounded-xl bg-accent/12 px-3 py-2 text-xs font-semibold text-accent">
              {cardCopyMsg}
            </div>
          )}

          {sharedComment && (
            <div className="rounded-xl bg-win/12 px-3 py-2 text-xs font-semibold text-win">
              Posted: {sharedComment}
            </div>
          )}
          {clipboardFallbackText && (
            <div
              className="subtile space-y-1.5 rounded-xl p-2.5 text-left text-xs"
              data-testid="clipboard-fallback-box"
            >
              <div className="font-bold text-accent">
                Copied, paste it as a reply under the pinned results comment
              </div>
              <pre className="whitespace-pre-wrap break-words font-mono text-[11px] text-ink">
                {clipboardFallbackText}
              </pre>
            </div>
          )}
          {shareError && <div className="text-xs font-semibold text-danger">{shareError}</div>}

          {isDailyMatch && (
            <div data-testid="result-tomorrow-challenge-box">
              <TomorrowChallengePromptCard onOpen={() => setSuggestOpen(true)} />
            </div>
          )}

          <SuggestChallengeModal open={suggestOpen} onClose={() => setSuggestOpen(false)} />
        </div>
      </div>

      {postPreviewModal}

      <ShareCardModal
        open={shareModalOpen}
        previewUrl={sharePreviewUrl}
        statusMessage={cardCopyMsg}
        copying={copyingCard}
        imageSpec={matchImageSpec}
        onCopyAgain={() => void handleCopyMatchCard()}
        onClose={() => setShareModalOpen(false)}
      />
    </div>
  );
}
