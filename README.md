# AtoZ 1v1 on Reddit Devvit

A high-speed competitive alphabet racing game built natively for Reddit posts with **Devvit Web 0.15** (`React 19 + Hono + Redis + Realtime + Scheduler`). Type `A → Z` (or daily shuffled/reverse/multi-run twists) faster than today’s target clock or live 1v1 opponents directly inside a subreddit post.

---

## How to Play

1. Tap **Play** on the inline feed post card to open the full interactive game view.
2. Pick **Today’s Solo**, **Today’s 1v1**, or expand **More Modes** (**Ranked 1v1**, **Friend Duel**, **Bot Dojo**, **Solo Sprint**).
3. Wait for the synced **3–2–1–GO!** countdown (typing early triggers a **300ms false-start freeze**).
4. Type letters strictly in order on your physical keyboard (desktop) or tap the highlighted letter tiles directly (mobile/touch — native mobile keyboard stays hidden).
5. Missing a key triggers a **250ms mistake stun**; fastest valid finish wins!

---

## Daily Challenge Loop (00:00 UTC Reset)

The UTC date (`YYYY-MM-DD`) determines `dayNumber = floor(Date.UTC(y, m, d) / 86400000)`. Both daily modes rotate on a synchronized 4-day loop (`dayNumber % 4`):

| Day Index | Today’s Solo | Solo Target / Limit | Today’s 1v1 | 1v1 Rule |
|---|---|---|---|---|
| **0** | Beat the Clock | Cycles `12.0s → 10.0s → 9.0s` every 4-day rotation (`floor(dayNumber/4) % 3`) | Random Letters (Bo3) | Shared per-round shuffle (`dayKey + matchId + round`), `30s` limit |
| **1** | Random Letters | Seeded daily 26-letter shuffle under `25.0s` | Double A to Z (Bo3) | Type `A → Z` twice (`52` letters, no pause), `60s` limit |
| **2** | Reverse | `Z → A` backward under `20.0s` | Reverse (Bo3) | Head-to-head `Z → A`, `30s` limit |
| **3** | Triple Run | Type `A → Z` 3× straight (`78` letters) under `30.0s` | Win Streak | Win **3 consecutive** single-round `A → Z` duels |

- **Solo Daily Rules:** Hard cutoff at the target time (`Not finished` with progress reached if exceeded). Unlimited practice attempts, while only your **first valid finish** of the UTC day locks onto `Today's Solo`.
- **1v1 Daily Boards:** Best-of-3 modes rank players by the sum of their winning round times on their first match win of the day. **Win Streak** ranks `clean` finishers (won their first 3 games without a loss) above `late` finishers via `(clean ? 0 : 1) * 1e9 + sumMs`.

---

## Other Modes

- **Ranked 1v1:** Best-of-3 Classic `A → Z`, starting at `1000 Elo` (`K=40` first 10 matches, `K=32` after). Human-vs-human wins update Elo, `Wins Today`, and `Wins This Month`.
- **Friend Duel:** Generate a private 5-character room code (`15m` Redis TTL, unambiguous characters) or invite via Devvit’s share sheet. Supports Classic, Reverse, or Shuffled in Bo3 or Bo5 with no board/Elo impact.
- **Bot Dojo:** Offline practice against 7 preset bots spanning Bronze (`~7.8s`) to Grandmaster (`~3.3s`).
- **Solo Sprint:** All-time Classic `A → Z` personal best ladder (`Sprint PBs`).

---

## Leaderboards & Streaks

- **6 Global Tabs:** `Today's Solo`, `Today's 1v1`, `Wins Today`, `Wins Month`, `Ranked`, and `Sprint PBs`. Top 100 entries with Gold/Silver/Bronze podium styling plus a **pinned rank row** (`zRank`) showing your exact rank even outside the top 100.
- **Daily Streaks:** Completing either **Today’s Solo** or **Today’s 1v1** advances your `🔥` daily streak once per UTC day (`+1` if yesterday was completed, resets to `1` after a gap, tracks `bestStreak`).

---

## Matchmaking & Smart Bot Fallback

