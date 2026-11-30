import { getTierInfo, isPlaced, formatPlacementLabel } from '../../shared/elo';
import { getCountryByCode } from '../../shared/countries';
import { formatMs } from './typingEngine';

export type ShareCardParams = {
  username: string;
  snoovatarUrl?: string | null | undefined;
  countryCode?: string | undefined;
  challengeName: string;
  timeMs: number | null;
  rankToday?: number | null | undefined;
  totalPlayers?: number | undefined;
  eloAfter?: number | undefined;
  eloDelta?: number | undefined;
  rankedMatchesPlayed?: number | undefined;
  streak: number;
  ghostsBeaten?: number | undefined;
  ghostsTotal?: number | undefined;
  postNumber: number;
  theme: 'light' | 'dark';
};

async function loadImageSafe(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 1800);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

export async function renderShareCardBlob(params: ShareCardParams): Promise<Blob> {
  const width = 960;
  const height = 560;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D unavailable');
  }

  const dark = params.theme === 'dark';
  const bg = dark ? '#141312' : '#F5F7FF';
  const cardBg = dark ? '#1E1D1B' : '#FFFFFF';
  const subBg = dark ? '#262522' : '#EFF3FC';
  const borderCol = dark ? 'rgba(255,246,235,0.12)' : 'rgba(91,76,255,0.18)';
  const ink = dark ? '#F5F2EB' : '#0F172A';
  const inkMuted = dark ? '#A6A096' : '#475569';
  const accent = dark ? '#EBA87B' : '#5B4CFF';
  const winCol = dark ? '#34D399' : '#22C55E';
  const dangerCol = dark ? '#F87171' : '#FF4D6D';

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Subtle dot-matrix grid
  ctx.fillStyle = dark ? 'rgba(255,246,235,0.06)' : 'rgba(15,23,42,0.06)';
  for (let gx = 24; gx < width; gx += 28) {
    for (let gy = 24; gy < height; gy += 28) {
      ctx.beginPath();
      ctx.arc(gx, gy, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Outer card frame
  drawRoundedRect(ctx, 32, 32, width - 64, height - 64, 30);
  ctx.fillStyle = cardBg;
  ctx.fill();
  ctx.strokeStyle = borderCol;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Top Header Row: Brand + Day N
  ctx.fillStyle = accent;
  ctx.font = '800 22px "Geist Mono", monospace';
  ctx.fillText('AtoZ 1v1', 64, 86);

  const dayBadgeText = `AtoZ Day ${params.postNumber}`;
  ctx.font = '700 18px "Geist Mono", monospace';
  const dayW = ctx.measureText(dayBadgeText).width + 32;
  drawRoundedRect(ctx, width - 64 - dayW, 56, dayW, 38, 19);
  ctx.fillStyle = subBg;
  ctx.fill();
  ctx.fillStyle = accent;
  ctx.fillText(dayBadgeText, width - 64 - dayW + 16, 81);

  // Player identity row
  const avatarImg = params.snoovatarUrl ? await loadImageSafe(params.snoovatarUrl) : null;
  const ax = 64;
  const ay = 114;
  const aSize = 64;

  ctx.save();
  ctx.beginPath();
  ctx.arc(ax + aSize / 2, ay + aSize / 2, aSize / 2, 0, Math.PI * 2);
  ctx.clip();
  if (avatarImg) {
    ctx.drawImage(avatarImg, ax, ay, aSize, aSize);
  } else {
    ctx.fillStyle = '#FF4500';
    ctx.fillRect(ax, ay, aSize, aSize);
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.ellipse(ax + 32, ay + 36, 17, 13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FF4500';
    ctx.beginPath();
    ctx.arc(ax + 25, ay + 34, 3, 0, Math.PI * 2);
    ctx.arc(ax + 39, ay + 34, 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  const country = getCountryByCode(params.countryCode);
  ctx.fillStyle = ink;
  ctx.font = '800 28px "Outfit", system-ui, sans-serif';
  ctx.fillText(`${country.flag} u/${params.username}`, ax + aSize + 20, ay + 32);

  ctx.fillStyle = inkMuted;
  ctx.font = '700 19px "Outfit", system-ui, sans-serif';
  ctx.fillText(params.challengeName, ax + aSize + 20, ay + 60);

  // Main Center Score Panel
  drawRoundedRect(ctx, 64, 204, width - 128, 162, 22);
  ctx.fillStyle = subBg;
  ctx.fill();

  ctx.fillStyle = inkMuted;
  ctx.font = '700 16px "Geist Mono", monospace';
  ctx.fillText('OFFICIAL RESULT', 92, 240);

  ctx.fillStyle = ink;
  ctx.font = '800 68px "Geist Mono", monospace';
  const mainTime = params.timeMs !== null ? formatMs(params.timeMs) : 'DNF';
  ctx.fillText(mainTime, 92, 326);

  if (params.eloDelta !== undefined && params.eloAfter !== undefined) {
    const matchesPlayed = params.rankedMatchesPlayed ?? 5;
    const tierStr = isPlaced(matchesPlayed)
      ? getTierInfo(params.eloAfter).label
      : formatPlacementLabel(matchesPlayed - 1);
    const signStr = params.eloDelta >= 0 ? `+${params.eloDelta}` : String(params.eloDelta);
    ctx.fillStyle = params.eloDelta >= 0 ? winCol : dangerCol;
    ctx.font = '800 32px "Geist Mono", monospace';
    ctx.fillText(`${signStr} Elo`, 540, 294);
    ctx.fillStyle = inkMuted;
    ctx.font = '700 20px "Outfit", system-ui, sans-serif';
    ctx.fillText(`${tierStr} · ${params.eloAfter} pts`, 540, 330);
  }

  // Bottom 4 Stat Pills
  const stats = [
    {
      label: 'RANK TODAY',
      value:
        params.rankToday !== null && params.rankToday !== undefined
          ? `#${params.rankToday}${params.totalPlayers ? ` / ${params.totalPlayers}` : ''}`
          : '—',
    },
    {
      label: 'DAILY STREAK',
      value: `🔥 ${params.streak}d`,
    },
    {
      label: 'GHOSTS BEATEN',
      value:
        params.ghostsTotal && params.ghostsTotal > 0
          ? `${params.ghostsBeaten ?? 0} / ${params.ghostsTotal}`
          : '—',
    },
    {
      label: 'STATUS',
      value: 'Verified Run',
    },
  ];

  const boxGap = 14;
  const boxW = (width - 128 - boxGap * 3) / 4;
  stats.forEach((st, i) => {
    const bx = 64 + i * (boxW + boxGap);
    const by = 392;
    drawRoundedRect(ctx, bx, by, boxW, 96, 18);
    ctx.fillStyle = subBg;
    ctx.fill();

    ctx.fillStyle = inkMuted;
    ctx.font = '700 13px "Geist Mono", monospace';
    ctx.fillText(st.label, bx + 18, by + 32);

    ctx.fillStyle = ink;
    ctx.font = '800 24px "Geist Mono", monospace';
    ctx.fillText(st.value, bx + 18, by + 68);
  });

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to generate PNG'));
    }, 'image/png');
  });
}

export function formatShareTextFallback(params: ShareCardParams): string {
  const timePart = params.timeMs !== null ? ` ${formatMs(params.timeMs)}` : ' Completed';
  const rankPart =
    params.rankToday !== null && params.rankToday !== undefined
      ? ` | #${params.rankToday} today`
      : '';
  const eloPart =
    params.eloDelta !== undefined
      ? ` | ${params.eloDelta >= 0 ? `+${params.eloDelta}` : params.eloDelta} Elo`
      : '';
  const streakPart = params.streak > 0 ? ` | 🔥${params.streak}` : '';
  const ghostPart =
    params.ghostsTotal && params.ghostsTotal > 0
      ? ` | ${params.ghostsBeaten ?? 0}/${params.ghostsTotal} ghosts`
      : '';
  return `AtoZ Day ${params.postNumber} · ${params.challengeName}${timePart}${rankPart}${eloPart}${ghostPart}${streakPart}`;
}

export async function copyShareCardOrText(
  params: ShareCardParams
): Promise<{ mode: 'image' | 'text'; message: string }> {
  try {
    if (
      typeof ClipboardItem !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.write === 'function'
    ) {
      const blob = await renderShareCardBlob(params);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return { mode: 'image', message: 'Image copied, paste it anywhere' };
    }
  } catch {
    // Blocked in mobile/restricted webviews — fall back smoothly to text copy
  }

  const text = formatShareTextFallback(params);
  try {
    await navigator.clipboard.writeText(text);
    return { mode: 'text', message: `Copied text: ${text}` };
  } catch {
    return { mode: 'text', message: text };
  }
}
