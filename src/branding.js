// Branding on Viral Clips. Each video has its own (one video can be for the parade, the next
// for another business):
//   - a business logo in a corner and a small band with the business name, location and phone,
//   - an ending card for the last 3 seconds: the logo big, a line like "Call now", the phone,
//     the website and a QR code people can scan with their phone camera,
//   - the phone and website added to the post text (words on a video can't be tapped),
//   - captions in the business's own color.
// Saved on the video (clip_jobs.brand) with its logo and QR code in the video's own folder
// (data/clips/<video>/brand-logo.png, brand-qr.png). Saved businesses (brand_kits) can be
// picked for any video, with their logo in data/brands/<id>.png.
const fs = require('fs');
const path = require('path');
const config = require('./config');
const db = require('./db');

// Added the first time they are needed (the videos table is made by clipper.js).
let ready = false;
function ensure() {
  if (ready) return;
  if (!db.prepare('PRAGMA table_info(clip_jobs)').all().some((c) => c.name === 'brand')) db.exec('ALTER TABLE clip_jobs ADD COLUMN brand TEXT');
  db.exec(`CREATE TABLE IF NOT EXISTS brand_kits (id INTEGER PRIMARY KEY, name TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
  ready = true;
}
const jobDir = (jobId) => path.join(config.dataDir, 'clips', String(Number(jobId)));
const logoFile = (jobId) => path.join(jobDir(jobId), 'brand-logo.png');
const qrFile = (jobId) => path.join(jobDir(jobId), 'brand-qr.png');
const kitLogo = (kitId) => path.join(config.dataDir, 'brands', `${Number(kitId)}.png`);

const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
const SIZES = { small: 0.14, medium: 0.2, large: 0.28 };
const TEXT_PLACES = ['top', 'bottom'];
const END_SECONDS = 3;
const FLAGS = ['onNew', 'endCard', 'qr', 'addToPost', 'capColor'];
const DEFAULTS = {
  name: '', location: '', phone: '', website: '', cta: 'Call now', color: '',
  corner: 'top-right', size: 'medium', textPlace: 'top',
  onNew: true, endCard: true, qr: true, addToPost: true, capColor: true,
  logoW: 0, logoH: 0, updatedAt: null,
};
const SETTINGS = Object.keys(DEFAULTS).filter((k) => !['logoW', 'logoH', 'updatedAt'].includes(k));

const line = (s, max) => String(s ?? '').replace(/[\r\n{}\\]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const yes = (v) => v === true || v === 'true' || v === '1' || v === 'on';

function read(jobId) {
  ensure();
  let s = {};
  try { s = JSON.parse(db.prepare('SELECT brand FROM clip_jobs WHERE id=?').get(jobId)?.brand || '{}') || {}; } catch { /* not set yet */ }
  const out = { ...DEFAULTS, ...s };
  out.hasLogo = fs.existsSync(logoFile(jobId));
  out.hasQr = fs.existsSync(qrFile(jobId));
  return out;
}

function clean(b = {}, old = DEFAULTS) {
  const pick = (k, ok, fix = (v) => v) => (b[k] !== undefined && ok(b[k]) ? fix(b[k]) : old[k]);
  return {
    name: pick('name', () => true, (v) => line(v, 60)),
    location: pick('location', () => true, (v) => line(v, 80)),
    phone: pick('phone', () => true, (v) => line(v, 30)),
    website: pick('website', () => true, (v) => line(v, 120).replace(/\s/g, '')),
    cta: pick('cta', () => true, (v) => line(v, 40)),
    color: pick('color', (v) => v === '' || /^#[0-9a-f]{6}$/i.test(v), (v) => v.toLowerCase()),
    corner: pick('corner', (v) => CORNERS.includes(v)),
    size: pick('size', (v) => Boolean(SIZES[v])),
    textPlace: pick('textPlace', (v) => TEXT_PLACES.includes(v)),
    ...Object.fromEntries(FLAGS.map((k) => [k, b[k] !== undefined ? yes(b[k]) : old[k]])),
    logoW: old.logoW, logoH: old.logoH,
  };
}

// The website as a link the QR code opens, and as it is shown on screen.
const siteUrl = (w) => (!w ? '' : /^https?:\/\//i.test(w) ? w : `https://${w}`);
const siteShown = (w) => String(w || '').replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');

async function makeQr(jobId, s) {
  const url = siteUrl(s.website);
  if (!s.qr || !s.endCard || !url) { fs.rmSync(qrFile(jobId), { force: true }); return; }
  fs.mkdirSync(jobDir(jobId), { recursive: true });
  await require('qrcode').toFile(qrFile(jobId), url, { width: 480, margin: 2, errorCorrectionLevel: 'M' });
}

async function save(jobId, b, logo = null) {
  ensure();
  const s = { ...clean(b, read(jobId)), ...(logo || {}), updatedAt: new Date().toISOString() };
  db.prepare('UPDATE clip_jobs SET brand=? WHERE id=?').run(JSON.stringify(s), jobId);
  await makeQr(jobId, s).catch((err) => console.warn('[branding] QR code:', err.message));
  return read(jobId);
}

function removeLogo(jobId) {
  fs.rmSync(logoFile(jobId), { force: true });
  return save(jobId, {}, { logoW: 0, logoH: 0 });
}

const settingsOf = (s) => Object.fromEntries(SETTINGS.map((k) => [k, s[k]]));
function copyLogo(from, to) {
  if (fs.existsSync(from)) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); } else fs.rmSync(to, { force: true });
}

