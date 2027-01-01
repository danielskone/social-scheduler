// Viral Post extras:
//  1. Fill my month (Calendar): a whole month of posts at once, at your best times.
//  2. Fit each app (New post): one photo or video, the right shape for every app, with a preview.
//  3. The big views counter and your posts wall (Analytics).
// Uses the helpers in app.js ($, esc, api, icon, NAMES, thumb, banner, renderCalendar...).

// ---------- 1. Fill my month ----------
const plan = { accounts: [], picked: new Set(), files: [], perDay: 1, range: null, hours: [], fromData: 0, uploading: 0 };
const planDlg = $('#plan-dialog');

function planRanges(now = new Date()) {
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const nextStart = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const nextEnd = new Date(now.getFullYear(), now.getMonth() + 2, 0);
  const month = (d) => d.toLocaleDateString([], { month: 'long' });
  const list = [];
  if (monthEnd >= tomorrow) list.push({ key: 'rest', label: `Rest of ${month(now)}`, from: tomorrow, to: monthEnd });
  list.push({ key: '30', label: 'Next 30 days', from: tomorrow, to: new Date(tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate() + 29) });
  list.push({ key: 'next', label: `All of ${month(nextStart)}`, from: nextStart, to: nextEnd });
  return list;
}
const daysIn = (r) => Math.round((r.to - r.from) / 864e5) + 1;

function fillTimes() {
  if (!plan.range) return [];
  const out = [];
  const soon = Date.now() + 30 * 60e3;
  for (let d = new Date(plan.range.from); d <= plan.range.to; d.setDate(d.getDate() + 1)) {
    for (const h of plan.hours) {
      const t = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, 0, 0, 0);
      if (t.getTime() > soon) out.push(t);
    }
  }
  return out;
}
const planCaptions = () => ($('#plan-words')?.value || '').split(/\n\s*\n/).map((c) => c.trim()).filter(Boolean);

async function loadBestTimes() {
  try { const r = await api(`/plan/best-times?perDay=${plan.perDay}`); plan.hours = r.hours; plan.fromData = r.fromData; }
  catch { plan.hours = [12, 18, 9, 15, 20].slice(0, plan.perDay).sort((a, b) => a - b); plan.fromData = 0; }
  drawPlanTimes();
}

function drawPlanTimes() {
  const box = $('#plan-hours');
  if (!box) return;
  box.innerHTML = plan.hours.map((h, i) => `<label class="plan-hour"><select data-i="${i}" aria-label="Time ${i + 1}">${
    Array.from({ length: 16 }, (_, k) => k + 7).map((x) => `<option value="${x}"${x === h ? ' selected' : ''}>${hourName(x)}</option>`).join('')}</select></label>`).join('');
  $('#plan-hours-note').textContent = plan.fromData
    ? `${plan.fromData === plan.hours.length ? 'These are' : 'Some are'} your best times, from your own numbers in Analytics. Change any of them if you like.`
    : 'Good everyday times. Once more of your posts are out, Viral Post picks your own best times.';
  drawPlanSummary();
}

function drawPlanFiles() {
  const box = $('#plan-files');
  box.innerHTML = plan.files.map((f, i) => `<div class="plan-file ${f.error ? 'bad' : f.file ? '' : 'busy'}" title="${esc(f.name)}">
      ${f.thumb ? `<img src="${esc(f.thumb)}" alt="" onerror="this.outerHTML='<video src=&quot;${f.preview}#t=0.1&quot; muted playsinline preload=&quot;metadata&quot;></video>'">`
        : f.preview ? (f.type === 'video' ? `<video src="${f.preview}#t=0.1" muted playsinline preload="metadata"></video>` : `<img src="${f.preview}" alt="">`) : '<span class="pf-none">?</span>'}
      ${f.type === 'video' ? '<span class="pf-vid">▶</span>' : ''}
      <span class="pf-state">${f.error ? 'Failed' : f.file ? '' : `${f.pct || 0}%`}</span>${f.file ? '<span class="pf-done" aria-label="Uploaded">✓</span>' : ''}
      <button type="button" class="pf-x" data-x="${i}" aria-label="Remove">×</button></div>`).join('');
  drawPlanSummary();
}

