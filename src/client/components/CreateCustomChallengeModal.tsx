import { useState } from 'react';
import { Check, Clock, ShieldCheck, Swords, Users, X } from 'lucide-react';
import {
  CUSTOM_CHALLENGE_DAILY_LIMIT,
  CUSTOM_CHALLENGE_DURATION_OPTIONS,
  CUSTOM_CHALLENGE_LIMIT_OPTIONS,
  CUSTOM_CHALLENGE_RULES,
} from '../../shared/customChallenge';
import type {
  CustomChallengeDurationHours,
  CustomChallengeLimit,
  CustomChallengeRuleId,
} from '../../shared/types';
import { formatLimitSeconds } from '../engine/typingEngine';

type CreateCustomChallengeModalProps = {
  open: boolean;
  remainingQuota: number;
  creating: boolean;
  error: string | null;
  onCreateAndPlay: (params: {
    ruleId: CustomChallengeRuleId;
    playerLimit: CustomChallengeLimit;
    durationHours: CustomChallengeDurationHours;
    approveJoiners: boolean;
  }) => void;
  onClose: () => void;
};

export function CreateCustomChallengeModal({
  open,
  remainingQuota,
  creating,
  error,
  onCreateAndPlay,
  onClose,
}: CreateCustomChallengeModalProps) {
  const [ruleId, setRuleId] = useState<CustomChallengeRuleId>('classic');
  const [playerLimit, setPlayerLimit] = useState<CustomChallengeLimit>(10);
  const [durationHours, setDurationHours] = useState<CustomChallengeDurationHours>(24);
  const [approveJoiners, setApproveJoiners] = useState(false);

  if (!open) return null;

  const selectedRule =
    CUSTOM_CHALLENGE_RULES.find((r) => r.id === ruleId) ?? CUSTOM_CHALLENGE_RULES[0]!;
  const quotaExhausted = remainingQuota <= 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Challenge Anyone"
    >
      <div className="glass-bezel max-h-[92dvh] w-full max-w-lg overflow-y-auto">
        <div className="glass-chamber space-y-4 p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Swords className="h-4 w-4 text-accent" />
              <h2 className="text-lg font-extrabold text-ink">Challenge Anyone</h2>
            </div>
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-black/6 px-2.5 py-0.5 font-mono text-[11px] font-bold text-ink-2 dark:bg-white/10">
                {remainingQuota}/{CUSTOM_CHALLENGE_DAILY_LIMIT} left today
              </span>
              <button
                type="button"
                onClick={onClose}
                className="btn btn-ghost btn-sm px-2"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Rule Selector */}
          <div className="space-y-1.5">
            <div className="text-xs font-bold uppercase tracking-wider text-ink-3">Rule</div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {CUSTOM_CHALLENGE_RULES.map((rule) => (
                <button
                  key={rule.id}
                  type="button"
                  onClick={() => setRuleId(rule.id)}
                  className={`cursor-pointer rounded-xl px-2.5 py-2 text-left text-xs font-bold transition ${
                    ruleId === rule.id
                      ? 'bg-accent text-[var(--color-accent-ink)]'
                      : 'subtile text-ink-2 hover:text-ink'
                  }`}
                >
                  <div className="font-extrabold">{rule.label}</div>
                  <div
                    className={`truncate text-[10px] ${
                      ruleId === rule.id ? 'opacity-90' : 'text-ink-3'
                    }`}
                  >
                    {formatLimitSeconds(rule.limitMs)}
                  </div>
                </button>
              ))}
            </div>
            <p className="text-[11px] text-ink-2">{selectedRule.description}</p>
          </div>

          {/* Player Limit */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-3">
              <Users className="h-3.5 w-3.5" />
              Player Limit
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {CUSTOM_CHALLENGE_LIMIT_OPTIONS.map((opt) => (
                <button
                  key={String(opt)}
                  type="button"
                  onClick={() => setPlayerLimit(opt)}
                  className={`cursor-pointer rounded-xl py-2 font-mono text-xs font-bold transition ${
                    playerLimit === opt
                      ? 'bg-accent text-[var(--color-accent-ink)]'
                      : 'subtile text-ink-2 hover:text-ink'
                  }`}
                >
                  {opt === null ? 'No limit' : opt}
                </button>
              ))}
            </div>
          </div>

          {/* Time Open */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-3">
              <Clock className="h-3.5 w-3.5" />
              Time Open
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {CUSTOM_CHALLENGE_DURATION_OPTIONS.map((hrs) => (
                <button
                  key={hrs}
                  type="button"
                  onClick={() => setDurationHours(hrs)}
                  className={`cursor-pointer rounded-xl py-2 font-mono text-xs font-bold transition ${
                    durationHours === hrs
                      ? 'bg-accent text-[var(--color-accent-ink)]'
                      : 'subtile text-ink-2 hover:text-ink'
                  }`}
                >
                  {hrs}h
                </button>
              ))}
            </div>
          </div>

          {/* Approve Joiners Toggle */}
          <button
            type="button"
            role="switch"
            aria-checked={approveJoiners}
            onClick={() => setApproveJoiners((v) => !v)}
            className="subtile flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left"
          >
            <div className="space-y-0.5">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-ink">
                <ShieldCheck className="h-3.5 w-3.5 text-accent" />
                Approve joiners
              </div>
              <div className="text-[11px] text-ink-2">
                {approveJoiners
                  ? 'Players request to join until you accept them.'
                  : 'Off by default — anyone joins automatically until full.'}
              </div>
            </div>
            <span
              className={`flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition ${
                approveJoiners ? 'bg-accent justify-end' : 'bg-black/20 justify-start dark:bg-white/20'
              }`}
            >
              <span className="h-5 w-5 rounded-full bg-white shadow-xs" />
            </span>
          </button>

          {error && <div className="text-xs font-semibold text-danger">{error}</div>}

          <button
            type="button"
            disabled={creating || quotaExhausted}
            onClick={() =>
              onCreateAndPlay({
                ruleId,
                playerLimit,
                durationHours,
                approveJoiners,
              })
            }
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
        </div>
      </div>
    </div>
  );
}
