import { useState } from 'react';
import { ArrowLeft, Flag, Home, Moon, Play, Sun, Volume2, VolumeX, X } from 'lucide-react';
import { APP_VERSION } from '../../shared/config';
import { getCountryByCode } from '../../shared/countries';
import type {
  AudioProfile,
  GameSettings,
  PlayerProfile,
  ThemeMode,
} from '../../shared/types';
import { soundEngine } from '../engine/soundEngine';
import { CountryFlag } from './CountryFlag';

type SettingsModalProps = {
  open: boolean;
  onClose: () => void;
  onHome?: (() => void) | undefined;
  theme: ThemeMode;
  onToggleTheme: () => void;
  audioProfile: AudioProfile;
  onChangeAudio: (audio: AudioProfile) => void;
  settings: GameSettings;
  onUpdateSetting: <K extends keyof GameSettings>(key: K, value: GameSettings[K]) => void;
  profile: PlayerProfile | null;
  onOpenCountryPicker: () => void;
  onToggleShowRankFlair?: ((next: boolean) => void) | undefined;
  onToggleChallengeLeadAlerts?: ((next: boolean) => void) | undefined;
};

const AUDIO_OPTIONS: Array<{ value: AudioProfile; label: string }> = [
  { value: 'thock', label: 'Thock' },
  { value: 'clicky', label: 'Clicky' },
  { value: 'synth', label: 'Synth' },
  { value: 'mute', label: 'Mute' },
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

function VolumeRow({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  disabled?: boolean | undefined;
  onChange: (next: number) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="w-16 text-xs font-bold text-ink-2">{label}</span>
      <input
        type="range"
        min={0}
        max={100}
        disabled={disabled}
        value={Math.round(value * 100)}
        onChange={(e) => onChange(Number(e.target.value) / 100)}
        className="h-1.5 flex-1 cursor-pointer accent-[var(--color-accent)] disabled:opacity-45"
      />
      <span className="w-9 text-right font-mono text-[11px] font-bold text-ink-3">
        {Math.round(value * 100)}%
      </span>
    </div>
  );
}

export function SettingsModal({
  open,
  onClose,
  onHome,
  theme,
  onToggleTheme,
  audioProfile,
  onChangeAudio,
  settings,
  onUpdateSetting,
  profile,
  onOpenCountryPicker,
  onToggleShowRankFlair,
  onToggleChallengeLeadAlerts,
}: SettingsModalProps) {
  const [testingVoice, setTestingVoice] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);

  if (!open) return null;

  const country = getCountryByCode(profile?.countryCode);

  const handleTestVoice = async () => {
    setTestingVoice(true);
    setTestResult(null);
    try {
      const res = await soundEngine.playTestVoice();
      if (res.ok) {
        setTestResult(res.caption ? `Playing: "${res.caption}"` : 'Playing sample line');
      } else {
        setTestResult(`Blocked: ${res.error ?? 'Check voice toggle'}`);
      }
    } finally {
      setTestingVoice(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
    >
      <div className="glass-bezel max-h-[90dvh] w-full max-w-md overflow-y-auto">
        <div className="glass-chamber space-y-3.5 p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onClose}
                className="btn btn-ghost btn-sm px-2 text-xs"
                aria-label="Back"
                data-testid="nav-back-btn"
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
              <button
                type="button"
                onClick={onHome ?? onClose}
                className="btn btn-ghost btn-sm px-2 text-xs"
                aria-label="Home"
                data-testid="nav-home-btn"
              >
                <Home className="h-3.5 w-3.5" />
                Home
              </button>
            </div>
            <h2 className="text-base font-extrabold text-ink">Settings</h2>
            <button
              type="button"
              onClick={onClose}
              className="btn btn-ghost btn-sm px-2"
              aria-label="Close settings"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between rounded-xl border border-line px-3 py-2">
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

            {profile && (
              <div className="flex items-center justify-between rounded-xl border border-line px-3 py-2">
                <span className="flex items-center gap-2 text-sm font-semibold text-ink">
                  <Flag className="h-3.5 w-3.5 text-accent" />
                  Country Flag
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenCountryPicker();
                  }}
                  className="btn btn-secondary btn-sm"
                >
                  <CountryFlag code={country.code} size="inline" />
                  <span>{country.name}</span>
                </button>
              </div>
            )}

            <div className="space-y-2 rounded-xl border border-line p-3">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-3">
                  {settings.masterMuted ? (
                    <VolumeX className="h-3.5 w-3.5 text-danger" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5" />
                  )}
                  Audio Mixer
                </span>
                <button
                  type="button"
                  onClick={() => onUpdateSetting('masterMuted', !settings.masterMuted)}
                  className={`cursor-pointer rounded-lg px-2 py-0.5 font-mono text-[11px] font-bold ${
                    settings.masterMuted
                      ? 'bg-danger/15 text-danger'
                      : 'bg-black/5 text-ink-2 dark:bg-white/8'
                  }`}
                >
                  {settings.masterMuted ? 'Muted' : 'Mute All'}
                </button>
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

              <div className="space-y-1.5 pt-1">
                <VolumeRow
                  label="SFX"
                  value={settings.sfxVolume}
                  disabled={settings.masterMuted}
                  onChange={(v) => onUpdateSetting('sfxVolume', v)}
                />
                <VolumeRow
                  label="Voice"
                  value={settings.voiceVolume}
                  disabled={settings.masterMuted || !settings.voiceEnabled}
                  onChange={(v) => onUpdateSetting('voiceVolume', v)}
                />
                <VolumeRow
                  label="Music"
                  value={settings.musicVolume}
                  disabled={settings.masterMuted || !settings.musicEnabled}
                  onChange={(v) => onUpdateSetting('musicVolume', v)}
                />
              </div>

              <div className="space-y-1 border-t border-line pt-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-ink-2">Audio offset</span>
                  <div className="flex items-center gap-2">
                    <span
                      data-testid="audio-offset-value"
                      className="font-mono text-[11px] font-bold text-ink"
                    >
                      {settings.audioOffsetMs > 0 ? `+${settings.audioOffsetMs}` : settings.audioOffsetMs} ms
                    </span>
                    {settings.audioOffsetMs !== 0 && (
                      <button
                        type="button"
                        onClick={() => onUpdateSetting('audioOffsetMs', 0)}
                        className="cursor-pointer rounded bg-black/5 px-1.5 py-0.5 text-[10px] font-bold text-ink-3 hover:text-ink dark:bg-white/8"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="range"
                  aria-label="Audio offset"
                  data-testid="audio-offset-slider"
                  min={-300}
                  max={300}
                  step={10}
                  value={settings.audioOffsetMs}
                  onChange={(e) => onUpdateSetting('audioOffsetMs', Number(e.target.value))}
                  className="h-1.5 w-full cursor-pointer accent-[var(--color-accent)]"
                />
                <div className="flex justify-between font-mono text-[10px] text-ink-3">
                  <span>-300 ms</span>
                  <span>0 ms</span>
                  <span>+300 ms</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  disabled={testingVoice}
                  onClick={() => void handleTestVoice()}
                  className="btn btn-secondary btn-sm"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  {testingVoice ? 'Playing...' : 'Test voice'}
                </button>
                {testResult && (
                  <span className="truncate font-mono text-[11px] font-semibold text-ink-2">
                    {testResult}
                  </span>
                )}
              </div>
            </div>

            <div className="space-y-1 rounded-xl border border-line p-2">
              <CreamySwitch
                label="Background music"
                checked={settings.musicEnabled}
                onChange={(v) => onUpdateSetting('musicEnabled', v)}
              />
              <CreamySwitch
                label="Voice lines"
                checked={settings.voiceEnabled}
                onChange={(v) => onUpdateSetting('voiceEnabled', v)}
              />
              <CreamySwitch
                label="Voice captions"
                checked={settings.captionsEnabled}
                onChange={(v) => onUpdateSetting('captionsEnabled', v)}
              />
              <CreamySwitch
                label="Show solo ghost lanes"
                checked={settings.showGhosts}
                onChange={(v) => onUpdateSetting('showGhosts', v)}
              />
              <CreamySwitch
                label="Show rival progress bar in 1v1"
                checked={settings.showRivalGhost}
                onChange={(v) => onUpdateSetting('showRivalGhost', v)}
              />
              <CreamySwitch
                label="Show live accuracy & errors"
                checked={settings.showLiveStats}
                onChange={(v) => onUpdateSetting('showLiveStats', v)}
              />
              <CreamySwitch
                label="Floating letter background"
                checked={settings.showAmbientBg}
                onChange={(v) => onUpdateSetting('showAmbientBg', v)}
              />
              <div className="space-y-0.5 rounded-xl bg-black/3 px-1 py-0.5 dark:bg-white/4">
                <CreamySwitch
                  label="Practice key guide"
                  checked={Boolean(settings.practiceKeyGuide)}
                  onChange={(v) => onUpdateSetting('practiceKeyGuide', v)}
                />
                <p className="px-2 pb-1 text-[11px] font-medium text-ink-3">
                  Practice only (off in all scored play). Runs with it on never save scores, ghosts, PBs, or Career stats.
                </p>
              </div>
              {profile && onToggleShowRankFlair && (
                <CreamySwitch
                  label="Show my rank as flair"
                  checked={profile.showRankFlair !== false}
                  onChange={(v) => onToggleShowRankFlair(v)}
                />
              )}
              {profile && onToggleChallengeLeadAlerts && (
                <div className="space-y-0.5 rounded-xl bg-black/3 px-1 py-0.5 dark:bg-white/4">
                  <CreamySwitch
                    label="Challenge lead alerts"
                    checked={profile.challengeLeadAlerts !== false}
                    onChange={(v) => onToggleChallengeLeadAlerts(v)}
                  />
                  <p className="px-2 pb-1 text-[11px] font-medium text-ink-3">
                    Mention me in a comment when someone takes #1 on my challenge.
                  </p>
                </div>
              )}
            </div>
          </div>

          <div
            className="border-t border-line pt-2 text-center font-mono text-[10px] font-bold text-ink-3"
            data-testid="app-version-label"
          >
            AtoZ 1v1 · v{APP_VERSION}
          </div>
        </div>
      </div>
    </div>
  );
}
