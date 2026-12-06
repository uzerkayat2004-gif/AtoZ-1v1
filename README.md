# AtoZ 1v1

AtoZ 1v1 is a competitive alphabet speed-racing game built natively inside Reddit posts on Devvit Web for desktop keyboards and mobile touchscreens.  
Race `A → Z` across daily rules, live Best-of-N duels, Boss Twists, Gremlin pranks, 24-hour Daily Cups, Ranked Elo matchmaking, and custom challenge posts.

[![Version v0.0.44](https://img.shields.io/badge/Version-v0.0.44-10B981?style=flat-square)](#run-locally)
[![Devvit Web 0.15](https://img.shields.io/badge/Devvit%20Web-0.15.6-FF4500?style=flat-square)](https://developers.reddit.com/)

- **Play the live demo post on Reddit:** **[AtoZ 1v1: Race A to Z. Play today's challenge here](https://www.reddit.com/r/atoz_1v1_dev/comments/1yckxq4/atoz_1v1_race_a_to_z_play_todays_challenge_here/)**
- **Test Subreddit:** [r/atoz_1v1_dev](https://www.reddit.com/r/atoz_1v1_dev/)

---

## How to Play

Every daily competition resets at **`00:00 UTC`** (`5:30 AM IST`).

1. Open the post card (inline feed splash -> full game) and pick a mode on **Today** or **Modes**:
   - **Today's / Daily Solo:** One featured daily challenge each UTC day against PB and leader ghosts (`Race Solo` / `Beat your time`).
   - **Daily 1v1:** Live Best-of-N matchmaking on today's duel rule; if no human opponent joins within **10 s**, you can launch immediately against an Elo-matched Smart Bot.
   - **Daily Twist:** Race the daily modifier rule against Daily Boss **AURA-9**.
   - **Daily Troll:** Survive **4–5 seeded pranks** while racing **The Gremlin**.
   - **Daily Cup:** 24-hour async tournament (`00:00 UTC` / `5:30 AM IST` start) with **4-player GSL Groups** followed by single-elimination playoffs (**Semifinals** / **Grand Final**) and watchable round replays.
   - **Custom Challenges:** Host or join **Ghost** or **Live** challenges across 7 rules (`3/day` limit), each with a 6-character join code, dedicated Reddit post, and **Beat the Host** alerts.
   - **Friend Duel / Quick Match & Ranked 1v1:** Challenge friends via 5-character room codes (live Bo3/Bo5 or async friend ghost) or queue for **Ranked 1v1** (`5` placement matches, Elo tiers from **Bronze** to **Grandmaster**, `20s` Smart Bot offer).
   - **Bot Dojo & Solo Sprint:** Practice against 7 tiered preset bots (`Rook_BRZ` to `Apex_Zero`) with no leaderboard impact, or run pure classic **Solo Sprint** for all-time PBs.
2. **Rules & Explicit Start:** When a mode opens, today's rule card stays on screen until you press **Start** (click, tap, or `Enter` — `Space` is ignored to prevent accidental starts). Any keypresses before **Start** or during the `3 - 2 - 1` countdown never count as mistakes or false starts.
3. **Live 1v1 & Cup Ready Check:** Both sides confirm **Start** (`Waiting for opponent…`) before countdown begins, with a **30 s** no-show Ready Check timer (`60 s` for Friend invites).

---

## Modes & Canonical Rule Registry (`46` Rules + `18` Pranks)

All modes draw from `src/shared/ruleDefinitions.json` (`46` rules total) and `PRANK_CATALOG` in `src/shared/troll.ts` (`18` pranks):

### Today's Solo (`16` rules)
| Rule (`ruleId`) | Limit | Mechanic |
| --- | --- | --- |
| **Beat the Clock** (`solo:beat-the-clock`) | `10s` | Classic `A → Z` under today's target clock |
| **Classic Sprint** (`solo:classic-sprint`) | `20s` | Standard `A → Z` sprint |
| **Reverse** (`solo:reverse`) | `20s` | Backwards `Z → A` |
| **Every Other** (`solo:every-other`) | `15s` | Alternating letters (`A, C, E, …`) |
| **Double Vowels** (`solo:double-vowels`) | `24s` | Type each vowel (`A, E, I, O, U`) twice |
| **No Mistakes** (`solo:no-mistakes`) | `22s` | Sudden death — first wrong key ends the run |
| **Blind After 5** (`solo:blind-after-5`) | `30s` | Prompt hides after 5 hits |
| **Random Letters** (`solo:random-letters`) | `25s` | Seeded 26-letter permutation |
| **Speed Ladder** (`solo:speed-ladder`) | `26s` | Escalating pace segments (`A→Z`) |
| **Triple Run** (`solo:triple-run`) | `30s` | `3` consecutive speed runs (`3 × 10` target letters) |
| **Alphabet Sandwich** (`solo:alphabet-sandwich`) | `28s` | Outer-in alternating order (`A, Z, B, Y, …`) |
| **Skip Two** (`solo:skip-two`) | `14s` | Every 3rd letter (`A, D, G, …`) |
| **Capitals Only** (`solo:capitals-only`) | `25s` | Hold `Shift` or tap **SHIFT** before each letter |
| **Typo Tax** (`solo:typo-tax`) | `24s` | Every mistake adds a `+0.5s` time penalty |
| **Memory Flash** (`solo:memory-flash`) | `35s` | Scrambled target flashes briefly (`1.8s`), then type from memory |
| **Countdown Sprint** (`solo:countdown-sprint`) | `10s` | Type as many letters as possible in 10 seconds |

### Daily 1v1 (`10` rules) + Ranked 1v1 (`1`)
- **Daily 1v1 (`10`):** `Random Letters` (`30s`), `Mirror Duel` (`45s`, click/tap-only mirrored layout), `Sudden Death` (`30s`), `Handicap Duel` (`30s`), `Relay 52` (`55s`, 52 letters), `First to 3` (`30s`, Best of 5), `Tug of War` (`30s`), `Steal` (`30s`, steal points on clean clears), `Pressure` (`30s`), `Best of 7 Mixed` (`35s`).
- **Ranked (`1`):** `Ranked 1v1` (`duel:ranked`, `30s` Bo3 Elo matches).

### Daily Twist vs AURA-9 (`10` rules)
`REVERSE` (`30s`), `SKIP` (`25s`), `SUDDEN DEATH` (`30s`), `VOWEL-FREE` (`30s`), `BLACKOUT` (`45s`), `MIRROR` (`45s`, click-only), `DOUBLE VOWELS` (`35s`), `BLIND AFTER 5` (`45s`), `SHUFFLED SPRINT` (`35s`), `HALF REVERSE` (`35s`).

### Daily Troll vs The Gremlin (`1` mode, `18` live pranks)
4 pranks Mon–Thu, 5 pranks Fri–Sun, `40s` limit (`troll:gremlin`):
`Fake GO!`, `Rewind -2`, `Scenic Detour`, `Ice Freeze`, `Chaos Shuffle`, `Upside Down`, `Ghost Key`, `Mirror Board`, `Blackout Blink`, `Key Swap (3)`, `Double Tap`, `Invisible Letter`, `Decoy Glow`, `Fake Finish`, `Board Quake`, `Micro Letters`, `Color Lie`, `Sludge Keys`.

### Daily Cup (`1`) & Custom Challenges (`7`)
- **Daily Cup (`cup:daily`, `30s`/round):** Daily GSL Groups + playoffs (`cup.ts`).
- **Custom Challenges (`7`):** `A–Z` (`30s`), `Z–A` (`30s`), `Skip` (`25s`), `Vowel-free` (`30s`), `No letters visible` (`45s`), `Mirror` (`45s`), `Sudden Death` (`30s`).

---

## Features

- **Career Profile & Analytics:**
  - Responsive `@container` **Letter Speed Heatmap** (`7` columns mobile -> `9` tablet -> `13` desktop) highlighting your 3 fastest and 3 slowest letters.
  - **Last 10 Matches**, Mode Personal Bests, Trophy Cabinet badges, **14-Day Elo History**, and Country Flag selector (`30`-day cooldown).
- **Rankings & Records:**
  - Live Top 100 **Daily** boards (`Solo`, `1v1`, `Twist`, `Troll`, `Cup` Top 3 cards), **Ranked** (`World`, `Continent`, `Country`), and **Records** (`Sprint PBs`, `Most Wins Today / Month`, `Cup Wins`).
- **Results Screen & `1080×1350` Result Card:**
  - Boxed **PLAY** (`Play again`, `Boards`, full-width `Back`, plus optional `Rematch` in 1v1) and **SHARE** (**Preview Result Card (1080×1350)** with `Copy image`, `Download`, `Share`) cards.
  - **Post my result** writes your verified run summary as a comment on today's thread (`30s` cooldown); **Pick tomorrow's challenge** submits `!challenge` proposals (up to `3/day`), posting under your account when permitted or automatically falling back to an app reply credited `"Suggested by u/<username>"` and counting quota only on successful posts.
- **Cup Reminders:** Tapping **Remind me** on the Cup view schedules Devvit jobs (`cup-reminder` at Cup start `00:00 UTC` / `5:30 AM IST` and 10 minutes before) to send Reddit private messages with a link to today's post; tapping again cancels cleanly without duplicates.
- **Audio, Themes & Responsive UI:** 6 selectable CC0 background tracks + **Battle Mode in matches** toggle, DSP SFX, deepgram-rendered voice announcers & daily rule explainers with skip/captions fallback, Daylight/Carbon (light/dark) themes, and full-width mobile (`390px`) & desktop (`1280px`) layouts.

---

## Fair Play & Anti-Cheat

- **Server-Side Keystroke Replay Validation:** Every Solo, Twist, Custom Challenge, and Troll finish validates timestamped `[index, elapsedMs, correct]` keylogs on the server (intended letter order, minimum `25ms` inter-key gap, mistake stun timing, human speed floor >= `1.5s` scaled per length, and clock drift bounds).
- **One-Use Race Tokens & Locks:** Finishes acquire a per-race `:inflight` Redis lock before peeking the unused token, persist scores idempotently, and consume tokens via `WATCH/MULTI/EXEC` only on success — releasing `:inflight` in `finally` on any failure so **Retry Submit** works immediately while concurrent double-taps save at most once.
- **Practice & Replay Isolation:** Using the **Practice key guide** or replaying an already-completed daily board disables official board updates.
- **Bot Labeling & Top 3 Protection:** Preset Dojo bots (`Rook_BRZ` .. `Apex_Zero`), **The Gremlin**, **AURA-9**, and Cup backfill bots are always marked `BOT` and excluded from Top 3 podiums and Cup Champion rewards.
- **Moderation Review Queue:** Equivalent sub-`2.6s` runs are flagged for moderator inspection (`AtoZ: review flagged runs`).

---

## Tech & Architecture

- **Stack:** Devvit Web (`0.15.6`), React 19, TypeScript 6, Hono, Vite 8, Tailwind CSS v4, Framer Motion, Lucide Icons, `flag-icons`.
- **Backend & Storage:** Devvit Redis (leaderboards, profiles, tokens, GSL Cup state, custom challenges, reminder schedules), Devvit Realtime channels, and scheduled cron jobs (`devvit.json`):
  - `daily-post` (`0 0 * * *`) & `daily-post-backup` (`15 0 * * *`)
  - `cup-lock-groups` (`0 6 * * *`), `cup-close-groups` (`0 12 * * *`), `cup-close-quarters` (`0 16 * * *`), `cup-close-semis` (`0 20 * * *`)
  - `update-pinned-results` (`*/5 * * * *`)
  - `cup-reminder` (one-shot scheduled jobs)

```text
src/
├── client/                  # Inline feed splash (splash.tsx) & full game (game.tsx)
│   ├── components/          # CupView, CareerView, BoardsView, ResultImageActions, SettingsModal, ...
│   ├── engine/              # apiClient, shareCard (1080x1350), soundEngine, typingEngine
│   └── views/               # HomeView, ArenaView, ResultView
├── server/                  # Hono backend + Devvit integrations
│   ├── core/                # redisStore, matchEngine, cupEngine, cupReminder, customChallengeStore, post, ...
│   └── routes/              # api.ts, v14Routes.ts, cupRoutes/forms/menu/triggers
└── shared/                  # 46-rule registry, twists, troll pranks, validation, calendar, elo, bots
```

---

## Screenshots (`v0.0.44`)

### Today, Ready Check & Daily Troll (Phone & Desktop, Light & Dark)

| Today · Desktop Dark | Today · Phone Light (`390×844`) |
| :---: | :---: |
| ![Desktop Home showing 1v1/Solo switch and Today's Top 3](docs/images/hero-banner.png) | ![Phone light Home screen](docs/images/home-screen.png) |

| Ready Check · Phone Light | Ready Check · Desktop Dark |
| :---: | :---: |
| ![1v1 Ready Check on phone light theme](docs/images/ready-check.png) | ![1v1 Ready Check on desktop dark theme](docs/images/ready-check-desktop.png) |

| Daily Troll · Phone Dark | Daily Troll · Desktop Light |
| :---: | :---: |
| ![Daily Troll against The Gremlin on phone dark](docs/images/troll-mobile.png) | ![Daily Troll against The Gremlin on desktop light](docs/images/troll-desktop-light.png) |

### Daily Cup, Results Screen, Career & Rankings

| Daily Cup · Phone Light | Daily Cup · Desktop Dark |
| :---: | :---: |
| ![Daily Cup GSL groups and Remind me on phone light](docs/images/cup-tournament.png) | ![Daily Cup GSL groups and playoffs on desktop dark](docs/images/cup-desktop-dark.png) |

| Results Screen · Phone Dark | Results Screen · Desktop Light |
| :---: | :---: |
| ![Results screen with PLAY and SHARE cards on phone dark](docs/images/result-pb.png) | ![Results screen on desktop light](docs/images/result-desktop-light.png) |

| Career Heatmap · Desktop Dark | Career Heatmap · Phone Light |
| :---: | :---: |
| ![Career 13-col heatmap and Last 10 Matches on desktop dark](docs/images/career-profile.png) | ![Career 7-col heatmap on phone light](docs/images/career-mobile-light.png) |

| Rankings & Top 3 Cards · Desktop | Race in Progress · Phone Dark |
| :---: | :---: |
| ![Rankings Daily Top 3 grid and leaderboard](docs/images/rankings-boards.png) | ![Solo live ghost race on phone dark](docs/images/race-in-progress.png) |

| Custom Challenge · Beat the Host | Settings & Music Picker |
| :---: | :---: |
| ![Custom challenge Beat the Host view](docs/images/challenge-beat-host.png) | ![Settings modal with 6 CC0 tracks](docs/images/settings-music.png) |

---

## Run Locally & Test

Run unit tests with `TZ=UTC` (for UTC calendar rollover assertions):

```bash
# Install dependencies
npm install

# Run all checks
npm run verify:clips   # Verify 46 rules, 8 feature explainers, 17 round clips, 50 friend taunts
npm run verify:links   # Verify Reddit share permalink formatting
npm run test:types     # TypeScript project build (tsc --build)
npm run lint           # ESLint (eslint src)
TZ=UTC npm run test:unit # Vitest suite (49 test files, 286 tests)
npm run build          # verify:clips && verify:links && vite build

# Playtest on your configured dev subreddit (r/atoz_1v1_dev in devvit.json)
npm run dev
```

*(Other scripts in `package.json`: `npm test`, `npm run deploy`, `npm run login`, `npm run prettier`, and `npm run launch`.)*

---

## Changelog (`0.0.39` – `0.0.44`)

- **`0.0.39` (`2026-12-05`):** Preserved queue state on tab switches, prevented 365-day rule clashes, fixed mirrored click-only & Troll key remapping, synced explainer audio, rotated loss taunts (`559d414`, `299dcc8`).
- **`0.0.40` (`2026-12-06`):** Styled challenge card CTA pills, cleaned Twist/Troll/Cup Top 3 empty states & Records sorting, fixed pinned comment replies (`eb2d5a7`, `62e7614`, `7dc2071`).
- **`0.0.41` (`2026-12-06`):** Added `"Suggested by u/<name>"` app-comment fallback for `!challenge` suggestions, enforced explicit Start & both-ready confirmation on 1v1, and upgraded Results **Back** to a full primary button (`3a743a2`).
- **`0.0.42` (`2026-12-06`):** Scheduled Reddit PM Daily Cup reminders (at Cup start & 10 min before) and fixed GSL group card wrapping and Ready Check layouts (`0a33fb2`).
- **`0.0.43` (`2026-12-06`):** Fixed `double-tap` + `detour`/`rewind` validation causing false `wrong-letter-order` rejections in Daily Troll, preserved retry tokens on failed submits, boxed Results actions, and made the Career heatmap responsive (`8173ad1`).
- **`0.0.44` (`2026-12-06`):** Closed finish-token TOCTOU lock windows across `/solo/finish`, `/twist/finish`, `/troll/finish`, and `/custom/finish`, verified immediate `finally` lock cleanup for instant Retry Submit, and added synchronous double-tap guards (`588818d`).

---

## Credits & Licence

- **Licence:** `BSD-3-Clause` — see [LICENSE](LICENSE).
- **Audio & Voices:** Original CC0 background music ([assets/music/LICENSES.md](assets/music/LICENSES.md)) & DSP SFX ([CREDITS.md](CREDITS.md)); character voice lines rendered with Deepgram Aura/Flux TTS (`public/audio/voice/manifest.json`).
