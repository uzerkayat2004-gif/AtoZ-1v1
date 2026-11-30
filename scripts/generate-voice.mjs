import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const VOICE_ROOT = path.join(ROOT, 'public', 'audio', 'voice');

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
    "That wasn't a run. That was a walk.",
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
  gremlin_intro: [
    'Welcome to Gremlin Territory. Try not to blink!',
    "Hope you brought spare thumbs. Let's chaos-type!",
  ],
  gremlin_fake_go: ['Psych! Lol no, hold your horses!'],
  gremlin_rewind: ['Nope! Rewind two steps, butterfingers!'],
  gremlin_detour: ['Scenic detour! Hit that surprise key first!'],
  gremlin_freeze: ['Ice age! Freeze right there for one second!'],
  gremlin_shuffle: ['Earthquake! Good luck finding your keys now!'],
  gremlin_upside_down: ['World flipped! Read upside down, nerd!'],
  gremlin_win: ['Whoa, you actually beat the Gremlin! Respect.'],
  gremlin_lose: ['Gotcha! The Gremlin wins again, better luck tomorrow!'],
};

export const COUNTDOWN_VOICE_BANK = {
  countdown_5: ['Five.'],
  countdown_4: ['Four.'],
  countdown_3: ['Three.'],
  countdown_2: ['Two.'],
  countdown_1: ['One.'],
  countdown_go: ['Go!'],
};

// Deepgram latest-gen Flux TTS (v2) cast: alternating male & female expressive voices
const FLUX_MALE_CAST = [
  { model: 'flux-cole-en', gender: 'male' },
  { model: 'flux-wade-en', gender: 'male' },
  { model: 'flux-kit-en', gender: 'male' },
  { model: 'flux-cliff-en', gender: 'male' },
  { model: 'flux-rufus-en', gender: 'male' },
];

const FLUX_FEMALE_CAST = [
  { model: 'flux-brooke-en', gender: 'female' },
  { model: 'flux-heather-en', gender: 'female' },
  { model: 'flux-meghan-en', gender: 'female' },
  { model: 'flux-maeve-en', gender: 'female' },
  { model: 'flux-hannah-en', gender: 'female' },
  { model: 'flux-gemma-en', gender: 'female' },
];

function readDotEnvKey(envPath, varName) {
  if (!fs.existsSync(envPath)) return '';
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (key === varName) {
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

function getEnvOrDotEnv(varName) {
  const fromEnv = process.env[varName]?.trim();
  if (fromEnv) return fromEnv;
  return readDotEnvKey(path.join(ROOT, '.env'), varName);
}

/**
 * Fetches live Deepgram TTS catalog, prioritizing v2 Flux TTS (latest architecture) over v1 Aura-2.
 */
async function resolveDeepgramTtsCatalog(apiKey) {
  try {
    const v2Res = await fetch('https://api.deepgram.com/v2/models', {
      headers: { Authorization: `Token ${apiKey}` },
    });
    if (v2Res.ok) {
      const json = await v2Res.json();
      const tts = Array.isArray(json.tts) ? json.tts : [];
      const available = new Set(tts.map((m) => m.canonical_name));
      if (available.size > 0) {
        return { version: 'v2', endpoint: 'https://api.deepgram.com/v2/speak', available };
      }
    }
  } catch {
    // Fall through to v1 Aura-2 check
  }

  const v1Res = await fetch('https://api.deepgram.com/v1/models', {
    headers: { Authorization: `Token ${apiKey}` },
  });
  if (!v1Res.ok) {
    throw new Error(`Failed to fetch Deepgram model catalog (${v1Res.status})`);
  }
  const v1Json = await v1Res.json();
  const tts = Array.isArray(v1Json.tts) ? v1Json.tts : [];
  const aura2 = tts.filter((m) => m.architecture === 'aura-2');
  const pool = aura2.length > 0 ? aura2 : tts;
  return {
    version: 'v1',
    endpoint: 'https://api.deepgram.com/v1/speak',
    available: new Set(pool.map((m) => m.canonical_name)),
  };
}

function pickVoiceForLine(category, idx, availableModels) {
  if (category.startsWith('gremlin_')) {
    const gremlinPick = { model: 'flux-wade-en', gender: 'male' };
    if (!availableModels || availableModels.has(gremlinPick.model)) {
      return gremlinPick;
    }
  }
  const catOffset = Object.keys(VOICE_BANK).indexOf(category);
  // Epic categories lean slightly toward announcer voices while keeping male + female mix
  const useFemale = (catOffset + idx) % 2 === 1;
  const primaryList = useFemale ? FLUX_FEMALE_CAST : FLUX_MALE_CAST;
  const pick = primaryList[(catOffset + Math.floor(idx / 2)) % primaryList.length];

  if (availableModels && availableModels.has(pick.model)) {
    return pick;
  }

  // Fallback to aura-2 counterparts if a non-Flux v1 catalog is active
  if (availableModels) {
    const auraFallback = useFemale
      ? ['aura-2-asteria-en', 'aura-2-andromeda-en', 'aura-2-amalthea-en']
      : ['aura-2-aries-en', 'aura-2-apollo-en', 'aura-2-arcas-en'];
    const found = auraFallback.find((m) => availableModels.has(m));
    if (found) return { model: found, gender: pick.gender };
    const firstAvailable = [...availableModels].find((m) => /-en$/i.test(m));
    if (firstAvailable) return { model: firstAvailable, gender: pick.gender };
  }

  return pick;
}

function probeDurationMs(mp3Path) {
  try {
    const out = execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        mp3Path,
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    ).trim();
    const sec = Number.parseFloat(out);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.round(sec * 1000);
    }
  } catch {
    // fallback if ffprobe unavailable
  }
  return undefined;
}