function drawPlanSummary() {
  const el = $('#plan-summary');
  if (!el) return;
  const times = fillTimes();
  const ready = plan.files.filter((f) => f.file);
  const words = planCaptions();
  const chosen = plan.accounts.filter((a) => plan.picked.has(a.id));
  const go = $('#plan-go');
  let msg = '';
  if (!chosen.length) msg = 'Pick where the posts should go.';
  else if (!ready.length && !words.length) msg = 'Add a few photos or videos, or some words.';
  else if (!times.length) msg = 'Pick the days to fill.';
  else {
    const day = (d) => d.toLocaleDateString([], { month: 'short', day: 'numeric' });
    msg = `This makes <b>${times.length} post${times.length === 1 ? '' : 's'}</b>, ${day(times[0])} to ${day(times[times.length - 1])}, ${plan.perDay} a day.`;
    if (ready.length) msg += ` Each photo or video is used about ${Math.max(1, Math.round(times.length / ready.length))} time${Math.round(times.length / ready.length) > 1 ? 's' : ''}.`;
    if (words.length > 1) msg += ` ${words.length} captions take turns.`;
    const photos = ready.some((f) => f.type === 'image');
    if (photos && chosen.some((a) => a.platform === 'tiktok' || a.platform === 'youtube')) msg += ' Photos skip TikTok and YouTube (they only take videos).';
  }
  el.innerHTML = msg;
  if (go) go.disabled = Boolean(plan.uploading) || !chosen.length || (!ready.length && !words.length) || !times.length;
  if (go) go.textContent = plan.uploading ? `Uploading ${plan.uploading}…` : times.length ? `✨ Fill my month (${times.length} posts)` : '✨ Fill my month';
}

function uploadPlanFile(entry, file) {
  return new Promise((resolve) => {
    const fd = new FormData();
    fd.set('media', file);
    const x = new XMLHttpRequest();
    x.open('POST', '/api/plan/upload');
    x.upload.onprogress = (e) => { if (e.lengthComputable) { entry.pct = Math.round((e.loaded / e.total) * 100); const s = planDlg.querySelectorAll('.plan-file')[plan.files.indexOf(entry)]?.querySelector('.pf-state'); if (s) s.textContent = `${entry.pct}%`; } };
    x.onload = () => {
      let r = {};
      try { r = JSON.parse(x.responseText); } catch { /* not JSON */ }
      // Finished: show the Mac's own preview picture (iPhone shows a blank box for a video it hasn't played).
      if (x.status === 201) Object.assign(entry, { file: r.file, type: r.type, thumb: r.thumb_url });
      else entry.error = r.error || `Upload failed (${x.status})`;
      resolve();
    };
    x.onerror = () => { entry.error = 'Upload failed. Check the connection.'; resolve(); };
    x.send(fd);
  });
}

async function addPlanFiles(list) {
  const fresh = [...list].map((f) => ({ name: f.name, type: f.type.startsWith('video') || f.type === 'image/gif' ? 'video' : 'image', preview: URL.createObjectURL(f), raw: f }));
  plan.files.push(...fresh);
  plan.uploading += fresh.length;
  drawPlanFiles();
  for (const e of fresh) { // one at a time, so big videos don't fight each other
    await uploadPlanFile(e, e.raw);
    delete e.raw;
    plan.uploading--;
    drawPlanFiles();
    if (e.error) $('#plan-msg').textContent = `${e.name}: ${e.error}`;
  }
}

