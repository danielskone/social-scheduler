// First-time tutorial for Viral Post and Viral Clips: a short guided tour, a "Get started"
// list and a "Tutorial" button to replay the tour. Same look as Viral Touch CRM's tour
// (crm.css: .crm-coach, .crm-start). Loaded after app.js; uses $, esc, api, THIS_APP and VP.
//
// It starts by itself the first time someone opens a customer or beta tester copy. What each
// person finished is saved in their own copy (/api/tutorial), so every new tester starts fresh.
// On the owner's own Mac it never pops up by itself; "Tutorial" is there to replay it. A new version (TOUR_KEY) shows once to everyone.
(() => {
  const APP = THIS_APP.key;
  // Bumped when the tutorial gets new steps, so everyone sees it once more (Viral Post: tour3, January 2027).
  const TOUR_KEY = APP === 'clips' ? 'tour2' : 'tour3';
  if (APP !== 'scheduler' && APP !== 'clips') return;

  const ICON = {
    wave: '<path d="M7.5 12.5 5 10a1.6 1.6 0 0 1 2.3-2.3l4.2 4.2M9.5 8.5 7.6 6.6a1.6 1.6 0 0 1 2.3-2.3l5.2 5.2M12.3 6.5a1.6 1.6 0 0 1 2.3-2.3l4.1 4.1a6.5 6.5 0 0 1-9.2 9.2L5.8 13.8"/>',
    party: '<path d="M4 20 8.5 7.5l8 8zM14 4.5c.4 1.4 0 2.4-1 3M19.5 10c-1.4-.4-2.4 0-3 1M17 3.5v1.5M20.5 6.5H19"/>',
    person: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c1.2-3.6 4-5.5 7.5-5.5s6.3 1.9 7.5 5.5"/>',
    plus: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    chart: '<path d="M5 20V12M10 20V6M15 20v-9M20 20V9"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    clips: '<circle cx="6.5" cy="6.5" r="2.8"/><circle cx="6.5" cy="17.5" r="2.8"/><path d="M8.6 8.3 20 18M8.6 15.7 20 6"/>',
    upload: '<path d="M12 15.5V4.5M7.5 9 12 4.5 16.5 9"/><path d="M4.5 14.5v3a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3"/>',
    spark: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/>',
    phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 0 1 4.8 1c0 1.7-2.4 2.1-2.4 3.7M12 17.2v.1"/>',
    share: '<path d="M12 14.5V3.5M8 7l4-4 4 4"/><path d="M8 10.5H6.5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2H16"/>',
  };
  const svg = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[n] || ''}</svg>`;
  const NAME = THIS_APP.name;
  const clipsApp = VP.apps.find((a) => a.key === 'clips');
  const isIphone = /iPhone|iPod/.test(navigator.userAgent);
  const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const link = (url, text) => `<a href="${url}" target="_blank" rel="noopener">${text}</a>`;

  let info = { saas: false, metaTestersOnly: false, youtube: true, tiktok: true, done: {} };
  const isDone = (k) => Boolean(info.done[`${APP}-${k}`]);
  function mark(k, value = true) {
    const key = `${APP}-${k}`;
    if (value) info.done[key] = new Date().toISOString(); else delete info.done[key];
    fetch('/api/tutorial', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, value }) }).catch(() => {});
  }

  // ---------- The tour ----------
  function tourSteps() {
    const later = [!info.youtube && 'YouTube', !info.tiktok && 'TikTok'].filter(Boolean);
    const platforms = ['Facebook', 'Instagram', info.youtube && 'YouTube', info.tiktok && 'TikTok'].filter(Boolean);
    const list = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a.at(-1)}` : a[0]);
    const homeScreen = {
      ico: 'phone', title: 'Use it on your iPhone',
      text: `${NAME} works on your iPhone too. Open this site in Safari and sign in. Tap the Share button, then tap <b>Add to Home Screen</b>. Now it opens like an app.`,
      tryIt: isIphone ? 'You are on an iPhone now, so you can do it right after this tour.' : `The address to open on your iPhone is <b>${esc(location.origin)}</b>`,
    };
    if (APP === 'clips') {
      return [
        { view: 'clips', ico: 'wave', title: 'Welcome to Viral Clips', text: 'Viral Clips turns one long video into short clips with captions, ready for Reels, TikTok and Shorts. This tutorial shows you every button, one at a time. The glowing box shows where to look.', tryIt: 'Tap <b>Next</b> to go on. You can stop any time.' },
        { view: 'clips', at: '#clip-drop', ico: 'upload', title: 'Step 1. Add your video', text: 'Tap the glowing box and pick your long video. On a computer you can also drag the video onto it. Videos where people talk or sing work best.' },
        { view: 'clips', at: '#clip-link', ico: 'share', title: 'Or paste a link', text: 'Is your video already on your Facebook Page or Instagram? Tap this line and paste its link. Viral Clips gets the video for you.' },
        { view: 'clips', at: '#clip-summary', ico: 'spark', title: 'What you will get', text: 'This line tells you how many clips you will get, how long they are, and what the captions look like. Most of the time it is already just right.' },
        { view: 'clips', at: '#clip-more', open: '#clip-more', ico: 'help', title: 'Change settings (you don\'t have to)', text: 'Tap here to pick how many clips, how long, tall or wide, big or simple captions, talking or singing, the color look, and what to show. If you skip it, the normal settings are used.' },
        { view: 'clips', at: '.clip-go', close: '#clip-more', ico: 'spark', title: 'Step 2. Tap Make my clips', text: 'Then wait. A long video can take a while, even an hour or more for a 2 hour video. You can close the page. It keeps working on your Mac.' },
                { view: 'clips', at: '#clip-jobs .clip-card, #clip-jobs', ico: 'clips', title: 'Step 3. Look at your clips', text: 'Your clips show up here, best ones first. Tap a clip to watch it. Tick <b>Pick</b> on the ones you like.' },
        { view: 'clips', at: '#clip-jobs [data-clip-edit]', ico: 'help', title: 'Fix a clip', text: 'Tap <b>Edit</b> under a clip. You can change any caption word, the caption size and color, and the words for the post. Under <b>More choices</b> you can change where the clip starts and ends, its shape, look and sound. Then tap <b>Save</b>.', tryIt: 'Tap <b>Save</b> under a clip to keep it on this device. Tap <b>Delete</b> to throw it away.' },
        { view: 'clips', at: '#clip-jobs [data-job-pick]', ico: 'clips', title: 'Make my own clip', text: 'Want a part it didn\'t pick? Tap <b>Make my own clip</b>. Slide along the whole video, pick where it starts and ends, and make it.' },
        { view: 'clips', at: '#clip-jobs [data-job-fix]', ico: 'help', title: 'Fix a word everywhere', text: 'Did it hear a word wrong, like a name? Tap <b>Fix a word everywhere</b>. Type the wrong word and the right word. It fixes every clip at once.' },
        { view: 'clips', at: '#clip-jobs [data-job-text]', ico: 'help', title: 'Post text and name for all', text: 'Want the same words on every clip? Tap <b>Post text and name for all</b>. Type one post text and one name, then tap <b>Use on all clips</b>. Or tap <b>Remove from all clips</b> to take them off every clip.' },
        { view: 'clips', at: '#clip-jobs [data-job-brand]', ico: 'spark', title: 'Add branding', text: 'Tap <b>Add branding</b> on a video. Pick the business logo, the corner it goes in, and type the business name, location and phone number. You can add the website, a brand color and an ending card with a QR code. Tap <b>Put it on all clips</b>. Tap <b>Save as a business</b> to pick it again on other videos. Tap <b>Show me how</b> in that window for a step by step guide.' },
        { view: 'clips', at: '#clip-jobs [data-job-plan]', ico: 'calendar', title: 'Step 4. Schedule them', text: 'Tap <b>Schedule</b>. Pick which accounts and how often, and Viral Post posts your clips for you, one by one.' },
        homeScreen,
        { view: 'clips', ico: 'party', title: 'You\'re all set!', text: 'You can watch this tutorial again any time. Tap <b>Tutorial</b> at the top of the page.' },
      ];
    }
    return [
      { view: 'calendar', ico: 'wave', title: info.saas ? 'Welcome to Viral Post!' : 'Welcome to Viral Post', text: `Viral Post puts your posts on ${list(platforms)} for you, at the time you pick. This tutorial shows you every part, one at a time. The glowing box shows where to look.`, tryIt: 'Tap <b>Next</b> to go on. You can stop any time.' },
      { view: 'accounts', at: '#view-accounts a[href="/auth/facebook"]', ico: 'person', title: 'First, connect your accounts', text: 'Tap <b>Connect Facebook &amp; Instagram</b> and sign in. Then pick the Pages and Instagram accounts Viral Post may post to. Your Instagram must be a Business or Creator account linked to a Facebook Page.',
        tryIt: info.metaTestersOnly ? `During the beta, Facebook only lets you connect after we add you as a Tester. Reply to your welcome message with the name on your Facebook profile. Then accept the invite at ${link('https://developers.facebook.com/requests/', 'developers.facebook.com/requests')}.` : 'You only do this once.' },
      ...(info.saas && later.length ? [{ view: 'accounts', ico: 'clock', title: `${list(later)} are coming`, text: `During the beta you can post to Facebook and Instagram. ${list(later)} ${later.length > 1 ? 'are' : 'is'} hidden for now. We will turn ${later.length > 1 ? 'them' : 'it'} on after the beta.` }] : []),
      { view: 'compose', at: '#compose-accounts', ico: 'plus', title: 'New post, step 1. Where should it go?', text: 'Tap each account you want, so it gets a tick. Tap <b>Pick all</b> to tick them all at once.' },
      { view: 'compose', at: '#compose-form textarea[name="caption"]', ico: 'plus', title: 'Step 2. What do you want to say?', text: 'Type your words here. You can add hashtags like #christmas. The number under it counts your letters.' },
      { view: 'compose', at: '#media-field', ico: 'upload', title: 'Step 3. Add a photo or video', text: 'Tap here to pick a photo, video or GIF. You don\'t have to for Facebook. Instagram, TikTok and YouTube always need one.' },
      { view: 'compose', at: '#vk-open', ico: 'spark', title: 'Pick from ViralKing AI', text: 'Tap <b>Pick from ViralKing AI</b> to use Trinity and your other AI pictures and videos in this post. Tap one and it is added.' },
      { view: 'compose', at: '#outfit-open', ico: 'spark', title: 'Make an outfit video', text: 'Tap <b>Make an outfit video</b>. Pick a few photos or clips, type the words, and it makes one video for you. You can save your choices to use again next time.' },
      { view: 'compose', at: '#quick-times', ico: 'clock', title: 'Step 4. When should it go out?', text: 'Tap a time button, like <b>Tomorrow 9 AM</b>. Or pick any day and time yourself. You can add more times, or make it repeat every day or week.' },
      { view: 'compose', at: '#compose-form .btn-big', ico: 'spark', title: 'Tap Schedule it', text: 'That\'s it. Viral Post posts it for you at that time, even when you are not looking. Want it out right away? Tap <b>Post it now</b> instead.' },
      { view: 'calendar', at: '#cal-overview', ico: 'calendar', title: 'The boxes at the top', text: 'They show what goes out next and how many posts went out. A red <b>Needs attention</b> box means some posts did not go out. Tap it to see why, in plain words, and tap <b>Try all again</b>. A red <b>Missed posts</b> box means posts were due while the Mac was off. Tap it to send them now or skip them.' },
      { view: 'calendar', at: '#cal-days, #cal-week', ico: 'calendar', title: 'Your calendar', text: 'Every post shows up here. Tap a post to see it, change it, copy it or delete it. You can drag a post to a new day. On iPhone, press and hold it first.', tryIt: 'A post that says <b>Didn\'t work</b> has a <b>Try again</b> button inside.' },
      { view: 'calendar', at: '#cal-mode', ico: 'calendar', title: 'Day, week or month', text: 'Tap these to see one day, a week, a month, a year, or a simple list.' },
      { view: 'calendar', at: '#fill-month', ico: 'calendar', title: 'Fill my month', text: 'Tap <b>Fill my month</b> to plan a whole month at once. Pick the accounts, add many photos and videos, and type the words for each one. Viral Post spreads them out at your best times.' },
      { view: 'calendar', at: '#cal-more', ico: 'help', title: 'More', text: `Tap <b>More</b> for the rare things: ${document.getElementById('folder-import') ? 'add posts from your Trinity folder, ' : ''}add many posts from a file, or delete all posts that are not sent yet.` },
      { view: 'results', at: '#results-body', ico: 'chart', title: 'Results', text: 'Tap <b>Results</b> in the menu to see every post in one list: when it went out, which account, if it worked, the link, and its views, likes and comments.' },
      { view: 'analytics', at: '#an-hero', ico: 'chart', title: 'See how you did', text: 'The big number is how many times your posts have been seen. Under it is your posts wall. Tap any post to see its numbers. Tap <b>Update the numbers</b> at the top for the newest ones.' },
      { view: 'analytics', at: '#an-acct, #an-filter', ico: 'chart', title: 'Pick which accounts', text: 'Tap Facebook, Instagram, YouTube or TikTok to see just that app. Use the <b>Show</b> box to pick one account, or a group like <b>All Trinity accounts</b>. A red <b>Failed posts</b> box shows why posts did not go out when you tap it.' },
      { view: 'accounts', at: '#acct-check, #view-accounts', ico: 'person', title: 'Check your accounts', text: 'Each account has a light. Green is good. Yellow means look at it. Red means it needs you, often a <b>Reconnect</b>. Tap <b>Check all accounts now</b> to check them again.', tryIt: 'Tick <b>Made with AI</b> on a Facebook or Instagram account to add Meta\'s AI label to every post there. Facebook only allows it on tall videos of 3 to 90 seconds.' },
      ...(clipsApp ? [{ view: 'calendar', ico: 'clips', glow: 'apps', title: 'Viral Clips', text: 'Have a long video? Viral Clips cuts it into short clips with captions. Open it from <b>Your apps</b>. On a computer it is at the bottom of the menu. On an iPhone, tap the squares button at the top.' }] : []),
      homeScreen,
      { view: 'calendar', ico: 'party', title: 'You\'re all set!', text: 'You can watch this tutorial again any time. Tap <b>Tutorial</b> at the top of the Calendar.' },
    ];
  }

  let steps = [];
  let at = -1;
  const clearGlow = () => document.querySelectorAll('.tour-glow').forEach((el) => el.classList.remove('tour-glow'));
  // The first one of a list of places that is on screen now.
  const shown = (el) => el.offsetParent || el.getClientRects().length;
  const visible = (sel) => { for (const one of sel.split(', ')) { const el = [...document.querySelectorAll(one)].find(shown); if (el) return el; } return null; };
  function glowFor(st) {
    if (st.at) { const el = visible(st.at); if (el) return el; }
    if (st.glow === 'apps') {
      const btn = $('#app-switch-btn');
      return btn && btn.offsetParent ? btn : $('#app-switch');
    }
    return st.view && $(`.sidebar nav a[data-view="${st.view}"]`);
  }
  function show(i) {
    at = i;
    const box = $('#crm-coach');
    clearGlow();
    if (i < 0 || i >= steps.length) { box.hidden = true; at = -1; if (!isDone(TOUR_KEY)) mark(TOUR_KEY); if (!isDone('tour')) { mark('tour'); drawStart(); } return; }
    const st = steps[i];
    const last = i === steps.length - 1;
    if (st.view && !location.hash.startsWith(`#${st.view}`)) location.hash = `#${st.view}`;
    if (st.open) { const d = $(st.open); if (d) d.open = true; }
    if (st.close) { const d = $(st.close); if (d) d.open = false; }
    // Wait a moment so the page can switch first, then light up the part this step is about.
    setTimeout(() => {
      if (at !== i) return;
      const el = i > 0 && !last && glowFor(st);
      if (!el) return;
      el.classList.add('tour-glow');
      if (st.at) el.scrollIntoView({ behavior: 'smooth', block: innerWidth < 760 ? 'start' : 'center' });
    }, 120);
    box.innerHTML = `<button class="skip" data-skip>${last ? 'Close' : 'Stop'}</button>
      <div class="crm-coach-head"><div class="crm-coach-ico">${svg(st.ico)}</div><div><div class="step">${i === 0 ? 'Tutorial' : last ? 'Done' : `${i} of ${steps.length - 2}`}</div><h3>${st.title}</h3></div></div>
      <p>${st.text}</p>${st.tryIt ? `<div class="try">${st.tryIt}</div>` : ''}
      <div class="nav"><div class="dots">${steps.map((_, n) => `<i class="${n === i ? 'on' : ''}"></i>`).join('')}</div>
        ${i > 0 ? '<button class="btn ghost" data-back>Back</button>' : ''}<button class="btn primary" data-next>${i === 0 ? 'Start' : last ? 'Done' : 'Next'}</button></div>`;
    box.hidden = false;
    $('[data-next]', box).onclick = () => show(last ? -1 : i + 1);
    $('[data-skip]', box).onclick = () => show(-1);
    const back = $('[data-back]', box); if (back) back.onclick = () => show(i - 1);
    $('[data-next]', box).focus({ preventScroll: true });
  }
  const startTour = () => { steps = tourSteps(); show(0); };
  document.addEventListener('keydown', (e) => { if (at >= 0 && e.key === 'Escape') show(-1); });

  // ---------- Add to Home Screen help ----------
  function homeScreenHelp() {
    let dlg = $('#home-screen-dlg');
    if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'home-screen-dlg'; document.body.append(dlg); }
    dlg.innerHTML = `<h2 style="margin-top:0">Put ${esc(NAME)} on your iPhone</h2>
      <ol class="auto-steps">
        <li>On your iPhone, open Safari and go to <b>${esc(location.origin)}</b></li>
        <li>Sign in with your email and password.</li>
        <li>Tap the Share button ${svg('share').replace('<svg', '<svg style="width:18px;height:18px;vertical-align:-3px;fill:none;stroke:currentColor;stroke-width:1.9"')} at the bottom of the screen.</li>
        <li>Scroll down and tap <b>Add to Home Screen</b>. Then tap <b>Add</b>.</li>
        <li>Open ${esc(NAME)} from its new icon on your Home Screen.</li>
      </ol>
      <div class="row" style="justify-content:flex-end;gap:8px"><button class="btn ghost" data-close>Close</button><button class="btn primary" data-did>I did it</button></div>`;
    $('[data-close]', dlg).onclick = () => dlg.close();
    $('[data-did]', dlg).onclick = () => { mark('home-screen'); dlg.close(); drawStart(); };
    dlg.showModal();
  }

  // ---------- Get started list ----------
  const holder = () => (APP === 'clips' ? $('#vp-start-clips') : $('#vp-start'));
  async function startSteps() {
    const iphone = ['Put it on your iPhone home screen', isDone('home-screen'), homeScreenHelp];
    if (APP === 'clips') {
      const jobs = await api('/clips').catch(() => []);
      return [
        ['Watch the tutorial', isDone('tour'), startTour],
        ['Add your first long video', jobs.length > 0, () => { $('#clip-drop').scrollIntoView({ behavior: 'smooth', block: 'center' }); $('#clip-drop').classList.add('tour-glow'); setTimeout(clearGlow, 3000); }],
        iphone,
      ];
    }
    const [accts, posts, jobs] = await Promise.all([
      api('/accounts').catch(() => []),
      api(`/posts?from=2000-01-01T00:00:00.000Z&to=2100-01-01T00:00:00.000Z`).catch(() => []),
      clipsApp ? fetch('/api/clips').then((r) => (r.ok ? r.json() : [])).catch(() => []) : [],
    ]);
    return [
      ['Watch the tutorial', isDone('tour'), startTour],
      ['Connect Facebook or Instagram', accts.some((a) => a.platform === 'facebook' || a.platform === 'instagram'), () => { location.hash = '#accounts'; }],
      ['Schedule your first post', posts.length > 0, () => { location.hash = '#compose'; }],
      iphone,
      ...(clipsApp ? [['Try Viral Clips with a long video', Array.isArray(jobs) && jobs.length > 0, () => { location.href = `${appHref(clipsApp)}#clips`; }]] : []),
    ];
  }
  async function drawStart() {
    const box = holder();
    if (!box) return;
    if (!info.saas || isDone('start-hidden')) { box.innerHTML = ''; return; }
    const list = await startSteps();
    const done = list.filter((x) => x[1]).length;
    if (done === list.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="crm-start"><header><b>Get started</b><div class="bar"><i style="width:${Math.round((done / list.length) * 100)}%"></i></div>
      <span class="muted small">${done} of ${list.length} done</span><button class="x" data-hide>Hide</button></header>
      <ul>${list.map(([lbl, ok], n) => `<li class="${ok ? 'done' : ''}"><button data-step="${n}"><span class="dot">${ok ? '✓' : ''}</span><span class="lbl">${lbl}</span></button></li>`).join('')}</ul></div>`;
    box.onclick = (e) => {
      if (e.target.closest('[data-hide]')) { mark('start-hidden'); box.innerHTML = ''; return; }
      const b = e.target.closest('[data-step]'); if (b) list[Number(b.dataset.step)][2]();
    };
  }

  // ---------- Put it on the page ----------
  const helpBtn = () => `<button type="button" class="btn ghost crm-help-btn vp-help-btn" title="Learn every button of ${esc(NAME)}, one at a time">${svg('help')}<span>Tutorial</span></button>`;
  if (APP === 'clips') {
    $('#view-clips > .view-head').insertAdjacentHTML('beforeend', helpBtn());
    $('#clip-jobs').insertAdjacentHTML('beforebegin', '<div id="vp-start-clips"></div>');
  } else {
    $('#view-calendar .view-head .row').insertAdjacentHTML('afterbegin', helpBtn());
    $('#cal-overview').insertAdjacentHTML('beforebegin', '<div id="vp-start"></div>');
  }
  // On an iPhone the button sits in the top bar, next to Your apps, as a small "?".
  $('.appbar').insertAdjacentHTML('beforeend', `<button type="button" class="app-switch-btn vp-help-btn vp-help-top" aria-label="Tutorial">${svg('help')}</button>`);
  document.querySelectorAll('.vp-help-btn').forEach((b) => (b.onclick = startTour));
  window.addEventListener('hashchange', () => {
    const view = (location.hash.slice(1) || THIS_APP.home).split(/[/?]/)[0];
    if (view === THIS_APP.home && at < 0) drawStart();
  });

  fetch('/api/tutorial').then((r) => (r.ok ? r.json() : null)).then((d) => {
    if (!d) return;
    info = { ...info, ...d, done: d.done || {} };
    // Opened from the Home Screen icon: that step is done.
    if (info.saas && standalone() && !isDone('home-screen')) mark('home-screen');
    drawStart();
    // New people get it the first time. Everyone else gets the new step by step tutorial once.
    if ((info.saas && !isDone('tour')) || !isDone(TOUR_KEY)) setTimeout(startTour, 600);
  }).catch(() => {});
})();
