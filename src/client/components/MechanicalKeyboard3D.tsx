import { useMemo, type ReactNode } from 'react';
import { motion } from 'framer-motion';

const QWERTY_ROW_1 = ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'];
const QWERTY_ROW_2 = ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'];
const QWERTY_ROW_3 = ['Z', 'X', 'C', 'V', 'B', 'N', 'M'];

type MechanicalKeyboard3DProps = {
  sequence: string[];
  cursor: number;
  rivalCursor?: number | undefined;
  active: boolean;
  running: boolean;
  stunned: boolean;
  shakeKey: number;
  spaceLabel?: string | undefined;
  onLetterPress?: ((letter: string) => void) | undefined;
  onReset?: (() => void) | undefined;
  onSpaceClick?: (() => void) | undefined;
  topSlot?: ReactNode | undefined;
  bottomSlot?: ReactNode | undefined;
};

export function MechanicalKeyboard3D({
  sequence,
  cursor,
  rivalCursor,
  active,
  running,
  stunned,
  shakeKey,
  spaceLabel = 'A → Z  CUSTOM MECHANICAL',
  onLetterPress,
  onReset,
  onSpaceClick,
  topSlot,
  bottomSlot,
}: MechanicalKeyboard3DProps) {
  const totalRuns = Math.max(1, Math.ceil(sequence.length / 26));
  const currentRunZero = Math.min(totalRuns - 1, Math.floor(cursor / 26));
  const sliceStart = currentRunZero * 26;
  const visibleSlice = useMemo(
    () => sequence.slice(sliceStart, sliceStart + 26),
    [sequence, sliceStart]
  );
  const localCursor = Math.max(0, cursor - sliceStart);

  const completedSet = useMemo(
    () => new Set(visibleSlice.slice(0, localCursor)),
    [visibleSlice, localCursor]
  );

  const targetLetter = active ? sequence[cursor] : undefined;
  const nextLetter = running && active ? sequence[cursor + 1] : undefined;
  const justHitLetter = cursor > 0 ? sequence[cursor - 1] : undefined;
  const rivalTargetLetter =
    running && active && rivalCursor !== undefined && rivalCursor < sequence.length
      ? sequence[rivalCursor]
      : undefined;

  const renderAlphaCap = (letter: string) => {
    const isTarget = letter === targetLetter;
    const isNext = letter === nextLetter;
    const isDone = completedSet.has(letter) && !isTarget;
    const isJustHit = letter === justHitLetter && running;
    const isRivalTarget = letter === rivalTargetLetter && !isTarget;
    const isHoming = letter === 'F' || letter === 'J';

    let cls = 'mech-cap';
    if (isDone) {
      cls = 'mech-cap-done';
    } else if (isTarget && stunned) {
      cls = 'mech-cap-stun animate-key-shake';
    } else if (isTarget) {
      cls = 'mech-cap-active';
    } else if (isNext) {
      cls = 'mech-cap-next';
    }
    if (isRivalTarget) {
      cls += ' mech-cap-rival';
    }

    return (
      <motion.button
        type="button"
        tabIndex={-1}
        key={`${letter}-${isTarget ? shakeKey : 'idle'}`}
        {...(onLetterPress
          ? {
              onPointerDown: (e) => {
                if (e.pointerType === 'mouse' && e.button !== 0) return;
                e.preventDefault();
                onLetterPress(letter);
              },
            }
          : {})}
        whileTap={{ y: 3 }}
        animate={isJustHit ? { y: [4, 3] } : false}
        transition={{ duration: 0.09 }}
        className={`relative flex h-10 flex-1 touch-manipulation select-none flex-col items-center justify-center font-mono text-sm font-extrabold sm:h-12 sm:text-base ${
          onLetterPress ? 'cursor-pointer' : 'cursor-default'
        } ${cls}`}
      >
        <span className="relative z-10">{letter}</span>
        {isHoming && (
          <span
            aria-hidden="true"
            className={`relative z-10 mt-0.5 h-[2px] w-3 rounded-full ${
              isTarget
                ? 'bg-white/80'
                : isDone
                  ? 'bg-emerald-600/60 dark:bg-emerald-300/60'
                  : 'bg-slate-400/70 dark:bg-slate-400/50'
            }`}
          />
        )}
        {isTarget && !stunned && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -top-1 right-1 h-2 w-2 animate-ping motion-reduce:hidden rounded-full bg-amber-300"
          />
        )}
      </motion.button>
    );
  };

  return (
    <div className="mx-auto w-full max-w-4xl" style={{ perspective: '1400px' }}>
      <div
        className="mech-case-outer p-3 sm:p-5"
        style={{
          transform: 'rotateX(6deg)',
          transformOrigin: 'center bottom',
        }}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-1.5 left-1/2 h-1.5 w-14 -translate-x-1/2 rounded-t-md bg-slate-300 shadow-inner dark:bg-[#32302C]"
        />

        {topSlot && <div className="mb-3 px-1">{topSlot}</div>}

        <div className="mb-3 flex items-center justify-between gap-0.5 rounded-2xl border border-indigo-100/90 bg-white/85 px-2 py-1.5 shadow-inner dark:border-white/8 dark:bg-[#161513] sm:gap-1 sm:px-3">
          {visibleSlice.map((ch, idx) => {
            const globalIdx = sliceStart + idx;
            const done = globalIdx < cursor;
            const cur = globalIdx === cursor && active;
            const isRivalHere =
              rivalCursor !== undefined &&
              rivalCursor > sliceStart &&
              rivalCursor <= sliceStart + 26 &&
              rivalCursor - 1 === globalIdx;
            return (
              <span
                key={`seq-${globalIdx}`}
                className={`relative flex h-6 flex-1 items-center justify-center rounded-md font-mono text-[11px] font-bold transition-all sm:text-xs ${
                  done
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                    : cur
                      ? stunned
                        ? 'scale-110 bg-[#FF4D6D] text-white shadow-xs'
                        : 'scale-110 bg-accent text-[var(--color-accent-ink)] shadow-xs'
                      : 'text-slate-400 dark:text-[#6E6A62]'
                }`}
              >
                {ch}
                {isRivalHere && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute -bottom-1 left-1/2 h-1.5 w-3 -translate-x-1/2 rounded-full bg-[#FF4D6D] shadow-[0_0_6px_rgba(255,77,109,0.8)]"
                  />
                )}
              </span>
            );
          })}
        </div>

        <div className="mech-plate-well space-y-1.5 p-2 sm:space-y-2 sm:p-3">
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              tabIndex={-1}
              onClick={onReset}
              title="Leave"
              className="mech-cap-novelty-coral flex h-10 w-11 shrink-0 cursor-pointer items-center justify-center font-mono text-[10px] font-extrabold tracking-tight transition hover:brightness-105 active:translate-y-0.5 sm:h-12 sm:w-14"
            >
              ESC
            </button>
            {QWERTY_ROW_1.map(renderAlphaCap)}
            <div className="mech-cap-mod hidden h-10 w-12 shrink-0 select-none items-center justify-center font-mono text-xs font-bold sm:flex sm:h-12 sm:w-14">
              ⌫
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <div className="mech-cap-mod hidden h-10 w-12 shrink-0 select-none items-center justify-center font-mono text-[10px] font-bold sm:flex sm:h-12 sm:w-16">
              TAB
            </div>
            <div className="flex flex-1 items-center gap-1.5 px-1 sm:gap-2 sm:px-0">
              {QWERTY_ROW_2.map(renderAlphaCap)}
            </div>
            <button
              type="button"
              tabIndex={-1}
              onClick={onSpaceClick}
              className="mech-cap-novelty-amber hidden h-10 w-14 shrink-0 cursor-pointer items-center justify-center font-mono text-[10px] font-extrabold transition hover:brightness-105 active:translate-y-0.5 sm:flex sm:h-12 sm:w-18"
            >
              ENTER ↵
            </button>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <div className="mech-cap-mod hidden h-10 w-16 shrink-0 select-none items-center justify-center font-mono text-[10px] font-bold sm:flex sm:h-12 sm:w-20">
              SHIFT
            </div>
            <div className="flex flex-1 items-center gap-1.5 px-4 sm:gap-2 sm:px-1">
              {QWERTY_ROW_3.map(renderAlphaCap)}
            </div>
            <div className="mech-cap-mod hidden h-10 w-18 shrink-0 select-none items-center justify-center font-mono text-[10px] font-bold sm:flex sm:h-12 sm:w-22">
              SHIFT
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <div className="mech-cap-mod hidden h-9 w-12 shrink-0 select-none items-center justify-center font-mono text-[10px] font-bold sm:flex sm:h-11 sm:w-14">
              CTRL
            </div>
            <div className="mech-cap-mod hidden h-9 w-11 shrink-0 select-none items-center justify-center font-mono text-[10px] font-bold sm:flex sm:h-11 sm:w-12">
              CMD
            </div>
            <div className="mech-cap-mod flex h-9 w-11 shrink-0 select-none items-center justify-center font-mono text-[10px] font-bold sm:h-11 sm:w-12">
              ALT
            </div>

            <button
              type="button"
              tabIndex={-1}
              onClick={onSpaceClick}
              className="mech-cap flex h-9 min-w-0 flex-1 cursor-pointer items-center justify-center overflow-hidden px-2 font-mono text-[10px] font-bold tracking-normal text-slate-500 transition hover:text-accent active:translate-y-0.5 dark:text-[#C8B6A2] sm:h-11 sm:text-xs sm:tracking-wider"
            >
              <span className="relative z-10 flex min-w-0 items-center justify-center gap-2">
                <span className="hidden h-1 w-6 shrink-0 rounded-full bg-indigo-200 dark:bg-[#EBA87B]/35 sm:inline-block" />
                <span className="truncate whitespace-nowrap">{spaceLabel}</span>
                <span className="hidden h-1 w-6 shrink-0 rounded-full bg-indigo-200 dark:bg-[#EBA87B]/35 sm:inline-block" />
              </span>
            </button>

            <div className="mech-cap-mod flex h-9 w-11 shrink-0 select-none items-center justify-center font-mono text-[10px] font-bold sm:h-11 sm:w-12">
              FN
            </div>
            <div className="mech-cap-mod hidden h-9 w-12 shrink-0 select-none items-center justify-center gap-1 font-mono text-[10px] font-bold sm:flex sm:h-11 sm:w-14">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              1v1
            </div>
          </div>
        </div>

        {bottomSlot && <div className="mt-3 px-1">{bottomSlot}</div>}
      </div>
    </div>
  );
}