// "Same as another video": the same words, places and logo.
function copy(fromId, toId) {
  const from = read(fromId);
  copyLogo(logoFile(fromId), logoFile(toId));
  return save(toId, settingsOf(from), { logoW: from.logoW, logoH: from.logoH });
}

// ---- Saved businesses ----
function listKits() {
  ensure();
  return db.prepare('SELECT * FROM brand_kits ORDER BY name COLLATE NOCASE').all().map((k) => {
    let data = {};
    try { data = JSON.parse(k.data); } catch { /* broken: show the name only */ }
    return { id: k.id, name: k.name, data, hasLogo: fs.existsSync(kitLogo(k.id)) };
  });
}
// Saves this video's branding as a business (one with the same name is updated).
function saveKit(jobId) {
  ensure();
  const s = read(jobId);
  const name = s.name || 'My business';
  const data = JSON.stringify({ ...settingsOf(s), logoW: s.logoW, logoH: s.logoH });
  const old = db.prepare('SELECT id FROM brand_kits WHERE name=? COLLATE NOCASE').get(name);
  let id;
  if (old) { db.prepare('UPDATE brand_kits SET data=? WHERE id=?').run(data, old.id); id = old.id; } else id = Number(db.prepare('INSERT INTO brand_kits (name, data) VALUES (?, ?)').run(name, data).lastInsertRowid);
  copyLogo(logoFile(jobId), kitLogo(id));
  return listKits().find((k) => k.id === id);
}
async function useKit(kitId, jobId) {
  const k = listKits().find((x) => x.id === Number(kitId));
  if (!k) return null;
  copyLogo(kitLogo(k.id), logoFile(jobId));
  return save(jobId, k.data, { logoW: k.hasLogo ? k.data.logoW || 0 : 0, logoH: k.hasLogo ? k.data.logoH || 0 : 0 });
}
function deleteKit(kitId) {
  ensure();
  db.prepare('DELETE FROM brand_kits WHERE id=?').run(kitId);
  fs.rmSync(kitLogo(kitId), { force: true });
  return listKits();
}

// Something to show: a logo or at least one line of text.
const isSet = (s) => Boolean(s && (s.hasLogo || s.name || s.location || s.phone || s.website));

// "Call 919-555-0100 · viralattraction.com" for the post text (a phone number there can be tapped).
function contactLine(s) {
  if (!s || !s.addToPost) return '';
  return [s.phone && `Call ${s.phone}`, siteShown(s.website)].filter(Boolean).join(' · ');
}
function withContact(caption, s) {
  const add = contactLine(s);
  if (!add) return caption;
  const text = String(caption || '');
  const has = (v) => v && text.toLowerCase().includes(String(v).toLowerCase());
  if (has(s.phone) || (!s.phone && has(siteShown(s.website)))) return text;
  return text.trim() ? `${text.trim()}\n\n${add}` : add;
}

// ---- Where things go on the picture (clip pixels) ----
const dims = (shape) => (shape === 'wide' ? { W: 1920, H: 1080 } : { W: 1080, H: 1920 });
const even = (n) => Math.max(2, Math.round(n) - (Math.round(n) % 2));

