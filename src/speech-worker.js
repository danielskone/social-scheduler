// Runs on its own (started by clipper.js) so a long transcription never slows down the app
// or the post scheduler, and so a problem in the speech engine can't crash Viral Post.
//
//   node src/speech-worker.js <ffmpeg> <video> <modelDir> <out.json>
//
// Reads the video's sound with ffmpeg, finds the parts where someone is talking, turns each
// part into text with Whisper (runs on this computer, free), and measures how loud each half
// second is. Prints {"at": seconds} lines while it works and writes the result to out.json.
//
// Long videos (two hours or more): every minute it saves what it has heard so far next to
// out.json ("<out>.partial.json"). If the Mac restarts or the app stops in the middle, the next
// run picks up from there instead of listening to the whole video again.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { cleanText } = require('./speechtext');

const [ffmpeg, video, modelDir, outFile, words = 'fast'] = process.argv.slice(2);
// "best" = the bigger Whisper model, and a voice detector that also catches singing over music.
const BEST = words === 'best';
const MODEL = BEST ? 'small.en' : 'base.en';
const RATE = 16000;
const WINDOW = 512; // what the voice detector expects
const LOUD_STEP = RATE / 2; // loudness is measured every half second

function loadEngine() {
  const m = (f) => path.join(modelDir, 'whisper', f);
  if (!fs.existsSync(m(`${MODEL}-encoder.int8.onnx`))) return { reason: 'The speech model is missing.' };
  try {
    const sherpa = require('sherpa-onnx-node');
    const recognizer = new sherpa.OfflineRecognizer({
      featConfig: { sampleRate: RATE, featureDim: 80 },
      modelConfig: {
        whisper: { encoder: m(`${MODEL}-encoder.int8.onnx`), decoder: m(`${MODEL}-decoder.int8.onnx`) },
        tokens: m(`${MODEL}-tokens.txt`),
        numThreads: BEST ? 3 : 2,
        provider: 'cpu',
        debug: 0,
      },
    });
    const vad = new sherpa.Vad({
      sileroVad: {
        model: path.join(modelDir, 'silero_vad.onnx'),
        threshold: BEST ? 0.35 : 0.5,
        minSilenceDuration: BEST ? 0.5 : 0.35,
        minSpeechDuration: 0.25,
        maxSpeechDuration: 15,
        windowSize: WINDOW,
      },
      sampleRate: RATE,
      numThreads: 1,
      debug: 0,
    }, 60);
    return { recognizer, vad };
  } catch (err) {
    return { reason: `The speech engine couldn't start on this computer (${err.message}).` };
  }
}

// Whisper gives the words but not the exact moment of each one, so each word gets a share of
// its sentence's time based on its length. Close enough for captions that follow the voice.
function wordsFromTokens(tokens, text, start, end) {
  const words = [];
  for (const t of tokens || []) {
    if (!words.length || /^\s/.test(t)) words.push(t.trim());
    else words[words.length - 1] += t;
  }
  // Music notes come out as broken byte pieces ("<0xAB>"): those aren't words.
  const list = (words.length ? words : String(text).split(/\s+/)).map(cleanText).filter((w) => /[\p{L}\p{N}]/u.test(w));
  const weight = (w) => w.replace(/[^\w]/g, '').length + 2;
  const total = list.reduce((s, w) => s + weight(w), 0) || 1;
  let t = start;
  return list.map((w) => {
    const d = ((end - start) * weight(w)) / total;
    const word = { text: w, start: +t.toFixed(2), end: +(t + d).toFixed(2) };
    t += d;
    return word;
  });
}

const engine = loadEngine();
let segments = [];
let loudness = [];
let sumSq = 0;
let inStep = 0;
let pending = new Float32Array(0);
let heard = 0;

// ---------- Picking up where it left off ----------
const partialFile = `${outFile}.partial.json`;
const SAVE_EVERY = Number(process.env.SPEECH_SAVE_EVERY_MS) || 60e3;
// Where to start (seconds), on a half second so the loudness list stays in step.
let offset = 0;
try {
  const saved = JSON.parse(fs.readFileSync(partialFile, 'utf8'));
  if (saved.model === MODEL && Boolean(saved.engine) === Boolean(engine.recognizer) && saved.offset > 0) {
    offset = Math.floor(saved.offset * 2) / 2;
    segments = (saved.segments || []).filter((s) => s.end <= offset);
    loudness = (saved.loudness || []).slice(0, Math.round(offset * 2));
    offset = loudness.length / 2; // the loudness list decides: never a gap or a double
    heard = offset * RATE;
  }
} catch { /* nothing saved yet */ }
const offsetSamples = offset * RATE;

