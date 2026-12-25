// Clips: turns a long video into short vertical clips (for Reels, Shorts and TikTok) with
// captions, ready to schedule. Everything runs on this computer for free:
//   - ffmpeg (installed with the app) cuts, reframes to 9:16 and burns in the captions
//   - Whisper (a free speech-to-text model, downloaded once, ~200 MB) writes the captions
//   - the best moments are picked from what is said and how it's said (see pickClips)
// Videos are processed one at a time, at low priority, so the Mac and the scheduler stay quick.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { cleanText, cleanTranscript } = require('./speechtext');
const look = require('./look');
const textremove = require('./textremove');
const { spawn, execFile } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const express = require('express');
const multer = require('multer');
const config = require('./config');
const { facePath } = require('./facetrack');
const db = require('./db');
const linkimport = require('./linkimport');
const wordfix = require('./wordfix');
const branding = require('./branding');

const clipsDir = path.join(config.dataDir, 'clips');
const modelDir = path.join(config.dataDir, 'models');
const fontsDir = path.join(__dirname, '..', 'assets', 'fonts');
fs.mkdirSync(clipsDir, { recursive: true });

function ffmpegPath() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  try { const p = require('ffmpeg-static'); if (p && fs.existsSync(p)) return p; } catch {}
  return 'ffmpeg'; // one installed on the computer, if any
}

db.exec(`
CREATE TABLE IF NOT EXISTS clip_jobs (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  source_file TEXT NOT NULL,
  duration REAL, width INTEGER, height INTEGER,
  settings TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'queued',   -- queued, working, ready, failed
  step TEXT, progress INTEGER NOT NULL DEFAULT 0, error TEXT, note TEXT,
  transcript TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS clips (
  id INTEGER PRIMARY KEY,
  job_id INTEGER NOT NULL REFERENCES clip_jobs(id) ON DELETE CASCADE,
  n INTEGER NOT NULL,
  start REAL NOT NULL, end REAL NOT NULL,
  score INTEGER, reason TEXT, title TEXT,
  text TEXT, text_edited INTEGER NOT NULL DEFAULT 0,
  framing TEXT NOT NULL DEFAULT 'center',
  captions TEXT NOT NULL DEFAULT 'bold',
  file TEXT, poster TEXT,
  status TEXT NOT NULL DEFAULT 'pending',  -- pending, rendering, ready, failed
  error TEXT
);
`);

// Added later: a small, light copy of each clip for watching in the app (fast on a phone or a
// slow connection). The full-quality file is still used for saving and posting.
if (!db.prepare('PRAGMA table_info(clips)').all().some((c) => c.name === 'preview')) {
  db.exec('ALTER TABLE clips ADD COLUMN preview TEXT');
}
// Added later: when the clip was last put on the calendar ("Schedule all" skips these by default).
// Shape: 'tall' 9:16 (Reels, TikTok, Shorts) or 'wide' 16:9 (YouTube, Facebook feed).
if (!db.prepare('PRAGMA table_info(clips)').all().some((c) => c.name === 'shape')) db.exec("ALTER TABLE clips ADD COLUMN shape TEXT NOT NULL DEFAULT 'tall'");
const SHAPES = ['tall', 'wide'];
const sizeOf = (shape) => (shape === 'wide' ? { W: 1920, H: 1080 } : { W: 1080, H: 1920 });
if (!db.prepare('PRAGMA table_info(clips)').all().some((c) => c.name === 'scheduled_at')) {
  db.exec('ALTER TABLE clips ADD COLUMN scheduled_at TEXT');
}

// Added later: Hollywood look and "remove words on screen" for each clip (older clips: none).
{
  const cols = db.prepare('PRAGMA table_info(clips)').all().map((c) => c.name);
  if (!cols.includes('look')) db.exec('ALTER TABLE clips ADD COLUMN look TEXT');
  if (!cols.includes('remove_text')) db.exec('ALTER TABLE clips ADD COLUMN remove_text INTEGER NOT NULL DEFAULT 0');
  // Seconds to move the sound so the voice matches the lips (above 0 = the sound came late).
  if (!cols.includes('audio_shift')) db.exec('ALTER TABLE clips ADD COLUMN audio_shift REAL NOT NULL DEFAULT 0');
}
const LOOK_CHOICES = ['off', 'light', 'hollywood'];

// Added later: captions typed line by line in the editor (each with its own time), the caption
// look (size, place, color), and the post text people read under the video.
{
  const cols = db.prepare('PRAGMA table_info(clips)').all().map((c) => c.name);
  if (!cols.includes('cap_lines')) db.exec('ALTER TABLE clips ADD COLUMN cap_lines TEXT');
  if (!cols.includes('cap_style')) db.exec('ALTER TABLE clips ADD COLUMN cap_style TEXT');
  if (!cols.includes('post_caption')) db.exec('ALTER TABLE clips ADD COLUMN post_caption TEXT');
  // Your branding (logo, name, location, phone) on this clip: see branding.js.
  if (!cols.includes('brand')) db.exec('ALTER TABLE clips ADD COLUMN brand INTEGER NOT NULL DEFAULT 0');
}
// New clips of a video get its branding when it is set up and "Put it on new clips" is ticked.
const brandNew = (jobId) => { const b = branding.read(jobId); return b.onNew && branding.isSet(b) ? 1 : 0; };

// Saved transcripts, with music-note junk ("<0xAB>") taken out (also fixes videos done before).
function readTranscript(json) {
  try { return cleanTranscript(JSON.parse(json || '{"segments":[]}')) || { segments: [] }; } catch { return { segments: [] }; }
}
// Clips made before this fix: take the junk out of their saved text and titles once.
for (const c of db.prepare(`SELECT id, text, title FROM clips WHERE text LIKE '%<0x%' OR title LIKE '%<0x%' OR text LIKE '%' || char(65533) || '%' OR text LIKE '%' || char(9834) || '%'`).all()) {
  db.prepare('UPDATE clips SET text=?, title=? WHERE id=?').run(cleanText(c.text), cleanText(c.title) || 'Clip', c.id);
}

// Videos whose captions had that junk burned in: clean the saved transcript and remake their clips
// (in the background, same as after editing a clip). Runs once: the saved transcript is then clean.
for (const j of db.prepare(`SELECT id, transcript FROM clip_jobs WHERE transcript LIKE '%<0x%' OR transcript LIKE '%\\ufffd%' OR transcript LIKE '%\\u266a%' OR transcript LIKE '%' || char(65533) || '%' OR transcript LIKE '%' || char(9834) || '%'`).all()) {
  db.prepare('UPDATE clip_jobs SET transcript=? WHERE id=?').run(JSON.stringify(readTranscript(j.transcript)), j.id);
  db.prepare(`UPDATE clips SET status='pending' WHERE job_id=? AND status='ready' AND captions <> 'none'`).run(j.id);
}

// Up to 50 clips from one video: a two hour talk or show has plenty of good moments.
const MAX_CLIPS = 50;
// The reason shown on clips you made yourself with "Pick a part".
const MINE = 'Picked by you';
const LENGTHS = { short: [15, 35], medium: [30, 60], long: [55, 90] };
const FRAMINGS = ['face', 'center', 'left', 'right', 'fit'];
const CAPTIONS = ['bold', 'clean', 'none'];

// ---------- Small helpers ----------
function run(cmd, args, { cwd, onStderr } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    try { os.setPriority(child.pid, 10); } catch {}
    let err = '';
    child.stderr.on('data', (d) => { err = (err + d).slice(-4000); onStderr?.(String(d)); });
    child.stdout.on('data', () => {});
    child.on('error', (err) => reject(err.code === 'ENOENT' && cmd === ffmpegPath() ? new Error('The video tool (ffmpeg) is missing. In Terminal run: cd ~/social-scheduler && npm run update && npm run background:on') : err));
    child.on('close', (code) => (code === 0 ? resolve(err) : reject(new Error(err.trim().split('\n').slice(-3).join(' ') || `${cmd} stopped (${code})`))));
  });
}

// Length and size of a video, read from ffmpeg's own description of the file.
async function probe(file) {
  const out = await new Promise((resolve) => {
    execFile(ffmpegPath(), ['-hide_banner', '-i', file], { maxBuffer: 1 << 20 }, (err, stdout, stderr) => resolve(String(stderr)));
  });
  const d = out.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
  const v = out.match(/Stream #.*Video:.*?(\d{2,5})x(\d{2,5})/);
  const rot = out.match(/rotation of (-?\d+)|rotate\s*:\s*(-?\d+)/);
  if (!d || !v) return null;
  let width = Number(v[1]), height = Number(v[2]);
  if (rot && Math.abs(Number(rot[1] || rot[2])) % 180 === 90) [width, height] = [height, width];
  return { duration: Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]), width, height, hasAudio: /Stream #.*Audio:/.test(out) };
}

