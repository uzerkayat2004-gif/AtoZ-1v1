import { useState, type MouseEvent } from 'react';
import { Lightbulb, Send, X } from 'lucide-react';
import { canRunAsUser, showToast } from '@devvit/web/client';
import {
  formatChallengeSuggestionComment,
  type SuggestedChallengeRule,
} from '../../shared/communityChallenge';
import { apiClient } from '../engine/apiClient';
import { copyTextToClipboard } from '../engine/shareCard';

type SuggestChallengeModalProps = {
  open: boolean;
  onClose: () => void;
};

export function SuggestChallengeModal({ open, onClose }: SuggestChallengeModalProps) {
  const [kind, setKind] = useState<'solo' | 'duel'>('solo');
  const [rule, setRule] = useState<SuggestedChallengeRule>('reverse');
  const [limitSec, setLimitSec] = useState(20);
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clipboardNotice, setClipboardNotice] = useState<string | null>(null);

  if (!open) return null;

  const previewCommand = formatChallengeSuggestionComment({
    kind,
    rule,
    limitSec,
    name: name.trim() || undefined,
  });

  const handleSubmit = async (e: MouseEvent<HTMLButtonElement>) => {
    setSubmitting(true);
    setError(null);
    setClipboardNotice(null);
    try {
      let allowRunAsUser = false;
      try {
        allowRunAsUser = await canRunAsUser(e.nativeEvent);
      } catch {
        allowRunAsUser = false;
      }

      const res = await apiClient.suggestChallenge({
        kind,
        rule,
        limitSec,
        name: name.trim() || undefined,
        allowRunAsUser,
      });

      if (res.ok && (res.postedAs === 'USER' || res.postedAs === 'APP')) {
        showToast({
          appearance: 'success',
          text:
            res.postedAs === 'APP'
              ? "Posted your !challenge suggestion under today's pinned comment (credited to you)!"
              : "Posted your !challenge reply under today's pinned comment!",
        });
        onClose();
        return;
      }

      if (res.postedAs === 'CLIPBOARD' && res.commentText) {
        await copyTextToClipboard(res.commentText);
        const msg = "Comment couldn't post, copied to clipboard, paste it in the comments";
        setClipboardNotice(msg);
        showToast({ appearance: 'neutral', text: msg });
        return;
      }

      setError(res.error ?? 'Unable to post challenge idea.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit right now.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Suggest tomorrow's challenge"
    >
      <div className="glass-bezel w-full max-w-md">
        <div className="glass-chamber dot-matrix space-y-4 p-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="inline-flex items-center gap-1.5 font-mono text-[11px] font-extrabold uppercase tracking-wider text-accent">
                <Lightbulb className="h-3.5 w-3.5 text-amber-500" />
                Tomorrow&apos;s AtoZ
              </div>
              <h2 className="mt-0.5 text-lg font-extrabold text-ink">Suggest a challenge</h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="btn btn-ghost btn-sm px-2"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-3 text-left text-xs">
            <label className="block space-y-1">
              <span className="font-bold text-ink-2">Mode</span>
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value === 'duel' ? 'duel' : 'solo')}
                className="subtile h-9 w-full rounded-xl px-3 font-bold text-ink outline-none focus:border-accent"
              >
                <option value="solo">Daily Solo</option>
                <option value="duel">Daily 1v1</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="font-bold text-ink-2">Rule</span>
              <select
                value={rule}
                onChange={(e) => setRule(e.target.value as SuggestedChallengeRule)}
                className="subtile h-9 w-full rounded-xl px-3 font-bold text-ink outline-none focus:border-accent"
              >
                <option value="classic">Classic A → Z (26 letters)</option>
                <option value="reverse">Reverse Z → A (26 letters)</option>
                <option value="shuffled">Random Shuffle (26 letters)</option>
                <option value="double">Double A → Z (52 letters)</option>
                <option value="triple">Triple Run (78 letters)</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="font-bold text-ink-2">Time Limit</span>
              <select
                value={limitSec}
                onChange={(e) => setLimitSec(Number(e.target.value))}
                className="subtile h-9 w-full rounded-xl px-3 font-bold text-ink outline-none focus:border-accent"
              >
                {[10, 15, 20, 25, 30, 45, 60].map((s) => (
                  <option key={s} value={s}>
                    {s}s limit
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="font-bold text-ink-2">Challenge Name (optional)</span>
              <input
                type="text"
                maxLength={32}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Midnight Reverse Sprint"
                className="subtile h-9 w-full rounded-xl px-3 font-semibold text-ink outline-none focus:border-accent"
              />
            </label>
          </div>

          <div className="subtile space-y-1 rounded-xl p-2.5 text-left">
            <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-3">
              Exact comment preview (reply to today&apos;s pinned comment as you)
            </div>
            <pre
              className="whitespace-pre-wrap break-all font-mono text-[11px] font-semibold text-ink"
              data-testid="suggest-preview-text"
            >
              {previewCommand}
            </pre>
          </div>

          {clipboardNotice && (
            <div
              className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-left text-xs font-semibold text-amber-800 dark:text-amber-200"
              role="status"
              data-testid="suggest-clipboard-notice"
            >
              {clipboardNotice}
            </div>
          )}

          {error && <div className="text-xs font-semibold text-danger">{error}</div>}

          <div className="flex gap-2">
            {clipboardNotice ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    void copyTextToClipboard(previewCommand).then(() => {
                      showToast({
                        appearance: 'neutral',
                        text: "Comment couldn't post, copied to clipboard, paste it in the comments",
                      });
                    });
                  }}
                  className="btn btn-secondary flex-1"
                >
                  Copy again
                </button>
                <button type="button" onClick={onClose} className="btn btn-primary flex-1">
                  Done
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={submitting}
                onClick={(e) => void handleSubmit(e)}
                className="btn btn-primary w-full"
              >
                <Send className="h-4 w-4" />
                {submitting ? 'Posting !challenge...' : 'Post !challenge Comment'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