// The logo in its corner, kept clear of the app buttons at the bottom.
function logoBox(s, shape) {
  const { W, H } = dims(shape);
  if (!s.hasLogo || !s.logoW || !s.logoH) return null;
  let w = Math.round(W * SIZES[s.size] * (shape === 'wide' ? 0.6 : 1));
  let h = Math.round((w * s.logoH) / s.logoW);
  const maxH = Math.round(H * (shape === 'wide' ? 0.22 : 0.14));
  if (h > maxH) { h = maxH; w = Math.round((h * s.logoW) / s.logoH); }
  w = even(w); h = even(h);
  const side = shape === 'wide' ? 50 : 44;
  const top = shape === 'wide' ? 40 : 110;
  const bottom = shape === 'wide' ? 40 : 330;
  const x = s.corner.endsWith('left') ? side : W - w - side;
  const y = s.corner.startsWith('top') ? top : H - h - bottom;
  return { w, h, x, y };
}

// When the ending card starts (no card on clips shorter than 8 seconds, or with nothing on it).
const endStart = (s, len) => (s.endCard && len >= 8 && (s.hasLogo || s.cta || s.phone || s.website) ? Math.round((len - END_SECONDS) * 100) / 100 : null);
const endRows = (s) => [s.cta, s.phone, siteShown(s.website)].filter(Boolean).length;

// The ending card, top to bottom: big logo, words, QR code.
function endLayout(s, shape, withQr) {
  const { W, H } = dims(shape);
  const wide = shape === 'wide';
  const step = wide ? 74 : 100;
  const qrSize = withQr ? (wide ? 300 : 400) : 0;
  let logo = null, lw = 0, lh = 0;
  if (s.hasLogo && s.logoW && s.logoH) {
    const maxW = W * (wide ? 0.3 : 0.62), maxH = wide ? 240 : 400;
    lw = maxW; lh = (lw * s.logoH) / s.logoW;
    if (lh > maxH) { lh = maxH; lw = (lh * s.logoW) / s.logoH; }
    lw = even(lw); lh = even(lh);
  }
  const gap = wide ? 34 : 60;
  const textH = endRows(s) * step;
  const parts = [lh, textH, qrSize].filter(Boolean);
  const total = parts.reduce((a, b) => a + b, 0) + gap * (parts.length - 1);
  // In the middle of the picture (tall clips: a little higher, clear of the app buttons).
  let y = Math.max(wide ? 40 : 160, Math.round((H - total) / (wide ? 2 : 2.4)));
  if (lh) { logo = { w: lw, h: lh, x: Math.round((W - lw) / 2), y }; y += lh + gap; }
  const textTop = y;
  if (textH) y += textH + gap;
  const qr = qrSize ? { size: qrSize, x: Math.round((W - qrSize) / 2), y: Math.min(y, H - qrSize - 20) } : null;
  return { logo, textTop, step, qr };
}