async function openFillMonth() {
  plan.files.forEach((f) => f.preview && URL.revokeObjectURL(f.preview));
  Object.assign(plan, { files: [], perDay: 1, uploading: 0 });
  try { plan.accounts = await api('/accounts'); } catch (e) { return banner(e.message, true); }
  if (!plan.accounts.length) { banner('Connect an account first (Accounts), then fill your month.', true); return; }
  plan.picked = new Set(plan.accounts.length === 1 ? [plan.accounts[0].id] : []);
  const ranges = planRanges();
  plan.range = ranges.find((r) => r.key === 'rest' && daysIn(r) >= 7) || ranges.find((r) => r.key === '30');
  planDlg.innerHTML = `
    <form method="dialog" class="plan" id="plan-form">
      <div class="plan-top"><h2>✨ Fill my month</h2><button type="button" class="btn ghost" id="plan-close" aria-label="Close">✕</button></div>
      <p class="muted plan-intro">Plan a whole month of posts in one go. Your photos, videos and words take turns, every day, at your best times. Each app gets the right shape.</p>
      <div class="field"><span class="step-head"><b class="step-n">1</b>Where should they go? ${plan.accounts.length > 1 ? '<button type="button" class="linkish" id="plan-all">Pick all</button>' : ''}</span>
        <div class="account-picker" id="plan-accts">${plan.accounts.map((a) => `<label><input type="checkbox" value="${a.id}"${plan.picked.has(a.id) ? ' checked' : ''}>${icon(a.platform)}${esc(a.username ? '@' + a.username : a.name)}</label>`).join('')}</div></div>
      <div class="field"><span class="step-head"><b class="step-n">2</b>Add your photos and videos <small>(pick as many as you like)</small></span>
        <label class="plan-drop"><input type="file" id="plan-file" multiple accept="image/jpeg,image/png,image/gif,video/mp4,video/quicktime" hidden>
          <b>Tap here to pick photos and videos</b><small class="muted">They take turns, so each one comes back every few days.</small></label>
        <div class="plan-files" id="plan-files"></div></div>
      <label class="field"><span class="step-head"><b class="step-n">3</b>What do you want to say?</span>
        <textarea id="plan-words" rows="5" placeholder="Write one caption, or several. Leave an empty line between captions and they take turns."></textarea></label>
      <div class="field"><span class="step-head"><b class="step-n">4</b>How often?</span>
        <div class="seg" id="plan-per">${[1, 2, 3].map((n) => `<button type="button" data-n="${n}"${n === plan.perDay ? ' class="on"' : ''}>${n} a day</button>`).join('')}</div>
        <div class="seg" id="plan-range">${ranges.map((r) => `<button type="button" data-r="${r.key}"${r === plan.range ? ' class="on"' : ''}>${esc(r.label)}</button>`).join('')}</div>
        <div class="plan-hours" id="plan-hours"></div>
        <small class="muted" id="plan-hours-note"></small></div>
      <p class="plan-summary" id="plan-summary" aria-live="polite"></p>
      <p class="plan-msg" id="plan-msg" aria-live="polite"></p>
      <div class="row"><button type="button" class="btn primary btn-big" id="plan-go" disabled>✨ Fill my month</button>
        <button type="button" class="btn ghost btn-big" id="plan-cancel">Cancel</button></div>
    </form>`;
  planDlg.showModal(); planDlg.scrollTop = 0; document.activeElement?.blur();
  const close = () => planDlg.close();
  $('#plan-close').onclick = close; $('#plan-cancel').onclick = close;
  $('#plan-accts').onchange = (e) => { const id = Number(e.target.value); e.target.checked ? plan.picked.add(id) : plan.picked.delete(id); drawPlanSummary(); };
  if ($('#plan-all')) $('#plan-all').onclick = () => {
    const all = plan.picked.size === plan.accounts.length;
    plan.picked = new Set(all ? [] : plan.accounts.map((a) => a.id));
    planDlg.querySelectorAll('#plan-accts input').forEach((x) => (x.checked = !all));
    $('#plan-all').textContent = all ? 'Pick all' : 'Unpick all';
    drawPlanSummary();
  };
  $('#plan-file').onchange = (e) => { const f = e.target.files; if (f.length) addPlanFiles(f); e.target.value = ''; };
  $('#plan-files').onclick = (e) => { const x = e.target.closest('[data-x]'); if (!x) return; const [f] = plan.files.splice(Number(x.dataset.x), 1); if (f?.preview) URL.revokeObjectURL(f.preview); drawPlanFiles(); };
  $('#plan-words').oninput = drawPlanSummary;
  $('#plan-per').onclick = (e) => { const b = e.target.closest('[data-n]'); if (!b) return; plan.perDay = Number(b.dataset.n); planDlg.querySelectorAll('#plan-per button').forEach((x) => x.classList.toggle('on', x === b)); loadBestTimes(); };
  $('#plan-range').onclick = (e) => { const b = e.target.closest('[data-r]'); if (!b) return; plan.range = ranges.find((r) => r.key === b.dataset.r); planDlg.querySelectorAll('#plan-range button').forEach((x) => x.classList.toggle('on', x === b)); drawPlanSummary(); };
  $('#plan-hours').onchange = (e) => { const s = e.target.closest('select'); if (!s) return; plan.hours[Number(s.dataset.i)] = Number(s.value); plan.hours = [...new Set(plan.hours)].sort((a, b) => a - b); drawPlanTimes(); };
  $('#plan-go').onclick = submitPlan;
  drawPlanFiles();
  loadBestTimes();
}

