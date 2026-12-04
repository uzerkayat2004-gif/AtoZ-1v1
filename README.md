# AtoZ 1v1

**Race the alphabet. Beat Reddit. Every day.**

![AtoZ 1v1 v0.0.37 desktop view showing Today's Top 3 1v1 and Solo switch and Beat your time card](docs/images/hero-banner.png)

[![Built on Devvit Web](https://img.shields.io/badge/Built%20on-Devvit%20Web%200.15-FF4500?style=flat-square&logo=reddit&logoColor=white)](https://developers.reddit.com/)
[![Reddit Game of the Day Hackathon 2026](https://img.shields.io/badge/Reddit%20Hackathon-Game%20of%20the%20Day%202026-5B4DFB?style=flat-square)](https://www.reddit.com/r/atoz_1v1_dev/)
[![Version v0.0.38](https://img.shields.io/badge/Version-v0.0.38-10B981?style=flat-square)](#run-locally)

---

## Play It

- **Play the Demo Post on Reddit:** **[AtoZ 1v1: Race A to Z. Play today's challenge here](https://www.reddit.com/r/atoz_1v1_dev/comments/1yckxq4/atoz_1v1_race_a_to_z_play_todays_challenge_here/)**
- **Demo Subreddit:** [r/atoz_1v1_dev](https://www.reddit.com/r/atoz_1v1_dev/)

---

## What is AtoZ 1v1?

AtoZ 1v1 is a competitive alphabet speed-racing game running natively inside Reddit posts on desktop and mobile. Players race `A -> Z` across rotating daily rules, live head-to-head Best-of-N duels, Boss twists, Gremlin prank sprints, 24-hour Cup brackets, Ranked Elo matchmaking, and Beat-the-Host custom challenge posts.

Inside the Reddit feed, a fast, no-scroll 4-part preview card shows the animated tile strip, **Today's Top 3**, and one-tap **Play** / **1v1 a Friend** launch buttons before expanding into the full game.

---

## How to Play

1. Open the post card and tap **Play** (or pick a mode inside **Today** / **Modes**).
2. First time playing a feature or today's rule? A short voice explainer plays with on-screen captions and a **Skip** / **Got it** button.
3. Wait for `3 - 2 - 1 - GO!` — any keys pressed before `GO!` are ignored (`0` errors, `100%` accuracy) with a `"Too early!"` prompt (except **Daily Troll**'s Fake GO prank).
4. Type each letter strictly in order on a physical keyboard (desktop) or tap the 3D QWERTY keys (mobile).
5. Wrong letters after `GO!` cost accuracy and trigger a short stun; finish before the limit to lock your official rank and share your run.

---

## Daily Loop (00:00 UTC Reset)

Everything resets automatically at **00:00 UTC** (displayed in your local timezone in the header countdown):

- **Auto-Pinned Daily Post:** A scheduled job creates and auto-pins each UTC day's thread to sticky slot 1 at `00:00 UTC`, backed by a `00:15 UTC` retry and moderator menu actions (`AtoZ: create today's post`, `AtoZ: pin today's post`, `AtoZ: create demo post`).
- **Big 1v1 / Solo Switch & Live Top 3:** On **Today**, a full-width `52px` segmented **1v1 / Solo** toggle sits right above **Today's Top 3** so players can inspect both daily podiums without hunting for small tabs. Scores update live as valid runs complete.
- **Daily Modes (`46` Canonical Rules):**
  - **Today's Solo (`16` rules):** Rotating challenges (`Beat the Clock`, `Reverse`, `Double Vowels`, `No Mistakes`, `Blind After 5`, `Speed Ladder`, `Triple Run`, etc.) with live PB/leader ghost bars.
  - **Today's 1v1 (`10` rules):** Live Best-of-3, Best-of-5, Best-of-7 (including `Bo7 Mixed`), and `3-Win-Streak` duels with 30-second inter-round **Ready** breaks and a deterministic Smart Bot fallback if no human joins within `10s`.
  - **Daily Twist (`10` rules):** Non-repeating rule modifiers facing Daily Boss **AURA-9**.
  - **Daily Troll (`18` pranks):** Sprint against **The Gremlin** while dodging live keyboard/HUD pranks (`Fake GO`, `Rewind`, `Ice Freeze`, `Chaos Shuffle`, `Decoy Key`, and more).
- **Daily Cup:** A 24-hour async bracket (`Joining` -> `Groups` -> `Playoffs` -> `Final`) with watchable round replays and human Champion rewards.
- **Daily Streaks & Final Boards:** Completing your first daily run builds your streak (`🔥`) and optional streak flair. Older daily posts open read-only **Final Boards**, while an evergreen demo post (**AtoZ: create demo post**) always opens today's live board.

---

## Game Modes & Features

| Mode / Feature | What it is |
| --- | --- |
| **Today's Solo & 1v1** | Featured UTC daily rules paired with the `52px` **1v1 / Solo** Today's Top 3 switch and live Top-100 boards. |
| **Ranked 1v1** | Placement (`5` matches) + Elo ladder (`Bronze` to `Grandmaster`) with World, Continent, and Country boards and `?` explainer support. |
| **Invite a Friend** | Private 5-character room codes for direct Bo3/Bo5 live duels or async friend ghost races. |
| **Challenges** | Create Ghost or Live custom challenges across `7` rules (`3` per day), each with a dedicated Reddit post, 6-letter join code, host editing/reopen, and **Beat the Host** alerts. |
| **Bot Dojo** | Practice against `7` named tiered bots (`Rook_BRZ` up to `Apex_Zero`) with zero Elo or leaderboard impact. |
| **Solo Sprint** | Pure all-time `A -> Z` speedrun personal-best board. |
| **First-Tap Explainers & Music Picker** | Voice + caption explainers on your first tap of any of `8` core features (plus `?` buttons), paired with `6` selectable CC0 music tracks (`Chill Lo-fi` default, `Synthwave Drive`, `Arcade Chiptune`, `Focus Ambient`, `Battle Mode`, `Classic Lounge`), `Off`, and a **Battle Mode in matches** toggle with automatic voice ducking. |

---

## Reddit Features

- **Reddit Identity & Flags:** Displays players' `u/` handles cleanly without clipping, paired with cached Snoovatars and selectable country flags across podiums, leaderboards, Career, and challenges.
- **Direct Challenge Posts & Beat the Host:** Every custom challenge gets its own Reddit post opening directly to that card. Beating the host's time triggers a crown celebration, updates the leader banner (`u/<winner> beat the host by ...`), unlocks **Take it back**, and posts max `1` official alert comment per lead change (opt-out in **Settings**).
- **Result Comments & `!challenge` Picks:** Players can post opt-in Wordle-style summaries and `!challenge` suggestions to the daily thread strictly under their own account (`runAs: USER`).
- **Shareable Result Cards:** Exports 1080x1350 PNG result cards for Save Image, Copy Image, Copy Text, or Native Share.
- **Moderation & Safety Tools:** Optional Ranked/Champion/Streak flair sync in **Settings**, moderator-only review queue for flagged sub-2.6s runs, and evergreen demo post creation menu item.

---

## Fair Play

- **Server-Authorized Timing:** Starts require single-use server race tokens backed by multi-sample server clock synchronization.
- **Keystroke Replay Validation:** Submissions replay timestamped keylogs server-side to check sequence order, mistake stuns, and typing pace limits.
- **Moderator Review Queue:** Suspiciously fast equivalent runs are withheld from public podiums into a moderator-only queue pending review.
- **Unscored Practice Hints:** Enabling the **Practice key guide** disables official ranking for that run.
- **Bot Isolation:** Dojo and backfill bots never win Ranked Elo, Wins Today, or Daily Cup Champion crowns.

---

## Screenshots (`v0.0.37`)

| Home (`390x844`) | Race in Progress (`390x844`) | New Personal Best (`390x844`) |
| :---: | :---: | :---: |
| ![Home screen with 1v1 and Solo toggle and Today's Top 3](docs/images/home-screen.png) | ![Classic Sprint race in progress with live ghost lanes](docs/images/race-in-progress.png) | ![Result screen showing New Personal Best and share actions](docs/images/result-pb.png) |

| Live 1v1 Match (`390x844`) | Challenge · Beat the Host (`390x844`) | Daily Cup (`390x844`) |
| :---: | :---: | :---: |
| ![Live head-to-head 1v1 Round 2 with opponent progress and emotes](docs/images/1v1-match.png) | ![Custom challenge card showing Beat the Host alert and Take it back](docs/images/challenge-beat-host.png) | ![Daily Cup async tournament screen](docs/images/cup-tournament.png) |

| Career (`390x844`) | Music Picker in Settings (`390x844`) | Rankings (`1280x800`) |
| :---: | :---: | :---: |
| ![Career screen with 14-Day Elo History and placement badge](docs/images/career-profile.png) | ![Settings modal showing 6-track Music Picker, Off option, and Battle Mode toggle](docs/images/settings-music.png) | ![Desktop Rankings tab showing Solo, 1v1, Twist, and Cup Top 3 podiums](docs/images/rankings-boards.png) |

---

## Built With

- **Platform:** [Devvit Web 0.15](https://developers.reddit.com/) (`@devvit/web@0.15.6`)
- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Framer Motion, Lucide Icons, `flag-icons`
- **Backend:** Hono, Devvit Redis, Devvit Realtime, Devvit Scheduler, Devvit Media & Reddit API
- **Audio & Voice:** Original procedural CC0 music tracks (`assets/music/LICENSES.md`) and DSP SFX (`scripts/generate-audio.mjs` + `ffmpeg`); voices generated with Deepgram Aura/Flux TTS (`scripts/generate-voice.mjs`, `public/audio/voice/manifest.json`)
- **Testing:** Vitest (`38` suites, `227` unit/integration tests) & Playwright

---

## Run Locally

> **Note:** Use a test subreddit (`r/atoz_1v1_dev` in `devvit.json`) with `devvit playtest` for local development.

```bash
# 1. Install dependencies
npm install

# 2. Run typecheck, linter, and unit tests
npm run test:types
npm run lint
npm run test:unit

# 3. Build splash, client, and server bundles (includes manifest & link checks)
npm run build

# 4. Run live in your Devvit test subreddit
npm run dev
# (or: npx devvit playtest)
```

---

## Project Timeline

All commits in this repository span **Nov 29, 2026 – Dec 4, 2026**:

- **Nov 29, 2026 (`4642690` -> `264949d`):** Core typing engine, Devvit Web 0.15 architecture, Redis leaderboards, live matchmaking, Smart Bot, Daylight/Carbon UI, and initial test suite.
- **Nov 30, 2026 (`7c68177` -> `635c07e`):** Daily Cup tournament & match replays, Wordle comments & `!challenge` picks, Daily Twist + Boss, Daily Troll (The Gremlin), procedural SFX/music, and voiced cast sprites (`v0.0.10`–`v0.0.14`).
- **Dec 1, 2026 (`9e1f82e` -> `713ebe2`):** 46 canonical rules, rule explainers, 18 Troll pranks, Custom Ghost & Live Challenges hub, join codes, share links, and legacy challenge backfill (`v0.0.15`–`v0.0.20`).
- **Dec 2, 2026 (`406a10e` -> `1053886`):** Direct challenge posts, Final Boards & navigation fixes, host challenge editing, Beat-the-Host alerts, pre-submission security audit, 30s inter-round Ready breaks, and auto-pinned `00:00 UTC` daily post (`v0.0.21`–`v0.0.28`).
- **Dec 3, 2026 (`47ac025` -> `af6b901`):** Clean 4-part no-scroll inline feed card + cron resilience (`v0.0.29`), first-tap feature explainers (`v0.0.30`), auto-play today's rule (`v0.0.31`), live best-score leaderboard fix & Bo7 Mixed validation (`v0.0.32`), and compact no-scroll splash sizing (`v0.0.33`–`v0.0.34`).
- **Dec 4, 2026 (`a947f84` -> `v0.0.38`):** Big `52px` 1v1 / Solo switch above Today's Top 3 (`v0.0.35`), 6-track CC0 background music picker + Battle Mode + ducking (`v0.0.36`), full-name mobile typography fixes, countdown early-key ignore, evergreen demo post menu (`v0.0.37`), and final repo/test/logging cleanup (`v0.0.38`).

---

## Credits and Licences

- **Repository License:** `BSD-3-Clause` (`Copyright (c) 2026 Uzair Kayat` and `Copyright (c) 2025 Reddit Inc.`) — see [LICENSE](LICENSE).
- **Voices (`public/audio/voice/`):** Voices generated with Deepgram Aura/Flux TTS (`scripts/generate-voice.mjs`, `public/audio/voice/manifest.json`) and processed with `ffmpeg`.
- **Music & Sound Effects (`public/audio/music/`, `public/audio/sfx/`):** Original procedural music tracks (`CC0 1.0 Universal`, see [assets/music/LICENSES.md](assets/music/LICENSES.md)) and DSP sound effects ([CREDITS.md](CREDITS.md)), encoded with `ffmpeg`.
- **Icons & UI Packages:** `lucide-react`, `flag-icons`, `framer-motion`, Tailwind CSS, React.
