// Outfit video maker (New post, "Make an outfit video"). Turns a few photos or short clips
// into one tall TikTok-style video, like the outfit and "matching set" videos that do well:
// quick cuts, one line of words on top, a label on each outfit (for example
// "Light Denim + Navy / Classic") and a small "AI-generated" tag for AI presenter videos.
// Free: made on the Mac with the bundled ffmpeg. No sound is added, so a trending TikTok
// sound can be picked in the TikTok app before posting.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const config = require('./config');
const db = require('./db');

const W = 1080, H = 1920, FPS = 30;
const MAX_ITEMS = 20;
const MAX_CLIP_SEC = 15; // a video clip keeps its own length, up to this
const fontsDir = path.join(__dirname, '..', 'assets', 'fonts');
const outDir = () => path.join(config.mediaDir, 'outfit');

function ffmpegPath() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  try { const p = require('ffmpeg-static'); if (p && fs.existsSync(p)) return p; } catch {}
  return 'ffmpeg';
}
function run(args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(ffmpegPath(), args, { maxBuffer: 16 << 20, timeout: 20 * 60 * 1000, ...opts }, (err, stdout, stderr) => {
      if (err) return reject(new Error(String(stderr || err.message).trim().split('\n').slice(-3).join(' ')));
      resolve(String(stderr));
    });
  });
}
async function seconds(file) {
  const out = await new Promise((resolve) => execFile(ffmpegPath(), ['-hide_banner', '-i', file], { maxBuffer: 1 << 20 }, (err, so, se) => resolve(String(se))));
  const d = String(out).match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
  return d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0;
}

// Words for the ASS caption file: no style codes, line breaks kept.
const assText = (t) => String(t || '').replace(/[{}\\]/g, '').replace(/\r?\n/g, '\\N').trim();
const stamp = (s) => {
  const cs = Math.max(0, Math.round(s * 100));
  const h = Math.floor(cs / 360000), m = Math.floor(cs / 6000) % 60, sec = Math.floor(cs / 100) % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};

