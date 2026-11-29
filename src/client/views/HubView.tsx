import { useCallback, useRef, useState } from 'react';
import { motion, useMotionValueEvent, useScroll, useSpring, useTransform } from 'framer-motion';
import {
  ArrowRight,
  Bot,
  Flame,
  Link2,
  Swords,
  Timer,
  Trophy,
  Zap,
} from 'lucide-react';
import { TIERS, getTierInfo } from '@/shared/elo';
import type { AudioProfile, PlayerProfile } from '@/shared/types';
import { formatMs } from '@/client/engine/typingEngine';
import { HeroWarmup } from '@/client/components/HeroWarmup';
import { LeaderboardCard } from '@/client/components/LeaderboardCard';
import { LiveDuelPreview } from '@/client/components/LiveDuelPreview';
import { Logo } from '@/client/components/Navbar';
import { TierBadge } from '@/client/components/TierBadge';
import { TiltGlassCard } from '@/client/components/TiltGlassCard';

interface HubViewProps {
  profile: PlayerProfile;
  audioProfile: AudioProfile;
  modalOpen: boolean;
  onPlayRanked: () => void;
  onOpenCustomDuel: () => void;
  onOpenDojo: () => void;
  onStartSoloSprint: () => void;
  onOpenLeaderboards: () => void;
  onRecordSolo: (ms: number) => boolean;
}

const REVEAL = {
  initial: { opacity: 0, y: 20 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, amount: 0.15 },
  transition: { duration: 0.45, ease: [0.16, 1, 0.3, 1] as const },
};