async function download(url, dest) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}) for ${url}`);
  const tmp = `${dest}.part`;
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmp));
  fs.renameSync(tmp, dest);
}

// The speech model is downloaded once from the speech engine's own public releases.
const MODEL_URL = process.env.CLIPS_MODEL_URL || 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models';
// Two speech models: "fast" (Whisper base, about 200 MB) and "best" (Whisper small, about
// 640 MB, much better at singing and noisy rooms, about 3 times slower).
const SPEECH_MODELS = { fast: { name: 'base.en', size: '200 MB' }, best: { name: 'small.en', size: '640 MB' } };
async function ensureModels(setStep, words = 'fast') {
  const { name, size } = SPEECH_MODELS[words] || SPEECH_MODELS.fast;
  const whisper = path.join(modelDir, 'whisper');
  const need = [`${name}-encoder.int8.onnx`, `${name}-decoder.int8.onnx`, `${name}-tokens.txt`];
  fs.mkdirSync(whisper, { recursive: true });
  if (!fs.existsSync(path.join(modelDir, 'silero_vad.onnx'))) {
    await download(`${MODEL_URL}/silero_vad.onnx`, path.join(modelDir, 'silero_vad.onnx'));
  }
  if (need.every((f) => fs.existsSync(path.join(whisper, f)))) return;
  setStep(`Downloading the free speech-to-text model (one time only, about ${size})…`);
  const archive = path.join(modelDir, `whisper-${name}.tar.bz2`);
  await download(`${MODEL_URL}/sherpa-onnx-whisper-${name}.tar.bz2`, archive);
  setStep('Unpacking the speech-to-text model…');
  const tmp = fs.mkdtempSync(path.join(modelDir, 'unpack-'));
  try {
    await run('tar', ['-xjf', archive, '-C', tmp, ...need.map((f) => `sherpa-onnx-whisper-${name}/${f}`)]);
    for (const f of need) fs.renameSync(path.join(tmp, `sherpa-onnx-whisper-${name}`, f), path.join(whisper, f));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(archive, { force: true });
  }
}

// Listening workers still running. If the app stops, they stop too, so a restarted app never has
// two of them working on the same video (the new one picks up from the saved progress).
const workers = new Set();
process.on('exit', () => { for (const w of workers) { try { w.kill(); } catch {} } });

// "about 25 minutes left", from how fast the work has gone so far.
function timeLeft(doneSoFar, total, startedAt, doneAtStart = 0) {
  const spent = (Date.now() - startedAt) / 1000;
  const done = doneSoFar - doneAtStart;
  if (spent < 20 || done <= 0 || total <= doneSoFar) return '';
  const left = ((total - doneSoFar) * spent) / done;
  if (left < 90) return ' · about a minute left';
  if (left < 3600) return ` · about ${Math.round(left / 60)} minutes left`;
  const h = Math.floor(left / 3600), m = Math.round((left % 3600) / 60);
  return ` · about ${h} hour${h === 1 ? '' : 's'}${m ? ` ${m} min` : ''} left`;
}

function transcribe(video, onAt = () => {}, out = path.join(path.dirname(video), 'speech.json'), words = 'fast') {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, 'speech-worker.js'), ffmpegPath(), video, modelDir, out, words === 'best' ? 'best' : 'fast'], { stdio: ['ignore', 'pipe', 'pipe'] });
    try { os.setPriority(child.pid, 10); } catch {}
    let err = '';
    child.stderr.on('data', (d) => { err = (err + d).slice(-3000); });
    child.stdout.on('data', (d) => String(d).split('\n').forEach((l) => { try { const m = JSON.parse(l); if (m.at != null) onAt(m.at, m); } catch {} }));
    child.on('error', reject);
    workers.add(child);
    child.on('close', () => {
      workers.delete(child);
      try { resolve(JSON.parse(fs.readFileSync(out, 'utf8'))); }
      catch { reject(new Error(`Couldn't listen to the video. ${err.trim().split('\n').slice(-2).join(' ')}`)); }
    });
  });
}

// ---------- Picking the best moments ----------
// No paid AI: each possible clip gets points for things that make short videos work.
const HOOKS = /\b(how|why|what|who|when|imagine|secret|mistake|never|always|stop|best|worst|biggest|first|last|only|truth|actually|honestly|crazy|insane|amazing|incredible|love|hate|need|must|free|money|win|everyone|nobody|here's|this is|listen|watch|look|remember|don't|you)\b/gi;
const STRONG_START = /^(how|why|what|who|imagine|here's|this is|the (secret|truth|reason|best|biggest)|stop|never|if you|you|did you|have you|do you|listen|look|watch|so here's)\b/i;
const FILLER = /^(um+|uh+|so|and|but|like|yeah|okay|ok|well)\b[,\s]*/i;

function clipText(segments, start, end) {
  return segments.filter((s) => s.end > start + 0.2 && s.start < end - 0.2).map((s) => s.text).join(' ').replace(/\s+/g, ' ').trim();
}

