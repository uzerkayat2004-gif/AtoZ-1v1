import { navigateTo } from '@devvit/web/client';
import { ExternalLink, Smartphone } from 'lucide-react';
import { REDDIT_APP_STORE_LINKS, sanitizeRedditPermalink } from '../../shared/shareLinks';
import { resolveRuntimeSubredditName } from '../utils/subreddit';

type OpenInRedditAppCardProps = {
  postUrl?: string | null | undefined;
  subredditName?: string | null | undefined;
  compact?: boolean | undefined;
  title?: string | undefined;
  subtitle?: string | undefined;
};

export function OpenInRedditAppCard({
  postUrl,
  subredditName,
  compact = false,
  title = 'Open this in the Reddit app to play',
  subtitle = 'Mobile browsers can block interactive Reddit posts. Open this link in the Reddit app for full-speed typing.',
}: OpenInRedditAppCardProps) {
  const resolvedSubreddit = resolveRuntimeSubredditName(subredditName);
  const targetUrl =
    sanitizeRedditPermalink(postUrl, resolvedSubreddit) ??
    `https://www.reddit.com/r/${resolvedSubreddit}/`;

  const openUrl = (url: string) => {
    try {
      navigateTo(url);
    } catch {
      if (typeof window !== 'undefined') {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    }
  };

  return (
    <div
      className={`rounded-2xl border border-amber-400/40 bg-amber-500/10 text-left ${
        compact ? 'space-y-2 p-3' : 'space-y-3 p-4'
      }`}
      data-testid="open-in-reddit-app-card"
    >
      <div className="flex items-start gap-2.5">
        <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" />
        <div className="min-w-0 space-y-0.5">
          <div className="text-xs font-extrabold text-ink sm:text-sm">{title}</div>
          <p className="text-[11px] font-medium text-ink-2">{subtitle}</p>
        </div>
      </div>

      <button
        type="button"
        onClick={() => openUrl(targetUrl)}
        className="btn btn-primary btn-sm w-full"
        data-testid="open-in-reddit-app-btn"
      >
        <ExternalLink className="h-3.5 w-3.5" />
        Open in Reddit app
      </button>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px] font-bold text-ink-2">
        <span>Get the Reddit app:</span>
        <div className="flex items-center gap-3">
          <a
            href={REDDIT_APP_STORE_LINKS.android}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              e.preventDefault();
              openUrl(REDDIT_APP_STORE_LINKS.android);
            }}
            className="text-accent underline hover:opacity-80"
            data-testid="get-reddit-android-link"
          >
            Android
          </a>
          <a
            href={REDDIT_APP_STORE_LINKS.ios}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              e.preventDefault();
              openUrl(REDDIT_APP_STORE_LINKS.ios);
            }}
            className="text-accent underline hover:opacity-80"
            data-testid="get-reddit-ios-link"
          >
            iOS
          </a>
        </div>
      </div>
    </div>
  );
}