export function HubView({
  profile,
  audioProfile,
  modalOpen,
  onPlayRanked,
  onOpenCustomDuel,
  onOpenDojo,
  onStartSoloSprint,
  onOpenLeaderboards,
  onRecordSolo,
}: HubViewProps) {
  const [isTyping, setIsTyping] = useState(false);
  const [heroZoomed, setHeroZoomed] = useState(false);
  const [stageOffscreen, setStageOffscreen] = useState(false);
  const currentTier = getTierInfo(profile.elo);

  const heroFlowRef = useRef<HTMLDivElement>(null);
  const zoomTrackRef = useRef<HTMLElement>(null);

  const { scrollYProgress } = useScroll({
    target: heroFlowRef,
    offset: ['start 80px', 'end end'],
  });

  const smoothProgress = useSpring(scrollYProgress, {
    stiffness: 240,
    damping: 32,
    mass: 0.35,
  });

  useMotionValueEvent(scrollYProgress, 'change', (v) => {
    setHeroZoomed(v > 0.28);
    const track = zoomTrackRef.current;
    if (track) {
      setStageOffscreen(track.getBoundingClientRect().bottom < 120);
    }
  });

  // Hero copy softly recedes as you scroll down into the sticky keyboard theater
  const copyOpacity = useTransform(smoothProgress, [0, 0.3], [1, 0.12]);
  const copyScale = useTransform(smoothProgress, [0, 0.32], [1, 0.95]);

  // 3D Keyboard Stage: compact (0.64x) cleanly below the Hero CTAs on arrival,
  // smoothly zooming up to 1.04x center-screen as you scroll down!
  const kbScale = useTransform(smoothProgress, [0, 0.4, 0.88, 1], [0.64, 1.04, 1.04, 0.98]);
  const kbY = useTransform(smoothProgress, [0, 0.4, 0.88, 1], [0, 26, 26, 10]);
  const stageHaloOpacity = useTransform(smoothProgress, [0.15, 0.4], [0, 1]);

  const scrollToZoomedKeyboard = useCallback(() => {
    const track = zoomTrackRef.current;
    if (!track) return;
    const trackTop = window.scrollY + track.getBoundingClientRect().top;
    const targetY = Math.max(0, trackTop - 76 + 130);
    if (window.scrollY < trackTop - 85) {
      window.scrollTo({ top: targetY, behavior: 'smooth' });
    }
  }, []);

  return (
    <div className="relative z-10">
      {/* 1. BALANCED HERO + STICKY SCROLL-ZOOM 3D KEYBOARD ROBOT DUEL STAGE */}
      <div ref={heroFlowRef} className="relative">
        {/* Lowered, Airy Hero Headline + CTAs in normal document flow */}
        <motion.div
          style={{ opacity: copyOpacity, scale: copyScale }}
          className={`mx-auto max-w-3xl space-y-6 px-6 pb-8 pt-14 text-center transition-opacity sm:space-y-7 sm:pb-10 sm:pt-18 lg:pt-20 ${
            isTyping ? 'opacity-20' : ''
          }`}
        >
          <motion.div
            initial={{ opacity: 0, y: -10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
            className="inline-flex items-center gap-2 rounded-full border-2 border-white bg-white/92 px-4 py-1.5 text-xs font-bold text-slate-800 shadow-[0_6px_20px_-6px_rgba(91,76,255,0.25)] backdrop-blur-xl dark:border-white/10 dark:bg-[#1E1D1B] dark:text-[#F5F2EB] dark:shadow-xs"
          >
            <Flame className="h-3.5 w-3.5 text-[#F59E0B]" />
            Season 1 · Live 1v1 Alphabet Battles
          </motion.div>

          <motion.h1
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.06, duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
            className="text-4xl font-extrabold tracking-tight text-ink sm:text-6xl sm:leading-[1.06] lg:text-[4.25rem]"
          >
            Type A to Z <span className="playful-gradient-text">faster than your rival.</span>
          </motion.h1>

          <motion.p
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.12, duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
            className="mx-auto max-w-xl text-base font-medium leading-relaxed text-ink-2 sm:text-lg"
          >
            26 letters. Two players. Split-second Best-of-3 battles to crown the fastest hands
            in your Country, Continent, and the World.
          </motion.p>

          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.18, duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
            className="flex flex-wrap items-center justify-center gap-4 pt-1"
          >
            <button type="button" onClick={onPlayRanked} className="btn btn-primary btn-lg">
              Play 1v1 match
              <ArrowRight className="h-4 w-4" />
            </button>
            <button type="button" onClick={onOpenCustomDuel} className="btn btn-secondary btn-lg">
              Duel a friend
            </button>
          </motion.div>
        </motion.div>

        {/* Sticky Zoom Track: pins the 3D Keyboard in the viewport while scaling from 0.64x -> 1.04x */}
        <section ref={zoomTrackRef} className="relative h-[165vh]">
          <div className="sticky top-20 flex min-h-[calc(100vh-5rem)] w-full flex-col items-center justify-start overflow-x-clip px-4 pb-8 pt-1 sm:px-6">
            {/* Ambient Spotlight Halo when Keyboard Zooms to Cover Screen */}
            <motion.div
              aria-hidden="true"
              style={{ opacity: stageHaloOpacity }}
              className="pointer-events-none absolute inset-x-0 top-1/2 mx-auto h-[500px] max-w-4xl -translate-y-1/2 rounded-full bg-gradient-to-r from-[#5B4CFF]/22 via-[#0EA5E9]/18 to-[#10B981]/18 blur-3xl dark:from-[#EBA87B]/12 dark:via-[#F5E6D3]/6 dark:to-transparent"
            />

            {/* Scaling 3D Mechanical Keyboard Stage */}
            <motion.div
              style={{ scale: kbScale, y: kbY, transformOrigin: 'top center' }}
              onClick={() => {
                if (!heroZoomed) {
                  scrollToZoomedKeyboard();
                }
              }}
              className="relative z-10 mx-auto w-full max-w-[960px] will-change-transform"
            >
              <HeroWarmup
                disabled={modalOpen || stageOffscreen}
                audioProfile={audioProfile}
                soloBestMs={profile.soloBestMs}
                onRecordSolo={onRecordSolo}
                onPlayRanked={onPlayRanked}
                onActiveChange={setIsTyping}
                onRaceStart={scrollToZoomedKeyboard}
              />
            </motion.div>
          </div>
        </section>
      </div>

      {/* 2. SKY-PERIWINKLE / OBSIDIAN-AMETHYST BAND: VISUAL RULE CARDS + ARCADE BROADCAST */}
      <section className="band-sky py-20 sm:py-24">
        <motion.div
          {...REVEAL}
          className="mx-auto grid max-w-5xl grid-cols-1 items-center gap-10 px-6 lg:grid-cols-12"
        >
          <div className="space-y-6 lg:col-span-5">
            <div className="space-y-2">
              <div className="eyebrow">How it works</div>
              <h2 className="text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
                Three simple rules.
              </h2>
              <p className="text-sm font-medium leading-relaxed text-ink-2">
                Every round finishes in seconds—clean accuracy beats mashing keys.
              </p>
            </div>

            <div className="space-y-3.5">
              {/* Rule 1 Card */}
              <motion.div
                whileHover={{ x: 4 }}
                className="card flex items-center justify-between gap-4 rounded-2xl p-4"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="rounded-md bg-indigo-100 px-1.5 py-0.5 font-mono text-[11px] font-extrabold text-accent dark:bg-[#EBA87B]/18 dark:text-[#F5DFC9]">
                      01
                    </span>
                    <span className="text-sm font-extrabold text-ink">Wait for GO</span>
                  </div>
                  <p className="mt-1 text-xs font-medium text-ink-2">
                    Jumping early freezes you for 0.30s.
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1.5 rounded-xl border border-indigo-100 bg-indigo-50/80 px-2.5 py-2 dark:border-white/8 dark:bg-[#262522]">
                  <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
                  <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
                  <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-emerald-500" />
                  <span className="ml-0.5 font-mono text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                    GO!
                  </span>
                </div>
              </motion.div>

              {/* Rule 2 Card */}
              <motion.div
                whileHover={{ x: 4 }}
                className="card flex items-center justify-between gap-4 rounded-2xl p-4"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="rounded-md bg-rose-100 px-1.5 py-0.5 font-mono text-[11px] font-extrabold text-danger dark:bg-rose-500/22 dark:text-rose-300">
                      02
                    </span>
                    <span className="text-sm font-extrabold text-ink">Stay accurate</span>
                  </div>
                  <p className="mt-1 text-xs font-medium text-ink-2">
                    One wrong key freezes you for 0.25s.
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <span className="mech-cap-stun flex h-9 w-9 items-center justify-center font-mono text-xs font-extrabold">
                    X
                  </span>
                  <span className="inline-flex items-center gap-0.5 rounded-lg bg-rose-100 px-2 py-1 font-mono text-[10px] font-extrabold text-danger dark:bg-rose-500/20 dark:text-rose-300">
                    <Zap className="h-3 w-3" />
                    0.25s
                  </span>
                </div>
              </motion.div>

              {/* Rule 3 Card */}
              <motion.div
                whileHover={{ x: 4 }}
                className="card flex items-center justify-between gap-4 rounded-2xl p-4"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="rounded-md bg-emerald-100 px-1.5 py-0.5 font-mono text-[11px] font-extrabold text-emerald-700 dark:bg-emerald-500/22 dark:text-emerald-300">
                      03
                    </span>
                    <span className="text-sm font-extrabold text-ink">Win 2 rounds</span>
                  </div>
                  <p className="mt-1 text-xs font-medium text-ink-2">
                    Best of 3 wins the duel &amp; climbs your world rank.
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 dark:border-emerald-400/25 dark:bg-emerald-500/12">
                  <Trophy className="h-3.5 w-3.5 text-[#F59E0B]" />
                  <span className="font-mono text-xs font-extrabold text-emerald-700 dark:text-emerald-300">
                    +18 PTS
                  </span>
                </div>
              </motion.div>
            </div>
          </div>

          <div className="lg:col-span-7">
            <LiveDuelPreview />
          </div>
        </motion.div>
      </section>

      {/* 3. ILLUSTRATED 2x2 GAME MODE SHOWCASE BENTO */}
      <section className="py-20 sm:py-24">
        <motion.div {...REVEAL} className="mx-auto max-w-5xl space-y-10 px-6">
          <div className="space-y-1.5">
            <div className="eyebrow">Game Modes</div>
            <h2 className="text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
              Pick how you want to play.
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            {/* Mode 1: Ranked 1v1 */}
            <TiltGlassCard
              onClick={onPlayRanked}
              accentRgb="235, 168, 123"
              className="group p-6"
            >
              <div className="flex h-full flex-col justify-between gap-5">
                <div className="flex items-center justify-between rounded-2xl border border-indigo-200/80 bg-gradient-to-r from-indigo-50 via-white to-sky-50 px-4 py-3.5 dark:border-white/8 dark:from-[#262522] dark:via-[#262522] dark:to-[#22211E]">
                  <div className="flex items-center gap-2">
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-[var(--color-accent-ink)] shadow-xs">
                      <Swords className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="text-xs font-extrabold text-ink">You vs Rival</div>
                      <div className="font-mono text-[11px] font-semibold text-ink-2">
                        Best of 3 · Classic A→Z
                      </div>
                    </div>
                  </div>
                  <span className="rounded-xl bg-accent px-2.5 py-1 font-mono text-xs font-extrabold text-[var(--color-accent-ink)] shadow-xs">
                    RANKED 1v1
                  </span>
                </div>

                <div className="flex items-end justify-between gap-4">
                  <div>
                    <h3 className="text-lg font-extrabold text-ink">Ranked 1v1</h3>
                    <p className="mt-1 text-sm font-medium text-ink-2">
                      Win head-to-head matches to climb World &amp; Country ladders.
                    </p>
                  </div>
                  <span className="btn btn-primary btn-sm shrink-0">
                    Find match
                    <ArrowRight className="h-3.5 w-3.5" />
                  </span>
                </div>
              </div>
            </TiltGlassCard>

            {/* Mode 2: Friend Duel */}
            <TiltGlassCard
              onClick={onOpenCustomDuel}
              accentRgb="235, 168, 123"
              className="group p-6"
            >
              <div className="flex h-full flex-col justify-between gap-5">
                <div className="flex items-center justify-between rounded-2xl border border-rose-200/80 bg-gradient-to-r from-rose-50 via-white to-pink-50 px-4 py-3.5 dark:border-white/8 dark:from-[#262522] dark:via-[#262522] dark:to-[#22211E]">
                  <div className="flex items-center gap-1.5">
                    {['D', 'U', 'E', 'L'].map((ch) => (
                      <span
                        key={ch}
                        className="mech-cap flex h-9 w-9 items-center justify-center font-mono text-xs font-extrabold text-rose-600 dark:text-[#EBA87B]"
                      >
                        {ch}
                      </span>
                    ))}
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-xl bg-rose-100 px-2.5 py-1 font-mono text-xs font-extrabold text-rose-600 dark:bg-white/8 dark:text-[#F5E6D3]">
                    <Link2 className="h-3.5 w-3.5" />
                    Bo3 / Bo5
                  </span>
                </div>

                <div className="flex items-end justify-between gap-4">
                  <div>
                    <h3 className="text-lg font-extrabold text-ink">Friend Duel</h3>
                    <p className="mt-1 text-sm font-medium text-ink-2">
                      Create an instant invite link in Classic, Reverse, or Shuffled.
                    </p>
                  </div>
                  <span className="btn btn-secondary btn-sm shrink-0">
                    Create room
                  </span>
                </div>
              </div>
            </TiltGlassCard>

            {/* Mode 3: Practice Bots */}
            <TiltGlassCard
              onClick={onOpenDojo}
              accentRgb="52, 211, 153"
              className="group p-6"
            >
              <div className="flex h-full flex-col justify-between gap-5">
                <div className="flex items-center justify-between rounded-2xl border border-emerald-200/80 bg-gradient-to-r from-emerald-50 via-white to-teal-50 px-4 py-3.5 dark:border-white/8 dark:from-[#262522] dark:via-[#262522] dark:to-[#22211E]">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500 text-white shadow-xs">
                      <Bot className="h-4 w-4" />
                    </span>
                    <div className="flex h-8 items-end gap-1">
                      {[35, 46, 58, 68, 80, 90, 100].map((h, i) => (
                        <span
                          key={i}
                          className="w-2 rounded-full bg-emerald-400"
                          style={{ height: `${h}%` }}
                        />
                      ))}
                    </div>
                  </div>
                  <span className="rounded-xl bg-emerald-100 px-2.5 py-1 font-mono text-xs font-extrabold text-emerald-700 dark:bg-emerald-500/18 dark:text-emerald-300">
                    7.8s → 3.3s
                  </span>
                </div>

                <div className="flex items-end justify-between gap-4">
                  <div>
                    <h3 className="text-lg font-extrabold text-ink">Practice Bots</h3>
                    <p className="mt-1 text-sm font-medium text-ink-2">
                      Train against 7 rivals from Bronze up to Grandmaster pace.
                    </p>
                  </div>
                  <span className="btn btn-secondary btn-sm shrink-0">
                    Pick a bot
                  </span>
                </div>
              </div>
            </TiltGlassCard>

            {/* Mode 4: Solo Sprint */}
            <TiltGlassCard
              onClick={onStartSoloSprint}
              accentRgb="235, 168, 123"
              className="group p-6"
            >
              <div className="flex h-full flex-col justify-between gap-5">
                <div className="flex items-center justify-between rounded-2xl border border-amber-200/80 bg-gradient-to-r from-amber-50 via-white to-orange-50 px-4 py-3.5 dark:border-white/8 dark:from-[#262522] dark:via-[#262522] dark:to-[#22211E]">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500 text-white shadow-xs">
                      <Timer className="h-4 w-4" />
                    </span>
                    <span className="font-mono text-lg font-extrabold tabular-nums text-ink">
                      {profile.soloBestMs ? formatMs(profile.soloBestMs) : '03.842s'}
                    </span>
                  </div>
                  <span className="rounded-xl bg-amber-100 px-2.5 py-1 font-mono text-xs font-extrabold text-amber-800 dark:bg-[#EBA87B]/18 dark:text-[#F5DFC9]">
                    SOLO PB
                  </span>
                </div>

                <div className="flex items-end justify-between gap-4">
                  <div>
                    <h3 className="text-lg font-extrabold text-ink">Solo Sprint</h3>
                    <p className="mt-1 text-sm font-medium text-ink-2">
                      Shave milliseconds off your personal best on the Solo ladder.
                    </p>
                  </div>
                  <span className="btn btn-secondary btn-sm shrink-0">
                    Run solo
                  </span>
                </div>
              </div>
            </TiltGlassCard>
          </div>
        </motion.div>
      </section>

      {/* 4. SOFT LAVENDER-MINT / OBSIDIAN-EMERALD BAND: STEPPED PODIUM & TIER SHIELDS */}
      <section className="band-lavender py-20 sm:py-24">
        <motion.div {...REVEAL} className="mx-auto max-w-5xl space-y-8 px-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1.5">
              <div className="eyebrow">Leaderboard</div>
              <h2 className="text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
                Ranked by 1v1 wins.
              </h2>
              <p className="text-sm font-medium text-ink-2">
                Climb your Country, Continent, and World ladder—or switch to Solo fastest times.
              </p>
            </div>

            <div className="flex items-center gap-2.5">
              <TierBadge tier={currentTier.tier.name} labelOverride={currentTier.label} />
              <span className="font-mono text-sm font-extrabold text-ink">
                {profile.elo} Rating
              </span>
            </div>
          </div>

          <LeaderboardCard
            profile={profile}
            compact
            onExpand={onOpenLeaderboards}
          />

          {/* Sculpted 7-Tier Rank Shields Showcase */}
          <div className="card rounded-3xl p-6">
            <div className="mb-4 flex items-center justify-between text-xs text-ink-2">
              <span className="font-extrabold text-ink">7 Competitive Tiers</span>
              <span className="font-mono font-bold">
                {currentTier.nextTierElo
                  ? `${currentTier.nextTierElo - profile.elo} pts to next tier`
                  : 'Grandmaster unlocked'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
              {TIERS.map((tier) => {
                const active = tier.name === currentTier.tier.name;
                return (
                  <motion.div
                    key={tier.name}
                    whileHover={{ y: -3, scale: 1.03 }}
                    transition={{ type: 'spring', stiffness: 360, damping: 22 }}
                    className={`flex flex-col items-start rounded-2xl border px-3 py-3 transition ${
                      active
                        ? 'border-indigo-300 bg-indigo-50/95 shadow-xs dark:border-[#EBA87B]/45 dark:bg-[#EBA87B]/12'
                        : 'border-slate-200/80 bg-white/85 hover:border-slate-300 dark:border-white/8 dark:bg-[#262522] dark:hover:border-white/16'
                    }`}
                  >
                    <TierBadge tier={tier.name} size="xs" />
                    <div className="mt-2 font-mono text-xs font-bold text-ink-3">
                      {tier.minElo}+
                    </div>
                  </motion.div>
                );
              })}
            </div>
          </div>
        </motion.div>
      </section>

      {/* 5. VIBRANT BANNER + FOOTER */}
      <section className="py-20">
        <div className="mx-auto max-w-5xl space-y-16 px-6">
          <div className="relative overflow-hidden rounded-3xl border-2 border-white bg-gradient-to-r from-[#5B4CFF] via-[#4F46E5] to-[#0EA5E9] p-8 text-white shadow-[0_8px_0_#3730A3,0_28px_60px_-14px_rgba(91,76,255,0.45)] dark:border-white/10 dark:from-[#262420] dark:via-[#211F1C] dark:to-[#1C1A18] dark:shadow-[0_20px_50px_-14px_rgba(0,0,0,0.75)] sm:p-12">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-12 -top-12 h-56 w-56 rounded-full bg-white/15 blur-2xl dark:bg-[#EBA87B]/12"
            />
            <div className="relative z-10 flex flex-col items-center justify-between gap-6 text-center sm:flex-row sm:text-left">
              <div className="space-y-2">
                <div className="font-mono text-xs font-bold uppercase tracking-widest text-indigo-100 dark:text-[#EBA87B]">
                  Enter the Arena
                </div>
                <h2 className="text-2xl font-extrabold tracking-tight text-white dark:text-[#F5F2EB] sm:text-4xl">
                  Ready for Round 1?
                </h2>
                <p className="text-sm font-medium text-indigo-100 dark:text-[#A6A096]">
                  Jump straight in as a guest and put your country flag on the board.
                </p>
              </div>
              <button
                type="button"
                onClick={onPlayRanked}
                className="btn btn-secondary btn-lg shrink-0"
              >
                Play 1v1 match
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200/90 pt-8 text-sm font-semibold text-ink-2 dark:border-white/10">
            <Logo />
            <div className="flex flex-wrap items-center gap-6">
              <button type="button" onClick={onPlayRanked} className="cursor-pointer transition hover:text-ink">
                Play 1v1
              </button>
              <button type="button" onClick={onOpenCustomDuel} className="cursor-pointer transition hover:text-ink">
                Friend Duel
              </button>
              <button type="button" onClick={onOpenDojo} className="cursor-pointer transition hover:text-ink">
                Practice
              </button>
              <button type="button" onClick={onOpenLeaderboards} className="cursor-pointer transition hover:text-ink">
                Rankings
              </button>
            </div>
          </footer>
        </div>
      </section>
    </div>
  );
}
