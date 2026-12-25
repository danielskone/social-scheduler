// Branding on Viral Clips: a business logo in a corner, plus a small band with the business
// name, location and phone number. Each video has its own (one video can be for the parade,
// the next for another business). Saved on the video (clip_jobs.brand) with its logo in the
// video's own folder (data/clips/<video>/brand-logo.png).
const fs = require('fs');
const path = require('path');
const config = require('./config');
const db = require('./db');

// The column is added the first time it is needed (the videos table is made by clipper.js).
let ready = false;
function ensure() {
  if (ready) return;
  if (!db.prepare('PRAGMA table_info(clip_jobs)').all().some((c) => c.name === 'brand')) db.exec('ALTER TABLE clip_jobs ADD COLUMN brand TEXT');
  ready = true;
}
const logoFile = (jobId) => path.join(config.dataDir, 'clips', String(Number(jobId)), 'brand-logo.png');

const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
const SIZES = { small: 0.14, medium: 0.2, large: 0.28 };
const TEXT_PLACES = ['top', 'bottom'];
const DEFAULTS = { name: '', location: '', phone: '', corner: 'top-right', size: 'medium', textPlace: 'top', onNew: true, logoW: 0, logoH: 0, updatedAt: null };

const line = (s, max) => String(s ?? '').replace(/[\r\n{}\\]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

function read(jobId) {
  ensure();
  let s = {};
  try { s = JSON.parse(db.prepare('SELECT brand FROM clip_jobs WHERE id=?').get(jobId)?.brand || '{}') || {}; } catch { /* not set yet */ }
  const out = { ...DEFAULTS, ...s };
  out.hasLogo = fs.existsSync(logoFile(jobId));
  return out;
}

function clean(b = {}, old = DEFAULTS) {
  return {
    name: b.name !== undefined ? line(b.name, 60) : old.name,
    location: b.location !== undefined ? line(b.location, 80) : old.location,
    phone: b.phone !== undefined ? line(b.phone, 30) : old.phone,
    corner: CORNERS.includes(b.corner) ? b.corner : old.corner,
    size: SIZES[b.size] ? b.size : old.size,
    textPlace: TEXT_PLACES.includes(b.textPlace) ? b.textPlace : old.textPlace,
    onNew: b.onNew !== undefined ? b.onNew === true || b.onNew === 'true' || b.onNew === '1' || b.onNew === 'on' : old.onNew,
    logoW: old.logoW, logoH: old.logoH,
  };
}

function save(jobId, b, logo = null) {
  ensure();
  const s = { ...clean(b, read(jobId)), ...(logo || {}), updatedAt: new Date().toISOString() };
  delete s.hasLogo;
  db.prepare('UPDATE clip_jobs SET brand=? WHERE id=?').run(JSON.stringify(s), jobId);
  return read(jobId);
}

function removeLogo(jobId) {
  fs.rmSync(logoFile(jobId), { force: true });
  return save(jobId, {}, { logoW: 0, logoH: 0 });
}

// "Copy from another video": the same words, places and logo.
function copy(fromId, toId) {
  const from = read(fromId);
  if (from.hasLogo) {
    fs.mkdirSync(path.dirname(logoFile(toId)), { recursive: true });
    fs.copyFileSync(logoFile(fromId), logoFile(toId));
  } else fs.rmSync(logoFile(toId), { force: true });
  return save(toId, from, { logoW: from.logoW, logoH: from.logoH });
}

// Something to show: a logo or at least one line of text.
const isSet = (s) => Boolean(s && (s.hasLogo || s.name || s.location || s.phone));

// Where the logo goes on a clip (in clip pixels), kept clear of the app buttons at the bottom.
function logoBox(s, shape) {
  const W = shape === 'wide' ? 1920 : 1080, H = shape === 'wide' ? 1080 : 1920;
  if (!s.hasLogo || !s.logoW || !s.logoH) return null;
  let w = Math.round(W * SIZES[s.size] * (shape === 'wide' ? 0.6 : 1));
  let h = Math.round((w * s.logoH) / s.logoW);
  const maxH = Math.round(H * (shape === 'wide' ? 0.22 : 0.14));
  if (h > maxH) { h = maxH; w = Math.round((h * s.logoW) / s.logoH); }
  w -= w % 2; h -= h % 2;
  const side = shape === 'wide' ? 50 : 44;
  const top = shape === 'wide' ? 40 : 110;
  const bottom = shape === 'wide' ? 40 : 330;
  const x = s.corner.endsWith('left') ? side : W - w - side;
  const y = s.corner.startsWith('top') ? top : H - h - bottom;
  return { w: Math.max(2, w), h: Math.max(2, h), x, y };
}

// The business name, location and phone as a small band (an ASS subtitle file for the whole clip).
function textAss(s, shape, len) {
  const lines = [s.name, [s.location, s.phone].filter(Boolean).join('  ·  ')].filter(Boolean);
  if (!lines.length) return null;
  const wide = shape === 'wide';
  const W = wide ? 1920 : 1080, H = wide ? 1080 : 1920;
  const box = logoBox(s, shape);
  const top = s.textPlace !== 'bottom';
  // Keep the band out of the logo's way when both are at the same edge.
  let marginV = top ? (wide ? 40 : 110) : (wide ? 40 : 330);
  if (box && s.corner.startsWith(top ? 'top' : 'bottom')) marginV += box.h + 24;
  const big = wide ? 40 : 46, small = wide ? 32 : 38;
  const text = lines.map((l, i) => `{\\fs${i === 0 && s.name ? big : small}}${l}`).join('\\N');
  const end = `0:${String(Math.floor(len / 60)).padStart(2, '0')}:${(len % 60).toFixed(2).padStart(5, '0')}`;
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Brand,Inter,${small},&H00FFFFFF,&H00FFFFFF,&H70000000,&H70000000,-1,0,0,0,100,100,0,0,3,14,0,${top ? 8 : 2},60,60,${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 1,0:00:00.00,${end},Brand,,0,0,0,,${text}
`;
}

module.exports = { read, save, clean, removeLogo, copy, isSet, logoBox, textAss, logoFile, CORNERS, SIZES, TEXT_PLACES };