const assTime = (t) => `${Math.floor(t / 3600)}:${String(Math.floor((t % 3600) / 60)).padStart(2, '0')}:${(t % 60).toFixed(2).padStart(5, '0')}`;
// '#d62828' -> ASS color '2828D6' (blue, green, red).
const assColor = (hex) => (/^#[0-9a-f]{6}$/i.test(hex || '') ? `${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}`.toUpperCase() : null);
// The color the captions use for this video, or null for the usual yellow.
const captionColor = (s) => (s && s.capColor ? assColor(s.color) : null);

// The band (name, location, phone) and the ending card's words, as one ASS subtitle file.
function textAss(s, shape, len, { withQr = false } = {}) {
  const wide = shape === 'wide';
  const { W, H } = dims(shape);
  const T = endStart(s, len);
  const band = [s.name, [s.location, s.phone].filter(Boolean).join('  ·  ')].filter(Boolean);
  const out = [];
  if (band.length) {
    const box = logoBox(s, shape);
    const top = s.textPlace !== 'bottom';
    // Keep the band out of the logo's way when both are at the same edge.
    let marginV = top ? (wide ? 40 : 110) : (wide ? 40 : 330);
    if (box && s.corner.startsWith(top ? 'top' : 'bottom')) marginV += box.h + 24;
    const big = wide ? 40 : 46, small = wide ? 32 : 38;
    const text = band.map((l, i) => `{\\fs${i === 0 && s.name ? big : small}}${l}`).join('\\N');
    out.push(`Dialogue: 1,${assTime(0)},${assTime(T ?? len)},Brand,,0,0,0,,{\\an${top ? 8 : 2}\\pos(${W / 2},${top ? marginV : H - marginV})}${text}`);
  }
  if (T !== null) {
    const { textTop, step } = endLayout(s, shape, withQr);
    const hi = assColor(s.color) || '00E6FF';
    const rows = [
      s.cta && `{\\fs${wide ? 64 : 86}\\c&H${hi}&}${s.cta}`,
      s.phone && `{\\fs${wide ? 58 : 78}}${s.phone}`,
      s.website && `{\\fs${wide ? 40 : 54}}${siteShown(s.website)}`,
    ].filter(Boolean);
    rows.forEach((r, i) => out.push(`Dialogue: 2,${assTime(T)},${assTime(len + 1)},End,,0,0,0,,{\\an8\\pos(${W / 2},${textTop + i * step})\\fad(250,0)}${r}`));
  }
  if (!out.length) return null;
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Brand,Inter,${wide ? 32 : 38},&H00FFFFFF,&H00FFFFFF,&H70000000,&H70000000,-1,0,0,0,100,100,0,0,3,14,0,8,60,60,0,1
Style: End,Archivo Black,${wide ? 58 : 78},&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,4,2,8,60,60,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${out.join('\n')}
`;
}

// Everything that goes on top of a clip: the extra pictures (inputs, in order, starting at
// number firstInput) and the filter steps from the finished picture [brin] to [v].
function overlayPlan(s, shape, len, { jobId, firstInput, assName, fontsArg }) {
  const steps = [];
  const inputs = [];
  let cur = 'brin', n = 0;
  const next = () => `bx${n++}`;
  const T = endStart(s, len);
  const withQr = T !== null && s.qr && fs.existsSync(qrFile(jobId));
  const small = logoBox(s, shape);
  const end = T !== null ? endLayout(s, shape, withQr) : null;
  const when = (a, b) => `:enable='between(t,${a.toFixed(2)},${b.toFixed(2)})'`;
  // The ending card darkens the picture so the words stand out.
  if (T !== null) { const o = next(); steps.push(`[${cur}]drawbox=x=0:y=0:w=iw:h=ih:color=black@0.8:t=fill${when(T, len + 1)}[${o}]`); cur = o; }
  const uses = [small && { box: small, on: T !== null ? when(0, T) : '' }, end?.logo && { box: end.logo, on: when(T, len + 1) }].filter(Boolean);
  if (uses.length) {
    const idx = firstInput + inputs.length;
    inputs.push(logoFile(jobId));
    const srcs = uses.length > 1 ? ['lg0', 'lg1'] : [`${idx}:v`];
    if (uses.length > 1) steps.push(`[${idx}:v]format=rgba,split=2[lg0][lg1]`);
    uses.forEach((u, i) => {
      const o = next();
      steps.push(`[${srcs[i]}]scale=${u.box.w}:${u.box.h}:flags=lanczos,format=rgba[lgs${i}]`);
      steps.push(`[${cur}][lgs${i}]overlay=${u.box.x}:${u.box.y}:eof_action=repeat${u.on}[${o}]`);
      cur = o;
    });
  }
  if (withQr && end.qr) {
    const idx = firstInput + inputs.length;
    inputs.push(qrFile(jobId));
    const o = next();
    steps.push(`[${idx}:v]scale=${end.qr.size}:${end.qr.size}:flags=neighbor,format=rgba[qrs]`);
    steps.push(`[${cur}][qrs]overlay=${end.qr.x}:${end.qr.y}:eof_action=repeat${when(T, len + 1)}[${o}]`);
    cur = o;
  }
  const ass = textAss(s, shape, len, { withQr });
  if (ass) { const o = next(); steps.push(`[${cur}]ass=filename='${assName}':fontsdir='${fontsArg}'[${o}]`); cur = o; }
  if (!steps.length) return null;
  steps.push(`[${cur}]format=yuv420p[v]`);
  return { inputs, ass, endAt: T, chain: steps.join(';') };
}

module.exports = {
  read, save, clean, removeLogo, copy, isSet, logoBox, endLayout, endStart, textAss, overlayPlan, contactLine, withContact, assColor, captionColor,
  listKits, saveKit, useKit, deleteKit, logoFile, qrFile, kitLogo, CORNERS, SIZES, TEXT_PLACES, END_SECONDS,
};