// Where the words go. "edges" (the default) keeps them off the face and the outfit in
// full-body shots: the top line just under TikTok's top tabs and the outfit label right below
// it, both above the head (TikTok's name, caption and buttons cover the bottom and the right).
// The AI tag then moves to the top right, under TikTok's search button.
// "middle" is the first layout (top line a quarter down, labels across the middle).
const PLACES = {
  edges: { topSize: 58, topV: 250, labelSize: 64, labelAlign: 8, labelV: 322, tagAlign: 9 },
  middle: { topSize: 66, topV: 520, labelSize: 74, labelAlign: 5, labelV: 0, tagAlign: 7 },
};
// The words on screen. Top line: the whole video. Outfit labels: while that outfit shows.
// AI tag: small, in a top corner.
function buildAss({ top, items, total, aiTag, place = 'edges' }) {
  const P = PLACES[place] || PLACES.edges;
  const ev = (style, from, to, text) => `Dialogue: 0,${stamp(from)},${stamp(to)},${style},,0,0,0,,${text}`;
  const lines = [];
  if (assText(top)) lines.push(ev('Top', 0, total, assText(top)));
  for (const it of items) if (assText(it.label)) lines.push(ev('Label', it.from, it.to, assText(it.label)));
  if (aiTag) lines.push(ev('Tag', 0, total, 'AI-generated'));
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Top,Inter,${P.topSize},&H00FFFFFF,&H00FFFFFF,&H64000000,&H00000000,-1,0,0,0,100,100,0,0,1,3,2,8,90,90,${P.topV},1
Style: Label,Inter,${P.labelSize},&H00FFFFFF,&H00FFFFFF,&H64000000,&H00000000,-1,0,0,0,100,100,0,0,1,3.5,2,${P.labelAlign},120,120,${P.labelV},1
Style: Tag,Inter,40,&H00FFFFFF,&H00FFFFFF,&H78000000,&H00000000,-1,0,0,0,100,100,1,0,1,2,1,${P.tagAlign},60,60,${P.tagAlign === 9 ? 175 : 230},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${lines.join('\n')}
`;
}

// Removes outfit videos older than a day (New post has its own copy by then).
function cleanup(now = Date.now()) {
  if (!fs.existsSync(outDir())) return;
  for (const f of fs.readdirSync(outDir())) {
    const p = path.join(outDir(), f);
    try { if (now - fs.statSync(p).mtimeMs > 86400e3) fs.rmSync(p, { force: true }); } catch { /* gone */ }
  }
}

// files: [{ path, mimetype }], labels: [string], top: string, photoSec: number, aiTag: bool.
// Returns { file (name in media/outfit), seconds }.
async function make({ files, labels = [], top = '', photoSec = 2, aiTag = true, place = 'edges' }) {
  if (!files?.length) throw new Error('Pick at least one photo or video.');
  if (files.length > MAX_ITEMS) throw new Error(`Pick up to ${MAX_ITEMS} photos or videos.`);
  const sec = Math.min(6, Math.max(1, Number(photoSec) || 2));
  cleanup();
  fs.mkdirSync(outDir(), { recursive: true });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'outfit-'));
  try {
    const inputs = [], chains = [], items = [];
    let t = 0;
    for (const [i, f] of files.entries()) {
      const isVideo = /^video\//.test(f.mimetype);
      const len = isVideo ? Math.min(MAX_CLIP_SEC, (await seconds(f.path)) || sec) : sec;
      const frames = Math.max(1, Math.round(len * FPS));
      const cover = `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H},setsar=1`;
      if (isVideo) {
        inputs.push('-t', String(len), '-i', f.path);
        chains.push(`[${i}:v]${cover},fps=${FPS},trim=end_frame=${frames},setpts=PTS-STARTPTS,format=yuv420p[v${i}]`);
      } else {
        // Photos: a slow, small zoom in, so it feels like video.
        inputs.push('-framerate', String(FPS), '-loop', '1', '-t', String(len + 0.5), '-i', f.path); // zoompan makes one frame per input frame
        chains.push(`[${i}:v]${cover},scale=${W * 2}:${H * 2},zoompan=z='1+0.05*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${W}x${H}:fps=${FPS},trim=end_frame=${frames},setpts=PTS-STARTPTS,format=yuv420p[v${i}]`);
      }
      items.push({ from: t, to: t + frames / FPS, label: labels[i] || '' });
      t += frames / FPS;
    }
    const ass = buildAss({ top, items, total: t, aiTag, place });
    fs.writeFileSync(path.join(work, 'words.ass'), ass);
    const n = files.length;
    const esc = (p) => p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
    const filter = `${chains.join(';')};${files.map((_, i) => `[v${i}]`).join('')}concat=n=${n}:v=1:a=0[cat];[cat]ass=filename='words.ass':fontsdir='${esc(fontsDir)}'[v]`;
    const name = `outfit-${Date.now()}.mp4`;
    const dest = path.join(outDir(), name);
    await run([
      '-hide_banner', '-y', ...inputs,
      '-f', 'lavfi', '-t', String(t), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
      '-filter_complex', filter, '-map', '[v]', '-map', `${n}:a`, '-shortest',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', dest,
    ], { cwd: work });
    if (!fs.existsSync(dest) || !fs.statSync(dest).size) throw new Error('The outfit video could not be made.');
    return { file: name, seconds: Math.round(t * 10) / 10 };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
    for (const f of files) fs.rmSync(f.path, { force: true });
  }
}


