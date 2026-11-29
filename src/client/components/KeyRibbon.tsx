import { motion } from 'framer-motion';
import type { KeyLayoutMode } from '@/shared/types';
import { MechanicalKeyboard3D } from './MechanicalKeyboard3D';

interface KeyRibbonProps {
  sequence: string[];
  cursor: number;
  rivalCursor?: number;
  stunned: boolean;
  falseStarted: boolean;
  shakeKey: number;
  layoutMode: KeyLayoutMode;
  phase: 'countdown' | 'racing' | 'finished';
  stunRemainingRatio?: number;
  onLetterPress?: (letter: string) => void;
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
  const finalStretch = phase === 'racing' && cursor >= 20;

  if (layoutMode === 'qwerty-3d') {
    const spaceLabel =
      phase === 'countdown'
        ? 'HANDS ON HOME ROW — WAIT FOR GO!'
        : stunned
          ? falseStarted
            ? 'TOO EARLY! FROZEN 0.30s'
            : 'WRONG KEY! FROZEN 0.25s'
          : `TARGET KEY: [ ${sequence[cursor] ?? 'Z'} ]  ·  ${cursor} / 26`;

    return (
      <div className="space-y-4">
        <MechanicalKeyboard3D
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
          <div className="mx-auto max-w-xs space-y-1.5 text-center">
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
    );
  }

  const twoRow = layoutMode === 'two-row';

  return (
    <div className="space-y-5">
      <div
        className={`glass-bezel mx-auto max-w-5xl transition-shadow duration-300 ${
          finalStretch
            ? 'shadow-[0_32px_80px_-14px_rgba(91,76,255,0.28)]'
            : ''
        }`}
      >
        <div className="glass-chamber dot-matrix p-4 sm:p-5">
          <div
            className={`grid gap-1.5 sm:gap-2 ${twoRow ? '' : 'grid-cols-13 xl:grid-cols-26'}`}
            style={twoRow ? { gridTemplateColumns: 'repeat(13, minmax(0, 1fr))' } : undefined}
          >
            {sequence.map((letter, idx) => {
              const done = idx < cursor;
              const active = idx === cursor && phase !== 'finished';
              const next = idx === cursor + 1 && phase === 'racing';
              const cls = done
                ? 'key-done'
                : active
                  ? stunned
                    ? 'key-stun animate-key-shake'
                    : 'key-active scale-[1.07]'
                  : next
                    ? 'key key-next'
                    : 'key';
              return (
                <motion.button
                  type="button"
                  key={`${idx}-${active ? shakeKey : 's'}`}
                  onClick={onLetterPress ? () => onLetterPress(letter) : undefined}
                  animate={done && idx === cursor - 1 ? { scale: [1.16, 1] } : undefined}
                  transition={{ duration: 0.14 }}
                  className={`flex select-none items-center justify-center rounded-xl font-mono font-bold transition-all duration-75 ${
                    onLetterPress ? 'cursor-pointer' : 'cursor-default'
                  } ${
                    twoRow ? 'h-14 text-lg sm:h-16 sm:text-xl' : 'h-12 text-base sm:h-14'
                  } ${cls}`}
                >
                  {letter}
                </motion.button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="mx-auto flex h-8 max-w-xs flex-col items-center justify-center">
        {stunned ? (
          <div className="w-full space-y-2 text-center">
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
          <div className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400">
            {phase === 'countdown'
              ? 'Hands ready — wait for GO'
              : finalStretch
                ? `FINAL STRETCH · ${cursor} / 26`
                : `${cursor} / 26`}
          </div>
        )}
      </div>
    </div>
  );
}
