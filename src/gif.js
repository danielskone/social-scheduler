// GIFs: Instagram, TikTok and YouTube don't take GIF files, and Facebook only shows a still
// picture from the API. So an uploaded GIF is turned into a short MP4 video on the Mac
// (free, with the bundled ffmpeg) and then posts like any other video.
const fs = require('fs');
const { execFile } = require('child_process');

const MIN_SECONDS = 5; // Instagram Reels need at least 3 seconds; short GIFs loop until 5.

function ffmpegPath() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  try { const p = require('ffmpeg-static'); if (p && fs.existsSync(p)) return p; } catch {}
  return 'ffmpeg';
}

function run(args) {
  return new Promise((resolve, reject) => {
    execFile(ffmpegPath(), args, { maxBuffer: 8 << 20, timeout: 10 * 60 * 1000 }, (err, stdout, stderr) => {
      if (err) return reject(Object.assign(new Error(String(stderr || err.message).trim().split('\n').slice(-3).join(' ')), { cause: err }));
      resolve(String(stderr));
    });
  });
}

async function gifSeconds(file) {
  const out = await run(['-hide_banner', '-i', file, '-f', 'null', '-']).catch((e) => e.message);
  const times = [...String(out).matchAll(/time=(\d+):(\d+):([\d.]+)/g)];
  const t = times.length ? times[times.length - 1] : String(out).match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
  if (!t) return 0;
  return Number(t[1]) * 3600 + Number(t[2]) * 60 + Number(t[3]);
}

// Makes `dest` (an .mp4) from the GIF at `src`. Returns { seconds, loops }.
async function toMp4(src, dest) {
  const seconds = await gifSeconds(src);
  const loops = seconds > 0 && seconds < MIN_SECONDS ? Math.ceil(MIN_SECONDS / seconds) - 1 : 0;
  await run([
    '-hide_banner', '-y',
    ...(loops ? ['-stream_loop', String(loops)] : []),
    '-i', src,
    '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100', // silent sound track (some apps want one)
    // At least 720 wide, even sizes, a steady 30 frames a second: what Reels and TikTok like.
    '-vf', "scale='trunc(max(iw\\,720)/2)*2':-2:flags=lanczos,fps=30,format=yuv420p",
    '-map', '0:v:0', '-map', '1:a:0', '-shortest',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-profile:v', 'high',
    '-c:a', 'aac', '-b:a', '128k',
    '-movflags', '+faststart',
    dest,
  ]);
  if (!fs.existsSync(dest) || !fs.statSync(dest).size) throw new Error('The GIF could not be turned into a video.');
  return { seconds, loops };
}

module.exports = { toMp4, gifSeconds, MIN_SECONDS };
