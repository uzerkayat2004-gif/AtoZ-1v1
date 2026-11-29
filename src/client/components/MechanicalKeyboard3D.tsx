import { useMemo, type ReactNode } from 'react';
import { motion } from 'framer-motion';

const QWERTY_ROW_1 = ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'];
const QWERTY_ROW_2 = ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'];
const QWERTY_ROW_3 = ['Z', 'X', 'C', 'V', 'B', 'N', 'M'];

interface MechanicalKeyboard3DProps {
  sequence: string[];
  cursor: number;
  rivalCursor?: number;
  active: boolean; // whether race/duel hasn't finished yet
  running: boolean;
  stunned: boolean;
  shakeKey: number;
  spaceLabel?: string;
  onLetterPress?: (letter: string) => void;
  onReset?: () => void;
  onSpaceClick?: () => void;
  topSlot?: ReactNode;
  bottomSlot?: ReactNode;
}

/**
 * Authentic 65% Custom 3D Mechanical Keyboard Chassis:
 * - Sculpted aluminum-white (Light) & gunmetal-indigo (Dark) 3D case with front chin lip, hex corner screws, & USB-C port
 * - Integrated top sequence ribbon (A -> Z tracker + optional rival marker) so eye tracking is instant
 * - Staggered QWERTY spherical 3D keycaps with F/J homing bars, novelty ESC/ENTER caps,
 *   RGB switch plate underglow, clickable keycaps, and physical spring-compression on hit!
 */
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
  const completedSet = useMemo(
    () => new Set(sequence.slice(0, cursor)),
    [sequence, cursor]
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
        key={`${letter}-${isTarget ? shakeKey : 'idle'}`}
        onClick={onLetterPress ? () => onLetterPress(letter) : undefined}
        whileTap={{ y: 3 }}
        animate={isJustHit ? { y: [4, 3] } : undefined}
        transition={{ duration: 0.09 }}
        className={`relative flex h-11 flex-1 select-none flex-col items-center justify-center font-mono text-sm font-extrabold sm:h-13 sm:text-base ${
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
            className="pointer-events-none absolute -top-1.5 right-1.5 h-2 w-2 animate-ping rounded-full bg-amber-300"
          />
        )}
      </motion.button>
    );
  };

  return (
    <div
      className="mx-auto w-full max-w-4xl"
      style={{ perspective: '1400px' }}
    >
      <div
        className="mech-case-outer p-4 sm:p-6"
        style={{
          transform: 'rotateX(7deg)',
          transformOrigin: 'center bottom',
        }}
      >
        {/* Top Anodized USB-C Port & Precision Corner Screws */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-1.5 left-1/2 h-1.5 w-14 -translate-x-1/2 rounded-t-md bg-slate-300 shadow-inner dark:bg-[#32302C]"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-3.5 top-3.5 h-2 w-2 rounded-full border border-slate-300 bg-slate-200 shadow-inner dark:border-white/12 dark:bg-[#161513]"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-3.5 top-3.5 h-2 w-2 rounded-full border border-slate-300 bg-slate-200 shadow-inner dark:border-white/12 dark:bg-[#161513]"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-3.5 left-3.5 h-2 w-2 rounded-full border border-slate-300 bg-slate-200 shadow-inner dark:border-white/12 dark:bg-[#161513]"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-3.5 right-3.5 h-2 w-2 rounded-full border border-slate-300 bg-slate-200 shadow-inner dark:border-white/12 dark:bg-[#161513]"
        />

        {/* Integrated Top Display Bezel Slot (Live Robot Duel HUD / Timer / Status) */}
        {topSlot && <div className="mb-3.5 px-1">{topSlot}</div>}

        {/* Built-In 26-Pip Sequence Strip (Instant Eye Reference + Live Rival Dot!) */}
        <div className="mb-3.5 flex items-center justify-between gap-0.5 rounded-2xl border border-indigo-100/90 bg-white/85 px-2.5 py-2 shadow-inner dark:border-white/8 dark:bg-[#161513] sm:gap-1 sm:px-3.5">
          {sequence.map((ch, idx) => {
            const done = idx < cursor;
            const cur = idx === cursor && active;
            const isRivalHere =
              rivalCursor !== undefined &&
              rivalCursor > 0 &&
              Math.min(25, rivalCursor - 1) === idx;
            return (
              <span
                key={`seq-${idx}`}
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

        {/* Recessed RGB Mechanical Switch Plate */}
        <div className="mech-plate-well space-y-2 p-2.5 sm:space-y-2.5 sm:p-3.5">
          {/* ROW 1: ESC + Q..P + BACKSPACE */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={onReset}
              title="Reset (Esc)"
              className="mech-cap-novelty-coral flex h-11 w-12 shrink-0 cursor-pointer items-center justify-center font-mono text-[11px] font-extrabold tracking-tight transition hover:brightness-105 active:translate-y-0.5 sm:h-13 sm:w-15"
            >
              ESC
            </button>
            {QWERTY_ROW_1.map(renderAlphaCap)}
            <div className="mech-cap-mod hidden h-11 w-14 shrink-0 select-none items-center justify-center font-mono text-xs font-bold sm:flex sm:h-13 sm:w-16">
              ⌫
            </div>
          </div>

          {/* ROW 2: TAB + A..L + ENTER */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            <div className="mech-cap-mod hidden h-11 w-14 shrink-0 select-none items-center justify-center font-mono text-[11px] font-bold sm:flex sm:h-13 sm:w-17">
              TAB
            </div>
            <div className="flex flex-1 items-center gap-1.5 px-1 sm:gap-2 sm:px-0">
              {QWERTY_ROW_2.map(renderAlphaCap)}
            </div>
            <button
              type="button"
              onClick={onSpaceClick}
              className="mech-cap-novelty-amber hidden h-11 w-16 shrink-0 cursor-pointer items-center justify-center font-mono text-[11px] font-extrabold transition hover:brightness-105 active:translate-y-0.5 sm:flex sm:h-13 sm:w-20"
            >
              ENTER ↵
            </button>
          </div>

          {/* ROW 3: SHIFT + Z..M + SHIFT */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            <div className="mech-cap-mod hidden h-11 w-18 shrink-0 select-none items-center justify-center font-mono text-[11px] font-bold sm:flex sm:h-13 sm:w-22">
              SHIFT
            </div>
            <div className="flex flex-1 items-center gap-1.5 px-4 sm:gap-2 sm:px-1">
              {QWERTY_ROW_3.map(renderAlphaCap)}
            </div>
            <div className="mech-cap-mod hidden h-11 w-20 shrink-0 select-none items-center justify-center font-mono text-[11px] font-bold sm:flex sm:h-13 sm:w-25">
              SHIFT
            </div>
          </div>

          {/* ROW 4: MODIFIERS + SCULPTED 6.25u 3D SPACEBAR */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            <div className="mech-cap-mod hidden h-10 w-13 shrink-0 select-none items-center justify-center font-mono text-[10px] font-bold sm:flex sm:h-12 sm:w-15">
              CTRL
            </div>
            <div className="mech-cap-mod hidden h-10 w-12 shrink-0 select-none items-center justify-center font-mono text-[10px] font-bold sm:flex sm:h-12 sm:w-14">
              CMD
            </div>
            <div className="mech-cap-mod flex h-10 w-12 shrink-0 select-none items-center justify-center font-mono text-[10px] font-bold sm:h-12 sm:w-14">
              ALT
            </div>

            <button
              type="button"
              onClick={onSpaceClick}
              className="mech-cap flex h-10 flex-1 cursor-pointer items-center justify-center font-mono text-[11px] font-bold tracking-wider text-slate-500 transition hover:text-accent active:translate-y-0.5 dark:text-[#C8B6A2] sm:h-12 sm:text-xs"
            >
              <span className="relative z-10 flex items-center gap-2">
                <span className="h-1 w-8 rounded-full bg-indigo-200 dark:bg-[#EBA87B]/35" />
                <span>{spaceLabel}</span>
                <span className="h-1 w-8 rounded-full bg-indigo-200 dark:bg-[#EBA87B]/35" />
              </span>
            </button>

            <div className="mech-cap-mod flex h-10 w-12 shrink-0 select-none items-center justify-center font-mono text-[10px] font-bold sm:h-12 sm:w-14">
              FN
            </div>
            <div className="mech-cap-mod hidden h-10 w-14 shrink-0 select-none items-center justify-center gap-1 font-mono text-[10px] font-bold sm:flex sm:h-12 sm:w-16">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              1v1
            </div>
          </div>
        </div>

        {/* Optional Bottom Footer Inside Chassis */}
        {bottomSlot && <div className="mt-4 px-1">{bottomSlot}</div>}
      </div>
    </div>
  );
}
