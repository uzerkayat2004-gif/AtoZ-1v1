import { useCallback, useEffect, useState } from 'react';
import type {
  AudioProfile,
  GameSettings,
  KeyLayoutMode,
  ThemeMode,
} from '../../shared/types';
import { soundEngine } from '../engine/soundEngine';

const KEYS = {
  theme: 'atoz:ui:theme',
  audio: 'atoz:ui:audio',
  layout: 'atoz:ui:layout',
  settings: 'atoz:ui:settings',
  firstRaceHintSeen: 'atoz:ui:hintSeen',
  musicDefaultV8: 'atoz:ui:musicDefaultV8',
};

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore storage errors in restricted webviews
  }
}

function detectDefaultTheme(): ThemeMode {
  const saved = readStorage(KEYS.theme);
  if (saved === 'light' || saved === 'dark') return saved;
  if (
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  ) {
    return 'dark';
  }
  return 'light';
}

function detectDefaultLayout(): KeyLayoutMode {
  return 'qwerty-3d';
}

function detectDefaultAudio(): AudioProfile {
  const saved = readStorage(KEYS.audio);
  if (saved === 'thock' || saved === 'clicky' || saved === 'synth' || saved === 'mute') {
    return saved;
  }
  return 'thock';
}

export const DEFAULT_SETTINGS: GameSettings = {
  showAmbientBg: true,
  showRivalGhost: true,
  showGhosts: true,
  keyUpSound: false,
  showLiveStats: true,
  sfxVolume: 0.85,
  voiceVolume: 0.9,
  musicVolume: 0.35,
  musicEnabled: true,
  masterMuted: false,
  voiceEnabled: true,
  captionsEnabled: true,
  audioOffsetMs: 0,
  practiceKeyGuide: false,
};

function detectDefaultSettings(): GameSettings {
  const saved = readStorage(KEYS.settings);
  if (!saved) {
    writeStorage(KEYS.musicDefaultV8, '1');
    return DEFAULT_SETTINGS;
  }
  try {
    const parsed = JSON.parse(saved) as Partial<GameSettings>;
    const merged = { ...DEFAULT_SETTINGS, ...parsed };
    if (readStorage(KEYS.musicDefaultV8) !== '1') {
      if (typeof parsed.musicVolume !== 'number' || Math.abs(parsed.musicVolume - 0.75) < 0.01) {
        merged.musicVolume = 0.35;
        writeStorage(KEYS.settings, JSON.stringify(merged));
      }
      writeStorage(KEYS.musicDefaultV8, '1');
    }
    return merged;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function applyThemeClass(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
}

export function useUiPrefs() {
  const [theme, setThemeState] = useState<ThemeMode>(detectDefaultTheme);
  const [audioProfile, setAudioProfileState] = useState<AudioProfile>(detectDefaultAudio);
  const [keyLayout, setKeyLayoutState] = useState<KeyLayoutMode>(detectDefaultLayout);
  const [settings, setSettingsState] = useState<GameSettings>(detectDefaultSettings);
  const [firstRaceHintSeen, setFirstRaceHintSeen] = useState<boolean>(
    () => readStorage(KEYS.firstRaceHintSeen) === '1'
  );

  useEffect(() => {
    applyThemeClass(theme);
    writeStorage(KEYS.theme, theme);
  }, [theme]);

  useEffect(() => {
    soundEngine.configureMix({
      sfxVolume: settings.sfxVolume,
      voiceVolume: settings.voiceVolume,
      musicVolume: settings.musicVolume,
      musicEnabled: settings.musicEnabled,
      masterMuted: settings.masterMuted,
      voiceEnabled: settings.voiceEnabled,
      captionsEnabled: settings.captionsEnabled,
      audioOffsetMs: settings.audioOffsetMs,
    });
  }, [
    settings.audioOffsetMs,
    settings.captionsEnabled,
    settings.masterMuted,
    settings.musicEnabled,
    settings.musicVolume,
    settings.sfxVolume,
    settings.voiceEnabled,
    settings.voiceVolume,
  ]);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const setAudioProfile = useCallback((audio: AudioProfile) => {
    setAudioProfileState(audio);
    writeStorage(KEYS.audio, audio);
  }, []);

  const setKeyLayout = useCallback((layout: KeyLayoutMode) => {
    setKeyLayoutState(layout);
    writeStorage(KEYS.layout, layout);
  }, []);

  const updateSetting = useCallback(
    <K extends keyof GameSettings>(key: K, value: GameSettings[K]) => {
      setSettingsState((prev) => {
        const next = { ...prev, [key]: value };
        writeStorage(KEYS.settings, JSON.stringify(next));
        return next;
      });
    },
    []
  );

  const toggleMusic = useCallback(() => {
    setSettingsState((prev) => {
      const nextEnabled = !prev.musicEnabled;
      const next: GameSettings = {
        ...prev,
        musicEnabled: nextEnabled,
        musicVolume: nextEnabled && prev.musicVolume <= 0.01 ? 0.35 : prev.musicVolume,
      };
      writeStorage(KEYS.settings, JSON.stringify(next));
      return next;
    });
  }, []);

  const dismissFirstRaceHint = useCallback(() => {
    setFirstRaceHintSeen(true);
    writeStorage(KEYS.firstRaceHintSeen, '1');
  }, []);

  return {
    theme,
    toggleTheme,
    audioProfile,
    setAudioProfile,
    keyLayout,
    setKeyLayout,
    settings,
    updateSetting,
    toggleMusic,
    firstRaceHintSeen,
    dismissFirstRaceHint,
  };
}
