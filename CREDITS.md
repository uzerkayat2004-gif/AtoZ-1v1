# Audio Credits & Asset Provenance

All sound effects and music tracks in `public/audio/` are original procedural syntheses authored for AtoZ 1v1 (zero third-party ripped audio or copyrighted samples).

## Background Music Tracks (`public/audio/music/`, CC0 1.0 Universal)

All 6 looping background music tracks are original procedural synthesizer compositions created for AtoZ 1v1 (see [assets/music/LICENSES.md](assets/music/LICENSES.md)), dedicated to the public domain under **CC0 1.0 Universal**:

| Track ID | Display Name | File | Mood | Tempo / Length | Source | Author | License |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `chill-lofi` | Chill Lo-fi | `public/audio/music/chill-lofi.mp3` | Warm · Mellow | 76 BPM · 63.16s | Original procedural synth & drum groove (`generate_v36_music.py`) | uzerkayat2004-gif (AtoZ 1v1) | CC0 1.0 Universal |
| `synthwave-drive` | Synthwave Drive | `public/audio/music/synthwave-drive.mp3` | Neon · Driving | 112 BPM · 68.57s | Original procedural retro arpeggio & bass loop (`generate_v36_music.py`) | uzerkayat2004-gif (AtoZ 1v1) | CC0 1.0 Universal |
| `arcade-chiptune` | Arcade Chiptune | `public/audio/music/arcade-chiptune.mp3` | 8-Bit · Upbeat | 132 BPM · 65.45s | Original procedural pulse & triangle wave loop (`generate_v36_music.py`) | uzerkayat2004-gif (AtoZ 1v1) | CC0 1.0 Universal |
| `focus-ambient` | Focus Ambient | `public/audio/music/focus-ambient.mp3` | Calm · Minimal | 72 BPM · 66.67s | Original procedural warm pad & bell chime loop (`generate_v36_music.py`) | uzerkayat2004-gif (AtoZ 1v1) | CC0 1.0 Universal |
| `battle-mode` | Battle Mode | `public/audio/music/battle-mode.mp3` | High Energy · Intense | 148 BPM · 64.86s | Original procedural driving synth-race loop (`generate_v36_music.py`) | uzerkayat2004-gif (AtoZ 1v1) | CC0 1.0 Universal |
| `lobby` | Classic Lounge | `public/audio/music/lobby.mp3` | Sleek · Original | 100 BPM · 62.40s | Original procedural electronic lounge groove (`generate_v36_music.py`) | uzerkayat2004-gif (AtoZ 1v1) | CC0 1.0 Universal |

## Music Stings (`public/audio/music/`)

Synthesized locally via `scripts/generate-audio.mjs` (original procedural Node DSP) and encoded with `ffmpeg` (`libmp3lame`):
- `win.mp3` — original victory melody sting
- `lose.mp3` — original defeat brass slide sting
- `pb.mp3` — original personal-best arpeggio fanfare

## Sound Effects (`public/audio/sfx/`)

Generated locally via Node DSP synthesis (`scripts/generate-audio.mjs`) and encoded with `ffmpeg` (`libmp3lame`, mono 48kHz, leading and trailing silence trimmed to `<= 10ms`):
- `key_correct_1.mp3`, `key_correct_2.mp3`, `key_correct_3.mp3` — short mechanical switch click variations
- `key_wrong.mp3` — low buzz error feedback
- `combo_tick.mp3` — pitch-scaled combo streak blip
- `countdown.mp3` & `countdown_go.mp3` — frame-aligned countdown cues & GO cue
- `tick_last5.mp3` — final 5-second limit clock tick
- `finish.mp3` — race completion chime
- `elo_up.mp3` & `elo_down.mp3` — rating delta cues
- `rank_up.mp3` & `rank_down.mp3` — tier promotion fanfare & demotion slide cue
- `crowd_cheer.mp3` — procedural stadium crowd cheer & triumph chord for Daily Cup ceremonies

## Voice Lines (`public/audio/voice/cast/`)

- Voices generated with Deepgram Aura/Flux TTS.
- Packed via `scripts/generate-voice.mjs` and `ffmpeg` into 9 mono audio sprite MP3s (`kai`, `vex`, `rex`, `jade`, `koa`, `sunny`, `aura9`, `gremlin`, `friend`) with millisecond offsets indexed in `public/audio/voice/manifest.json` (`1,153` entries covering all `46` rules in `src/shared/ruleDefinitions.json`, `8` feature explainers in `src/shared/featureExplainers.json`, and `50` Friend Trash Talk lines in `src/shared/friendTaunts.json`).
