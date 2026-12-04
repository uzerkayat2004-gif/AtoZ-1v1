import { context } from '@devvit/web/client';

export const FALLBACK_SUBREDDIT = 'atoz_1v1_dev';

/**
 * Resolves the active Reddit subreddit name from an explicit value (e.g. init.subredditName)
 * first, then Devvit's runtime `context.subredditName`, falling back to `atoz_1v1_dev`
 * only as the very last resort outside Reddit.
 */
export function resolveRuntimeSubredditName(preferred?: string | null | undefined): string {
  const cleanPreferred = preferred?.trim().replace(/^r\//i, '');
  if (cleanPreferred) return cleanPreferred;
  try {
    const fromContext = context?.subredditName?.trim().replace(/^r\//i, '');
    if (fromContext) return fromContext;
  } catch {
    // Context unavailable outside Devvit runtime
  }
  return FALLBACK_SUBREDDIT;
}
