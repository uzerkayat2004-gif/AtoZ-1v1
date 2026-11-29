import { Moon, Sun, Volume2, X } from 'lucide-react';
import type {
  AudioProfile,
  GameSettings,
  KeyLayoutMode,
  ThemeMode,
} from '../../shared/types';
import { soundEngine } from '../engine/soundEngine';

type SettingsModalProps = {
  open: boolean;
  onClose: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  audioProfile: AudioProfile;
  onChangeAudio: (audio: AudioProfile) => void;
  keyLayout: KeyLayoutMode;
  onChangeLayout: (layout: KeyLayoutMode) => void;
  settings: GameSettings;
  onUpdateSetting: <K extends keyof GameSettings>(key: K, value: GameSettings[K]) => void;
};

const AUDIO_OPTIONS: Array<{ value: AudioProfile; label: string }> = [
  { value: 'thock', label: 'Thock' },
  { value: 'clicky', label: 'Clicky' },
  { value: 'synth', label: 'Synth' },
  { value: 'mute', label: 'Mute' },
];

const LAYOUT_OPTIONS: Array<{ value: KeyLayoutMode; label: string }> = [
  { value: 'qwerty-3d', label: '3D Board' },
  { value: 'two-row', label: 'Compact Grid' },
  { value: 'single-ribbon', label: 'Wide Grid' },
];

function CreamySwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-2 py-1.5 text-left transition hover:bg-black/5 dark:hover:bg-white/5"
    >
      <span className="text-sm font-semibold text-ink">{label}</span>
      <span className={`creamy-toggle ${checked ? 'creamy-toggle-on' : 'creamy-toggle-off'}`}>
        <span className="creamy-toggle-knob" />
      </span>
    </button>
  );
}

export function SettingsModal({
  open,
  onClose,
  theme,
  onToggleTheme,
  audioProfile,
  onChangeAudio,
  keyLayout,
  onChangeLayout,
  settings,
  onUpdateSetting,
}: SettingsModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
    >
      <div className="glass-bezel w-full max-w-md">
        <div className="glass-chamber space-y-4 p-4 sm:p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold text-ink">Settings</h2>
            <button
              type="button"
              onClick={onClose}
              className="btn btn-ghost btn-sm px-2"
              aria-label="Close settings"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-xl border border-line px-3 py-2.5">
              <span className="text-sm font-semibold text-ink">Appearance</span>
              <button type="button" onClick={onToggleTheme} className="btn btn-secondary btn-sm">
                {theme === 'dark' ? (
                  <>
                    <Sun className="h-3.5 w-3.5" />
                    Light
                  </>
                ) : (
                  <>
                    <Moon className="h-3.5 w-3.5" />
                    Dark
                  </>
                )}
              </button>
            </div>

            <div className="space-y-1.5 rounded-xl border border-line p-3">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-3">
                <Volume2 className="h-3.5 w-3.5" />
                Switch Sound
              </div>
              <div className="grid grid-cols-4 gap-1">
                {AUDIO_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      soundEngine.unlockFromGesture();
                      onChangeAudio(opt.value);
                      if (opt.value !== 'mute') {
                        soundEngine.playKeyHit(0, opt.value);
                      }
                    }}
                    className={`cursor-pointer rounded-lg py-1.5 text-xs font-bold transition ${
                      audioProfile === opt.value
                        ? 'bg-accent text-[var(--color-accent-ink)]'
                        : 'bg-black/5 text-ink-2 hover:text-ink dark:bg-white/5'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5 rounded-xl border border-line p-3">
              <div className="text-xs font-bold uppercase tracking-wider text-ink-3">
                Keyboard Layout
              </div>
              <div className="grid grid-cols-3 gap-1">
                {LAYOUT_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onChangeLayout(opt.value)}
                    className={`cursor-pointer rounded-lg py-1.5 text-xs font-bold transition ${
                      keyLayout === opt.value
                        ? 'bg-accent text-[var(--color-accent-ink)]'
                        : 'bg-black/5 text-ink-2 hover:text-ink dark:bg-white/5'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1 rounded-xl border border-line p-2">
              <CreamySwitch
                label="Show rival progress bar"
                checked={settings.showRivalGhost}
                onChange={(v) => onUpdateSetting('showRivalGhost', v)}
              />
              <CreamySwitch
                label="Key release acoustic tick"
                checked={settings.keyUpSound}
                onChange={(v) => onUpdateSetting('keyUpSound', v)}
              />
              <CreamySwitch
                label="Live speed & accuracy HUD"
                checked={settings.showLiveStats}
                onChange={(v) => onUpdateSetting('showLiveStats', v)}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
