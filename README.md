# Social Scheduler

A personal Metricool-style scheduler for **Facebook Pages** and **Instagram** (Business/Creator). Write a post once, pick accounts and a time, and it publishes automatically. Includes a content calendar and basic analytics (likes, comments, shares, views, follower growth).

Also posts to **YouTube** and **TikTok**, and includes **Viral Touch CRM** (the Contacts tab): people and businesses with groups, a drag-and-drop pipeline, tasks with a daily phone reminder, a drag-and-drop form builder (22 question types, ready-made templates, themes, show-if logic, file uploads, signatures; shared as a link at `/f/<id>`, a QR code, or always-on website code; every response saved, contacts added, phone alert), and email/text templates that open in your own Mail or Messages app for one person at a time.

The CRM never bulk-sends email or texts. It records whether someone agreed to email (how and when), and "Export email list" only includes those people, so the list can go into a proper email service that handles unsubscribe links.

## What you need

- [Node.js](https://nodejs.org) 20 or newer
- A Meta developer app (see `setup/meta-facebook-instagram-setup.md` in the project files), left in **Development mode**. No App Review needed because only you use it.

## Run it

```bash
npm install
cp .env.example .env      # then fill in META_APP_ID, META_APP_SECRET, APP_PASSWORD, TZ
npm start
```

Open http://localhost:3000 and go to **Accounts → Connect Facebook & Instagram**.

### One extra Meta setting

In your Meta app, add the **Facebook Login** product (if it isn't already there), then under Facebook Login → Settings add this as a **Valid OAuth Redirect URI**:

```
<PUBLIC_BASE_URL>/auth/facebook/callback
```

e.g. `http://localhost:3000/auth/facebook/callback`. The Accounts page shows the exact address to paste.

## Instagram needs a public address

Instagram's API doesn't accept uploads. It downloads your photo/video from a link, so `PUBLIC_BASE_URL` must be a public `https://` address pointing at this app. Facebook posts work without it. Free options:

- **Your own computer**: `npm run mac` starts the app with a free Cloudflare quick tunnel and sets the public address automatically (needs `brew install cloudflared`). See `setup/run-on-your-mac.md` in the project files.
- **A small always-on server** (e.g. Oracle Cloud Always Free, or a cheap VPS), so posts go out while your computer is off.

Set `APP_PASSWORD` before exposing the app publicly. Uploaded media under `/media/` stays public on purpose so Instagram can fetch it.

## Run it in the background (Mac)

```bash
npm run background:on      # starts now and at every login, no Terminal window needed
npm run background:status  # is it running? shows the last log lines (data/app.log)
npm run background:off     # stop
```

The Mac must be on (the app keeps it from idle-sleeping; the screen can still turn off).

## Clips (long video to short clips)

The **Clips** tab turns a long video (interview, speech, podcast, live stream) into short vertical 9:16 clips with captions, ready for Reels, Shorts and TikTok. Everything runs on this computer for free:

- **ffmpeg** (installed by `npm install` through `ffmpeg-static`) cuts each clip, reframes it to 1080x1920 (fill the screen from the center/left/right, or show the whole video over a blurred copy) and burns in the captions.
- **Whisper base.en** (through `sherpa-onnx-node`) writes down what is said. The model (~200 MB) is downloaded once from the sherpa-onnx GitHub releases into `data/models/`. It runs in a separate low-priority process (`src/speech-worker.js`) so the app and scheduler stay quick.
- The best moments are scored from the transcript and sound: strong opening lines and questions, grabby words, numbers, pace, energy, and whether the clip ends on a full thought. Videos without talking get the most energetic stretches instead.

Each clip can be trimmed, reframed, have its caption words fixed (names, places), and then **Schedule** opens New post with the clip attached. Clips and their source videos live in `data/clips/` until you delete them in the tab. Captions use the bundled Archivo Black font (SIL Open Font License, `assets/fonts/`).

Only upload videos you own or have permission to use. The app never downloads videos from YouTube, TikTok or other sites.

## Import many posts at once

On the Calendar, **Import posts** takes a post bundle: one `.json` file with the posts and their pictures (base64). Format is documented at the top of `src/importer.js`. Everything is checked first; if any post has a problem, nothing is imported. Importing the same bundle twice doesn't create duplicates.

## Updating

`npm run update` downloads the latest version from GitHub (the repo must be public while it runs), keeping `.env` and `data/`.

## How it works

- `src/server.js`: web server, dashboard API, Facebook login
- `src/scheduler.js`: checks every minute for due posts and publishes them; refreshes stats every 3 hours
- `src/meta.js`: Meta Graph API calls (publish, stats, tokens)
- `src/db.js`: SQLite database in `data/` (uploaded media in `data/media/`)
- `public/`: the dashboard (calendar, composer, analytics, accounts)

Page tokens obtained through the login don't expire, so you only need to reconnect if you change your Facebook password or remove the app's access.

If the app restarts in the middle of publishing, that post is marked **failed** rather than retried, to avoid double posting. Check the platform, then hit **Retry** if needed.

## Limits

- Instagram: photos (JPG) and videos (posted as Reels), up to 50 API posts per 24 hours. Carousels and Stories aren't supported yet.
- Facebook: text, photo, or video posts to Pages. Personal profiles can't be posted to via Meta's API.

## Tests

```bash
npm test
```

Runs an end-to-end test against a fake Graph API (no real accounts are touched).

## Phone notifications (free)

1. Install the free **ntfy** app on your iPhone (App Store) and allow notifications.
2. In Terminal, in the app folder: `npm run phone`. It prints a name like `sched-…`.
3. In ntfy tap **+**, type that name exactly, tap **Subscribe**.

You then get a message each time a post goes out, and an urgent one if a post fails.

## YouTube (free)

Step-by-step guide: `/mnt/project-files/setup/youtube-setup.md` (in the project files).
Short version: create a Google Cloud project, enable **YouTube Data API v3**, set up the
consent screen (External, then **Publish app**), create a **Web application** OAuth client with
redirect `http://localhost:3000/auth/youtube/callback`, run `npm run youtube-keys`, then
`npm run background:on` and click **Connect YouTube** on the Accounts page.

YouTube posts need a video. The title defaults to the caption's first line (or set one in the
composer / `"title"` in an import bundle). Until Google audits your API project (free form:
YouTube API Services Audit and Quota Extension), uploads are kept **private** by YouTube.

## TikTok (free)

Step-by-step guide: `/mnt/project-files/setup/tiktok-setup.md` (in the project files).
TikTok only returns sign-ins to https addresses, so `docs/tiktok-callback.html` (served by
GitHub Pages from the `docs/` folder) forwards the sign-in to `http://localhost:3000`. The same
folder has the Terms and Privacy pages TikTok asks for. Keys: `npm run tiktok-keys`.

`TIKTOK_MODE=draft` (default): at the scheduled time the video goes to your TikTok inbox and your
phone alert includes the caption to paste; you tap Post in TikTok. `TIKTOK_MODE=direct` posts by
itself, but TikTok keeps those posts private until the app passes TikTok's audit.

## Use it on your iPhone (free home-screen app)
1. On the Mac: `npm run password` (pick a password), then `npm run background:on`.
2. `npm run phone-app` shows the address, for example `http://192.168.1.20:3000`.
3. On the iPhone (same Wi-Fi), open that address in Safari, tap Share, then **Add to Home Screen**.
Without a password, Viral Post only opens on the Mac itself.

## Mac app and phone access from anywhere
- `npm run mac-app` puts a **Viral Post** app on the Desktop. Double-click it to start Viral Post and open it in its own window.
- To use Viral Post on your phone away from home, install the free **Tailscale** app on the Mac and the iPhone (same account), then run `npm run phone-app` for the "from anywhere" address.
- The Cloudflare tunnel only serves `/media/` (for Instagram). The dashboard is never reachable through it.

## Bulk import and posting safeguards

- **Add posts from my Trinity folder** (Calendar > More, only on the iMac at http://localhost:3000): reads `posts.csv` in `~/Movies/Trinity VDOS` (change with `IMPORT_FOLDER`), shows a preview, then **Approve all**. Columns: video file name, accounts, date, time (New York), Facebook caption, Instagram caption, AI label (yes/no). Videos are read straight from the folder, any size. See `src/folderimport.js`.
- **Missed posts**: if the iMac slept or the app was closed at a post's time, it is held and you are asked before it goes out late (`src/missed.js`).
- **No duplicates**: the same video on the same account within 21 days is flagged in the import and in New post (`src/repeats.js`).
- **Account check**: green / yellow / red light per account on Accounts, phone warning before a sign-in runs out (`src/health.js`).
- **Results** tab: every post with status, live link, error, views, likes and comments.
- **AI label: yes** sets each app's own AI flag: Instagram and Facebook Reels `is_ai_generated`, TikTok `is_aigc`, YouTube `containsSyntheticMedia`.
