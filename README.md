# AtoZ 1v1

**Race the alphabet. Beat Reddit. Every day.**

![AtoZ 1v1 hero banner showing Today's Top 3 podiums and Beat the Clock daily challenge](docs/images/hero-banner.png)

[![Built on Devvit Web](https://img.shields.io/badge/Built%20on-Devvit%20Web%200.15-FF4500?style=flat-square&logo=reddit&logoColor=white)](https://developers.reddit.com/)
[![Reddit Game of the Day Hackathon 2026](https://img.shields.io/badge/Reddit%20Hackathon-Game%20of%20the%20Day%202026-5B4DFB?style=flat-square)](https://www.reddit.com/r/atoz_1v1_dev/)
[![Version v0.0.26](https://img.shields.io/badge/Version-v0.0.26-10B981?style=flat-square)](#run-locally)

---

## Play It

- **Demo Subreddit:** [r/atoz_1v1_dev](https://www.reddit.com/r/atoz_1v1_dev/)
- **Demo post:** `<ADD LINK>`

---

## What is AtoZ 1v1?

AtoZ 1v1 is a competitive alphabet speed-racing game that runs natively inside Reddit posts. Players race `A → Z` across daily challenges, live head-to-head 1v1s, boss battles, prank gauntlets, and subreddit tournaments on desktop keyboards or mobile tap tiles. Every reset crowns new daily champions right in the feed.

---

## How to Play

1. Open the post card and pick a mode (**Solo**, **1v1**, **Twist**, **Troll**, **Cup**, or a **Challenge**).
2. Wait for the countdown (`GO!`) — typing early triggers a short false-start freeze.
3. Type each letter strictly in order on your keyboard (desktop) or tap the tiles (mobile).
4. Avoid typos: each miss triggers a brief stun and hurts your pace.
5. Finish before the target clock, lock your time on the board, and share or challenge friends.

---

## Daily Loop (00:00 UTC Reset)

Everything resets automatically at **00:00 UTC** (shown in your local timezone in the header countdown):

- **Daily Challenges:** Each day locks a fresh set of rules across **Solo** (16 rotating rules), **1v1** (10 rotating rules), **Twist** (10 non-repeating rules against Daily Boss **AURA-9**), and **Daily Troll** (race **The Gremlin** through live pranks).
- **Daily Cup:** A 24-hour bracket (`Joining` -> `Groups` -> `Playoffs` -> `Final`) with watchable round replays and human Champion rewards.
- **Daily Streaks:** Finishing your first Solo, 1v1, Twist, or Troll run of the UTC day builds your daily streak (`🔥`) and unlocks streak flair.
- **Daily Podiums & Boards:** Live **Today's Top 3** cards appear at the top of the Home and Rankings tabs alongside Full Top-100 boards, pinned personal ranks, and past-day **Final Boards** archives.

---

## Game Modes

| Mode | What it is |
| --- | --- |
| **Today's Solo** | Race today's featured alphabet rule (`16` rules in rotation) against the clock and top player ghosts. |
| **Today's 1v1** | Live head-to-head Best-of-3, Best-of-5, Best-of-7, or 3-Win-Streak duels (`10` daily rules) with smart bot fallback if no rival joins in `10s`. |
| **Daily Twist** | Daily no-repeat modifier (Reverse, Blackout, Mirror, Sudden Death, Vowel-Free, etc.) featuring Daily Boss **AURA-9**. |
| **Daily Troll** | Sprint `A → Z` against **The Gremlin** while dodging `18` live pranks (Fake GO, Rewind, Ice Freeze, Chaos Shuffle, Decoy Key, and more). |
| **Daily Cup** | Scheduled 24-hour UTC subreddit tournament across Groups and Playoffs with full round-by-round replay watching. |
| **Ranked 1v1** | Competitive Best-of-3 `A → Z` Elo ladder (`Bronze` to `Grandmaster`) with World, Continent, and Country leaderboards. |
| **Invite a Friend** | Generate a private 5-character lobby code for direct Bo3/Bo5 duels or async friend ghost races. |
| **Challenges** | Create Ghost or Live custom challenges across `7` rules (`3` per day), shareable via dedicated challenge posts and 6-letter join codes. |
| **Bot Dojo** | Practice anytime against `7` tiered AI opponents spanning Bronze to Grandmaster. |
| **Solo Sprint** | Pure all-time `A → Z` personal-best speedrun leaderboard. |

---

## Reddit Features

- **Reddit Identity & Flags:** Displays players' Reddit `u/` handles, cached Snoovatars, and selectable country flags across podiums, leaderboards, and challenge rosters.
- **Direct Challenge Posts:** Every published custom challenge creates its own subreddit post (`r/<sub_name>/comments/<postId>/`) that opens straight into that challenge card on both splash and full views.
- **Beat the Host:** Challenging and beating a host's time triggers a crown celebration, updates the card banner (`u/<winner> beat the host by ...`), shows gap deltas (`+0.772s`) and a `1h` `"New leader"` badge in standings, lets hosts hit **Take it back**, and posts max `1` official app comment mentioning `u/<host>` per lead change (opt-out toggle in **Settings**).
- **Result Comments & `!challenge` Picks:** Players can post opt-in Wordle-style result summaries and `!challenge` suggestions to the pinned daily thread strictly as themselves (`runAs: USER`).
- **Shareable Result Cards:** Generates 1080x1350 result card images for Copy Image, Download/Save, or Native Share.
- **Profile Flair & Historical Archives:** Optional Ranked/Champion/Streak flair toggle in **Settings**, scheduled daily post creation, and read-only **Final Boards** on prior day posts.

---

## Fair Play

- **Server-Authorized Timing:** Starts are backed by single-use race tokens and server clock synchronization so submitted times cannot be forged client-side.
- **Keystroke Verification:** Every run submits its timestamped key log to the server, validating letter order, mistake stuns, false starts, and human typing speeds.
- **Moderator Review Queue:** Suspiciously fast sub-2.6s equivalent runs are held off public boards in a moderator-only review queue before counts or crowns apply.
- **Unscored Practice:** The **Practice key guide** highlights upcoming keys only in practice — scored modes disable key-guide hints and never record runs made with hints enabled.
- **Bot Isolation:** Dojo/queue filler bots never win Ranked Elo, Wins Today, or Daily Cup Champion titles.

---

## Screenshots

| Home (`390x844`) | Race in Progress (`390x844`) | New Personal Best (`390x844`) |
| :---: | :---: | :---: |
| ![Home screen with Today's Top 3 podium and beat the clock card](docs/images/home-screen.png) | ![Solo Beat the Clock race in progress with live ghost lanes](docs/images/race-in-progress.png) | ![Solo result screen showing New Personal Best and share actions](docs/images/result-pb.png) |

| Live 1v1 Match (`390x844`) | Challenge · Beat the Host (`390x844`) | Ghost Race (`390x844`) |
| :---: | :---: | :---: |
| ![Live head-to-head 1v1 Best-of-3 match with rival progress bar](docs/images/1v1-match.png) | ![Custom challenge card showing Beat the Host leader banner and Take it back button](docs/images/challenge-beat-host.png) | ![Ghost race against challenger target ghost pace bar](docs/images/ghost-race.png) |

**Daily Leaderboard with Podium (`1440x900`)**

![Daily leaderboard desktop view with Top 3 podium cards across Solo, 1v1, Twist, and Cup](docs/images/leaderboard-podium.png)

---

## Built With

- **Platform:** [Devvit Web 0.15](https://developers.reddit.com/) (`@devvit/web@0.15.6`)
- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Framer Motion, Lucide Icons, `flag-icons`
- **Backend:** Hono, Devvit Redis, Devvit Realtime, Devvit Scheduler, Devvit Media & Reddit API
- **Audio:** Procedural Web/Node DSP SFX & music (`scripts/generate-audio.mjs` + `ffmpeg`) and voiced cast sprites via **Deepgram Flux TTS v2** (`scripts/generate-voice.mjs`, `public/audio/voice/manifest.json`)
- **Testing:** Vitest & Playwright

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

# 3. Verify audio clips & share links and build bundles
npm run build

# 4. Run live in your Devvit test subreddit
npm run dev
# (or: npx devvit playtest)
```

---

## Project Timeline

The hackathon submission period runs from **Nov 11, 2026 (12:00 PM PT)** to **Dec 8, 2026 (6:00 PM PT)**. This repository's git history starts on **Nov 29, 2026**, and every commit so far (Nov 29 – Dec 2, 2026) falls inside that period:

- **Nov 29, 2026 (`0b592a1` -> `264949d`):** Core typing engine, Devvit Web 0.15 architecture, Redis leaderboards, live matchmaking, Smart Bot, Daylight/Carbon UI, and initial test suite.
- **Nov 30, 2026 (`7c68177` -> `635c07e`):** Daily Cup tournament & match replays, Wordle comments & `!challenge` picks, Daily Twist + Boss, Daily Troll (The Gremlin), procedural SFX/music, and voiced cast sprites (`v0.0.10`–`v0.0.14`).
- **Dec 1, 2026 (`9e1f82e` -> `713ebe2`):** 46 canonical rules, rule explainers, 18 Troll pranks, Custom Ghost & Live Challenges hub, join codes, share links, and legacy challenge backfill (`v0.0.15`–`v0.0.20`).
- **Dec 2, 2026 (`406a10e` -> `v0.0.26`):** Direct challenge post opening, past-day Final Boards & navigation fixes, host challenge editing, Beat the Host celebrations/crown alerts, full pre-submission security/anti-cheat audit, and submission docs (`v0.0.21`–`v0.0.26`).

---

## Credits and Licences

- **Repository License:** Existing `LICENSE` (`BSD-3-Clause`, Reddit Devvit starter copyright notice). **TODO:** Confirm final license choice before submission.
- **Voice Cast (`public/audio/voice/`):** Generated via **Deepgram Flux TTS v2** (`scripts/generate-voice.mjs`, `manifest.json`) and processed with `ffmpeg`. **TODO:** Confirm voice TTS license terms & credit (note: if Gemini TTS was used for drafts or external assets, list attribution).
- **Music & Sound Effects (`public/audio/sfx/`, `public/audio/music/`):** Original procedural DSP synthesis (`scripts/generate-audio.mjs`) encoded via `ffmpeg`. See [CREDITS.md](CREDITS.md). **TODO:** Confirm license text for original audio and `ffmpeg` credit if desired.
- **Icons & UI Packages:** `lucide-react`, `flag-icons`, `framer-motion`, Tailwind CSS, React.