async function submitPlan() {
  const times = fillTimes();
  const go = $('#plan-go');
  go.disabled = true; go.textContent = 'Filling your month…';
  $('#plan-msg').textContent = '';
  try {
    const r = await api('/plan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      accountIds: [...plan.picked], files: plan.files.filter((f) => f.file).map(({ file, type }) => ({ file, type })),
      captions: planCaptions(), times: times.map((t) => t.toISOString()),
    }) });
    planDlg.close();
    const day = (iso) => new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
    banner(`✨ Your month is filled: ${r.created} posts from ${day(r.first)} to ${day(r.last)}.${r.photoSkips ? ' Photos skip TikTok and YouTube.' : ''}${r.moved ? ` ${r.moved} moved a little so no account gets two posts at once.` : ''} Drag any post to change it.`);
    calMonth = startOfMonth(new Date(r.first));
    if (location.hash.startsWith('#calendar') || !location.hash) renderCalendar(); else location.hash = 'calendar';
  } catch (e) {
    $('#plan-msg').textContent = e.message;
    drawPlanSummary();
  }
}
$('#fill-month').onclick = openFillMonth;

// ---------- 2. Fit each app (New post) ----------
// Same rules as src/fit.js on the Mac.
function fitShape(platform, type, r, fitOn) {
  if (!r) return { r: null };
  if (platform === 'instagram' && type === 'image') {
    if (r < 0.8) return { r: 0.8, changed: true };
    if (r > 1.91) return { r: 1.91, changed: true };
    return { r };
  }
  if ((platform === 'tiktok' || platform === 'youtube') && type !== 'video') return { no: true };
  if (fitOn && type === 'video' && (platform === 'instagram' || platform === 'tiktok') && r > 0.75) return { r: 9 / 16, changed: true };
  return { r };
}
function ratioName(r) {
  const known = [[9 / 16, '9:16'], [4 / 5, '4:5'], [3 / 4, '3:4'], [1, '1:1'], [4 / 3, '4:3'], [16 / 9, '16:9'], [1.91, '1.91:1']];
  const k = known.find(([v]) => Math.abs(v - r) < 0.02);
  return k ? k[1] : 'as it is';
}
const fitPic = { key: '', src: '', r: 0 };
let fitOnPref = (() => { try { return localStorage.getItem('fitEach') !== '0'; } catch { return true; } })();
$('#fit-each').checked = fitOnPref;
$('#fit-each').onchange = (e) => { fitOnPref = e.target.checked; try { localStorage.setItem('fitEach', fitOnPref ? '1' : '0'); } catch { /* private mode */ } drawFit(); };

