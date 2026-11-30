import { Suspense, lazy } from 'react';
import { motion } from 'framer-motion';
import type { KeyLayoutMode } from '../../shared/types';
import type { RoundPhase } from '../../shared/typingEngine';

const LazyMechanicalKeyboard3D = lazy(() =>
  import('./MechanicalKeyboard3D').then((m) => ({ default: m.MechanicalKeyboard3D }))
);

type KeyRibbonProps = {
  sequence: string[];
  cursor: number;
  rivalCursor?: number | undefined;
  stunned: boolean;
  falseStarted: boolean;
  shakeKey: number;
  layoutMode: KeyLayoutMode;
  phase: RoundPhase;
  stunRemainingRatio?: number | undefined;
  onLetterPress?: ((letter: string) => void) | undefined;
};

function GridRibbon({
  sequence,
  cursor,
  stunned,
  falseStarted,
  shakeKey,
  twoRow,
  phase,
  stunRemainingRatio = 1,
  onLetterPress,
}: {
  sequence: string[];
  cursor: number;
  stunned: boolean;
  falseStarted: boolean;
  shakeKey: number;
  twoRow: boolean;
  phase: RoundPhase;
  stunRemainingRatio: number;
  onLetterPress?: ((letter: string) => void) | undefined;
}) {
  const total = sequence.length;
  const totalRuns = Math.max(1, Math.ceil(total / 26));
  const currentRunZero = Math.min(totalRuns - 1, Math.floor(cursor / 26));
  const sliceStart = currentRunZero * 26;
  const visibleSlice = sequence.slice(sliceStart, sliceStart + 26);
  const finalStretch = phase === 'racing' && total - cursor <= 6;

  return (
    <div
      className={`space-y-2.5 sm:space-y-3 transition-opacity ${
        phase === 'ready' ? 'pointer-events-none opacity-45' : 'opacity-100'
      }`}
    >
      <div
        className={`glass-bezel mx-auto max-w-5xl transition-shadow duration-300 ${
          finalStretch ? 'shadow-[0_24px_60px_-14px_rgba(91,76,255,0.28)]' : ''
        }`}
      >
        <div className="glass-chamber dot-matrix p-2.5 sm:p-4">
          {totalRuns > 1 && (
            <div className="mb-2 flex items-center justify-between px-1 font-mono text-[11px] font-bold text-ink-2">
              <span className="rounded-full bg-indigo-500/12 px-2 py-0.5 text-accent dark:bg-[#EBA87B]/18 dark:text-[#F5DFC9]">
                Run {currentRunZero + 1}/{totalRuns}
              </span>
              <span>
                {cursor} / {total}
              </span>
            </div>
          )}

          <div
            className="grid gap-1 sm:gap-1.5"
            style={{
              gridTemplateColumns: twoRow
                ? 'repeat(7, minmax(0, 1fr))'
                : 'repeat(13, minmax(0, 1fr))',
            }}
          >
            {visibleSlice.map((letter, idx) => {
              const globalIdx = sliceStart + idx;
              const done = globalIdx < cursor;
              const active = globalIdx === cursor && phase !== 'finished';
              const next = globalIdx === cursor + 1 && phase === 'racing';
              const cls = done
                ? 'key-done'
                : active
                  ? stunned
                    ? 'key-stun animate-key-shake'
                    : 'key-active scale-[1.06]'
                  : next
                    ? 'key key-next'
                    : 'key';

              return (
                <motion.button
                  type="button"
                  tabIndex={-1}
                  key={`${globalIdx}-${active ? shakeKey : 's'}`}
                  {...(onLetterPress
                    ? {
                        onPointerDown: (e) => {
                          if (e.pointerType === 'mouse' && e.button !== 0) return;
                          e.preventDefault();
                          onLetterPress(letter);
                        },
                      }
                    : {})}
                  animate={done && globalIdx === cursor - 1 ? { scale: [1.14, 1] } : false}
                  transition={{ duration: 0.12 }}
                  className={`flex touch-manipulation select-none items-center justify-center rounded-xl font-mono font-bold transition-all duration-75 ${
                    onLetterPress ? 'cursor-pointer' : 'cursor-default'
                  } ${
                    twoRow
                      ? 'h-11 text-base sm:h-13 sm:text-lg'
                      : 'h-10 text-sm sm:h-12 sm:text-base'
                  } ${cls}`}
                >
                  {letter}
                </motion.button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="mx-auto flex h-7 max-w-xs flex-col items-center justify-center">
        {stunned ? (
          <div className="w-full space-y-1 text-center">
            <div className="text-xs font-bold text-danger">
              {falseStarted ? 'Too early — frozen 0.30s' : 'Wrong key — frozen 0.25s'}
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-rose-100 dark:bg-rose-950/60">
              <div
                className="h-full rounded-full bg-danger"
                style={{ width: `${Math.max(0, Math.min(100, stunRemainingRatio * 100))}%` }}
              />
            </div>
          </div>
        ) : (
          <div className="truncate whitespace-nowrap font-mono text-xs font-semibold text-ink-2">
            {phase === 'ready'
              ? 'Press SPACE / ENTER or tap START'
              : phase === 'countdown'
                ? 'Get ready — timer starts on GO!'
                : finalStretch
                  ? `FINAL STRETCH · ${cursor}/${total}`
                  : totalRuns > 1
                    ? `RUN ${currentRunZero + 1}/${totalRuns} · ${cursor}/${total}`
                    : `${cursor}/${total}`}
          </div>
        )}
      </div>
    </div>
  );
}

export function KeyRibbon({
  sequence,
  cursor,
  rivalCursor,
  stunned,
  falseStarted,
  shakeKey,
  layoutMode,
  phase,
  stunRemainingRatio = 1,
  onLetterPress,
}: KeyRibbonProps) {
  if (layoutMode === 'qwerty-3d') {
    const total = sequence.length;
    const totalRuns = Math.max(1, Math.ceil(total / 26));
    const currentRun = Math.min(totalRuns, Math.floor(cursor / 26) + 1);
    const runPrefix = totalRuns > 1 ? `RUN ${currentRun}/${totalRuns} · ` : '';
    const spaceLabel =
      phase === 'ready'
        ? 'PRESS START TO RACE'
        : phase === 'countdown'
          ? 'GET READY — WAIT FOR GO'
          : stunned
            ? 'WRONG KEY · 0.25s'
            : `${runPrefix}[${sequence[cursor] ?? 'Z'}] · ${cursor}/${total}`;

    return (
      <Suspense
        fallback={
          <GridRibbon
            sequence={sequence}
            cursor={cursor}
            stunned={stunned}
            falseStarted={falseStarted}
            shakeKey={shakeKey}
            twoRow
            phase={phase}
            stunRemainingRatio={stunRemainingRatio}
            onLetterPress={onLetterPress}
          />
        }
      >
        <div
          className={`space-y-2.5 transition-opacity ${
            phase === 'ready' ? 'pointer-events-none opacity-45' : 'opacity-100'
          }`}
        >
          <LazyMechanicalKeyboard3D
            sequence={sequence}
            cursor={cursor}
            rivalCursor={rivalCursor}
            active={phase !== 'finished'}
            running={phase === 'racing'}
            stunned={stunned}
            shakeKey={shakeKey}
            spaceLabel={spaceLabel}
            onLetterPress={onLetterPress}
          />

          {stunned && (
            <div className="mx-auto max-w-xs space-y-1 text-center">
              <div className="text-xs font-bold text-danger">
                {falseStarted ? 'Too early — frozen 0.30s' : 'Wrong key — frozen 0.25s'}
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-rose-100 dark:bg-rose-950/60">
                <div
                  className="h-full rounded-full bg-danger"
                  style={{ width: `${Math.max(0, Math.min(100, stunRemainingRatio * 100))}%` }}
                />
              </div>
            </div>
          )}
        </div>
      </Suspense>
    );
  }

  return (
    <GridRibbon
      sequence={sequence}
      cursor={cursor}
      stunned={stunned}
      falseStarted={falseStarted}
      shakeKey={shakeKey}
      twoRow={layoutMode === 'two-row'}
      phase={phase}
      stunRemainingRatio={stunRemainingRatio}
      onLetterPress={onLetterPress}
    />
  );
}
