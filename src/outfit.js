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

// The words on screen. Top line: the whole video (upper part, clear of TikTok's buttons).
// Outfit labels: in the middle, while that outfit shows. AI tag: small, top left.
function buildAss({ top, items, total, aiTag }) {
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
Style: Top,Inter,66,&H00FFFFFF,&H00FFFFFF,&H64000000,&H00000000,-1,0,0,0,100,100,0,0,1,3,2,8,90,90,520,1
Style: Label,Inter,74,&H00FFFFFF,&H00FFFFFF,&H64000000,&H00000000,-1,0,0,0,100,100,0,0,1,3.5,2,5,80,80,0,1
Style: Tag,Inter,40,&H00FFFFFF,&H00FFFFFF,&H78000000,&H00000000,-1,0,0,0,100,100,1,0,1,2,1,7,60,60,230,1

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
async function make({ files, labels = [], top = '', photoSec = 2, aiTag = true }) {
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
    const ass = buildAss({ top, items, total: t, aiTag });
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

module.exports = { make, buildAss, cleanup, MAX_ITEMS };