- Queues (`queue:ranked`, `queue:duel:<dayKey>`) match closest-rating humans using Redis `WATCH/MULTI/EXEC` locks and a widening Elo tolerance (`100` at 0s, `200` at 3s, `400` at 6s, any at 8s), listening on Devvit Realtime (`user_<id>`) with `1.5s` poll backup.
- After **10 seconds** without a human opponent, the server spawns a deterministic **Smart Bot**:
  - Uses the **median of the player’s last 5 normalized valid letter paces** (`< 3` valid races falls back to Silver `6300ms / 26` letters), scaled randomly by `0.92–1.08` per round, jitter `0.22`, `4%` mistake chance (`250ms` stun), and `180–320ms` reaction delay.
  - Clearly marked with a **`BOT`** badge and bot avatar.
  - Counts toward **Today’s 1v1** completion/boards, **never** toward Ranked Elo, Ranked W/L, Wins Today, or Wins Month (a Ranked fallback is labeled **"Unranked: practice vs bot"**).

---

## Anti-Cheat & Validation Summary

1. **Single-Use Race Tokens:** `POST /api/race/start` issues a short-lived `raceId` consumed atomically via `WATCH/MULTI/EXEC` (`1` finish per `raceId`, max `30` starts per `10 min` per user).
2. **Server Clock Authority:** `GET /api/time` 3-sample lowest-RTT clock offset (`clockOffset = serverNow - (clientSend + rtt/2)`). Wall-clock check rejects submissions completing faster than `serverNow - serverStartAt + 300ms`.
3. **Keystroke Log Replay:** Server computes official times directly from `keyLog` (`[letterIndex, msSinceGo, correct]`), enforcing strict letter order, strictly increasing timestamps, `250ms` mistake stun gaps, `300ms` false-start delays, and ignoring untrusted/paste/IME events.
4. **Human Pace Guards:** Consecutive correct key gaps `< 25ms` or 26-letter finishes `< 1500ms` are rejected. Equivalent `< 2600ms` runs are accepted but **flagged `unverified`** and held off public boards until a moderator approves or rejects them via **"AtoZ: review flagged runs"**.

---

## Reddit Integrations

- **Reddit Identity:** Uses Reddit `username` and 24-hour cached Snoovatar (`reddit.getCurrentUser().getSnoovatarUrl()`). Logged-out users can browse Home and Leaderboards freely (`Log in to play` prompt on play CTAs).
- **Daily Post Automation:** Cron job (`0 0 * * *` UTC) at `/internal/daily-post`, app install trigger (`/internal/triggers/on-app-install`), and mod menu **"AtoZ: create today's post"** idempotently create daily posts and clear yesterday’s `#1` flair.
- **Historical Archive Posts:** Opening an earlier day’s post renders that UTC day’s final read-only leaderboards with a **"Play today's challenge"** button using `navigateToPost` / `navigateTo`.
- **Share & Auto Flair:** Result card **Share** button posts a formatted comment (`⚡ AtoZ Daily, ...`) once per challenge per day via `runAs: 'USER'` (`SUBMIT_COMMENT`) or safe `APP` fallback. Daily completions award `"🏆 Today's #1"` or `"🔥 <n>-day streak"` (`>= 3`) flair only if the user hasn’t customized their own flair.

---

## Tech Stack

- **Platform:** Reddit Devvit Web (`@devvit/web@0.15.6`)
- **Backend:** Hono + Devvit Redis + Devvit Realtime + Devvit Scheduler + Devvit Reddit API
- **Frontend:** React 19, Vite 8, Tailwind CSS v4, Framer Motion (lazy-loaded 3D keyboard), Lucide Icons
- **Shared Core:** Framework-free TypeScript in `src/shared/` + Vitest (`tests/*.test.ts`)

---

## Running & Tuning

```bash
# Install dependencies
npm install

# Run unit tests, typechecks, and ESLint
npm run test:unit
npm run test:types
npm run lint

# Build client + server bundles
npm run build

# Start live Devvit playtest in your test subreddit (NEVER use devvit publish / npm run launch for testing)
npm run dev
```

All gameplay targets, queue wait durations, Smart Bot parameters, anti-cheat thresholds, and the dev-only `DEV_DAY_KEY_OVERRIDE` live in `src/shared/config.ts`.