function loadFitPicture(src, type) {
  return new Promise((resolve) => {
    if (type !== 'video') {
      const img = new Image();
      img.onload = () => resolve({ src, r: img.naturalWidth / img.naturalHeight });
      img.onerror = () => resolve(null);
      img.src = src;
      return;
    }
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.crossOrigin = 'anonymous';
    v.onloadeddata = () => { v.currentTime = Math.min(0.5, (v.duration || 1) / 2); };
    v.onseeked = () => {
      try {
        const c = document.createElement('canvas');
        const s = Math.min(1, 480 / Math.max(v.videoWidth, v.videoHeight));
        c.width = Math.round(v.videoWidth * s); c.height = Math.round(v.videoHeight * s);
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        resolve({ src: c.toDataURL('image/jpeg', 0.8), r: v.videoWidth / v.videoHeight });
      } catch { resolve({ src: '', r: v.videoWidth / v.videoHeight }); }
    };
    v.onerror = () => resolve(null);
    v.src = src;
  });
}

async function drawFit() {
  const file = form.media.files[0];
  const type = file ? (file.type.startsWith('video') || file.type === 'image/gif' ? 'video' : 'image') : composeClip ? 'video' : null;
  const card = $('#fit-card');
  $('#fit-field').hidden = !type;
  const platforms = [...new Set([...form.querySelectorAll('[name=accountIds]:checked')].map((c) => c.dataset.platform))];
  if (!type || !platforms.length) { card.hidden = true; return; }
  const key = file ? `${file.name}|${file.size}|${file.lastModified}` : `clip${composeClip.id}`;
  if (fitPic.key !== key) {
    fitPic.key = key; fitPic.src = ''; fitPic.r = 0;
    const src = file ? ($('#preview-media').dataset.url || URL.createObjectURL(file)) : (composeClip.poster_url || composeClip.url);
    const got = await loadFitPicture(src, file ? type : 'image');
    if (fitPic.key !== key) return; // another file was picked meanwhile
    if (got) { fitPic.src = got.src; fitPic.r = composeClip && !file ? 9 / 16 : got.r; }
  }
  const fitOn = $('#fit-each').checked;
  const order = ['instagram', 'tiktok', 'facebook', 'youtube'];
  let changed = 0;
  $('#fit-row').innerHTML = order.filter((p) => platforms.includes(p)).map((p) => {
    const s = fitShape(p, type, fitPic.r, fitOn);
    if (s.no) return `<div class="fit-app no"><div class="fit-frame" style="aspect-ratio:9/16"><span>Needs a video</span></div><span class="fit-name">${icon(p)}${NAMES[p]}</span><small class="muted">skipped</small></div>`;
    if (s.changed) changed++;
    const pic = fitPic.src ? `<img class="fit-bg" src="${esc(fitPic.src)}" alt=""><img class="fit-fg" src="${esc(fitPic.src)}" alt="">` : '';
    return `<div class="fit-app"><div class="fit-frame" style="aspect-ratio:${s.r || 1}">${pic}</div>
      <span class="fit-name">${icon(p)}${NAMES[p]} <b class="fit-ok">✓</b></span><small class="muted">${s.r ? ratioName(s.r) : ''}${s.changed ? ' · fitted' : ''}</small></div>`;
  }).join('');
  $('#fit-note').textContent = changed ? 'Blurred edges fill the space, so nothing is cut off.' : fitOn ? 'Already the right shape everywhere.' : '';
  card.hidden = false;
}

