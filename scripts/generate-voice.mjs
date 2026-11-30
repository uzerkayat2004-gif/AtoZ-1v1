import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const VOICE_ROOT = path.join(ROOT, 'public', 'audio', 'voice');

const STYLE_INSTRUCTION =
  "Say this like a cocky, funny gaming streamer trash-talking a friend. Fast, playful, exaggerated, high energy, a little smug. Not angry, not mean-spirited.";

export const VOICE_BANK = {
  taunt_start: [
    "Think you're faster? Prove it.",
    "If you think you can beat me, let's go.",
    "Let's see what those thumbs can do.",
    "Typing gloves on. Let's run it.",
    "Hope you stretched. You're gonna need it.",
  ],
  roast_solo_fail: [
    "Bro can't even beat the clock. How you gonna beat a player?",
    'The alphabet has twenty-six letters. You knew like nineteen.',
    'Skill issue. Massive skill issue.',
    "The timer won. The timer doesn't even have hands.",
    'Were you typing or sending a voice note?',
    'That wasn\'t a run. That was a walk.',
    'Kindergarten called. They want their alphabet back.',
    'So close! Just kidding. Not close at all.',
    'Even a flip phone types faster than that.',
    "Don't worry, the clock won't tell anyone. I will, though.",
  ],
  roast_lost_bot: [
    'You lost to a bot. A bot, bro.',
    "The robot didn't even try. It was on low battery.",
    "Beep boop. That's bot for 'get good.'",
    'Lost to a toaster with Wi-Fi. Incredible.',
    "The bot's putting this on its resume.",
    'Bro, the bot was lagging and still won.',
    'Humanity was counting on you. Humanity is disappointed.',
    "Imagine losing to code. Couldn't be me. It's you, though.",
  ],
  roast_lost_player: [
    'You got cooked. Medium rare.',
    'GG. Mostly G for them.',
    "That's an L. Twenty-six letters and you picked L.",
    'They typed the alphabet. You typed a cry for help.',
    'Rematch? Or do you need a minute to stretch those thumbs?',
    'Your keyboard wants a new owner.',
    'Respectfully... that was embarrassing.',
    "They didn't beat you. They deleted you.",
    'Go practice on the bots. Oh wait, you lose to those too.',
  ],
  hype_win: [
    'Too easy! Next!',
    'Absolutely cooked them!',
    'Fingers of a god!',
    'Go tell them who the boss is!',
    'Clean. Sweep. Done.',
    "They're still on letter M. Legendary.",
    "Keyboard's on fire! Somebody call the fire department!",
    "That's what we call a typing diff.",
  ],
  hype_pb: [
    'New personal best! Past you is shaking.',
    'You just beat your own record. Who even are you?',
    'PB! Screenshot that right now.',
    'Your old self just got retired.',
    'Faster than ever. Keep cooking.',
  ],
  hype_top5: [
    'Top five today! The leaderboard knows your name.',
    'Top five! The crown is right there.',
    "You're top five. Now go take number one.",
  ],
  hype_rank1: [
    'Number one! Bow down, everyone.',
    'King of the alphabet today!',
    'Number one! Come dethrone me. I dare you.',
    'The crown is yours. Guard it.',
  ],
  hype_streak: [
    "Streak's alive! Don't you dare break it.",
    "Another day, another W. Streak's on fire!",
    'Consistency king! See you tomorrow.',
  ],
  rank_up: [
    'Promoted to Silver!',
    'Promoted to Gold!',
    'Promoted to Platinum!',
    "Promoted to Diamond! Now we're talking.",
    'Master! The keyboard fears you.',
    'Grandmaster! Absolute legend.',
  ],
  rank_down: [
    'Demoted. Pack your bags.',
    'Down you go. Climb back up, soldier.',
    'Rank down. The ladder is slippery, huh?',
  ],
};

function readDotEnvKey(envPath) {
  if (!fs.existsSync(envPath)) return '';
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (key === 'GEMINI_API_KEY') {
      let val = trimmed.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      return val.trim();
    }
  }
  return '';
}

function getApiKey() {
  const fromEnv = process.env['GEMINI_API_KEY']?.trim();
  if (fromEnv) return fromEnv;
  return readDotEnvKey(path.join(ROOT, '.env'));
}