// ---- Presets ("Start from a preset" in the outfit window) ----
// A preset fills in the top line, the label for each picture, the seconds, the AI tag, and
// keeps the words to paste into an AI picture tool (with a Copy button for each).
const TRYON_BASE = 'Same woman, same outfit, same bedroom and light.';
const COUPLE_FIRST = 'Use the woman in the photo and keep her face, hair and body the same. She stands beside a stylish man in his 30s. She wears a camel long coat, navy blouse and navy wide-leg trousers. He wears a navy blazer, white shirt and camel trousers. Their colors match. Full body, both facing the camera, plain warm cream studio wall, soft light, realistic, vertical 9:16. No text or logos.';
const COUPLE_NEXT = (colors) => `Use this picture. Keep the same two people, the same pose and the same room. Change only the outfit colors to ${colors}. Their colors match. Realistic, vertical 9:16. No text or logos.`;
const BUILT_IN = [
  {
    name: 'Color Combo Couple', builtIn: true,
    how: 'Make picture 1 with your Trinity photo. Then use picture 1 as the starting photo for the other four, so the people and room stay the same. Add all 5 pictures here in order.',
    top: 'Which color combo is your favorite?', photoSec: 2, aiTag: true,
    labels: ['Camel + Navy', 'Burgundy + Blush Pink', 'Olive + Cream', 'Cobalt Blue + Light Gray', 'Chocolate Brown + Sky Blue'],
    prompts: [
      { title: 'Picture 1, Camel and Navy', text: COUPLE_FIRST },
      { title: 'Picture 2, Burgundy and Blush Pink', text: COUPLE_NEXT('burgundy and blush pink') },
      { title: 'Picture 3, Olive and Cream', text: COUPLE_NEXT('olive and cream') },
      { title: 'Picture 4, Cobalt Blue and Light Gray', text: COUPLE_NEXT('cobalt blue and light gray') },
      { title: 'Picture 5, Chocolate Brown and Sky Blue', text: COUPLE_NEXT('chocolate brown and sky blue') },
    ],
  },
  {
    name: 'Trinity Outfit Try-On', builtIn: true,
    how: 'For each picture, add two photos to your AI tool: one of Trinity and one of the real product from the seller. Make picture 1 first, then use it as the Trinity photo for the other four. Compare each picture to the real product before you post.',
    top: '', photoSec: 2, aiTag: true,
    labels: ['', '', '', '', ''],
    prompts: [
      { title: 'Picture 1, full front', text: 'Use the woman in the first photo and keep her face, hair and body the same. Dress her in the exact outfit from the second photo, with the same color, fabric and fit. Full body, facing the camera, standing in a bright, tidy bedroom. Soft window light, realistic phone photo, vertical 9:16. No text or logos added.' },
      { title: 'Picture 2, back', text: `${TRYON_BASE} Full body from behind, looking slightly over her shoulder. Match the back of the outfit to the product photo. Realistic phone photo, vertical 9:16. No text.` },
      { title: 'Picture 3, fabric close-up', text: 'Same woman, same outfit, same light. Close-up from shoulders to waist, showing the real fabric texture and stitching from the product photo. Realistic phone photo, vertical 9:16. No text.' },
      { title: 'Picture 4, relaxed pose', text: 'Same woman, same outfit, same bedroom. Full body, relaxed pose with one hand resting on her hip and a soft smile. Realistic phone photo, vertical 9:16. No text.' },
      { title: 'Picture 5, with a bag', text: 'Same woman, same outfit, same bedroom. Full body, walking toward the camera with a plain neutral shoulder bag. Realistic phone photo, vertical 9:16. No text.' },
    ],
  },
];

db.exec('CREATE TABLE IF NOT EXISTS post_settings (key TEXT PRIMARY KEY, value TEXT)');
const KEY = 'outfit_presets';
function saved() {
  try { return [].concat(JSON.parse(db.prepare('SELECT value FROM post_settings WHERE key=?').get(KEY)?.value || '[]')); } catch { return []; }
}
function writeSaved(list) {
  db.prepare('INSERT INTO post_settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(KEY, JSON.stringify(list));
}
const line = (v, n) => String(v ?? '').replace(/[\u0000-\u0009\u000b-\u001f]/g, '').slice(0, n);
function cleanPreset(b) {
  const name = line(b.name, 60).replace(/\n/g, ' ').trim();
  if (!name) return { error: 'Give the preset a name.' };
  if (BUILT_IN.some((p) => p.name.toLowerCase() === name.toLowerCase())) return { error: 'That name is already used by a ready-made preset. Pick another name.' };
  return {
    preset: {
      name, builtIn: false,
      how: line(b.how, 600), top: line(b.top, 120).replace(/\n/g, ' '),
      photoSec: Math.min(6, Math.max(1, Number(b.photoSec) || 2)), aiTag: b.aiTag !== false, place: PLACES[b.place] ? b.place : 'edges',
      labels: [].concat(b.labels || []).slice(0, MAX_ITEMS).map((l) => line(l, 80)),
      prompts: [].concat(b.prompts || []).slice(0, MAX_ITEMS).map((p) => ({ title: line(p?.title, 80), text: line(p?.text, 2000) })).filter((p) => p.text.trim()),
    },
  };
}
const listPresets = () => [...BUILT_IN, ...saved().sort((a, b) => a.name.localeCompare(b.name))];
// Saves (or replaces, by name) one of your own presets.
function savePreset(b) {
  const c = cleanPreset(b);
  if (c.error) return c;
  writeSaved([...saved().filter((p) => p.name.toLowerCase() !== c.preset.name.toLowerCase()), c.preset]);
  return { preset: c.preset };
}
function deletePreset(name) {
  const before = saved();
  const after = before.filter((p) => p.name.toLowerCase() !== String(name).toLowerCase());
  writeSaved(after);
  return after.length < before.length;
}

module.exports = { PLACES, make, buildAss, cleanup, MAX_ITEMS, listPresets, savePreset, deletePreset, BUILT_IN };
