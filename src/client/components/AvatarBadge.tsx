import { useState } from 'react';
import { Bot } from 'lucide-react';

type AvatarBadgeProps = {
  username: string;
  snoovatarUrl?: string | null | undefined;
  isBot?: boolean | undefined;
  size?: 'xs' | 'sm' | 'md' | 'lg' | undefined;
  showPrefix?: boolean | undefined;
};

export function AvatarCircle({
  username,
  snoovatarUrl,
  isBot = false,
  size = 'sm',
}: {
  username: string;
  snoovatarUrl?: string | null | undefined;
  isBot?: boolean | undefined;
  size?: 'xs' | 'sm' | 'md' | 'lg' | undefined;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  const dim =
    size === 'xs'
      ? 'h-5 w-5 text-[10px]'
      : size === 'sm'
        ? 'h-7 w-7 text-xs'
        : size === 'md'
          ? 'h-9 w-9 text-sm'
          : 'h-12 w-12 text-base';

  if (isBot) {
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center rounded-full border border-amber-300/60 bg-amber-500/15 text-amber-700 dark:border-[#EBA87B]/40 dark:bg-[#EBA87B]/20 dark:text-[#F5DFC9] ${dim}`}
        aria-label="Bot player"
      >
        <Bot className={size === 'xs' ? 'h-3 w-3' : size === 'sm' ? 'h-4 w-4' : 'h-5 w-5'} />
      </span>
    );
  }

  if (snoovatarUrl && !imgFailed) {
    return (
      <img
        src={snoovatarUrl}
        alt={`u/${username}`}
        onError={() => setImgFailed(true)}
        className={`shrink-0 rounded-full border border-slate-200 bg-white object-cover dark:border-white/15 dark:bg-[#262522] ${dim}`}
      />
    );
  }

  const initial = (username[0] ?? 'R').toUpperCase();
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full border border-indigo-200/80 bg-indigo-50 font-mono font-bold text-accent dark:border-[#EBA87B]/35 dark:bg-[#2A2622] dark:text-[#F5DFC9] ${dim}`}
      aria-hidden="true"
    >
      {initial}
    </span>
  );
}

export function AvatarBadge({
  username,
  snoovatarUrl,
  isBot = false,
  size = 'sm',
  showPrefix = false,
}: AvatarBadgeProps) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <AvatarCircle username={username} snoovatarUrl={snoovatarUrl} isBot={isBot} size={size} />
      <span className="truncate font-semibold text-ink">
        {showPrefix && !isBot ? `u/${username}` : username}
      </span>
      {isBot && (
        <span className="shrink-0 rounded-md border border-amber-400/50 bg-amber-400/15 px-1.5 py-0.5 font-mono text-[10px] font-extrabold uppercase tracking-wide text-amber-700 dark:border-[#EBA87B]/45 dark:bg-[#EBA87B]/18 dark:text-[#F5DFC9]">
          BOT
        </span>
      )}
    </span>
  );
}