async function resolveTtsModel(apiKey) {
  const preferred = ['gemini-2.5-flash-preview-tts', 'gemini-2.5-pro-preview-tts'];
  const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`;
  try {
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      const names = new Set(
        (data.models ?? []).map((m) => String(m.name ?? '').replace(/^models\//, ''))
      );
      for (const candidate of preferred) {
        if (names.has(candidate)) return candidate;
      }
      const anyTts = [...names].find((n) => /tts/i.test(n));
      if (anyTts) return anyTts;
    }
  } catch {
    // Fallback to default candidate below
  }
  return preferred[0];
}

function parseSampleRate(mimeType) {
  const match = /rate=(\d+)/i.exec(mimeType ?? '');
  return match ? Number.parseInt(match[1], 10) : 24000;
}

async function synthesizeLine(apiKey, model, voiceName, caption, outMp3Path) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = {
    contents: [
      {
        parts: [
          {
            text: `${STYLE_INSTRUCTION}\n\nLine: "${caption}"`,
          },
        ],
      },
    ],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName,
          },
        },
      },
    },
  };

  let res;
  let lastErrBody = '';
  for (let attempt = 0; attempt < 5; attempt++) {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) break;
    lastErrBody = await res.text();
    if (res.status === 429) {
      const lower = lastErrBody.toLowerCase();
      if (lower.includes('perday') || lower.includes('daily')) {
        throw new Error(`QUOTA_DAILY: ${lastErrBody.slice(0, 320)}`);
      }
      const delayMatch = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i.exec(lastErrBody);
      const waitMs = delayMatch
        ? Math.min(65_000, Math.ceil(Number.parseFloat(delayMatch[1]) * 1000) + 1500)
        : 22_000;
      console.warn(`429 rate-limited (attempt ${attempt + 1}/5), waiting ${(waitMs / 1000).toFixed(1)}s...`);
      await new Promise((r) => setTimeout(r, waitMs));
      continue;
    }
    if (res.status >= 500) {
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      continue;
    }
    break;
  }

  if (!res || !res.ok) {
    throw new Error(`Gemini TTS failed (${res?.status ?? 0}): ${lastErrBody.slice(0, 420)}`);
  }

  const json = await res.json();
  const part = json?.candidates?.[0]?.content?.parts?.find((p) => p?.inlineData?.data);
  if (!part) {
    throw new Error('No audio inlineData returned from Gemini TTS');
  }

  const pcmBuf = Buffer.from(part.inlineData.data, 'base64');
  const rate = parseSampleRate(part.inlineData.mimeType);
  const tmpPcm = outMp3Path.replace(/\.mp3$/i, '.tmp.pcm');

  fs.mkdirSync(path.dirname(outMp3Path), { recursive: true });
  fs.writeFileSync(tmpPcm, pcmBuf);

  try {
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        's16le',
        '-ar',
        String(rate),
        '-ac',
        '1',
        '-i',
        tmpPcm,
        '-af',
        'silenceremove=start_periods=1:start_threshold=-45dB,loudnorm=I=-16:TP=-1.5:LRA=11',
        '-c:a',
        'libmp3lame',
        '-ac',
        '1',
        '-b:a',
        '64k',
        outMp3Path,
      ],
      { stdio: 'pipe' }
    );
  } finally {
    if (fs.existsSync(tmpPcm)) {
      fs.unlinkSync(tmpPcm);
    }
  }
}

export function buildVoiceManifest(opts = {}) {
  const voiceName = opts.voiceName ?? 'Puck';
  const generated = Boolean(opts.generated);
  const entries = [];
  for (const [category, lines] of Object.entries(VOICE_BANK)) {
    lines.forEach((caption, idx) => {
      const n = idx + 1;
      const relFile = `/audio/voice/${category}/${n}.mp3`;
      const absFile = path.join(VOICE_ROOT, category, `${n}.mp3`);
      entries.push({
        category,
        file: relFile,
        caption,
        available: generated || fs.existsSync(absFile),
      });
    });
  }
  return {
    voice: voiceName,
    entries,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const voiceArg = args.find((a) => a.startsWith('--voice='));
  const voiceName = voiceArg ? voiceArg.split('=')[1] : 'Puck';
  const modelArg = args.find((a) => a.startsWith('--model='));
  const forcedModel = modelArg ? modelArg.split('=')[1] : null;
  const dryRunManifest = args.includes('--manifest-only');

  fs.mkdirSync(VOICE_ROOT, { recursive: true });

  if (dryRunManifest) {
    const manifest = buildVoiceManifest({ voiceName, generated: false });
    fs.writeFileSync(path.join(VOICE_ROOT, 'manifest.json'), JSON.stringify(manifest, null, 2));
    console.log(`Wrote manifest.json (${manifest.entries.length} entries, manifest-only mode).`);
    return;
  }

  const apiKey = getApiKey();
  if (!apiKey) {
    console.error(
      'GEMINI_API_KEY is not set in the environment or .env. Set GEMINI_API_KEY and re-run node scripts/generate-voice.mjs.'
    );
    process.exitCode = 1;
    return;
  }

  const model = forcedModel || (await resolveTtsModel(apiKey));
  console.log(`Using Gemini TTS model ${model} with voice ${voiceName}...`);

  const categories = Object.entries(VOICE_BANK);
  const maxLines = Math.max(...categories.map(([, lines]) => lines.length));
  let hitQuota = false;

  try {
    // Round-robin by line index so every category gets coverage even under strict quotas
    for (let idx = 0; idx < maxLines && !hitQuota; idx++) {
      for (const [category, lines] of categories) {
        if (idx >= lines.length) continue;
        const n = idx + 1;
        const caption = lines[idx];
        const outFile = path.join(VOICE_ROOT, category, `${n}.mp3`);
        if (fs.existsSync(outFile) && fs.statSync(outFile).size > 512) continue;
        console.log(`Synthesizing ${category}/${n}.mp3...`);
        try {
          await synthesizeLine(apiKey, model, voiceName, caption, outFile);
          await new Promise((r) => setTimeout(r, 6200));
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn(msg);
          if (msg.includes('QUOTA_DAILY') || msg.includes('(429)')) {
            hitQuota = true;
            break;
          }
          throw err;
        }
      }
    }
  } finally {
    const manifest = buildVoiceManifest({ voiceName, generated: false });
    const readyCount = manifest.entries.filter((e) => e.available).length;
    fs.writeFileSync(path.join(VOICE_ROOT, 'manifest.json'), JSON.stringify(manifest, null, 2));
    console.log(
      `Updated manifest.json: ${readyCount}/${manifest.entries.length} Gemini TTS voice lines ready.`
    );
  }
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('generate-voice.mjs')) {
  void main();
}
