import { useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { SEQUENCE_LABELS } from '@/shared/sequences';
import type { SequenceMode, SeriesFormat } from '@/shared/types';

interface CustomDuelModalProps {
  open: boolean;
  initialRoomCode?: string;
  onClose: () => void;
  onLaunchDuel: (config: { seriesFormat: SeriesFormat; sequenceMode: SequenceMode; roomCode: string }) => void;
}

function makeRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

function Option({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`h-11 cursor-pointer rounded-xl border text-sm font-semibold transition ${
        active
          ? 'border-accent bg-indigo-50 text-accent shadow-2xs dark:bg-indigo-500/25 dark:text-indigo-200'
          : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:border-white/12 dark:bg-[#0D0F1A] dark:text-slate-300 dark:hover:border-white/25 dark:hover:text-white'
      }`}
    >
      {children}
    </button>
  );
}

export function CustomDuelModal({ open, initialRoomCode, onClose, onLaunchDuel }: CustomDuelModalProps) {
  const [seriesFormat, setSeriesFormat] = useState<SeriesFormat>(3);
  const [sequenceMode, setSequenceMode] = useState<SequenceMode>('classic');
  const [roomCode] = useState(() => initialRoomCode || makeRoomCode());
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const shareUrl = `${window.location.origin}/duel/${roomCode}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onMouseDown={onClose}
    >
      <div className="card w-full max-w-md rounded-3xl p-6" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-bold text-ink">Duel a friend</h2>
            <p className="mt-1 text-sm text-ink-2">Send them the link and pick your rules.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="cursor-pointer rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-white/10 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-6 space-y-5">
          <div className="space-y-2">
            <span className="text-sm font-semibold text-ink-2">Invite link</span>
            <div className="flex gap-2">
              <div className="flex h-11 min-w-0 flex-1 items-center truncate rounded-xl border border-slate-200 bg-slate-50 px-3.5 font-mono text-sm text-slate-600 dark:border-white/12 dark:bg-[#0D0F1A] dark:text-slate-300">
                {shareUrl.replace(/^https?:\/\//, '')}
              </div>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(shareUrl);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1600);
                  } catch {
                    /* ignore */
                  }
                }}
                className="btn btn-secondary w-26"
              >
                {copied ? <Check className="h-4 w-4 text-win" /> : <Copy className="h-4 w-4" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <span className="text-sm font-semibold text-ink-2">Match length</span>
            <div className="grid grid-cols-2 gap-2">
              {([3, 5] as SeriesFormat[]).map((f) => (
                <Option key={f} active={seriesFormat === f} onClick={() => setSeriesFormat(f)}>
                  Best of {f}
                </Option>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <span className="text-sm font-semibold text-ink-2">Letter order</span>
            <div className="grid grid-cols-3 gap-2">
              {(['classic', 'reverse', 'shuffled'] as SequenceMode[]).map((m) => (
                <Option key={m} active={sequenceMode === m} onClick={() => setSequenceMode(m)}>
                  {SEQUENCE_LABELS[m]}
                </Option>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-7 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn btn-ghost">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onLaunchDuel({ seriesFormat, sequenceMode, roomCode })}
            className="btn btn-primary"
          >
            Start duel
          </button>
        </div>
      </div>
    </div>
  );
}
