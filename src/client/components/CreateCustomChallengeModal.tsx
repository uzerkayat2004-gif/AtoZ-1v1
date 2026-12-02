import { useEffect, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { canRunAsUser } from '@devvit/web/client';
import {
  Check,
  Clock,
  Ghost,
  Radio,
  ShieldCheck,
  Sparkles,
  Swords,
  Users,
  X,
} from 'lucide-react';
import {
  CUSTOM_CHALLENGE_LIMIT_SUGGESTIONS,
  CUSTOM_CHALLENGE_RULES,
  validateCustomPlayerLimit,
  validateCustomTimeOpen,
} from '../../shared/customChallenge';
import {
  FRIEND_INTRO_TAUNTS,
  FRIEND_WIN_TAUNTS,
  sanitizeFriendTauntConfig,
} from '../../shared/taunts';
import type {
  CustomChallengeDurationUnit,
  CustomChallengeMode,
  CustomChallengeRuleId,
  FriendTauntConfig,
  UserRulePbGhost,
} from '../../shared/types';
import { apiClient } from '../engine/apiClient';
import { formatLimitSeconds, formatMs } from '../engine/typingEngine';
import { FriendTauntPicker } from './FriendTauntPicker';

export type CreateCustomChallengeSubmitParams = {
  mode: CustomChallengeMode;
  ruleId: CustomChallengeRuleId;
  playerLimit: number | null;
  playerNoLimit: boolean;
  durationValue: number | null;
  durationUnit: CustomChallengeDurationUnit;
  durationNoLimit: boolean;
  approveJoiners: boolean;
  usePbGhost: boolean;
  skipGhost: boolean;
  allowRunAsUser?: boolean | undefined;
  taunts?: FriendTauntConfig | undefined;
};

export type CreateChallengeFormProps = {
  remainingQuota: number;
  creating: boolean;
  error: string | null;
  onCreateAndPlay: (params: CreateCustomChallengeSubmitParams) => void;
};

type CreateCustomChallengeModalProps = CreateChallengeFormProps & {
  open: boolean;
  onClose: () => void;
};

/**
 * Inline challenge creation form rendered directly inside the Challenges hub (v0.0.20).
 * Scrolls naturally with the hub page on desktop and phone with zero modal clipping.
 */
export function CreateChallengeForm({
  remainingQuota,
  creating,
  error,
  onCreateAndPlay,
}: CreateChallengeFormProps) {
  const [mode, setMode] = useState<CustomChallengeMode>('ghost');
  const [ruleId, setRuleId] = useState<CustomChallengeRuleId>('classic');
  const [playerLimitInput, setPlayerLimitInput] = useState('10');
  const [playerNoLimit, setPlayerNoLimit] = useState(false);
  const [durationInput, setDurationInput] = useState('24');
  const [durationUnit, setDurationUnit] = useState<CustomChallengeDurationUnit>('hours');
  const [durationNoLimit, setDurationNoLimit] = useState(false);
  const [approveJoiners, setApproveJoiners] = useState(false);

  const [introId, setIntroId] = useState(FRIEND_INTRO_TAUNTS[0]?.id ?? '');
  const [winId, setWinId] = useState(FRIEND_WIN_TAUNTS[0]?.id ?? '');
  const [customNote, setCustomNote] = useState('');

  const [pbGhosts, setPbGhosts] = useState<Record<string, UserRulePbGhost>>({});
  const [pbLoading, setPbLoading] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      setPbLoading(true);
      try {
        const res = await apiClient.getPbGhosts(CUSTOM_CHALLENGE_RULES.map((r) => r.canonicalRuleId));
        if (active) setPbGhosts(res.ghosts ?? {});
      } catch {
        // Safe offline/unauthenticated fallback
      } finally {
        if (active) setPbLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const selectedRule =
    CUSTOM_CHALLENGE_RULES.find((r) => r.id === ruleId) ?? CUSTOM_CHALLENGE_RULES[0]!;
  const matchingPb = pbGhosts[selectedRule.canonicalRuleId] ?? null;
  const quotaExhausted = remainingQuota <= 0;

  const limitCheck = validateCustomPlayerLimit(playerLimitInput, playerNoLimit);
  const timeCheck = validateCustomTimeOpen(durationInput, durationUnit, durationNoLimit);
  const tauntCheck = sanitizeFriendTauntConfig({
    introId: introId || null,
    winId: winId || null,
    customNote: customNote || null,
  });

  const hasValidationError = !limitCheck.ok || !timeCheck.ok || !tauntCheck.ok;

  const submitWithStrategy = async (
    usePbGhost: boolean,
    skipGhost: boolean,
    e?: ReactMouseEvent<HTMLButtonElement>
  ) => {
    if (hasValidationError || quotaExhausted || creating) return;
    let allowRunAsUser = false;
    if (e && (usePbGhost || skipGhost)) {
      try {
        allowRunAsUser = await canRunAsUser(e.nativeEvent);
      } catch {
        allowRunAsUser = false;
      }
    }
    onCreateAndPlay({
      mode,
      ruleId,
      playerLimit: limitCheck.ok ? limitCheck.value : null,
      playerNoLimit,
      durationValue: durationNoLimit ? null : Number(durationInput),
      durationUnit,
      durationNoLimit,
      approveJoiners,
      usePbGhost,
      skipGhost,
      allowRunAsUser,
      taunts: tauntCheck.ok ? tauntCheck.value : undefined,
    });
  };

  return (
    <div className="card space-y-4 rounded-2xl p-4 sm:p-5" data-testid="hub-create-challenge-form">

          {/* 1. MODE ROW AT TOP: Ghost or Live */}
          <div className="space-y-1.5" data-testid="custom-mode-selector">
            <div className="text-[11px] font-bold uppercase tracking-wider text-ink-3">Mode</div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMode('ghost')}
                data-testid="mode-option-ghost"
                className={`flex cursor-pointer flex-col items-start rounded-xl px-3 py-2 text-left transition ${
                  mode === 'ghost'
                    ? 'bg-accent text-[var(--color-accent-ink)]'
                    : 'subtile text-ink hover:border-accent/50'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 text-xs font-extrabold">
                  <Ghost className="h-3.5 w-3.5 shrink-0" />
                  Ghost
                </span>
                <span
                  className={`mt-0.5 text-[10px] leading-snug ${
                    mode === 'ghost' ? 'opacity-90' : 'text-ink-2'
                  }`}
                >
                  People race your recorded ghost any time while the challenge is open.
                </span>
              </button>

              <button
                type="button"
                onClick={() => setMode('live')}
                data-testid="mode-option-live"
                className={`flex cursor-pointer flex-col items-start rounded-xl px-3 py-2 text-left transition ${
                  mode === 'live'
                    ? 'bg-accent text-[var(--color-accent-ink)]'
                    : 'subtile text-ink hover:border-accent/50'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 text-xs font-extrabold">
                  <Radio className="h-3.5 w-3.5 shrink-0" />
                  Live
                </span>
                <span
                  className={`mt-0.5 text-[10px] leading-snug ${
                    mode === 'live' ? 'opacity-90' : 'text-ink-2'
                  }`}
                >
                  Real-time race. Joiners wait in a lobby and race together when you press Start (or full).
                </span>
              </button>
            </div>
          </div>

          {/* 2. RULE SELECTOR */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-ink-3">Rule</div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {CUSTOM_CHALLENGE_RULES.map((rule) => {
                const pb = pbGhosts[rule.canonicalRuleId];
                return (
                  <button
                    key={rule.id}
                    type="button"
                    onClick={() => setRuleId(rule.id)}
                    className={`cursor-pointer rounded-xl px-2.5 py-1.5 text-left text-xs font-bold transition ${
                      ruleId === rule.id
                        ? 'bg-accent text-[var(--color-accent-ink)]'
                        : 'subtile text-ink-2 hover:text-ink'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate font-extrabold">{rule.label}</span>
                      {pb && (
                        <span
                          className={`shrink-0 font-mono text-[9px] font-extrabold ${
                            ruleId === rule.id ? 'opacity-90' : 'text-win'
                          }`}
                        >
                          {formatMs(pb.timeMs)}
                        </span>
                      )}
                    </div>
                    <div
                      className={`truncate text-[10px] ${
                        ruleId === rule.id ? 'opacity-85' : 'text-ink-3'
                      }`}
                    >
                      {formatLimitSeconds(rule.limitMs)} limit
                    </div>
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] font-medium text-ink-2">{selectedRule.description}</p>
          </div>

          {/* 3. PLAYER LIMIT: Typeable (1..999) + No Limit + Quick Suggestions */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-ink-3">
              <Users className="h-3.5 w-3.5" />
              Player Limit (1–999)
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={999}
                step={1}
                inputMode="numeric"
                disabled={playerNoLimit}
                value={playerNoLimit ? '' : playerLimitInput}
                onChange={(e) => {
                  setPlayerNoLimit(false);
                  setPlayerLimitInput(e.target.value);
                }}
                placeholder="e.g. 10"
                className="subtile h-9 min-w-0 flex-1 rounded-xl px-3 font-mono text-xs font-extrabold text-ink outline-none focus:border-accent disabled:opacity-45"
                data-testid="player-limit-input"
              />
              <button
                type="button"
                onClick={() => setPlayerNoLimit((v) => !v)}
                data-testid="player-limit-nolimit-chip"
                className={`h-9 shrink-0 cursor-pointer rounded-xl px-3 font-mono text-xs font-bold transition ${
                  playerNoLimit
                    ? 'bg-accent text-[var(--color-accent-ink)]'
                    : 'subtile text-ink-2 hover:text-ink'
                }`}
              >
                No limit
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-bold text-ink-3">Quick-fill:</span>
              {CUSTOM_CHALLENGE_LIMIT_SUGGESTIONS.map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => {
                    setPlayerNoLimit(false);
                    setPlayerLimitInput(String(n));
                  }}
                  className="subtile cursor-pointer rounded-lg px-2 py-0.5 font-mono text-[10px] font-bold text-ink-2 hover:border-accent hover:text-ink"
                >
                  {n}
                </button>
              ))}
            </div>
            {!limitCheck.ok && (
              <p className="text-[11px] font-semibold text-danger" data-testid="player-limit-error">
                {limitCheck.error}
              </p>
            )}
          </div>

          {/* 4. TIME OPEN: Typeable + Unit (minutes/hours/days) + No Limit + Quick Suggestions */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-ink-3">
              <Clock className="h-3.5 w-3.5" />
              Time Open (5 min – 30 days)
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={1}
                step={1}
                inputMode="numeric"
                disabled={durationNoLimit}
                value={durationNoLimit ? '' : durationInput}
                onChange={(e) => {
                  setDurationNoLimit(false);
                  setDurationInput(e.target.value);
                }}
                placeholder="24"
                className="subtile h-9 w-20 shrink-0 rounded-xl px-2.5 font-mono text-xs font-extrabold text-ink outline-none focus:border-accent disabled:opacity-45"
                data-testid="time-open-input"
              />
              <select
                disabled={durationNoLimit}
                value={durationUnit}
                onChange={(e) => {
                  setDurationNoLimit(false);
                  setDurationUnit(e.target.value as CustomChallengeDurationUnit);
                }}
                className="subtile h-9 min-w-0 flex-1 rounded-xl px-2 font-mono text-xs font-bold text-ink outline-none focus:border-accent disabled:opacity-45"
                data-testid="time-open-unit"
              >
                <option value="minutes">minutes</option>
                <option value="hours">hours</option>
                <option value="days">days</option>
              </select>
              <button
                type="button"
                onClick={() => setDurationNoLimit((v) => !v)}
                data-testid="time-open-nolimit-chip"
                className={`h-9 shrink-0 cursor-pointer rounded-xl px-3 font-mono text-xs font-bold transition ${
                  durationNoLimit
                    ? 'bg-accent text-[var(--color-accent-ink)]'
                    : 'subtile text-ink-2 hover:text-ink'
                }`}
              >
                No limit
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-bold text-ink-3">Quick-fill:</span>
              {[
                { label: '1h', val: '1', unit: 'hours' as const },
                { label: '6h', val: '6', unit: 'hours' as const },
                { label: '24h', val: '24', unit: 'hours' as const },
              ].map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => {
                    setDurationNoLimit(false);
                    setDurationInput(s.val);
                    setDurationUnit(s.unit);
                  }}
                  className="subtile cursor-pointer rounded-lg px-2 py-0.5 font-mono text-[10px] font-bold text-ink-2 hover:border-accent hover:text-ink"
                >
                  {s.label}
                </button>
              ))}
            </div>
            {!timeCheck.ok && (
              <p className="text-[11px] font-semibold text-danger" data-testid="time-open-error">
                {timeCheck.error}
              </p>
            )}
          </div>

          {/* 5. TRASH TALK (Voiced intro + win taunts + optional text note) */}
          <FriendTauntPicker
            introId={introId}
            onChangeIntroId={setIntroId}
            winId={winId}
            onChangeWinId={setWinId}
            customNote={customNote}
            onChangeCustomNote={setCustomNote}
            noteError={tauntCheck.ok ? null : tauntCheck.error}
          />

          {/* Approve Joiners Switch */}
          <button
            type="button"
            role="switch"
            aria-checked={approveJoiners}
            onClick={() => setApproveJoiners((v) => !v)}
            className="subtile flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-left"
          >
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-ink">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-accent" />
                Approve joiners
              </div>
              <div className="text-[10px] text-ink-2">
                {approveJoiners
                  ? 'Players request to join until you accept them.'
                  : 'Off by default — anyone joins automatically until full.'}
              </div>
            </div>
            <span
              className={`flex h-5 w-10 shrink-0 items-center rounded-full p-0.5 transition ${
                approveJoiners ? 'bg-accent justify-end' : 'bg-black/20 justify-start dark:bg-white/20'
              }`}
            >
              <span className="h-4 w-4 rounded-full bg-white shadow-xs" />
            </span>
          </button>

          {error && <div className="text-xs font-semibold text-danger">{error}</div>}

          {/* Smart PB Ghost Submit Buttons */}
          {matchingPb ? (
            <div className="space-y-1.5">
              <button
                type="button"
                disabled={creating || quotaExhausted || hasValidationError || pbLoading}
                onClick={(e) => void submitWithStrategy(true, false, e)}
                className="btn btn-primary btn-lg w-full"
                data-testid="create-custom-challenge-submit"
              >
                <Sparkles className="h-4 w-4 shrink-0" />
                <span className="truncate">
                  {quotaExhausted
                    ? 'Daily limit reached (3/3 today)'
                    : creating
                      ? 'Posting challenge...'
                      : `Post Challenge (use my best: ${formatMs(matchingPb.timeMs)})`}
                </span>
              </button>

              <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={creating || quotaExhausted || hasValidationError}
                  onClick={(e) => void submitWithStrategy(false, false, e)}
                  className="btn btn-ghost btn-sm text-[11px] font-bold text-ink-2 hover:text-ink"
                  data-testid="create-custom-record-new-ghost"
                >
                  Record a new ghost
                </button>
                {mode === 'live' && (
                  <button
                    type="button"
                    disabled={creating || quotaExhausted || hasValidationError}
                    onClick={(e) => void submitWithStrategy(false, true, e)}
                    className="btn btn-ghost btn-sm text-[11px] font-bold text-ink-2 hover:text-ink"
                    data-testid="create-custom-skip-ghost"
                  >
                    Skip ghost
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-1.5">
              <button
                type="button"
                disabled={creating || quotaExhausted || hasValidationError}
                onClick={(e) => void submitWithStrategy(false, false, e)}
                className="btn btn-primary btn-lg w-full"
                data-testid="create-custom-challenge-submit"
              >
                <Check className="h-4 w-4" />
                {quotaExhausted
                  ? 'Daily limit reached (3/3 today)'
                  : creating
                    ? 'Preparing your run...'
                    : 'Set Your Time (Play First)'}
              </button>

              {mode === 'live' && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    disabled={creating || quotaExhausted || hasValidationError}
                    onClick={(e) => void submitWithStrategy(false, true, e)}
                    className="btn btn-ghost btn-sm text-[11px] font-bold text-ink-2 hover:text-ink"
                    data-testid="create-custom-skip-ghost"
                  >
                    Skip ghost (open Live lobby right away)
                  </button>
                </div>
              )}
            </div>
          )}
    </div>
  );
}

export function CreateCustomChallengeModal({
  open,
  onClose,
  ...formProps
}: CreateCustomChallengeModalProps) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-2 sm:p-3 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Create Challenge"
    >
      <div className="glass-bezel max-h-[94dvh] w-full max-w-lg overflow-y-auto overflow-x-hidden">
        <div className="glass-chamber space-y-3 p-3.5 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Swords className="h-4 w-4 shrink-0 text-accent" />
              <h2 className="truncate text-base font-extrabold text-ink sm:text-lg">
                New Challenge
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="btn btn-ghost btn-sm shrink-0 px-1.5"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <CreateChallengeForm {...formProps} />
        </div>
      </div>
    </div>
  );
}
