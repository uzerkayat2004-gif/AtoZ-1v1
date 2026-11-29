import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Bot, Moon, Settings2, Sparkles, Sun, Swords, Trophy } from 'lucide-react';
import { getCountryByCode } from '@/shared/countries';
import { getTierInfo } from '@/shared/elo';
import type { AudioProfile, KeyLayoutMode, PlayerProfile, ThemeMode } from '@/shared/types';
import { soundEngine } from '@/client/engine/soundEngine';

export type WebsiteTab = 'hub' | 'dojo' | 'leaderboards';

interface NavbarProps {
  activeTab: WebsiteTab;
  onSelectTab: (tab: WebsiteTab) => void;
  onOpenProfile: () => void;
  onPlay: () => void;
  profile: PlayerProfile;
  theme: ThemeMode;
  onToggleTheme: () => void;
  audioProfile: AudioProfile;
  onChangeAudio: (audio: AudioProfile) => void;
  keyLayout: KeyLayoutMode;
  onChangeLayout: (layout: KeyLayoutMode) => void;
}

const AUDIO_OPTIONS: Array<{ value: AudioProfile; label: string }> = [
  { value: 'thock', label: 'Thock' },
  { value: 'clicky', label: 'Clicky' },
  { value: 'synth', label: 'Synth' },
  { value: 'mute', label: 'Off' },
];

const NAV_ITEMS: Array<{
  id: WebsiteTab;
  label: string;
  icon: typeof Sparkles;
}> = [
  { id: 'hub', label: 'Home', icon: Sparkles },
  { id: 'dojo', label: 'Practice', icon: Bot },
  { id: 'leaderboards', label: 'Rankings', icon: Trophy },
];

