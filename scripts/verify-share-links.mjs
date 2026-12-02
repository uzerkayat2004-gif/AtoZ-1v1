/**
 * Build-time verification gate (AtoZ v0.0.18 Sections 1 & 2):
 * FAILS the build if:
 *  1. Any client file imports or calls `showShareSheet` (which produces `/r/_/s/` short links to the daily post).
 *  2. Any client/server share or challenge file builds URLs from `window.location.origin`, `window.location.pathname`,
 *     `devvit.net`, or `webview` URLs.
 *  3. Any literal `devvit.net` or `r/_/s/` share URL appears outside `src/shared/shareLinks.ts` blocklist regexes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'src');

const errors = [];

function walkTsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkTsFiles(abs));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      out.push(abs);
    }
  }
  return out;
}

const files = walkTsFiles(SRC_DIR);

for (const file of files) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const content = fs.readFileSync(file, 'utf8');

  // 1. Disallow showShareSheet anywhere in src/
  if (/\bshowShareSheet\b/.test(content)) {
    errors.push(`${rel}: forbidden showShareSheet usage (produces r/_/s/ daily-post short links).`);
  }

  // 2. Disallow building share links from window.location.origin or window.location.pathname
  if (/window\.location\.(origin|pathname|host|hostname)/.test(content)) {
    errors.push(
      `${rel}: forbidden window.location.(origin|pathname|host) usage — share links must use Reddit permalinks.`
    );
  }

  // 3. Disallow literal devvit.net / webview URLs outside shareLinks.ts guard patterns
  if (rel !== 'src/shared/shareLinks.ts') {
    if (/devvit\.net/i.test(content)) {
      errors.push(`${rel}: contains forbidden "devvit.net" reference.`);
    }
    if (/reddit\.com\/r\/_\/s\//i.test(content)) {
      errors.push(`${rel}: contains forbidden Reddit short link "/r/_/s/".`);
    }
    if (/https?:\/\/[^\s"'`]*webview/i.test(content)) {
      errors.push(`${rel}: contains forbidden "webview" URL.`);
    }
  }
}

// 4. Verify shareLinks.ts actually exports the forbidden-URL guard and blocks devvit.net & webview
const shareLinksPath = path.join(SRC_DIR, 'shared', 'shareLinks.ts');
if (!fs.existsSync(shareLinksPath)) {
  errors.push('Missing src/shared/shareLinks.ts canonical share link module.');
} else {
  const shareSrc = fs.readFileSync(shareLinksPath, 'utf8');
  if (!shareSrc.includes('isForbiddenShareUrl') || !shareSrc.includes('devvit\\.net')) {
    errors.push('src/shared/shareLinks.ts must guard against devvit.net URLs.');
  }
  if (!shareSrc.includes('webview')) {
    errors.push('src/shared/shareLinks.ts must guard against webview URLs.');
  }
  if (!shareSrc.includes('Best in the Reddit app')) {
    errors.push('src/shared/shareLinks.ts must include "Best in the Reddit app" in share text.');
  }
}

if (errors.length > 0) {
  console.error(`[verify-share-links] FAILED with ${errors.length} error(s):`);
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(
  `[verify-share-links] OK: ${files.length} source files verified — 0 showShareSheet calls, 0 devvit.net/webview/window.location.origin share links.`
);