function encodeCleanMp3FromWav(wavBuffer, outMp3Path, tempoRatio = 1) {
  const tmpWav = outMp3Path.replace(/\.mp3$/i, '.tmp.wav');
  fs.mkdirSync(path.dirname(outMp3Path), { recursive: true });
  fs.writeFileSync(tmpWav, wavBuffer);

  const tempoFilter =
    Math.abs(tempoRatio - 1) > 0.01 ? `,atempo=${tempoRatio.toFixed(2)}` : '';

  try {
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        tmpWav,
        '-af',
        `silenceremove=start_periods=1:start_threshold=-45dB${tempoFilter},loudnorm=I=-16:TP=-1.5:LRA=11`,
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
    if (fs.existsSync(tmpWav)) {
      fs.unlinkSync(tmpWav);
    }
  }
}

function applyFfmpegTempoToMp3(mp3Path, tempoRatio = 0.9) {
  if (!fs.existsSync(mp3Path)) return;
  const tmpMp3 = mp3Path.replace(/\.mp3$/i, '.tmp.mp3');
  try {
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        mp3Path,
        '-af',
        `atempo=${tempoRatio.toFixed(2)},loudnorm=I=-16:TP=-1.5:LRA=11`,
        '-c:a',
        'libmp3lame',
        '-ac',
        '1',
        '-b:a',
        '64k',
        tmpMp3,
      ],
      { stdio: 'pipe' }
    );
    fs.renameSync(tmpMp3, mp3Path);
  } finally {
    if (fs.existsSync(tmpMp3)) {
      fs.unlinkSync(tmpMp3);
    }
  }
}

