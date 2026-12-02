# Audio Credits & Asset Provenance

All sound effects and music jingles in `D:\atoz-1v1\public\audio` are original procedural syntheses authored for AtoZ 1v1 (zero third-party ripped audio or copyrighted samples).

## Sound Effects (`public/audio/sfx/`)
Generated locally via Node DSP synthesis (`scripts/generate-audio.mjs`) and encoded with `ffmpeg` (`libmp3lame`, mono 48kHz, leading and trailing silence trimmed to <= 10ms):
- `key_correct_1.mp3`, `key_correct_2.mp3`, `key_correct_3.mp3` — short mechanical switch click variations (<50ms)
- `key_wrong.mp3` — low buzz error feedback
- `combo_tick.mp3` — pitch-scaled combo streak blip
- `countdown.mp3` & `countdown_go.mp3` — frame-aligned countdown bloops & GO boing
- `tick_last5.mp3` — final 5-second limit clock tick
- `finish.mp3` — race completion chime
- `elo_up.mp3` & `elo_down.mp3` — rating delta cues
- `rank_up.mp3` & `rank_down.mp3` — tier promotion fanfare & demotion slide-whistle
- `crowd_cheer.mp3` — original procedural stadium crowd cheer & triumph chord for Daily Cup Winner Trophy Ceremony

## Music Jingles & Lobby Loop (`public/audio/music/`)
Synthesized locally via `scripts/generate-audio.mjs` (original procedural Node DSP, zero third-party samples) and encoded with `ffmpeg` (`libmp3lame`, mono 48kHz, 112kbps):
- `lobby.mp3` (16.0s exact 8-bar seamless loop @ 120 BPM, Cmaj9 → Am9 → Fmaj9 → G6 electric-piano chords + kalimba plucks + bass groove) — calm, upbeat background music for Home, Rankings, Career, and READY screens
- `win.mp3` (~3.4s) — original chiptune/arcade victory melody
- `lose.mp3` (~2.4s) — original playful brass slide "wah wah wahhh"
- `pb.mp3` (~2.0s) — original sparkling arpeggio fanfare

## Voice Lines (`public/audio/voice/cast/`)
Generated via `scripts/generate-voice.mjs` using Deepgram **Flux TTS (`v2`, `/v2/speak`)** across 9 named sprites (`kai` `flux-cole-en`, `vex` `flux-brooke-en`, `rex` `flux-cliff-en`, `jade` `flux-maeve-en`, `koa` `flux-drew-en`, `sunny` `flux-meghan-en`, `aura9` `flux-brittany-en`, `gremlin` `flux-wade-en`, `friend` `flux-cole-en`) at natural speed (`0.95–1.05x`), individually trimmed to <= 10ms leading/trailing silence (`ffmpeg silenceremove` at -45dB) and normalized (`loudnorm=I=-16:TP=-1.5:LRA=11`) before packing into 9 mono audio sprite MP3s with exact millisecond offsets in `manifest.json` (`1,009` lines covering all 46 canonical rules in `src/shared/ruleDefinitions.json` and 50 Friend Trash Talk lines in `src/shared/friendTaunts.json`).