// ---------- 3. Big views counter + posts wall (Analytics) ----------
let heroShown = 0;
function countUp(el, to) {
  const from = heroShown, start = performance.now(), ms = 1400;
  heroShown = to;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || from === to) { el.textContent = Math.round(to).toLocaleString(); return; }
  const step = (now) => {
    const t = Math.min(1, (now - start) / ms), e = 1 - Math.pow(1 - t, 3);
    el.textContent = Math.round(from + (to - from) * e).toLocaleString();
    if (t < 1 && el.isConnected) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function drawViewsHero(data) {
  const box = $('#an-hero');
  const total = data.total || { views: 0, posts: 0, viewsBefore: 0, perPlatform: {} };
  const days = data.days;
  const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - days + 1);
  const perDay = Array(days).fill(0);
  data.posts.forEach((p) => { const i = Math.floor((new Date(p.published_at) - start) / 864e5); if (i >= 0 && i < days) perDay[i] += p.views || 0; });
  let run = total.viewsBefore || 0;
  const line = perDay.map((v) => (run += v));
  const gained = line[line.length - 1] - (total.viewsBefore || 0);
  const lo = Math.min(...line), hi = Math.max(...line), span = hi - lo || 1;
  const pts = line.map((v, i) => `${(i / Math.max(1, line.length - 1)) * 100},${92 - ((v - lo) / span) * 80}`).join(' ');
  const hour = new Date().getHours();
  const hi5 = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  box.innerHTML = `<div class="hero-card">
    <div class="hero-left">
      <div class="hero-hi">${hi5} 👋 ${data.who ? `${esc(data.who)}'s posts have` : 'Your posts have'} been seen</div>
      <div class="hero-num" id="hero-num">${Math.round(heroShown).toLocaleString()}</div>
      <div class="hero-sub"><b>views</b> on all ${total.posts.toLocaleString()} posts ${data.who ? `from ${esc(data.who)}` : "you've published"}${gained ? ` · <span class="chg up">▲ ${gained.toLocaleString()}</span> in the last ${days} days` : ''}</div>
      <div class="hero-pl">${Object.entries(total.perPlatform || {}).sort((a, b) => b[1] - a[1]).map(([pl, n]) => `<span>${icon(pl)}<b>${n.toLocaleString()}</b> posts</span>`).join('')}
        ${total.sendingNow ? `<span class="hero-live"><i></i>Posting now</span>` : ''}</div>
    </div>
    <div class="hero-chart" aria-hidden="true">${line.length > 1 && hi > 0 ? `<svg viewBox="0 0 100 100" preserveAspectRatio="none">
      <defs><linearGradient id="hero-g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#2dd4bf" stop-opacity=".45"/><stop offset="1" stop-color="#2dd4bf" stop-opacity="0"/></linearGradient></defs>
      <polygon points="0,100 ${pts} 100,100" fill="url(#hero-g)"/><polyline points="${pts}" fill="none" stroke="#2dd4bf" stroke-width="2.5" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>` : ''}</div>
  </div>`;
  countUp($('#hero-num'), total.views || 0);

  // Posts wall: your latest posts, all together.
  const wall = data.posts.filter((p) => p.media_type && (p.thumb_url || p.media_url) && (typeof anPlatform === 'undefined' || anPlatform === 'all' || p.platform === anPlatform)).slice(0, 30);
  $('#an-wall').innerHTML = wall.length ? `<div class="panel wall-panel">
      <div class="panel-head"><h2>Your posts wall</h2><span class="muted small">${data.posts.length} out in the last ${days} days${total.sendingNow ? ' · <span class="hero-live"><i></i>Posting now</span>' : ''}</span></div>
      <div class="wall">${wall.map((p) => `<button type="button" class="wall-tile" data-tid="${p.id}" title="${esc((p.title || p.caption || '').slice(0, 80))}">
        ${thumb(p, 'wall-pic')}<span class="wall-pl">${icon(p.platform)}</span>${p.views ? `<span class="wall-views">👀 ${fmtN(p.views)}</span>` : ''}</button>`).join('')}</div></div>` : '';
}
$('#an-wall').onclick = (e) => { const t = e.target.closest('[data-tid]'); if (t) openPostStats(t.dataset.tid); };
form.addEventListener('change', () => drawFit());