async function synthesizeDeepgramLine({
  apiKey,
  endpoint,
  model,
  caption,
  outMp3Path,
  speed = 0.9,
}) {
  const isV2 = endpoint.includes('/v2/');
  const makeUrl = (includeSpeed) =>
    `${endpoint}?model=${encodeURIComponent(model)}&encoding=linear16&sample_rate=48000${
      includeSpeed && isV2 ? `&speed=${speed}` : ''
    }`;

  let res;
  let lastErrBody = '';
  let usedNativeSpeed = isV2;

  for (let attempt = 0; attempt < 4; attempt++) {
    res = await fetch(makeUrl(usedNativeSpeed), {
      method: 'POST',
      headers: {
        Authorization: `Token ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: caption }),
    });
    if (res.ok) break;
    lastErrBody = await res.text();
    if (usedNativeSpeed && res.status === 400 && /speed/i.test(lastErrBody)) {
      // Fall back to standard Deepgram generation + pitch-preserving ffmpeg atempo filter
      usedNativeSpeed = false;
      continue;
    }
    if (res.status === 429 || res.status >= 500) {
      await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
      continue;
    }
    break;
  }

  if (!res || !res.ok) {
    throw new Error(`Deepgram TTS failed (${res?.status ?? 0}): ${lastErrBody.slice(0, 320)}`);
  }

  const wavBuf = Buffer.from(await res.arrayBuffer());
  encodeCleanMp3FromWav(wavBuf, outMp3Path, usedNativeSpeed ? 1 : speed);
  return usedNativeSpeed;
}

export function buildVoiceManifest(opts = {}) {
  const voiceAssignments = opts.voiceAssignments ?? {};
  const entries = [];
  const appendBank = (bank, speed) => {
    for (const [category, lines] of Object.entries(bank)) {
      lines.forEach((caption, idx) => {
        const n = idx + 1;
        const relFile = `audio/voice/${category}/${n}.mp3`;
        const absFile = path.join(VOICE_ROOT, category, `${n}.mp3`);
        const assigned = voiceAssignments[relFile] ?? pickVoiceForLine(category, idx, null);
        const available = fs.existsSync(absFile) && fs.statSync(absFile).size > 512;
        const durationMs = available ? probeDurationMs(absFile) : undefined;
        entries.push({
          category,
          file: relFile,
          caption,
          model: assigned.model,
          gender: assigned.gender,
          speed,
          ...(durationMs !== undefined ? { durationMs } : {}),
          available,
        });
      });
    }
  };

  appendBank(VOICE_BANK, 0.9);
  appendBank(COUNTDOWN_VOICE_BANK, 1.0);

  return {
    provider: opts.provider ?? 'deepgram-flux-tts-v2',
    entries,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const forceRegen = args.includes('--force');
  const dryRunManifest = args.includes('--manifest-only');
  const atempoExisting = args.includes('--atempo-existing');

  fs.mkdirSync(VOICE_ROOT, { recursive: true });

  if (dryRunManifest) {
    const manifest = buildVoiceManifest();
    fs.writeFileSync(path.join(VOICE_ROOT, 'manifest.json'), JSON.stringify(manifest, null, 2));
    console.log(`Wrote manifest.json (${manifest.entries.length} entries, manifest-only mode).`);
    return;
  }

  if (atempoExisting) {
    let processed = 0;
    for (const [category, lines] of Object.entries(VOICE_BANK)) {
      for (let idx = 0; idx < lines.length; idx++) {
        const mp3 = path.join(VOICE_ROOT, category, `${idx + 1}.mp3`);
        if (fs.existsSync(mp3)) {
          applyFfmpegTempoToMp3(mp3, 0.9);
          processed++;
        }
      }
    }
    const manifest = buildVoiceManifest();
    fs.writeFileSync(path.join(VOICE_ROOT, 'manifest.json'), JSON.stringify(manifest, null, 2));
    console.log(`Applied ffmpeg atempo=0.9 to ${processed} files and updated manifest.json.`);
    return;
  }

  const deepgramKey = getEnvOrDotEnv('DEEPGRAM_API_KEY');
  if (!deepgramKey) {
    console.error(
      'DEEPGRAM_API_KEY is not set in the environment or .env. Set DEEPGRAM_API_KEY and re-run node scripts/generate-voice.mjs.'
    );
    process.exitCode = 1;
    return;
  }

  const catalog = await resolveDeepgramTtsCatalog(deepgramKey);
  console.log(
    `Using Deepgram ${catalog.version.toUpperCase()} TTS (${catalog.endpoint}, ${catalog.available.size} catalog models available)`
  );

  const voiceAssignments = {};
  const categories = Object.entries(VOICE_BANK);
  let synthCount = 0;
  let nativeSpeedCount = 0;

  try {
    for (const [category, lines] of categories) {
      for (let idx = 0; idx < lines.length; idx++) {
        const n = idx + 1;
        const caption = lines[idx];
        const relFile = `audio/voice/${category}/${n}.mp3`;
        const outFile = path.join(VOICE_ROOT, category, `${n}.mp3`);
        const pick = pickVoiceForLine(category, idx, catalog.available);
        voiceAssignments[relFile] = pick;

        if (!forceRegen && fs.existsSync(outFile) && fs.statSync(outFile).size > 512) {
          continue;
        }

        console.log(`Synthesizing [${pick.gender} · ${pick.model} @0.9x] ${category}/${n}.mp3...`);
        const usedNative = await synthesizeDeepgramLine({
          apiKey: deepgramKey,
          endpoint: catalog.endpoint,
          model: pick.model,
          caption,
          outMp3Path: outFile,
          speed: 0.9,
        });
        if (usedNative) nativeSpeedCount++;
        synthCount++;
        await new Promise((r) => setTimeout(r, 80));
      }
    }

    // Generate concise countdown announcer clips with consistent primary host voice
    const announcerPick = catalog.available.has('flux-cole-en')
      ? { model: 'flux-cole-en', gender: 'male' }
      : pickVoiceForLine('taunt_start', 0, catalog.available);

    for (const [category, lines] of Object.entries(COUNTDOWN_VOICE_BANK)) {
      const caption = lines[0];
      const relFile = `audio/voice/${category}/1.mp3`;
      const outFile = path.join(VOICE_ROOT, category, '1.mp3');
      voiceAssignments[relFile] = announcerPick;
      if (!forceRegen && fs.existsSync(outFile) && fs.statSync(outFile).size > 512) {
        continue;
      }
      console.log(`Synthesizing [${announcerPick.gender} · ${announcerPick.model}] ${category}/1.mp3...`);
      await synthesizeDeepgramLine({
        apiKey: deepgramKey,
        endpoint: catalog.endpoint,
        model: announcerPick.model,
        caption,
        outMp3Path: outFile,
        speed: 1.0,
      });
      synthCount++;
      await new Promise((r) => setTimeout(r, 80));
    }
  } finally {
    const manifest = buildVoiceManifest({
      provider: catalog.version === 'v2' ? 'deepgram-flux-tts-v2' : 'deepgram-aura-2-v1',
      voiceAssignments,
    });
    const readyCount = manifest.entries.filter((e) => e.available).length;
    fs.writeFileSync(path.join(VOICE_ROOT, 'manifest.json'), JSON.stringify(manifest, null, 2));
    console.log(
      `Done (${synthCount} synthesized, ${nativeSpeedCount} native speed): ${readyCount}/${manifest.entries.length} voice lines ready in manifest.json.`
    );
  }
}

if (
  import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` ||
  process.argv[1]?.endsWith('generate-voice.mjs')
) {
  void main();
}
