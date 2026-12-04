import { context } from '@devvit/web/client';
import { useState } from 'react';
import { Bot } from 'lucide-react';

type AvatarBadgeProps = {
  username: string;
  snoovatarUrl?: string | null | undefined;
  isBot?: boolean | undefined;
  size?: 'xs' | 'sm' | 'md' | 'lg' | undefined;
  showPrefix?: boolean | undefined;
};

function resolveContextSnoovatar(username: string): string | null {
  try {
    if (
      context?.username &&
      context.username.toLowerCase() === username.toLowerCase() &&
      typeof context.snoovatar === 'string' &&
      context.snoovatar.trim().length > 0
    ) {
      return context.snoovatar.trim();
    }
  } catch {
    // Context may be unavailable in non-Devvit environments
  }
  return null;
}

function DefaultRedditAvatar({ dim, label }: { dim: string; label: string }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-orange-500/40 bg-[#FF4500] shadow-xs ${dim}`}
      aria-label={label}
    >
      <svg viewBox="0 0 32 32" className="h-full w-full" aria-hidden="true">
        <circle cx="16" cy="16" r="16" fill="#FF4500" />
        <path
          d="M16 10.5L18.6 5.6L22.5 6.4"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="23.4" cy="6.6" r="1.8" fill="#FFFFFF" />
        <circle cx="7.4" cy="16.2" r="2.6" fill="#FFFFFF" />
        <circle cx="24.6" cy="16.2" r="2.6" fill="#FFFFFF" />
        <ellipse cx="16" cy="18.2" rx="8.8" ry="6.7" fill="#FFFFFF" />
        <circle cx="12.6" cy="17.2" r="1.5" fill="#FF4500" />
        <circle cx="19.4" cy="17.2" r="1.5" fill="#FF4500" />
        <path
          d="M12.3 21.1C13.4 22.3 18.6 22.3 19.7 21.1"
          fill="none"
          stroke="#FF4500"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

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
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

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

  const trimmed = snoovatarUrl?.trim() ? snoovatarUrl.trim() : null;
  const activeUrl = trimmed ?? resolveContextSnoovatar(username);

  if (activeUrl && failedUrl !== activeUrl) {
    return (
      <img
        src={activeUrl}
        alt={`u/${username}`}
        onError={() => setFailedUrl(activeUrl)}
        className={`shrink-0 rounded-full border border-slate-200 bg-white object-cover dark:border-white/15 dark:bg-[#262522] ${dim}`}
      />
    );
  }

  return <DefaultRedditAvatar dim={dim} label={`u/${username}`} />;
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
      <span className="break-words text-xs font-semibold leading-tight text-ink sm:text-sm">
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