export function Logo() {
  return (
    <span className="group inline-flex items-center gap-2.5">
      <span className="relative flex h-9 items-center rounded-xl border border-[#8E82FF] border-b-[3px] border-b-[#3A2CD4] bg-gradient-to-b from-[#7E70FF] to-[#5B4CFF] px-2.5 font-mono text-[13px] font-extrabold tracking-tight text-white shadow-[0_6px_16px_-3px_rgba(91,76,255,0.45),inset_0_1.5px_0_rgba(255,255,255,0.42)] transition-transform duration-200 group-hover:-translate-y-0.5 dark:border-[#F7CBA9] dark:border-b-[#9A5C34] dark:from-[#F2B78E] dark:to-[#E49D70] dark:text-[#1B130C] dark:shadow-[0_6px_16px_-4px_rgba(235,168,123,0.3)]">
        A→Z
      </span>
      <span className="flex items-baseline gap-1">
        <span className="text-[17px] font-extrabold tracking-tight text-ink">
          AtoZ
        </span>
        <span className="rounded-md bg-indigo-500/12 px-1.5 py-0.5 font-mono text-[11px] font-extrabold text-accent dark:bg-[#EBA87B]/18 dark:text-[#F5DFC9]">
          1v1
        </span>
      </span>
    </span>
  );
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
}) {
  return (
    <div className="grid grid-flow-col gap-1 rounded-xl border border-slate-200/80 bg-slate-100/90 p-1 dark:border-white/8 dark:bg-[#161513]">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          onClick={() => onChange(opt.value)}
          className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
            value === opt.value
              ? 'bg-white text-slate-900 shadow-xs dark:bg-[#2C2A27] dark:text-[#F5F2EB]'
              : 'text-ink-2 hover:text-ink'
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

export function Navbar({
  activeTab,
  onSelectTab,
  onOpenProfile,
  onPlay,
  profile,
  theme,
  onToggleTheme,
  audioProfile,
  onChangeAudio,
  keyLayout,
  onChangeLayout,
}: NavbarProps) {
  const country = getCountryByCode(profile.countryCode);
  const tierInfo = getTierInfo(profile.elo);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!settingsOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [settingsOpen]);

  const isDark = theme === 'dark';

  return (
    <header className="sticky top-4 z-30 px-4 sm:px-6">
      <div className="glass-dock mx-auto grid h-16 max-w-[1100px] grid-cols-[auto_1fr_auto] items-center gap-3 rounded-full px-3 sm:px-4 md:grid-cols-[1fr_auto_1fr]">
        {/* ZONE 1: Brand Emblem + Live Arena Status */}
        <div className="flex items-center gap-3 pl-1">
          <button
            type="button"
            onClick={() => onSelectTab('hub')}
            aria-label="Home"
            className="cursor-pointer"
          >
            <Logo />
          </button>

          <span
            aria-hidden="true"
            className="hidden h-4 w-[1px] bg-slate-200/90 dark:bg-white/10 lg:block"
          />

          <span className="hidden items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50/90 px-2.5 py-0.5 font-mono text-[10px] font-bold text-emerald-700 dark:border-emerald-400/20 dark:bg-emerald-500/12 dark:text-emerald-300 lg:inline-flex">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
            LIVE
          </span>
        </div>

        {/* ZONE 2: Dead-Center Tactile Navigation Capsule */}
        <nav className="flex items-center justify-self-center gap-1 rounded-full border border-slate-200/85 bg-slate-100/85 p-1 shadow-inner dark:border-white/8 dark:bg-[#141312]">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`relative flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition-colors sm:px-4 sm:text-[13px] ${
                  active ? 'text-ink' : 'text-ink-2 hover:text-ink'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="nav-active-pill"
                    transition={{ type: 'spring', stiffness: 420, damping: 30 }}
                    className="absolute inset-0 rounded-full border border-white bg-white shadow-[0_2px_8px_rgba(91,76,255,0.14),0_1px_0_#C7D2FE] dark:border-white/10 dark:bg-[#272522] dark:shadow-xs"
                  />
                )}
                <Icon
                  className={`relative z-10 hidden h-3.5 w-3.5 sm:block ${
                    active ? 'text-accent' : 'opacity-70'
                  }`}
                />
                <span className="relative z-10">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* ZONE 3: Player Rank Chip + Theme/Settings + Primary CTA */}
        <div className="relative flex items-center justify-self-end gap-2" ref={popoverRef}>
          <button
            type="button"
            onClick={onOpenProfile}
            className="subtile flex h-10 cursor-pointer items-center gap-2 rounded-full pl-2.5 pr-3 text-sm shadow-2xs transition hover:border-accent"
          >
            <span className="flex h-6 items-center justify-center rounded-full bg-slate-100 px-1.5 font-mono text-[11px] font-bold text-slate-700 dark:bg-white/8 dark:text-[#F5F2EB]">
              {country.flag}
            </span>
            <span className="hidden max-w-[92px] truncate text-xs font-bold text-ink xl:inline">
              {profile.username}
            </span>
            <span className="inline-flex items-center gap-1 font-mono text-xs font-extrabold text-accent">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: tierInfo.tier.color }}
              />
              {profile.elo}
            </span>
          </button>

          <div className="subtile flex h-10 items-center gap-0.5 rounded-full p-1 shadow-2xs">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-ink-2 transition hover:bg-black/5 hover:text-accent dark:text-[#EBA87B] dark:hover:bg-white/8"
            >
              <motion.span
                key={theme}
                initial={{ rotate: -35, scale: 0.72, opacity: 0 }}
                animate={{ rotate: 0, scale: 1, opacity: 1 }}
                transition={{ type: 'spring', stiffness: 420, damping: 22 }}
                className="flex items-center justify-center"
              >
                {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </motion.span>
            </button>

            <span
              aria-hidden="true"
              className="h-3.5 w-[1px] bg-slate-200 dark:bg-white/10"
            />

            <button
              type="button"
              aria-label="Settings"
              title="Sound & Keyboard Settings"
              onClick={() => setSettingsOpen((o) => !o)}
              className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-full transition ${
                settingsOpen
                  ? 'bg-accent/15 text-accent'
                  : 'text-ink-2 hover:bg-black/5 hover:text-ink dark:hover:bg-white/8'
              }`}
            >
              <Settings2 className="h-4 w-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={onPlay}
            className="btn btn-primary hidden h-10 rounded-full px-4 text-[13px] sm:inline-flex"
          >
            <Swords className="h-3.5 w-3.5" />
            <span>Play 1v1</span>
          </button>

          {settingsOpen && (
            <div className="card absolute right-0 top-14 z-40 w-68 space-y-4 rounded-2xl p-4">
              <div className="space-y-2">
                <div className="text-xs font-semibold text-ink-2">
                  Switch sound (real mechanical)
                </div>
                <Segmented
                  value={audioProfile}
                  options={AUDIO_OPTIONS}
                  onChange={(next) => {
                    onChangeAudio(next);
                    soundEngine.playKeyHit(6, next);
                  }}
                />
              </div>
              <div className="space-y-2">
                <div className="text-xs font-semibold text-ink-2">
                  Arena keyboard style
                </div>
                <Segmented
                  value={keyLayout}
                  options={[
                    { value: 'qwerty-3d', label: '3D Board' },
                    { value: 'two-row', label: '2 Rows' },
                    { value: 'single-ribbon', label: '1 Row' },
                  ]}
                  onChange={onChangeLayout}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
