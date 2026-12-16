// "Fit each app": one photo or video, the right shape for every app.
// Instagram refuses photos that are too tall or too wide, and wide videos look tiny on
// Instagram Reels and TikTok. So right before a post goes out, the Mac makes a copy in the
// shape that app wants, with a soft blurred copy of the picture filling the empty space.
// Nothing is ever cut off, and the original file is never changed. Free, made with ffmpeg.
//
// The rules (the same rules are shown as little previews in New post):
//  - Instagram photos: always made to fit 4:5 (tall) to 1.91:1 (wide), and always a JPG.
//    Instagram gives an error for anything else, so this is on even for old posts.
//  - With "Fit each app" on (new posts): wide or square videos become tall 9:16 for
//    Instagram and TikTok. Facebook and YouTube keep the video as it is.
const fs = require('fs');
const path = require('path');
const config = require('./config');
const db = require('./db');
const look = require('./look');

if (!db.prepare('PRAGMA table_info(posts)').all().some((c) => c.name === 'fit')) {
  db.exec('ALTER TABLE posts ADD COLUMN fit INTEGER'); // 1 = fit each app, 0 = off, NULL = older post (photo fix only)
}

const IG_TALLEST = 4 / 5;
const IG_WIDEST = 1.91;
const even = (n) => Math.max(2, Math.round(n / 2) * 2);

// The size a file should be for one app, or null when it is fine as it is.
function shapeFor(platform, type, width, height, fitOn, { png = false } = {}) {
  if (!width || !height) return null;
  const r = width / height;
  if (platform === 'instagram' && type === 'image') {
    if (r < IG_TALLEST) return { width: even(height * IG_TALLEST), height: even(height), name: '4x5' };
    if (r > IG_WIDEST) return { width: even(width), height: even(width / IG_WIDEST), name: '191x100' };
    return png ? { width: even(width), height: even(height), name: 'jpg' } : null;
  }
  if (fitOn && type === 'video' && (platform === 'instagram' || platform === 'tiktok') && r > 0.75) {
    return { width: 1080, height: 1920, name: '9x16' };
  }
  return null;
}

// ffmpeg filter: the picture in the middle, a blurred, slightly darker copy behind it.
function fillFilter(W, H, rotate) {
  const pre = rotate ? `${rotate},` : '';
  return `[0:v]${pre}split[a][b];` +
    `[a]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=24:2,eq=brightness=-0.05[bg];` +
    `[b]scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos[fg];` +
    `[bg][fg]overlay=(W-w)/2:(H-h)/2`;
}

const outName = (file, shape, type) => `${file.replace(/\.[^.]*$/, '')}.fit-${shape.name}.${type === 'image' ? 'jpg' : 'mp4'}`;
const working = new Map(); // out file -> promise, so two accounts never make the same copy twice

async function render(source, dest, type, shape) {
  const tmp = `${dest}.part${type === 'image' ? '.jpg' : '.mp4'}`;
  if (type === 'image') {
    const rotate = /\.jpe?g$/i.test(source) ? look.ORIENT[look.jpegOrientation(source)] : null;
    await look.run(['-hide_banner', '-y', '-noautorotate', '-i', source, '-filter_complex', `${fillFilter(shape.width, shape.height, rotate)},format=yuvj444p`,
      '-frames:v', '1', '-q:v', '2', tmp]);
  } else {
    const info = await look.probe(source);
    await look.run(['-hide_banner', '-y', '-i', source, '-filter_complex', `${fillFilter(shape.width, shape.height)},format=yuv420p[v]`,
      '-map', '[v]', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-maxrate', '12M', '-bufsize', '20M', '-profile:v', 'high',
      ...(info?.audio === 'aac' ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '192k']), '-movflags', '+faststart', tmp]);
  }
  if (!fs.existsSync(tmp) || !fs.statSync(tmp).size) throw new Error('The fitted copy came out empty.');
  fs.renameSync(tmp, dest);
}

// The file to post to this app: the fitted copy, or the file itself when it already fits.
// Never stops a post: if anything goes wrong the original is used.
async function fileFor(platform, post) {
  const file = post.media_file;
  if (!file || !post.media_type) return file;
  const source = path.join(config.mediaDir, file);
  if (!fs.existsSync(source)) return file;
  try {
    const info = await look.probe(source);
    if (!info) return file;
    let { width, height } = info;
    if (post.media_type === 'image' && /\.jpe?g$/i.test(file) && look.jpegOrientation(source) >= 5) [width, height] = [height, width];
    const shape = shapeFor(platform, post.media_type, width, height, post.fit === 1, { png: /\.png$/i.test(file) });
    if (!shape) return file;
    const out = outName(file, shape, post.media_type);
    const dest = path.join(config.mediaDir, out);
    if (fs.existsSync(dest) && fs.statSync(dest).size) return out;
    if (!working.has(out)) {
      working.set(out, render(source, dest, post.media_type, shape).finally(() => working.delete(out)));
    }
    await working.get(out);
    console.log(`[fit] ${file} -> ${out} for ${platform}`);
    return out;
  } catch (err) {
    console.error(`[fit] couldn't fit ${file} for ${platform}, posting it as it is: ${err.message}`);
    return file;
  }
}

// Every minute or two: make the copies for posts going out in the next hour, so posting is quick.
let busy = false;
async function work(now = Date.now()) {
  if (busy) return;
  busy = true;
  try {
    const rows = db.prepare(`SELECT DISTINCT p.id, p.media_file, p.media_type, p.fit, a.platform FROM posts p
      JOIN post_targets t ON t.post_id=p.id JOIN accounts a ON a.id=t.account_id
      WHERE t.status='scheduled' AND p.media_file IS NOT NULL AND a.platform IN ('instagram','tiktok')
        AND p.scheduled_at BETWEEN ? AND ? AND (p.look IS NULL AND p.remove_text = 0)
      ORDER BY p.scheduled_at LIMIT 20`).all(new Date(now - 10 * 60e3).toISOString(), new Date(now + 60 * 60e3).toISOString());
    for (const r of rows) await fileFor(r.platform, r);
  } finally {
    busy = false;
  }
}

// Once a day: remove fitted copies of files no upcoming post uses any more.
function cleanUp(now = Date.now()) {
  const needed = new Set(db.prepare('SELECT DISTINCT media_file FROM posts WHERE media_file IS NOT NULL AND scheduled_at >= ?')
    .all(new Date(now - 864e5).toISOString()).map((r) => r.media_file.replace(/\.[^.]*$/, '')));
  let removed = 0;
  for (const f of fs.readdirSync(config.mediaDir)) {
    const m = f.match(/^(.*)\.fit-[\w]+\.(jpg|mp4)$/);
    if (!m || needed.has(m[1]) || working.has(f)) continue;
    const full = path.join(config.mediaDir, f);
    if (now - fs.statSync(full).mtimeMs < 864e5) continue;
    fs.rmSync(full, { force: true });
    removed++;
  }
  return removed;
}

module.exports = { shapeFor, fileFor, work, cleanUp, outName };