// Saves what's done so far. Speech the voice detector is still in the middle of isn't saved:
// the next run starts again at the end of the last finished sentence, so no words are lost.
let lastSave = Date.now();
function saveProgress() {
  lastSave = Date.now();
  const lastEnd = segments.reduce((m, s) => Math.max(m, s.end), offset);
  const talking = engine.vad && (engine.vad.isDetected() || !engine.vad.isEmpty());
  let safe = Math.floor((talking ? Math.min(lastEnd, heard / RATE) : heard / RATE) * 2) / 2;
  safe = Math.min(safe, loudness.length / 2);
  if (safe <= offset) return;
  const tmp = `${partialFile}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify({ model: MODEL, engine: Boolean(engine.recognizer), offset: safe, segments: segments.filter((s) => s.end <= safe), loudness: loudness.slice(0, Math.round(safe * 2)) }));
    fs.renameSync(tmp, partialFile);
  } catch { /* the disk may be full; the work goes on */ }
}

function decode(seg) {
  const start = (offsetSamples + seg.start) / RATE;
  const end = start + seg.samples.length / RATE;
  const stream = engine.recognizer.createStream();
  stream.acceptWaveform({ sampleRate: RATE, samples: seg.samples });
  engine.recognizer.decode(stream);
  const r = engine.recognizer.getResult(stream);
  const text = cleanText(r.text);
  // Whisper sometimes "hears" these in music or noise; they aren't real speech.
  if (!text || /^[\s.[\]()♪*-]*$/.test(text) || /^\[.*\]$|^\(.*\)$/.test(text)) return;
  segments.push({ start: +start.toFixed(2), end: +end.toFixed(2), text, words: wordsFromTokens(r.tokens, text, start, end) });
}

function drain() {
  while (engine.vad && !engine.vad.isEmpty()) {
    decode(engine.vad.front(false));
    engine.vad.pop();
  }
}

function accept(chunk) {
  for (let i = 0; i < chunk.length; i++) {
    sumSq += chunk[i] * chunk[i];
    if (++inStep === LOUD_STEP) { loudness.push(+Math.sqrt(sumSq / LOUD_STEP).toFixed(4)); sumSq = 0; inStep = 0; }
  }
  if (!engine.vad) return;
  const all = new Float32Array(pending.length + chunk.length);
  all.set(pending); all.set(chunk, pending.length);
  let i = 0;
  for (; i + WINDOW <= all.length; i += WINDOW) engine.vad.acceptWaveform(all.subarray(i, i + WINDOW));
  pending = all.slice(i);
  drain();
}

const ff = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', ...(offset ? ['-ss', String(offset)] : []), '-i', video, '-vn', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] });
let errText = '';
ff.stderr.on('data', (d) => { errText = (errText + d).slice(-2000); });
let leftover = Buffer.alloc(0);
let lastReport = 0;
let fresh = 0; // sound heard in this run
ff.stdout.on('data', (buf) => {
  const b = leftover.length ? Buffer.concat([leftover, buf]) : buf;
  const usable = b.length - (b.length % 4);
  leftover = b.subarray(usable);
  const floats = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + usable));
  heard += floats.length;
  fresh += floats.length;
  accept(floats);
  const at = Math.floor(heard / RATE);
  if (at - lastReport >= 5) { lastReport = at; process.stdout.write(`${JSON.stringify({ at })}\n`); }
  if (Date.now() - lastSave >= SAVE_EVERY) saveProgress();
});
if (offset) process.stdout.write(`${JSON.stringify({ at: Math.floor(offset), resumed: true })}\n`);
ff.on('close', (code) => {
  if (code !== 0 && !fresh) {
    if (offset) { console.error(`Couldn't read the rest of the video. ${errText.trim()}`); process.exit(1); }
    fs.writeFileSync(outFile, JSON.stringify({ segments: [], loudness: [], noAudio: true, error: errText.trim() }));
    return;
  }
  if (inStep) loudness.push(+Math.sqrt(sumSq / inStep).toFixed(4));
  if (engine.vad) { engine.vad.flush(); drain(); }
  segments.sort((a, b) => a.start - b.start);
  fs.writeFileSync(outFile, JSON.stringify({ segments, loudness, speechReason: engine.reason || null }));
  fs.rmSync(partialFile, { force: true });
});