function firstSentence(text, max = 100) {
  const s = String(text || '').replace(FILLER, '').trim();
  const m = s.match(/^.{12,}?[.!?](\s|$)/);
  let out = (m ? m[0] : s).trim();
  if (out.length > max) out = `${out.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
  return out.charAt(0).toUpperCase() + out.slice(1);
}

function pickClips({ segments = [], loudness = [], duration, length = 'medium', count = 8 }) {
  const [minLen, maxLen] = LENGTHS[length] || LENGTHS.medium;
  const avgLoud = loudness.length ? loudness.reduce((a, b) => a + b, 0) / loudness.length : 0;
  const loudAt = (a, b) => {
    const xs = loudness.slice(Math.floor(a * 2), Math.ceil(b * 2));
    return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0;
  };
  const findCandidates = (minLen) => {
    const candidates = [];

    if (segments.length) {
      for (let i = 0; i < segments.length; i++) {
        // Start on a sentence, not in the middle of someone's thought.
        if (i > 0 && !/[.!?]["']?$/.test(segments[i - 1].text) && segments[i].start - segments[i - 1].end < 1.2) continue;
        for (let j = i; j < segments.length; j++) {
          const start = Math.max(0, segments[i].start - 0.25);
          const end = Math.min(duration, segments[j].end + 0.35);
          const len = end - start;
          if (len > maxLen) break;
          if (len < minLen) continue;
          const parts = segments.slice(i, j + 1);
          const text = parts.map((s) => s.text).join(' ');
          const words = text.split(/\s+/).filter(Boolean).length;
          const talking = parts.reduce((s, p) => s + (p.end - p.start), 0);
          let gaps = 0;
          for (let k = i + 1; k <= j; k++) gaps = Math.max(gaps, segments[k].start - segments[k - 1].end);
          const reasons = [];
          let score = 40;
          const first = parts[0].text.replace(FILLER, '');
          if (STRONG_START.test(first) || /\?$/.test(parts[0].text)) { score += 14; reasons.push('Strong opening line'); }
          const hooks = (text.match(HOOKS) || []).length;
          score += Math.min(14, hooks * 1.2);
          if (hooks >= 6) reasons.push('Grabby words');
          const qs = (text.match(/[?!]/g) || []).length;
          score += Math.min(8, qs * 2.5);
          if (qs >= 2) reasons.push('Questions and big moments');
          if (/\d/.test(text)) { score += 4; reasons.push('Specific numbers'); }
          const wps = words / len;
          if (wps > 2.2) { score += 8; reasons.push('Fast, lively delivery'); } else if (wps < 1.3) score -= 10;
          if (talking / len > 0.85) score += 6; else if (talking / len < 0.6) score -= 10;
          if (gaps > 2.5) score -= 8;
          if (avgLoud && loudAt(start, end) > avgLoud * 1.15) { score += 6; reasons.push('High energy'); }
          if (/[.!?]["']?$/.test(parts[parts.length - 1].text)) { score += 6; reasons.push('Ends on a full thought'); } else score -= 6;
          candidates.push({ start, end, score, reasons, text });
        }
      }
    }

    // No talking (music, b-roll): use the most energetic stretches instead.
    if (!candidates.length && duration) {
      const len = Math.min(maxLen, Math.max(minLen, Math.round((minLen + maxLen) / 2)), duration);
      for (let s = 0; s + len <= duration + 0.01; s += Math.max(2, len / 4)) {
        const e = loudAt(s, s + len);
        candidates.push({ start: s, end: s + len, score: 50 + (avgLoud ? Math.round(Math.min(20, ((e / avgLoud) - 1) * 40)) : 0), reasons: ['Most energetic part'], text: '' });
      }
      if (!candidates.length) candidates.push({ start: 0, end: Math.min(duration, maxLen), score: 50, reasons: ['Whole video'], text: '' });
    }

    candidates.sort((a, b) => b.score - a.score || a.start - b.start);
    return candidates;
  };

  // Best clips first, each from a different part of the video. If the video is too short to give
  // that many separate clips, the rest may share part of their time with another clip (each still
  // starts somewhere new), and if that's still not enough, shorter clips are allowed too.
  // That way the number of clips asked for is always made when the video has enough talking.
  const overlap = (a, b) => Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
  const rules = [
    (c, p) => overlap(c, p) <= 1,
    (c, p) => overlap(c, p) <= (c.end - c.start) * 0.4 && Math.abs(c.start - p.start) >= 5,
    (c, p) => Math.abs(c.start - p.start) >= 3 && Math.abs(c.end - p.end) >= 3,
  ];
  const picked = [];
  // Long videos (20 minutes or more): when clips score about the same, ones from parts of the
  // video not used yet win, so a two hour show gives clips from start to end, not just the first
  // half hour. A clearly better moment still wins even if it's close to another clip.
  // The penalty is up to 8 points, less the further a clip is from the clips already picked.
  const spreadGap = duration >= 1200 ? duration / count : 0;
  const fill = (candidates) => {
    if (spreadGap) {
      for (const ok of rules) {
        while (picked.length < count) {
          let best = null, bestScore = -Infinity;
          for (const c of candidates) {
            if (c.score <= bestScore) break; // sorted best first: nothing further can win
            if (picked.includes(c) || !picked.every((p) => ok(c, p))) continue;
            const nearest = picked.reduce((m, p) => Math.min(m, Math.abs(c.start - p.start)), Infinity);
            const s = c.score - 8 * Math.max(0, 1 - nearest / spreadGap);
            if (s > bestScore) { best = c; bestScore = s; }
          }
          if (!best) break;
          picked.push(best);
        }
      }
      return;
    }
    for (const ok of rules) {
      for (const c of candidates) {
        if (picked.length >= count) return;
        if (picked.includes(c) || !picked.every((p) => ok(c, p))) continue;
        picked.push(c);
      }
    }
  };
  fill(findCandidates(minLen));
  if (picked.length < count && minLen > 8) fill(findCandidates(Math.min(8, minLen)));
  return picked.map((c) => ({
    start: +c.start.toFixed(2),
    end: +c.end.toFixed(2),
    score: Math.max(1, Math.min(99, Math.round(c.score))),
    reason: c.reasons.slice(0, 3).join(' · ') || 'Good flow',
    text: c.text.trim(),
    title: firstSentence(c.text) || 'Clip',
  }));
}

// ---------- Captions ----------
// Words for a clip, with times starting at 0. If the words were edited by hand, the new words
// are spread over the times when someone is talking.
function captionWords(segments, start, end, editedText) {
  const inClip = segments.filter((s) => s.end > start && s.start < end);
  if (editedText == null) {
    return inClip.flatMap((s) => s.words || []).filter((w) => w.end > start && w.start < end)
      .map((w) => ({ text: w.text, start: Math.max(0, w.start - start), end: Math.min(end, w.end) - start }));
  }
  const words = String(editedText).split(/\s+/).filter(Boolean);
  const spans = inClip.length ? inClip.map((s) => [Math.max(s.start, start) - start, Math.min(s.end, end) - start]) : [[0, end - start]];
  const total = spans.reduce((t, [a, b]) => t + (b - a), 0) || 1;
  const weight = (w) => w.replace(/[^\w]/g, '').length + 2;
  const wTotal = words.reduce((t, w) => t + weight(w), 0) || 1;
  const out = [];
  let used = 0;
  for (const w of words) {
    const a = (used / wTotal) * total;
    used += weight(w);
    const b = (used / wTotal) * total;
    const toTime = (x) => { // position in "talking time" -> time in the clip
      for (const [s, e] of spans) { if (x < e - s) return s + x; x -= e - s; }
      return spans[spans.length - 1][1];
    };
    out.push({ text: w, start: toTime(a), end: toTime(b) });
  }
  return out;
}

// Short groups of words (2-4) that pop up in time with the voice.
function groupWords(words) {
  const groups = [];
  let cur = [];
  for (const w of words) {
    const len = cur.map((x) => x.text).join(' ').length;
    const gap = cur.length ? w.start - cur[cur.length - 1].end : 0;
    if (cur.length && (cur.length >= 3 || len + w.text.length > 16 || gap > 0.6 || /[.!?,]$/.test(cur[cur.length - 1].text))) {
      groups.push(cur); cur = [];
    }
    cur.push(w);
  }
  if (cur.length) groups.push(cur);
  return groups;
}

const assTime = (t) => {
  const cs = Math.max(0, Math.round(t * 100));
  const h = Math.floor(cs / 360000), m = Math.floor(cs / 6000) % 60, s = Math.floor(cs / 100) % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};
const assText = (s) => String(s).replace(/[{}]/g, '').replace(/\\/g, '');

// Caption lines: what pops up on screen and when. Made from the heard words (each line keeps
// its words' own times), or typed by hand in the clip editor (then each line's words share its time).
function groupsToLines(groups, clipLen) {
  return groups.map((g, gi) => {
    const end = Math.min(clipLen, gi + 1 < groups.length ? Math.min(groups[gi + 1][0].start, g[g.length - 1].end + 0.7) : g[g.length - 1].end + 0.7);
    return { start: +g[0].start.toFixed(2), end: +Math.max(g[0].start + 0.1, end).toFixed(2), text: g.map((w) => w.text).join(' '), words: g };
  });
}
function spreadLine(line) {
  const list = String(line.text || '').split(/\s+/).filter(Boolean);
  const weight = (w) => w.replace(/[^\w]/g, '').length + 2;
  const total = list.reduce((t, w) => t + weight(w), 0) || 1;
  let t = line.start;
  return list.map((w) => {
    const d = ((line.end - line.start) * weight(w)) / total;
    const word = { text: w, start: t, end: t + d };
    t += d;
    return word;
  });
}
// The clip's caption lines as the editor shows them.
function clipLines(clip, transcript) {
  const len = clip.end - clip.start;
  if (clip.cap_lines) { try { return JSON.parse(clip.cap_lines); } catch {} }
  const words = captionWords(transcript.segments || [], clip.start, clip.end, clip.text_edited ? clip.text : null);
  return groupsToLines(groupWords(words), len).map(({ start, end, text }) => ({ start, end, text }));
}
// Lines typed in the editor: cleaned, in order, inside the clip, no overlaps, empty ones dropped.
function cleanLines(list, clipLen) {
  if (!Array.isArray(list)) return null;
  const out = list.slice(0, 500).map((l) => ({
    start: Math.max(0, Math.min(clipLen, Number(l?.start) || 0)),
    end: Math.max(0, Math.min(clipLen, Number(l?.end) || 0)),
    text: assText(String(l?.text || '')).replace(/\s+/g, ' ').trim().slice(0, 200),
  })).filter((l) => l.text).sort((a, b) => a.start - b.start);
  out.forEach((l, i) => {
    if (i + 1 < out.length) l.end = Math.min(l.end, out[i + 1].start);
    if (l.end - l.start < 0.2) l.end = Math.min(clipLen, l.start + 0.2);
    l.start = +l.start.toFixed(2); l.end = +l.end.toFixed(2);
  });
  return out;
}

// Caption look: size, where on screen, and the highlight color. "auto" = how it always looked.
const CAP_SIZES = { small: 0.8, medium: 1, large: 1.25 };
const CAP_PLACES = ['auto', 'top', 'middle', 'bottom'];
// Colors in the caption file's own order (blue, green, red).
const CAP_COLORS = { auto: null, yellow: '00E6FF', green: '00FF66', pink: 'A34FFF', blue: 'FFCC33', orange: '0095FF', red: '303BFF', white: 'FFFFFF' };
function cleanCapStyle(b = {}) {
  return {
    size: CAP_SIZES[b.size] ? b.size : 'medium',
    place: CAP_PLACES.includes(b.place) ? b.place : 'auto',
    color: b.color in CAP_COLORS ? b.color : 'auto',
  };
}
const readCapStyle = (json) => { try { return cleanCapStyle(JSON.parse(json || '{}')); } catch { return cleanCapStyle(); } };

function buildAss(words, style, clipLen, shape = 'tall', opts = {}) {
  const bold = style === 'bold';
  const wide = shape === 'wide';
  const { W, H } = sizeOf(shape);
  const cs = cleanCapStyle(opts);
  // Wide clips: smaller words near the bottom, so they don't cover faces.
  const size = Math.round((wide ? (bold ? 72 : 58) : (bold ? 92 : 74)) * CAP_SIZES[cs.size]);
  const alignment = { top: 8, middle: 5 }[cs.place] || 2;
  const marginV = { top: wide ? 70 : 260, middle: 0, bottom: wide ? 50 : 200 }[cs.place] ?? (wide ? (bold ? 110 : 70) : (bold ? 560 : 300));
  const marginLR = wide ? 160 : 70;
  // Bold: the word being said in the color (yellow unless picked). Clean: all words in the color (white unless picked).
  const hi = CAP_COLORS[cs.color] || opts.brandHi || '00E6FF';
  const base = !bold && CAP_COLORS[cs.color] ? CAP_COLORS[cs.color] : 'FFFFFF';
  const head = `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,Archivo Black,${size},&H00${base}&,&H00FFFFFF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,${bold ? 7 : 5},${bold ? 3 : 2},${alignment},${marginLR},${marginLR},${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const out = [];
  const capLines = opts.lines ? opts.lines.map((l) => ({ ...l, words: spreadLine(l) })) : groupsToLines(groupWords(words), clipLen);
  for (const line of capLines) {
    const g = line.words;
    if (!g.length) continue;
    g.forEach((w, wi) => {
      const a = wi === 0 ? line.start : w.start;
      let b = wi + 1 < g.length ? g[wi + 1].start : line.end;
      // Captions stop when the ending card starts.
      if (opts.until != null) { if (a >= opts.until) return; b = Math.min(b, opts.until); }
      if (b - a < 0.02) return;
      // Bold: every word in capitals, the word being said in color and a little bigger.
      const text = g.map((x, xi) => {
        const t = assText(bold ? x.text.toUpperCase() : x.text);
        return bold && xi === wi ? `{\\c&H${hi}&\\fscx108\\fscy108}${t}{\\c&H${base}&\\fscx100\\fscy100}` : t;
      }).join(' ');
      out.push(`Dialogue: 0,${assTime(a)},${assTime(b)},Cap,,0,0,0,,${text}`);
    });
  }
  return head + out.join('\n') + '\n';
}

// ---------- Making a clip ----------
// fps=30 comes first, so a 60 fps phone video only has half the frames to crop and resize.
// posExpr: for "Follow faces", where the tall frame sits over time (0 = left edge, 1 = right edge).
// SHARPEN: the picture is made bigger with the sharpest resizer (lanczos), then lightly sharpened
// (only the brightness, not the colors, so no colored halos), so clips look crisp on Instagram,
// Facebook and TikTok even after they compress them again.
const SHARPEN = 'unsharp=5:5:0.9:5:5:0.0';
// extra.pre: filters on the original picture first (words removed); extra.post: the look, after resizing.
function videoFilter({ width, height }, framing, posExpr, extra = {}, shape = 'tall') {
  const { W, H } = sizeOf(shape);
  // A tall video made wide: the whole picture in the middle over a blurred copy, so no one's head is cut off.
  if (shape === 'wide' && height > width) framing = 'fit';
  const pre = extra.pre?.length ? `${extra.pre.join(',')},` : '';
  const post = extra.post?.length ? `,${extra.post.join(',')}` : '';
  if (framing === 'fit') {
    return `[0:v]${pre}fps=30,split=2[a][b];[a]scale=${W}:${H}:force_original_aspect_ratio=increase:flags=bilinear,crop=${W}:${H},boxblur=28:3,eq=brightness=-0.08[bg];` +
      `[b]scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos,${SHARPEN}${post},setsar=1[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,format=yuv420p[v]`;
  }
  const pos = posExpr ? `(${posExpr})` : ({ left: 0.15, center: 0.5, right: 0.85 }[framing] ?? 0.5);
  const [rw, rh] = shape === 'wide' ? [16, 9] : [9, 16];
  const cropW = `min(iw\\,ih*${rw}/${rh})`;
  const cropH = `min(ih\\,iw*${rh}/${rw})`;
  return `[0:v]${pre}fps=30,crop=${cropW}:${cropH}:(iw-${cropW})*${pos}:(ih-${cropH})/2,scale=${W}:${H}:flags=lanczos,${SHARPEN}${post},setsar=1,format=yuv420p[v]`;
}

// The full clip and its small preview are made in one go: the video is read once and the
// picture is split in two at the end.
const withPreview = (filter, shape = 'tall') => `${filter.replace(/\[v\]$/, '[vv]')};[vv]split=2[v][pv0];[pv0]scale=${shape === 'wide' ? '960:540' : '540:960'}:flags=bilinear[pv]`;

const RENDER_THREADS = Math.max(1, Math.floor((os.cpus()?.length || 2) / 2));
const escFilterPath = (p) => p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");

// Macs have a built-in video chip (VideoToolbox) that makes MP4s several times faster than the
// processor alone. If this Mac's ffmpeg can use it, it does; if it ever fails, the normal way is used.
let hwEncoder = null;
function hasHardwareEncoder() {
  if (hwEncoder !== null) return Promise.resolve(hwEncoder);
  if (process.env.CLIPS_HW === '1') return Promise.resolve((hwEncoder = true)); // tests: pretend it's there
  if (process.platform !== 'darwin' || process.env.CLIPS_HW === '0') return Promise.resolve((hwEncoder = false));
  return new Promise((resolve) => {
    execFile(ffmpegPath(), ['-hide_banner', '-encoders'], { maxBuffer: 4 << 20 }, (err, stdout) => resolve((hwEncoder = !err && /h264_videotoolbox/.test(String(stdout)))));
  });
}

// Size caps keep files small enough to play and save quickly, even over a phone connection,
// while staying sharp for Reels, Shorts and TikTok (all re-compress uploads anyway).
const fullVideo = (hw) => (hw
  ? ['-c:v', 'h264_videotoolbox', '-b:v', '8M', '-maxrate', '10M', '-bufsize', '16M', '-profile:v', 'high', '-allow_sw', '1', '-bf', '0']
  : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-maxrate', '10M', '-bufsize', '16M', '-profile:v', 'high', '-level', '4.1']);
const smallVideo = (hw) => (hw
  ? ['-c:v', 'h264_videotoolbox', '-b:v', '900k', '-maxrate', '1200k', '-bufsize', '2M', '-profile:v', 'main', '-allow_sw', '1', '-bf', '0']
  : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-maxrate', '1200k', '-bufsize', '2M', '-profile:v', 'main']);

// Sound and picture: the sound follows its own clock in the video (gaps are filled with
// silence, never squeezed out), so the voice stays on the lips for the whole clip. audioShift
// moves the sound for videos that came in with it early or late (the clip editor's Sound timing).
function renderArgs({ source, start, len, filter, file, preview, hw, audioShift = 0, shape = 'tall', images = [] }) {
  const shift = Math.max(-2, Math.min(2, Number(audioShift) || 0));
  const from = start + shift;
  const audioIn = shift ? ['-ss', String(Math.max(0, from).toFixed(3)), '-t', String((len + 1).toFixed(2)), '-i', source] : [];
  const a = shift ? '1:a?' : '0:a?';
  const af = ['aresample=async=1:first_pts=0', ...(from < 0 ? [`adelay=${Math.round(-from * 1000)}:all=1`] : []), ...(shift ? [`atrim=0:${len.toFixed(3)}`] : [])].join(',');
  // Branding pictures (logo, QR code) come in last (from input 1, or 2 when the sound has its own input).
  const logoIn = images.flatMap((f) => ['-loop', '1', '-t', String((len + 0.5).toFixed(2)), '-i', f]);
  return ['-hide_banner', '-y', '-ss', String(start), '-t', String(len.toFixed(2)), '-i', source, ...audioIn, ...logoIn,
    '-filter_complex', withPreview(filter, shape),
    '-map', '[v]', '-map', a, ...fullVideo(hw), '-pix_fmt', 'yuv420p', '-g', '60',
    '-af', af, '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2', '-movflags', '+faststart', file,
    '-map', '[pv]', '-map', a, ...smallVideo(hw), '-pix_fmt', 'yuv420p', '-g', '60',
    '-af', af, '-c:a', 'aac', '-b:a', '64k', '-ar', '44100', '-ac', '2', '-movflags', '+faststart', preview,
    // Use only half of the Mac's processor so everything else stays smooth while clips are made.
    '-threads', String(RENDER_THREADS), '-filter_complex_threads', String(RENDER_THREADS)];
}

async function renderClip(job, clip, transcript) {
  const dir = path.join(clipsDir, String(job.id));
  const tag = crypto.randomBytes(3).toString('hex');
  const file = `clip-${clip.n}-${tag}.mp4`;
  const preview = `clip-${clip.n}-${tag}-small.mp4`;
  const poster = `clip-${clip.n}-${tag}.jpg`;
  const len = clip.end - clip.start;
  let posExpr = null;
  const shape = clip.shape === 'wide' ? 'wide' : 'tall';
  // A wide clip from a wide video already shows the whole width, so there's nothing to follow.
  if (clip.framing === 'face' && (shape === 'tall' || job.width / job.height > 16 / 9 + 0.05)) {
    // Find the faces and follow them. If anything goes wrong, the middle of the picture is used.
    try {
      // When words are said in this clip, so the frame follows the person who is talking.
      const speech = (transcript.segments || []).flatMap((sg) => (sg.words?.length ? sg.words : [sg]))
        .filter((w) => w.end > clip.start && w.start < clip.end).map((w) => [w.start - clip.start, w.end - clip.start]);
      const fp = await facePath({ ffmpeg: ffmpegPath(), source: job.source_file, start: clip.start, len, width: job.width, height: job.height, speech });
      posExpr = fp?.expr || null;
    } catch (err) {
      console.warn('[clips] face finder:', err.message);
    }
  }
  // Hollywood look (clips are already sharpened, so the look's own sharpening is left out) and
  // words removed from the original picture, before the new captions go on.
  const extra = { pre: [], post: [] };
  if (clip.look && clip.look !== 'off') extra.post = (await look.lookFilters(clip.look)).filter((f) => !f.startsWith('unsharp'));
  if (clip.remove_text) {
    try {
      const r = await textremove.removalFilters({ ffmpeg: ffmpegPath(), source: job.source_file, width: job.width, height: job.height, start: clip.start, len });
      extra.pre = r.filters;
    } catch (err) {
      console.warn('[clips] remove words:', err.message);
    }
  }
  const plain = videoFilter(job, clip.framing, posExpr, extra, shape);
  const brand = clip.brand ? branding.read(job.id) : null;
  const planAss = `clip-${clip.n}-${tag}-brand.ass`;
  const plan = brand && branding.isSet(brand) ? branding.overlayPlan(brand, shape, len, {
    jobId: job.id, firstInput: Math.max(-2, Math.min(2, Number(clip.audio_shift) || 0)) ? 2 : 1, assName: planAss, fontsArg: escFilterPath(fontsDir),
  }) : null;
  let filter = plain;
  let assFile = null;
  const typed = clip.cap_lines ? (() => { try { return JSON.parse(clip.cap_lines); } catch { return null; } })() : null;
  if (clip.captions !== 'none' && (typed || transcript.segments.length)) {
    const words = typed ? [] : captionWords(transcript.segments, clip.start, clip.end, clip.text_edited ? clip.text : null);
    if (words.length || typed?.length) {
      assFile = `clip-${clip.n}-${tag}.ass`;
      fs.writeFileSync(path.join(dir, assFile), buildAss(words, clip.captions, len, shape, { ...readCapStyle(clip.cap_style), lines: typed, brandHi: branding.captionColor(brand), until: plan?.endAt ?? null }));
      filter = filter.replace(/\[v\]$/, `[pre];[pre]ass=filename='${assFile}':fontsdir='${escFilterPath(fontsDir)}'[v]`);
    }
  }
  // Your branding on top of everything: the darkened ending card, the logo (small in its corner,
  // then big on the ending card), the QR code, and the words (band and ending card).
  let images = [], brandAss = null;
  if (plan) {
    images = plan.inputs;
    if (plan.ass) fs.writeFileSync(path.join(dir, brandAss = planAss), plan.ass);
    filter = filter.replace(/\[v\]$/, `[brin];${plan.chain}`);
  }
  const hw = await hasHardwareEncoder();
  const make = (f, useHw) => run(ffmpegPath(), renderArgs({ source: job.source_file, start: clip.start, len, filter: f, file, preview, hw: useHw, audioShift: clip.audio_shift, shape, images: f === plain ? [] : images }), { cwd: dir });
  // Try the fast way first; if anything goes wrong, the slower ways that always work.
  const tries = [[filter, hw], ...(hw ? [[filter, false]] : []), ...(assFile ? [[plain, false]] : [])];
  try {
    for (let i = 0; i < tries.length; i++) {
      try {
        await make(...tries[i]);
        if (tries[i][0] === plain && assFile) clip.captionNote = 'Captions could not be added on this computer.';
        if (hw && !tries[i][1]) hwEncoder = false; // the video chip didn't work here: don't try it again
        break;
      } catch (err) {
        if (i === tries.length - 1) throw err;
      }
    }
  } finally {
    if (assFile) fs.rmSync(path.join(dir, assFile), { force: true });
    if (brandAss) fs.rmSync(path.join(dir, brandAss), { force: true });
  }
  await run(ffmpegPath(), ['-hide_banner', '-y', '-ss', String(Math.min(1, len / 3)), '-i', file, '-frames:v', '1', '-vf', 'scale=360:-2', '-q:v', '4', poster], { cwd: dir }).catch(() => {});
  return {
    file,
    preview: fs.existsSync(path.join(dir, preview)) ? preview : null,
    poster: fs.existsSync(path.join(dir, poster)) ? poster : null,
  };
}

// Clips made before previews existed get a small copy made from the finished clip.
async function makeMissingPreviews() {
  const rows = db.prepare(`SELECT * FROM clips WHERE status='ready' AND file IS NOT NULL AND preview IS NULL ORDER BY id DESC LIMIT 50`).all();
  for (const c of rows) {
    const dir = path.join(clipsDir, String(c.job_id));
    if (!fs.existsSync(path.join(dir, c.file))) continue;
    const preview = c.file.replace(/\.mp4$/, '-small.mp4');
    try {
      await run(ffmpegPath(), ['-hide_banner', '-y', '-i', c.file, '-vf', c.shape === 'wide' ? 'scale=960:540:flags=bilinear' : 'scale=540:960:flags=bilinear', ...smallVideo(false), '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', '-threads', String(RENDER_THREADS), preview], { cwd: dir });
      db.prepare('UPDATE clips SET preview=? WHERE id=? AND file=?').run(preview, c.id, c.file);
    } catch (err) {
      console.error(`[clips] preview for clip ${c.id}: ${err.message}`);
      db.prepare(`UPDATE clips SET preview='' WHERE id=?`).run(c.id); // don't keep trying
    }
  }
}

// ---------- The work queue ----------
const getJob = (id) => db.prepare('SELECT * FROM clip_jobs WHERE id=?').get(id);
const setJob = (id, fields) => {
  const keys = Object.keys(fields);
  db.prepare(`UPDATE clip_jobs SET ${keys.map((k) => `${k}=@${k}`).join(', ')} WHERE id=@id`).run({ ...fields, id });
};
let busy = false;

async function processJob(job) {
  const settings = JSON.parse(job.settings || '{}');
  const step = (text, progress) => setJob(job.id, progress == null ? { step: text } : { step: text, progress });
  let transcript = job.transcript ? readTranscript(job.transcript) : null;
  if (!transcript && settings.link && !fs.existsSync(job.source_file)) {
    // A video from a link: get it first (official ways only, see linkimport.js).
    step('Getting the video from your account…', 1);
    const found = await linkimport.findVideo(settings.link);
    if (found.kind === 'none') throw new Error(found.why);
    await linkimport.saveVideo(found, job.source_file, (f) => step(`Getting the video from ${found.from || 'your account'}… ${Math.round(f * 100)}%`, 1));
  }
  if (!transcript) {
    step('Checking the video…', 2);
    const info = await probe(job.source_file);
    if (!info) throw new Error("This file doesn't look like a video ffmpeg can read.");
    Object.assign(job, info);
    setJob(job.id, { duration: info.duration, width: info.width, height: info.height });
    let note = null;
    if (info.hasAudio) {
      try { await ensureModels((t) => step(t), settings.words); } catch (err) { note = `Couldn't download the speech model (${err.message}). Clips were picked without listening.`; }
    }
    step('Listening to the video and writing down every word…', 5);
    const t0 = { at: null, time: 0 };
    let resumed = false;
    transcript = info.hasAudio
      ? await transcribe(job.source_file, (at, m = {}) => {
        if (m.resumed) resumed = true;
        if (t0.at == null || m.resumed) { t0.at = at; t0.time = Date.now(); }
        const again = resumed ? ' (picked up where it left off)' : '';
        step(`Listening… ${fmtDur(at)} of ${fmtDur(info.duration)}${again}${timeLeft(at, info.duration, t0.time, t0.at)}`, 5 + Math.round((at / info.duration) * 55));
      }, undefined, settings.words)
      : { segments: [], loudness: [] };
    if (!info.hasAudio) note = 'This video has no sound, so clips were picked without captions.';
    else if (transcript.speechReason) note = `${transcript.speechReason} Clips were picked by energy, without captions.`;
    else if (!transcript.segments.length) note = note || 'No talking was found, so clips were picked by energy, without captions.';
    wordfix.applySaved(transcript); // words you taught it earlier ("Candy Cane Lane")
    setJob(job.id, { transcript: JSON.stringify(transcript), note });
  }

  if (!db.prepare('SELECT 1 FROM clips WHERE job_id=?').get(job.id)) {
    step('Finding the best moments…', 62);
    const picks = pickClips({ ...transcript, duration: job.duration, length: settings.length, count: settings.count });
    const ins = db.prepare(`INSERT INTO clips (job_id, n, start, end, score, reason, title, text, framing, captions, look, remove_text, shape)
      VALUES (@job_id, @n, @start, @end, @score, @reason, @title, @text, @framing, @captions, @look, @remove_text, @shape)`);
    db.transaction(() => picks.forEach((p, i) => ins.run({ ...p, job_id: job.id, n: i + 1, framing: settings.framing || 'face', captions: settings.captions || 'bold',
      look: LOOK_CHOICES.includes(settings.look) ? settings.look : 'off', remove_text: settings.removeText ? 1 : 0, shape: SHAPES.includes(settings.shape) ? settings.shape : 'tall' })))();
    db.prepare('UPDATE clips SET brand=? WHERE job_id=?').run(brandNew(job.id), job.id);
  }
  setJob(job.id, { status: 'ready', step: null, progress: 100 });
}

async function renderPending(jobId) {
  const job = getJob(jobId);
  const transcript = readTranscript(job.transcript);
  const list = () => db.prepare(`SELECT * FROM clips WHERE job_id=? AND status IN ('pending','rendering') ORDER BY n`).all(jobId);
  let clip;
  const total = db.prepare('SELECT COUNT(*) AS n FROM clips WHERE job_id=?').get(jobId).n;
  const startedAt = Date.now();
  let doneAtStart = null;
  while ((clip = list()[0])) {
    const done = total - list().length;
    if (doneAtStart == null) doneAtStart = done;
    setJob(jobId, { step: `Making clip ${done + 1} of ${total}…${timeLeft(done, total, startedAt, doneAtStart)}` });
    db.prepare(`UPDATE clips SET status='rendering', error=NULL WHERE id=?`).run(clip.id);
    try {
      const old = [clip.file, clip.poster, clip.preview].filter(Boolean);
      const out = await renderClip(job, clip, transcript);
      const still = db.prepare('SELECT id FROM clips WHERE id=?').get(clip.id);
      if (!still) continue;
      db.prepare(`UPDATE clips SET status='ready', file=?, poster=?, preview=?, error=? WHERE id=? AND status='rendering'`).run(out.file, out.poster, out.preview, clip.captionNote || null, clip.id);
      if (db.prepare('SELECT status FROM clips WHERE id=?').get(clip.id).status === 'ready') {
        old.forEach((f) => fs.rmSync(path.join(clipsDir, String(jobId), f), { force: true }));
        refreshPosts(clip.id);
      }
    } catch (err) {
      db.prepare(`UPDATE clips SET status='failed', error=? WHERE id=?`).run(String(err.message).slice(0, 500), clip.id);
    }
  }
  setJob(jobId, { step: null });
  checkFixRuns().catch(() => {});
}

async function work() {
  if (busy) return;
  busy = true;
  try {
    for (;;) {
      const job = db.prepare(`SELECT * FROM clip_jobs WHERE status IN ('queued','working') ORDER BY id LIMIT 1`).get()
        || db.prepare(`SELECT j.* FROM clip_jobs j WHERE j.status='ready' AND EXISTS (SELECT 1 FROM clips c WHERE c.job_id=j.id AND c.status IN ('pending','rendering')) ORDER BY j.id LIMIT 1`).get();
      if (!job) { await makeMissingPreviews().catch((e) => console.error('[clips] previews', e.message)); break; }
      try {
        if (job.status !== 'ready') {
          setJob(job.id, { status: 'working', error: null });
          await processJob(job);
        }
        if (getJob(job.id)) await renderPending(job.id);
      } catch (err) {
        console.error('[clips]', err);
        if (getJob(job.id)) setJob(job.id, { status: 'failed', error: String(err.message).slice(0, 500), step: null });
      }
    }
  } finally { busy = false; }
}

function fmtDur(s) {
  s = Math.round(s || 0);
  return s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// ---------- API (/api/clips) ----------
const router = express.Router();

// Big enough for a long video straight from a camera or phone (two hours of 4K is about 50 GB).
const MAX_UPLOAD = 100 * 1024 ** 3;
const GB = 1024 ** 3;
// Free space on the Mac's disk where clips are kept (null if the Mac can't say).
function freeSpace(dir = clipsDir) {
  try { const s = fs.statfsSync(dir); return s.bavail * s.bsize; } catch { return null; }
}
// A video needs room for itself, its clips and some to spare, or the Mac's disk fills up and
// everything (posting too) stops working. Checked before the upload starts, from its size.
const SPARE = 3 * GB;
function roomFor(bytes, free = freeSpace()) {
  if (free == null || !bytes) return null;
  if (bytes + SPARE <= free) return null;
  const need = Math.ceil((bytes + SPARE - free) / GB);
  return `Your Mac needs about ${need} GB more free space for this video (it has ${(free / GB).toFixed(1)} GB free). Delete videos you are done with in Viral Clips, or empty the Trash, then try again.`;
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const dir = path.join(clipsDir, `upload-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) => cb(null, `source${(path.extname(file.originalname) || '.mp4').toLowerCase().replace(/[^.\w]/g, '')}`),
  }),
  limits: { fileSize: MAX_UPLOAD },
  fileFilter: (req, file, cb) => cb(null, /^video\//.test(file.mimetype) || /\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(file.originalname)),
});

const fileSize = (f) => { try { return fs.statSync(f).size; } catch { return null; } };
// The text a clip is posted with; with branding on, the phone and website are added at the end.
function postText(c) {
  const t = c.post_caption != null ? c.post_caption : (firstSentence(c.text, 300) || c.title || '');
  return c.brand ? branding.withContact(t, branding.read(c.job_id)) : t;
}
function clipOut(c) {
  const base = `/clipfile/${c.job_id}/`;
  return {
    id: c.id, job_id: c.job_id, n: c.n, start: c.start, end: c.end, length: +(c.end - c.start).toFixed(1),
    score: c.score, mine: c.reason === MINE, reason: c.reason, title: c.title, caption: postText(c), post_caption: c.post_caption || '', post_caption_set: c.post_caption != null, brand: Boolean(c.brand), cap_style: readCapStyle(c.cap_style), lines_edited: Boolean(c.cap_lines), text: c.text, text_edited: Boolean(c.text_edited),
    framing: c.framing, shape: c.shape || 'tall', captions: c.captions, look: c.look || 'off', remove_text: Boolean(c.remove_text), audio_shift: c.audio_shift || 0, status: c.status, error: c.error, scheduled_at: c.scheduled_at || null,
    url: c.file ? base + c.file : null, poster_url: c.poster ? base + c.poster : null,
    preview_url: c.preview ? base + c.preview : (c.file ? base + c.file : null),
    size: c.file ? fileSize(path.join(clipsDir, String(c.job_id), c.file)) : null,
  };
}

function jobOut(j) {
  return {
    id: j.id, name: j.name, duration: j.duration, width: j.width, height: j.height,
    brand: (() => { const b = branding.read(j.id); return { set: branding.isSet(b), name: b.name || '' }; })(),
    settings: JSON.parse(j.settings || '{}'), status: j.status, step: j.step, progress: j.progress, error: j.error, note: j.note, created_at: j.created_at,
    // The whole video, for picking your own part with the scrub bar.
    source_url: j.source_file && fs.existsSync(j.source_file) ? `/clipfile/${j.id}/${path.basename(j.source_file)}` : null,
    // Clips you picked yourself come first, newest first; then the best moments.
    clips: db.prepare(`SELECT * FROM clips WHERE job_id=? ORDER BY CASE WHEN reason=? THEN 0 ELSE 1 END, CASE WHEN reason=? THEN -n ELSE 0 END, score DESC, n`).all(j.id, MINE, MINE).map(clipOut),
  };
}

router.get('/', (req, res) => {
  res.json(db.prepare('SELECT * FROM clip_jobs ORDER BY id DESC').all().map(jobOut));
});

const checkRoom = (req, res, next) => {
  const why = roomFor(Number(req.headers['content-length']) || 0);
  if (!why) return next();
  res.set('Connection', 'close').status(507).json({ error: why });
};
const uploadVideo = (req, res, next) => upload.single('video')(req, res, (err) => {
  if (!err) return next();
  // (multer already deleted the half-uploaded file; its empty folder goes at the next start)
  const msg = err.code === 'LIMIT_FILE_SIZE' ? 'That video is bigger than 100 GB. Export it a bit smaller (1080p is plenty for clips) and try again.'
    : /ENOSPC/.test(err.code || err.message) ? "Your Mac's disk is full. Delete videos you are done with in Viral Clips, or empty the Trash, then try again."
      : `The upload stopped (${err.message}). Try again.`;
  res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 500).json({ error: msg });
});

router.post('/', checkRoom, uploadVideo, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Pick a video file first (MP4, MOV, M4V, WebM or MKV).' });
  const settings = readSettings(req.body);
  const name = String(req.body.name || path.parse(req.file.originalname).name || 'Video').trim().slice(0, 120);
  const { lastInsertRowid: id } = db.prepare('INSERT INTO clip_jobs (name, source_file, settings) VALUES (?,?,?)').run(name, '', JSON.stringify(settings));
  const dir = path.join(clipsDir, String(id));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.renameSync(req.file.destination, dir);
  db.prepare('UPDATE clip_jobs SET source_file=? WHERE id=?').run(path.join(dir, req.file.filename), id);
  work();
  res.status(201).json(jobOut(getJob(id)));
});

const readSettings = (b = {}) => ({
  length: LENGTHS[b.length] ? b.length : 'medium',
  framing: FRAMINGS.includes(b.framing) ? b.framing : 'face',
  captions: CAPTIONS.includes(b.captions) ? b.captions : 'bold',
  count: Math.max(1, Math.min(MAX_CLIPS, Number(b.count) || 8)),
  words: b.words === 'best' ? 'best' : 'fast',
  look: LOOK_CHOICES.includes(b.look) ? b.look : 'hollywood',
  removeText: b.removeText === true || /^(1|true|on)$/.test(String(b.removeText || '')),
  shape: SHAPES.includes(b.shape) ? b.shape : 'tall',
});

// A video from a link to your own post (see linkimport.js for which links work and why).
router.post('/link', async (req, res) => {
  const link = String(req.body?.url || '').trim().slice(0, 2000);
  if (!link) return res.status(400).json({ error: 'Paste a link first.' });
  let found;
  try { found = await linkimport.findVideo(link); } catch (err) { return res.status(502).json({ error: `Couldn't check that link right now (${err.message}). Try again in a minute.` }); }
  if (found.kind === 'none') return res.status(422).json({ error: found.why, platform: found.platform });
  const settings = { ...readSettings(req.body), link };
  const name = String(req.body?.name || found.name || `${{ youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook' }[found.platform] || 'Linked'} video`).trim().slice(0, 120);
  const { lastInsertRowid: id } = db.prepare('INSERT INTO clip_jobs (name, source_file, settings) VALUES (?,?,?)').run(name, '', JSON.stringify(settings));
  const dir = path.join(clipsDir, String(id));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const source = path.join(dir, `source${path.extname(found.file || '').toLowerCase() || '.mp4'}`);
  db.prepare('UPDATE clip_jobs SET source_file=? WHERE id=?').run(source, id);
  if (found.kind === 'local') {
    try { await linkimport.saveVideo(found, source); } catch { /* the worker tries again */ }
  }
  work();
  res.status(201).json({ ...jobOut(getJob(id)), how: found.kind === 'local' ? 'local' : 'api', from: found.from || null });
});

// "Fix words": the wrong words become the right ones in this video's transcript, every clip's
// words and name (each changed clip is made again), and posts in Viral Post not yet sent.
// ---- Branding of one video: logo, business name, location and phone on its clips ----
const brandOut = (jobId) => { const s = branding.read(jobId); return { ...s, logo_url: s.hasLogo ? `/api/clips/${jobId}/branding/logo?v=${encodeURIComponent(s.updatedAt || '')}` : null, qr_url: s.hasQr ? `/api/clips/${jobId}/branding/qr?v=${encodeURIComponent(s.updatedAt || '')}` : null, set: branding.isSet(s) }; };
const logoUpload = multer({ storage: multer.diskStorage({ destination: os.tmpdir() }), limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /^image\//.test(file.mimetype) || /\.(png|jpe?g|webp|gif|heic)$/i.test(file.originalname)) });
const needJob = (req, res, next) => { const j = getJob(req.params.id); if (!j) return res.status(404).json({ error: 'Not found' }); req.job = j; next(); };
// Clips of this video take the branding and are made again.
const brandAll = (jobId) => { const n = db.prepare(`UPDATE clips SET brand=1, status=CASE WHEN status='rendering' THEN status ELSE 'pending' END, error=NULL WHERE job_id=?`).run(jobId).changes; work(); return n; };
router.get('/:id/branding', needJob, (req, res) => res.json(brandOut(req.job.id)));
router.get('/:id/branding/logo', needJob, (req, res) => {
  const f = branding.logoFile(req.job.id);
  if (!fs.existsSync(f)) return res.status(404).end();
  res.set('Cache-Control', 'no-cache').sendFile(f);
});
router.post('/:id/branding', needJob, (req, res, next) => logoUpload.single('logo')(req, res, (err) => (err ? res.status(400).json({ error: 'That logo file is too big or not a picture. Use a PNG or JPG under 15 MB.' }) : next())), async (req, res) => {
  const jobId = req.job.id;
  let logo = null;
  if (req.file) {
    // Any picture becomes a PNG of at most 800 pixels (a see-through background stays see-through).
    const out = path.join(os.tmpdir(), `logo-${crypto.randomBytes(4).toString('hex')}.png`);
    try {
      await run(ffmpegPath(), ['-hide_banner', '-y', '-i', req.file.path, '-frames:v', '1', '-vf', "scale='min(800,iw)':'min(800,ih)':force_original_aspect_ratio=decrease:flags=lanczos,format=rgba", out]);
      const size = await pngSize(out);
      if (!size) throw new Error('size');
      fs.mkdirSync(path.dirname(branding.logoFile(jobId)), { recursive: true });
      fs.copyFileSync(out, branding.logoFile(jobId));
      logo = { logoW: size.w, logoH: size.h };
    } catch {
      return res.status(400).json({ error: 'Could not read that logo. Try a PNG or JPG picture.' });
    } finally { fs.rmSync(out, { force: true }); fs.rmSync(req.file.path, { force: true }); }
  }
  await branding.save(jobId, req.body || {}, logo);
  // "Save and put it on all clips of this video"
  const remade = req.body?.applyAll === 'true' || req.body?.applyAll === true ? brandAll(jobId) : 0;
  res.json({ ...brandOut(jobId), remade, job: jobOut(getJob(jobId)) });
});
router.post('/:id/branding/copy', needJob, async (req, res) => {
  const from = getJob(req.body?.from);
  if (!from || from.id === req.job.id) return res.status(400).json({ error: 'Pick another video.' });
  await branding.copy(from.id, req.job.id);
  res.json(brandOut(req.job.id));
});
router.delete('/:id/branding/logo', needJob, async (req, res) => { await branding.removeLogo(req.job.id); res.json(brandOut(req.job.id)); });
// The QR code picture of this video (shown in the branding window).
router.get('/:id/branding/qr', needJob, (req, res) => {
  const f = branding.qrFile(req.job.id);
  if (!fs.existsSync(f)) return res.status(404).end();
  res.set('Cache-Control', 'no-cache').sendFile(f);
});
// Saved businesses: save this video's branding as one, or use one on this video.
const kitsOut = () => branding.listKits().map((k) => ({ id: k.id, name: k.name, hasLogo: k.hasLogo, phone: k.data.phone || '', website: k.data.website || '' }));
router.get('/brands', (req, res) => res.json(kitsOut()));
router.get('/brands/:kit/logo', (req, res) => {
  const f = branding.kitLogo(req.params.kit);
  if (!fs.existsSync(f)) return res.status(404).end();
  res.set('Cache-Control', 'no-cache').sendFile(f);
});
router.delete('/brands/:kit', (req, res) => { branding.deleteKit(Number(req.params.kit)); res.json(kitsOut()); });
router.post('/:id/branding/save-business', needJob, (req, res) => {
  if (!branding.isSet(branding.read(req.job.id))) return res.status(400).json({ error: 'Type the business name or add a logo first.' });
  const kit = branding.saveKit(req.job.id);
  res.json({ kit: { id: kit.id, name: kit.name }, kits: kitsOut() });
});
router.post('/:id/branding/use-business', needJob, async (req, res) => {
  const s = await branding.useKit(req.body?.kit, req.job.id);
  if (!s) return res.status(404).json({ error: 'That business is not saved any more.' });
  res.json(brandOut(req.job.id));
});

// Width and height of a PNG, from its header.
async function pngSize(file) {
  try {
    const fd = await fs.promises.open(file, 'r');
    const buf = Buffer.alloc(24);
    await fd.read(buf, 0, 24, 0); await fd.close();
    if (buf.toString('ascii', 12, 16) !== 'IHDR') return null;
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  } catch { return null; }
}

router.get('/word-fixes', (req, res) => res.json(wordfix.list()));
router.delete('/word-fixes/:id', (req, res) => { wordfix.forget(Number(req.params.id)); res.json(wordfix.list()); });
// "Same post text and name for all clips": one post text and one name go on every clip of
// this video. Empty boxes take the post text or name off every clip. Posts made from these
// clips that haven't gone out yet can be changed too.
function textAllPosts(clipIds) {
  if (!clipIds.length) return [];
  return db.prepare(`SELECT p.id, SUM(t.status IN ('published','publishing')) AS out FROM posts p JOIN post_targets t ON t.post_id=p.id
    WHERE p.clip_id IN (${clipIds.map(() => '?').join(',')}) GROUP BY p.id`).all(...clipIds);
}
router.get('/:id/text-all', (req, res) => {
  const j = getJob(req.params.id);
  if (!j) return res.status(404).json({ error: 'Not found' });
  const ids = db.prepare('SELECT id FROM clips WHERE job_id=?').all(j.id).map((r) => r.id);
  res.json({ waitingPosts: textAllPosts(ids).filter((p) => !p.out).length });
});
router.post('/:id/text-all', (req, res) => {
  const j = getJob(req.params.id);
  if (!j) return res.status(404).json({ error: 'Not found' });
  const b = req.body || {};
  const postCaption = typeof b.postCaption === 'string' ? b.postCaption.trim().slice(0, 2200) : null;
  const title = typeof b.title === 'string' ? b.title.trim().slice(0, 100) : null;
  if (postCaption === null && title === null) return res.status(400).json({ error: 'Nothing to change.' });
  const out = db.transaction(() => {
    const ids = db.prepare('SELECT id FROM clips WHERE job_id=?').all(j.id).map((r) => r.id);
    if (postCaption !== null) db.prepare('UPDATE clips SET post_caption=? WHERE job_id=?').run(postCaption, j.id);
    if (title !== null) db.prepare('UPDATE clips SET title=? WHERE job_id=?').run(title, j.id);
    let posts = 0;
    if (b.posts !== false) {
      for (const p of textAllPosts(ids).filter((x) => !x.out)) {
        if (postCaption !== null) db.prepare('UPDATE posts SET caption=? WHERE id=?').run(postCaption, p.id);
        if (title !== null) db.prepare('UPDATE posts SET title=? WHERE id=?').run(title || null, p.id);
        posts++;
      }
    }
    return { clips: ids.length, posts };
  })();
  res.json({ ...out, job: jobOut(getJob(j.id)) });
});

router.post('/:id/fix-words', (req, res) => {
  const j = getJob(req.params.id);
  if (!j) return res.status(404).json({ error: 'Not found' });
  const wrong = String(req.body?.wrong || '').trim().slice(0, 200);
  const right = String(req.body?.right || '').trim().slice(0, 200);
  if (!wordfix.phrase(wrong)) return res.status(400).json({ error: 'Type the wrong words first.' });
  if (!right) return res.status(400).json({ error: 'Type the right words.' });
  const out = db.transaction(() => {
    const r = fixJob(j, wrong, right);
    const posts = wordfix.fixPosts(wrong, right, { clipIds: r.allClipIds });
    if (req.body?.remember !== false) wordfix.remember(wrong, right);
    recordRun(wrong, right, r.changedIds, posts);
    return { clips: r.changedIds.length, transcript: r.transcript, ...posts };
  })();
  work();
  res.json({ ...out, job: jobOut(getJob(j.id)) });
});

// Fixes one video: its transcript (keeping word timing) and every clip's words and name.
// Changed clips are set to be made again.
function fixJob(j, wrong, right) {
  const transcript = readTranscript(j.transcript);
  const before = transcript.segments.map((s) => JSON.stringify(s.words || s.text));
  const inTranscript = wordfix.fixTranscript(transcript, wrong, right);
  if (inTranscript) setJob(j.id, { transcript: JSON.stringify(transcript) });
  const clips = db.prepare('SELECT * FROM clips WHERE job_id=?').all(j.id);
  const changedIds = [];
  for (const c of clips) {
    const t = wordfix.fixText(c.text, wrong, right), n = wordfix.fixText(c.title, wrong, right);
    const pc = wordfix.fixText(c.post_caption || '', wrong, right);
    if (pc.count) db.prepare('UPDATE clips SET post_caption=? WHERE id=?').run(pc.text, c.id);
    let typedFixed = 0;
    if (c.cap_lines) {
      try {
        const ls = JSON.parse(c.cap_lines).map((l) => { const r = wordfix.fixText(l.text, wrong, right); typedFixed += r.count; return { ...l, text: r.text }; });
        if (typedFixed) db.prepare('UPDATE clips SET cap_lines=? WHERE id=?').run(JSON.stringify(ls), c.id);
      } catch { /* leave them */ }
    }
    // Captions come from the transcript's words, so a clip whose part of the transcript changed is made again too.
    const heard = inTranscript && !c.text_edited && transcript.segments.some((s, i) => s.end > c.start && s.start < c.end && JSON.stringify(s.words || s.text) !== before[i]);
    if (!t.count && !n.count && !heard && !typedFixed) continue;
    db.prepare(`UPDATE clips SET text=?, title=?, status=CASE WHEN status='rendering' THEN status ELSE 'pending' END, error=NULL WHERE id=?`)
      .run(t.text, (n.text || '').slice(0, 100) || c.title, c.id);
    changedIds.push(c.id);
  }
  return { transcript: inTranscript, changedIds, allClipIds: clips.map((c) => c.id) };
}

function recordRun(wrong, right, clipIds, posts, starter = null) {
  db.prepare('INSERT INTO word_fix_runs (wrong, right, clip_ids, posts_fixed, already_out, starter) VALUES (?,?,?,?,?,?)')
    .run(wrong, right, JSON.stringify(clipIds), posts.fixed || 0, posts.alreadyOut || 0, starter);
}

// The fixes the app ships with (wordfix.STARTER_FIXES) run once by themselves, on every video
// and on posts not sent yet, with no steps from anyone. All of one right word are one buzz.
function applyStarterFixes() {
  const done = new Set(db.prepare('SELECT starter FROM word_fix_runs WHERE starter IS NOT NULL').all().map((r) => r.starter));
  const todo = wordfix.STARTER_FIXES.filter(([w, r]) => !done.has(`${w}=>${r}`));
  if (!todo.length) return 0;
  db.transaction(() => {
    const byRight = new Map();
    for (const [wrong, right] of todo) {
      const sum = byRight.get(right) || { clipIds: new Set(), fixed: 0, alreadyOut: 0, keys: [] };
      for (const j of db.prepare(`SELECT * FROM clip_jobs`).all()) fixJob(j, wrong, right).changedIds.forEach((id) => sum.clipIds.add(id));
      const p = wordfix.fixPosts(wrong, right);
      sum.fixed += p.fixed; sum.alreadyOut += p.alreadyOut;
      wordfix.remember(wrong, right);
      sum.keys.push(`${wrong}=>${right}`);
      byRight.set(right, sum);
    }
    for (const [right, sum] of byRight) {
      const anything = sum.clipIds.size || sum.fixed;
      sum.keys.forEach((key, i) => {
        // Only the first row carries the counts and the buzz; the others just mark the fix as done.
        if (i === 0) recordRun(key.split('=>')[0], right, [...sum.clipIds], { fixed: sum.fixed, alreadyOut: sum.alreadyOut }, key);
        else db.prepare(`INSERT INTO word_fix_runs (wrong, right, starter, notified) VALUES (?,?,?,1)`).run(key.split('=>')[0], right, key);
      });
      if (!anything) db.prepare('UPDATE word_fix_runs SET notified=1 WHERE starter=?').run(sum.keys[0]);
    }
  })();
  return todo.length;
}

// Some improvements need clips made again. Each runs once by itself (no steps for anyone);
// posts not sent yet get the remade video too (refreshPosts).
db.exec('CREATE TABLE IF NOT EXISTS clip_migrations (name TEXT PRIMARY KEY, done_at TEXT NOT NULL DEFAULT (datetime(\'now\')))');
function remakeOnce(name, where) {
  if (db.prepare('SELECT 1 FROM clip_migrations WHERE name=?').get(name)) return 0;
  const n = db.transaction(() => {
    db.prepare('INSERT INTO clip_migrations (name) VALUES (?)').run(name);
    return db.prepare(`UPDATE clips SET status='pending', error=NULL WHERE status='ready' AND ${where}`).run().changes;
  })();
  if (n) console.log(`[clips] ${name}: making ${n} clips again`);
  return n;
}

// Buzzes the phone once every clip of a fix is made again.
async function checkFixRuns() {
  const runs = db.prepare('SELECT * FROM word_fix_runs WHERE notified=0').all();
  for (const r of runs) {
    const ids = JSON.parse(r.clip_ids || '[]');
    const left = ids.length ? db.prepare(`SELECT COUNT(*) AS n FROM clips WHERE id IN (${ids.map(() => '?').join(',')}) AND status IN ('pending','rendering')`).get(...ids).n : 0;
    if (left) continue;
    db.prepare('UPDATE word_fix_runs SET notified=1 WHERE id=?').run(r.id);
    const parts = [];
    if (ids.length) parts.push(`${ids.length} clip${ids.length === 1 ? '' : 's'} made again with "${r.right}".`);
    if (r.posts_fixed) parts.push(`${r.posts_fixed} post${r.posts_fixed === 1 ? '' : 's'} in Viral Post fixed.`);
    if (r.already_out) parts.push(`${r.already_out} post${r.already_out === 1 ? ' had' : 's had'} already gone out; fix those captions in the Facebook or Instagram app.`);
    await require('./notify').send(`Words fixed: ${r.right}`, parts.join(' ') || 'Done.', { tags: 'white_check_mark' }).catch(() => {});
  }
}

// The clip's caption lines, for editing them one by one.
router.get('/clip/:id/lines', (req, res) => {
  const c = db.prepare('SELECT * FROM clips WHERE id=?').get(req.params.id);
  if (!c) return res.status(404).json({ error: 'Clip not found.' });
  res.json({ lines: clipLines(c, readTranscript(getJob(c.job_id)?.transcript)), edited: Boolean(c.cap_lines) });
});

router.get('/clip/:id', (req, res) => {
  const c = db.prepare('SELECT * FROM clips WHERE id=?').get(req.params.id);
  c ? res.json(clipOut(c)) : res.status(404).json({ error: 'Clip not found.' });
});

router.get('/:id', (req, res) => {
  const j = getJob(req.params.id);
  j ? res.json({ ...jobOut(j), transcript: readTranscript(j.transcript).segments }) : res.status(404).json({ error: 'Not found' });
});

router.delete('/:id', (req, res) => {
  const j = getJob(req.params.id);
  if (!j) return res.status(404).json({ error: 'Not found' });
  db.prepare('DELETE FROM clips WHERE job_id=?').run(j.id);
  db.prepare('DELETE FROM clip_jobs WHERE id=?').run(j.id);
  fs.rmSync(path.join(clipsDir, String(j.id)), { recursive: true, force: true });
  res.json({ ok: true });
});

// "Pick a part": your own clip from any part of the video, chosen with the scrub bar.
router.post('/:id/clip', (req, res) => {
  const j = getJob(req.params.id);
  if (!j) return res.status(404).json({ error: 'Not found' });
  if (j.status !== 'ready') return res.status(409).json({ error: 'This video is still being worked on. Try again when its clips are ready.' });
  const start = Math.max(0, Math.round(Number(req.body?.start) * 100) / 100);
  const end = Math.round(Number(req.body?.end) * 100) / 100;
  if (!(end > start) || (j.duration && end > j.duration + 0.5)) return res.status(400).json({ error: 'Check the start and end times.' });
  if (end - start < 3) return res.status(400).json({ error: 'A clip needs to be at least 3 seconds long.' });
  if (end - start > 180) return res.status(400).json({ error: 'Keep clips to 3 minutes or less (YouTube Shorts limit).' });
  const settings = JSON.parse(j.settings || '{}');
  const transcript = readTranscript(j.transcript);
  const text = clipText(transcript.segments, start, end);
  const n = (db.prepare('SELECT MAX(n) AS n FROM clips WHERE job_id=?').get(j.id).n || 0) + 1;
  const title = String(req.body?.title || '').trim().slice(0, 100) || firstSentence(text) || `My clip ${fmtDur(start)}`;
  const { lastInsertRowid: id } = db.prepare(`INSERT INTO clips (job_id, n, start, end, score, reason, title, text, framing, captions, look, remove_text, shape)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(j.id, n, start, end, null, MINE, title, text,
    FRAMINGS.includes(settings.framing) ? settings.framing : 'face', CAPTIONS.includes(settings.captions) ? settings.captions : 'bold',
    LOOK_CHOICES.includes(settings.look) ? settings.look : 'off', settings.removeText ? 1 : 0, SHAPES.includes(req.body?.shape) ? req.body.shape : SHAPES.includes(settings.shape) ? settings.shape : 'tall');
  db.prepare('UPDATE clips SET brand=? WHERE id=?').run(brandNew(j.id), id);
  work();
  res.status(201).json(clipOut(db.prepare('SELECT * FROM clips WHERE id=?').get(id)));
});

// Change a clip (start/end, framing, captions, words) and make it again.
router.patch('/clip/:id', (req, res) => {
  const c = db.prepare('SELECT * FROM clips WHERE id=?').get(req.params.id);
  if (!c) return res.status(404).json({ error: 'Clip not found.' });
  const job = getJob(c.job_id);
  const transcript = readTranscript(job.transcript);
  const b = req.body || {};
  const start = b.start != null ? Number(b.start) : c.start;
  const end = b.end != null ? Number(b.end) : c.end;
  if (!(start >= 0) || !(end > start) || (job.duration && end > job.duration + 0.5)) return res.status(400).json({ error: 'Check the start and end times.' });
  if (end - start < 3) return res.status(400).json({ error: 'A clip needs to be at least 3 seconds long.' });
  if (end - start > 180) return res.status(400).json({ error: 'Keep clips to 3 minutes or less (YouTube Shorts limit).' });
  const timesChanged = start !== c.start || end !== c.end;
  let text = c.text, edited = c.text_edited;
  if (typeof b.text === 'string' && b.text.trim() !== (c.text || '').trim()) { text = b.text.trim(); edited = 1; }
  else if (timesChanged && !c.text_edited) text = clipText(transcript.segments, start, end);
  if (SHAPES.includes(b.shape)) db.prepare('UPDATE clips SET shape=? WHERE id=?').run(b.shape, c.id);
  // Caption lines typed one by one. New start or end times mean new lines (the old ones
  // would be at the wrong moments), so those go back to what was heard.
  let lines = null;
  if (timesChanged) db.prepare('UPDATE clips SET cap_lines=NULL WHERE id=?').run(c.id);
  else if (Array.isArray(b.lines)) {
    lines = cleanLines(b.lines, end - start);
    db.prepare('UPDATE clips SET cap_lines=? WHERE id=?').run(JSON.stringify(lines), c.id);
  } else if (b.lines === null) db.prepare('UPDATE clips SET cap_lines=NULL WHERE id=?').run(c.id);
  if (lines) {
    text = lines.map((l) => l.text).join(' '); edited = 1;
    // The post text stays the sentence it was, not the caption lines run together.
    if (c.post_caption == null && typeof b.postCaption !== 'string') db.prepare('UPDATE clips SET post_caption=? WHERE id=?').run(firstSentence(c.text, 300) || c.title, c.id);
  }
  if (b.capStyle) {
    const st = JSON.stringify(cleanCapStyle(b.capStyle));
    db.prepare('UPDATE clips SET cap_style=? WHERE id=?').run(st, c.id);
    // "Use this caption look on every clip of this video"
    if (b.capStyleAll) db.prepare(`UPDATE clips SET cap_style=?, status=CASE WHEN status='rendering' THEN status ELSE 'pending' END, error=NULL WHERE job_id=? AND id<>? AND COALESCE(cap_style,'')<>?`).run(st, c.job_id, c.id, st);
  }
  // An empty box means no post text at all (not the sentence it heard).
  if (typeof b.postCaption === 'string') db.prepare('UPDATE clips SET post_caption=? WHERE id=?').run(b.postCaption.trim().slice(0, 2200), c.id);
  if (b.brand !== undefined) db.prepare('UPDATE clips SET brand=? WHERE id=?').run(b.brand ? 1 : 0, c.id);
  if (b.audioShift !== undefined) db.prepare('UPDATE clips SET audio_shift=? WHERE id=?').run(Math.max(-2, Math.min(2, Math.round((Number(b.audioShift) || 0) * 100) / 100)), c.id);
  db.prepare(`UPDATE clips SET start=?, end=?, text=?, text_edited=?, framing=?, captions=?, look=?, remove_text=?, title=? WHERE id=?`).run(
    start, end, text, edited,
    FRAMINGS.includes(b.framing) ? b.framing : c.framing,
    CAPTIONS.includes(b.captions) ? b.captions : c.captions,
    LOOK_CHOICES.includes(b.look) ? b.look : c.look,
    b.removeText !== undefined ? (b.removeText ? 1 : 0) : c.remove_text,
    typeof b.title === 'string' && b.title.trim() ? b.title.trim().slice(0, 100) : c.title,
    c.id,
  );
  // Made again only when something you'd see or hear changed. A new name or post text alone
  // is saved right away, with no waiting. (An empty request = the Remake button.)
  const after = db.prepare('SELECT * FROM clips WHERE id=?').get(c.id);
  const VISUAL = ['start', 'end', 'text', 'text_edited', 'framing', 'captions', 'look', 'remove_text', 'shape', 'audio_shift', 'cap_lines', 'cap_style', 'brand'];
  const remake = !Object.keys(b).length || b.remake === true || after.status === 'failed' || VISUAL.some((k) => after[k] !== c[k]);
  if (remake) db.prepare(`UPDATE clips SET status='pending', error=NULL WHERE id=?`).run(c.id);
  work();
  res.json({ ...clipOut(db.prepare('SELECT * FROM clips WHERE id=?').get(c.id)), remade: remake });
});

router.delete('/clip/:id', (req, res) => {
  const c = db.prepare('SELECT * FROM clips WHERE id=?').get(req.params.id);
  if (!c) return res.status(404).json({ error: 'Clip not found.' });
  db.prepare('DELETE FROM clips WHERE id=?').run(c.id);
  [c.file, c.poster, c.preview].filter(Boolean).forEach((f) => fs.rmSync(path.join(clipsDir, String(c.job_id), f), { force: true }));
  res.json({ ok: true });
});

router.post('/:id/retry', (req, res) => {
  const j = getJob(req.params.id);
  if (!j) return res.status(404).json({ error: 'Not found' });
  if (j.status === 'failed') setJob(j.id, { status: 'queued', error: null, progress: 0 });
  db.prepare(`UPDATE clips SET status='pending' WHERE job_id=? AND status='failed'`).run(j.id);
  work();
  res.json(jobOut(getJob(j.id)));
});

// Finished clip files and their preview pictures (signed-in users only).
function serveFile(req, res) {
  const { job, file } = req.params;
  if (!/^\d+$/.test(job)) return res.status(404).end();
  // The whole video, for the scrub bar in "Pick a part" (streams in pieces, never all at once).
  if (/^source\.(mp4|mov|m4v|webm|mkv|avi)$/.test(file)) {
    const j = getJob(job);
    if (!j || path.basename(j.source_file || '') !== file || !fs.existsSync(j.source_file)) return res.status(404).end();
    return res.sendFile(j.source_file, { maxAge: 0, headers: { 'Content-Type': /\.mov$/.test(file) ? 'video/quicktime' : 'video/mp4' } });
  }
  if (!/^clip-\d+-[0-9a-f]+(-small)?\.(mp4|jpg)$/.test(file)) return res.status(404).end();
  const full = path.join(clipsDir, job, file);
  if (!fs.existsSync(full)) return res.status(404).end();
  if (req.query.download) res.attachment(file);
  // Every new version of a clip gets a new file name, so the browser may keep each file.
  res.sendFile(full, { maxAge: '30d', immutable: true });
}

// A remade clip (fixed words, new look...) replaces the video in posts made from it that haven't
// gone out to any account yet. Posts already out somewhere keep their video, so every account
// shows the same thing.
function refreshPosts(clipId) {
  const posts = db.prepare(`SELECT p.id, p.media_file FROM posts p WHERE p.clip_id=?
    AND EXISTS (SELECT 1 FROM post_targets t WHERE t.post_id=p.id AND t.status IN ('scheduled','failed'))
    AND NOT EXISTS (SELECT 1 FROM post_targets t WHERE t.post_id=p.id AND t.status IN ('published','publishing'))`).all(clipId);
  for (const p of posts) {
    const file = copyClipToMedia(clipId);
    if (!file) return;
    db.prepare('UPDATE posts SET media_file=? WHERE id=?').run(file, p.id);
    const stillUsed = p.media_file && db.prepare('SELECT 1 FROM posts WHERE media_file=?').get(p.media_file);
    if (p.media_file && !stillUsed) fs.rmSync(path.join(config.mediaDir, p.media_file), { force: true });
  }
}

// For the composer: copies a finished clip into the post media folder (so deleting the post
// never deletes the clip) and returns the new file name.
function copyClipToMedia(clipId) {
  const c = db.prepare('SELECT * FROM clips WHERE id=?').get(clipId);
  if (!c || c.status !== 'ready' || !c.file) return null;
  const name = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.mp4`;
  fs.copyFileSync(path.join(clipsDir, String(c.job_id), c.file), path.join(config.mediaDir, name));
  return name;
}

const markScheduled = (clipId, when) => db.prepare('UPDATE clips SET scheduled_at=? WHERE id=?').run(when, clipId);

// Pick up where it left off after the Mac restarts.
function start() {
  db.prepare(`UPDATE clips SET status='pending' WHERE status='rendering'`).run();
  try { applyStarterFixes(); } catch (err) { console.warn('[clips] word fixes:', err.message); }
  remakeOnce('follow-singer-v1', `framing='face'`); // better "Follow faces" for singers: remake those clips once
  checkFixRuns().catch(() => {});
  fs.readdirSync(clipsDir).filter((d) => d.startsWith('upload-')).forEach((d) => fs.rmSync(path.join(clipsDir, d), { recursive: true, force: true }));
  work();
}

// A clip that already has a look (or words removed) shouldn't get Viral Post's look on top.
function clipFinished(id) {
  const c = db.prepare('SELECT look, remove_text FROM clips WHERE id=?').get(id);
  return Boolean(c && ((c.look && c.look !== 'off') || c.remove_text));
}

const isBusy = () => Boolean(db.prepare(`SELECT 1 FROM clips WHERE status='rendering' UNION SELECT 1 FROM clip_jobs WHERE status='working' LIMIT 1`).get());

module.exports = { MAX_CLIPS, roomFor, timeLeft, SHAPES, sizeOf, videoFilter, remakeOnce, renderArgs, applyStarterFixes, checkFixRuns, isBusy, refreshPosts, clipFinished, router, serveFile, copyClipToMedia, markScheduled, start, work, pickClips, captionWords, groupWords, groupsToLines, cleanLines, cleanCapStyle, buildAss, firstSentence, probe, ffmpegPath, ensureModels, transcribe };
