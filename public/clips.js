// Clips tab: upload a long video, get short vertical clips with captions, then schedule them.
// Uses $, esc, api and banner from app.js.
const clipState = { jobs: [], shown: new Map(), timer: null, picked: new Set() };
const fmtSec = (s) => { s = Math.max(0, Number(s) || 0); const m = Math.floor(s / 60); return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
const fmtLen = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : s >= 60 ? `${Math.round(s / 60)} min` : `${Math.round(s)} s`);
const FRAMING_NAMES = { face: 'Follow the faces', center: 'The middle', left: 'The left side', right: 'The right side', fit: 'The whole picture' };
// Caption colors: [key, name, what the button shows].
const CAP_COLORS = [['auto', 'Auto (yellow on Big, white on Simple)', 'linear-gradient(135deg,#ffe600 50%,#fff 50%)'], ['yellow', 'Yellow', '#ffe600'], ['green', 'Green', '#66ff00'], ['pink', 'Pink', '#ff4fa3'],
  ['blue', 'Blue', '#33ccff'], ['orange', 'Orange', '#ff9500'], ['red', 'Red', '#ff3b30'], ['white', 'White', '#ffffff']];
const fmtSecTenth = (s) => { s = Math.max(0, Number(s) || 0); return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`; };
const CAPTION_NAMES = { bold: 'Big captions', clean: 'Simple captions', none: 'No captions' };

async function renderClips() {
  await loadClipJobs();
  if (!clipState.timer) clipState.timer = setInterval(pollClips, 3000);
}

async function pollClips() {
  if ($('#view-clips').hidden) { clearInterval(clipState.timer); clipState.timer = null; return; }
  const busy = clipState.jobs.some((j) => ['queued', 'working'].includes(j.status) || j.clips.some((c) => ['pending', 'rendering'].includes(c.status)));
  if (busy) await loadClipJobs().catch(() => {});
}

async function loadClipJobs() {
  clipState.jobs = await api('/clips');
  drawClipJobs();
}

// Only parts that changed are redrawn, so a clip that is playing keeps playing.
function drawClipJobs() {
  const box = $('#clip-jobs');
  if (!clipState.jobs.length) {
    box.innerHTML = `<div class="empty-clips"><span>${CI.play}</span><b>No clips yet</b><p class="muted">Add a long video above. Your best moments will show up here, ready to schedule.</p></div>`;
    clipState.shown.clear();
    return;
  }
  box.querySelector('.empty-clips')?.remove();
  const ids = new Set(clipState.jobs.map((j) => `job-${j.id}`));
  [...box.children].forEach((el) => { if (!ids.has(el.id)) el.remove(); });
  clipState.jobs.forEach((job, i) => {
    let el = document.getElementById(`job-${job.id}`);
    if (!el) {
      el = document.createElement('div');
      el.id = `job-${job.id}`;
      el.className = 'panel clip-job';
      el.innerHTML = '<div class="clip-job-head"></div><div class="clip-grid"></div>';
    }
    if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
    const headHtml = jobHead(job);
    const head = el.querySelector('.clip-job-head');
    if (head.dataset.html !== headHtml) { head.innerHTML = headHtml; head.dataset.html = headHtml; }
    const grid = el.querySelector('.clip-grid');
    const keep = new Set(job.clips.map((c) => `clip-${c.id}`));
    [...grid.children].forEach((c) => { if (!keep.has(c.id)) c.remove(); });
    job.clips.forEach((c, ci) => {
      const html = clipCard(c);
      let card = document.getElementById(`clip-${c.id}`);
      if (!card) { card = document.createElement('article'); card.id = `clip-${c.id}`; card.className = 'clip-card'; }
      card.classList.toggle('wide', c.shape === 'wide');
      card.classList.toggle('picked', clipState.picked.has(c.id));
      if (card.dataset.html !== html) { card.innerHTML = html; card.dataset.html = html; }
      if (grid.children[ci] !== card) grid.insertBefore(card, grid.children[ci] || null);
    });
  });
}

const CI = {
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>',
  save: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5"/><path d="M5 19.5h14"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M7 7l1 12.5h8L17 7"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z"/></svg>',
  flame: '<svg viewBox="0 0 24 24"><path d="M12 2.5c.6 3.2 4.8 5.3 4.8 10a4.8 4.8 0 0 1-9.6 0c0-2.2 1.2-3.6 2.2-4.6.2 1.6.9 2.6 1.9 2.9-.6-2.6-.1-5.6.7-8.3z"/></svg>',
  cal: '<svg viewBox="0 0 24 24"><rect x="4" y="5.5" width="16" height="14" rx="2.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/></svg>',
  cut: '<svg viewBox="0 0 24 24"><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="6.5" cy="17.5" r="2.5"/><path d="M8.6 8 20 18M8.6 16 20 6"/></svg>',
  retry: '<svg viewBox="0 0 24 24"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v4h4"/></svg>',
  brand: '<svg viewBox="0 0 24 24"><path d="M12 3.5 14.4 9l5.6.5-4.3 3.7 1.3 5.6L12 15.9 7 18.8l1.3-5.6L4 9.5 9.6 9z"/></svg>',
};

function jobHead(job) {
  const working = ['queued', 'working'].includes(job.status);
  const making = job.clips.filter((c) => ['pending', 'rendering'].includes(c.status)).length;
  const ready = job.clips.filter((c) => c.status === 'ready').length;
  const status = job.status === 'failed' ? `<span class="vchip bad">Didn't work</span>`
    : working ? `<span class="vchip live">${job.status === 'queued' ? 'Waiting its turn' : 'Finding clips'}</span>`
    : making ? `<span class="vchip live">Making clips · ${ready}/${job.clips.length}</span>`
    : `<span class="vchip ok">${job.clips.length} clip${job.clips.length === 1 ? '' : 's'} ready</span>`;
  const picks = job.clips.filter((c) => c.status === 'ready' && clipState.picked.has(c.id)).length;
  const pct = working ? job.progress : Math.round((100 * ready) / Math.max(1, job.clips.length));
  const date = new Date(job.created_at.replace(' ', 'T') + 'Z').toLocaleDateString([], { month: 'short', day: 'numeric' });
  return `<div class="clip-job-title">
      <div class="grow"><h2>${esc(job.name)}</h2>
        <span class="muted">${job.duration ? fmtLen(job.duration) + ' video · ' : ''}${esc(date)}</span></div>
      ${status}
      ${job.status === 'failed' ? `<button class="btn ghost" data-job-retry="${job.id}">${CI.retry}Try again</button>` : ''}
      ${!working && job.status === 'ready' && job.source_url ? `<button class="btn ghost" data-job-pick="${job.id}" title="Scrub through the whole video and make a clip from any part">${CI.cut}Make my own clip</button>` : ''}
      ${!working && job.clips.length ? `<button class="btn ghost" data-job-fix="${job.id}" title="Fix misheard words in every clip and post">${CI.edit}Fix a word everywhere</button>` : ''}
      ${!working && job.clips.length ? `<button class="btn ghost" data-job-text="${job.id}" title="One post text and one name for every clip, or take them off every clip">${CI.edit}Post text and name for all</button>` : ''}
      ${!working && job.clips.length ? `<button class="btn ghost" data-job-brand="${job.id}" title="Put a business logo, name, location and phone on this video's clips">${CI.brand}${job.brand?.set ? `Branding: ${esc(job.brand.name || 'on')}` : 'Add branding'}</button>` : ''}
      ${!working && ready ? `<button class="btn primary" data-job-plan="${job.id}">${CI.cal}${picks ? `Schedule ${picks} picked` : 'Schedule all clips'}</button>` : ''}
      <button class="iconbtn danger" data-job-del="${job.id}" title="Delete this video and its clips" aria-label="Delete this video and its clips">${CI.trash}</button>
    </div>
    ${working || making ? `<div class="clip-progress"><div class="bar"><i style="width:${Math.max(3, pct)}%"></i></div>
      <span class="muted">${esc(job.step || 'Waiting…')}</span></div>` : ''}
    ${!working && ready ? '<p class="clip-help muted small">Tap a clip to watch it. Tick <b>Pick</b> on the ones you like, then tap <b>Schedule</b>.</p>' : ''}
    ${job.error ? `<p class="banner error">${esc(job.error)}</p>` : ''}
    ${job.note ? `<p class="clip-note">${esc(job.note)}</p>` : ''}`;
}

function clipCard(c) {
  const ready = c.status === 'ready' && c.url;
  const hot = c.score >= 90 ? ' hot' : '';
  const media = ready
    ? `<button type="button" class="clip-thumb" data-clip-view="${c.id}" aria-label="Play clip">
        ${c.poster_url ? `<img src="${c.poster_url}" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : ''}
        <span class="clip-play">${CI.play}</span></button>`
    : `<div class="clip-wait">${c.status === 'failed' ? `<b>Couldn't make this clip</b><small>${esc(c.error || '')}</small><button class="btn ghost" data-clip-remake="${c.id}">${CI.retry}Try again</button>` : `<span class="spinner"></span><small>${c.status === 'rendering' ? 'Making it now…' : 'Waiting its turn…'}</small>`}</div>`;
  return `<div class="clip-media">${media}
      ${c.mine ? `<span class="clip-score mine" title="You picked this part">${CI.cut}Yours</span>` : `<span class="clip-score${hot}" title="How likely this part is to grab attention, from what is said and how">${CI.flame}${c.score} score</span>`}
      <span class="clip-len">${Math.round(c.length)}s</span>
      ${ready ? `<label class="clip-pick" title="Tick to pick this clip, then tap Schedule picked"><input type="checkbox" data-clip-pick="${c.id}"${clipState.picked.has(c.id) ? ' checked' : ''}><span>${clipState.picked.has(c.id) ? 'Picked' : 'Pick'}</span></label>` : ''}</div>
    <div class="clip-body">
      <b class="clip-title" title="${esc(c.title)}">${esc(c.title)}</b>
      <span class="clip-meta">${esc(fmtSec(c.start))}–${esc(fmtSec(c.end))}${c.reason ? ` · ${esc(c.reason.split(' · ')[0])}` : ''}</span>
      ${ready && c.error ? `<span class="clip-warn">${esc(c.error)}</span>` : ''}
      ${c.scheduled_at ? `<span class="clip-sched">${CI.cal}Scheduled ${esc(fmtWhen(c.scheduled_at))}</span>` : ''}
      <div class="clip-actions">
        <a class="btn primary${ready ? '' : ' disabled'}" ${ready ? `href="#compose?clip=${c.id}"` : 'aria-disabled="true" tabindex="-1"'}>Schedule</a>
        <button type="button" class="iconbtn labeled" data-clip-edit="${c.id}" title="Change the words, look or times">${CI.edit}<span>Edit</span></button>
        ${ready ? `<a class="iconbtn labeled" href="${c.url}?download=1" download title="Save to this device">${CI.save}<span>Save</span></a>` : ''}
        <button type="button" class="iconbtn danger labeled" data-clip-del="${c.id}" title="Delete clip">${CI.trash}<span>Delete</span></button>
      </div>
    </div>`;
}

// Hovering a clip plays a silent preview (computers only). The video is only loaded then,
// so a page full of clips stays light and quick.
const canHover = matchMedia('(hover: hover) and (pointer: fine)').matches;
$('#clip-jobs').addEventListener('mouseover', (e) => {
  if (!canHover) return;
  const thumb = e.target.closest('.clip-thumb');
  if (!thumb || thumb.querySelector('video')) return;
  const c = findClip(Number(thumb.dataset.clipView));
  if (!c?.url) return;
  const v = document.createElement('video');
  Object.assign(v, { src: c.preview_url || c.url, muted: true, loop: true, playsInline: true, preload: 'auto' });
  v.addEventListener('playing', () => v.classList.add('on'), { once: true });
  thumb.appendChild(v);
  v.play().catch(() => {});
  thumb.addEventListener('mouseleave', () => { v.pause(); v.removeAttribute('src'); v.load(); v.remove(); }, { once: true });
});

const fmtSize = (b) => (b >= 1e6 ? `${(b / 1e6).toFixed(b >= 1e7 ? 0 : 1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

// If a clip can't start playing, say why instead of spinning forever.
function watchPlayback(video, note) {
  if (!video || !note) return;
  const say = (t) => { note.textContent = t; note.hidden = !t; };
  const slow = setTimeout(() => { if (video.readyState < 3) say('Still loading. The connection to your Mac is slow right now. On the Mac itself, clips open right away.'); }, 8000);
  video.addEventListener('playing', () => { clearTimeout(slow); say(''); });
  video.addEventListener('canplay', () => { clearTimeout(slow); say(''); });
  video.addEventListener('error', () => { clearTimeout(slow); say("This clip couldn't play here. Try Save to download it, or open Viral Clips on your Mac."); });
}

function findClip(id) {
  for (const j of clipState.jobs) { const c = j.clips.find((x) => x.id === id); if (c) return c; }
  return null;
}

// Clicking a clip opens it big, with sound, and the main buttons.
function openClipViewer(id) {
  const c = findClip(id);
  if (!c?.url) return;
  const dlg = $('#clip-dialog');
  dlg.className = c.shape === 'wide' ? 'clip-viewer wide' : 'clip-viewer';
  dlg.innerHTML = `<div class="cv-grid">
      <div class="cv-video"><video src="${c.preview_url || c.url}" poster="${c.poster_url || ''}" controls autoplay playsinline preload="auto"></video>
        <p class="cv-slow" hidden></p></div>
      <div class="cv-side">
        <button type="button" class="iconbtn cv-close" data-close aria-label="Close">✕</button>
        <span class="clip-score${c.score >= 90 ? ' hot' : ''} static">${CI.flame}${c.score}</span>
        <h2>${esc(c.title)}</h2>
        <p class="muted">${Math.round(c.length)} seconds · from ${esc(fmtSec(c.start))} to ${esc(fmtSec(c.end))}</p>
        ${c.reason ? `<div class="cv-tags">${c.reason.split(' · ').map((r) => `<span>${esc(r)}</span>`).join('')}</div>` : ''}
        ${c.text ? `<p class="cv-text">${esc(c.text)}</p>` : ''}
        <div class="cv-actions">
          <a class="btn primary" href="#compose?clip=${c.id}" data-close>Schedule this clip</a>
          <button type="button" class="btn ghost" data-edit>${CI.edit}Edit</button>
          <a class="btn ghost" href="${c.url}?download=1" download>${CI.save}Save${c.size ? ` (${fmtSize(c.size)})` : ''}</a>
        </div>
        <p class="muted small">You're watching a light copy so it starts fast. Save and Schedule use the full-quality clip.</p>
      </div>
    </div>`;
  dlg.onclick = (e) => { if (e.target === dlg) dlg.close(); }; // tap outside to close
  dlg.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => dlg.close()));
  dlg.querySelector('[data-edit]').onclick = () => { dlg.close(); openClipEditor(id); };
  watchPlayback(dlg.querySelector('video'), dlg.querySelector('.cv-slow'));
  dlg.showModal();
}

// ---------- New video ----------
const clipForm = $('#clip-form');
const clipChoice = { length: 'medium', captions: 'bold', words: 'fast', look: 'hollywood' };
['length', 'captions', 'words', 'look'].forEach((k) => {
  $(`#clip-${k}`).onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    clipChoice[k] = b.dataset.v;
    $(`#clip-${k}`).querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    clipSummary();
  };
});
// One plain sentence that says what you'll get, so the settings can stay folded away.
function clipSummary() {
  const n = Number(clipForm.count.value);
  const len = { short: '15 to 35', medium: '30 to 60', long: '55 to 90' }[clipChoice.length];
  const caps = { bold: 'big captions', clean: 'simple captions', none: 'no captions' }[clipChoice.captions];
  const shape = clipForm.shape.value === 'wide' ? 'wide for YouTube and Facebook' : 'tall for phones';
  $('#clip-summary').textContent = `You'll get ${n} clips, ${len} seconds each, with ${caps}, ${shape}.`;
}
clipForm.count.addEventListener('change', clipSummary);
clipForm.shape.addEventListener('change', clipSummary);
clipSummary();
clipForm.video.onchange = () => {
  const f = clipForm.video.files[0];
  $('#clip-file-name').textContent = f ? `${f.name} (${Math.round(f.size / 1e6).toLocaleString()} MB)` : 'Tap here to pick your video';
  $('#clip-drop').classList.toggle('picked', Boolean(f));
};
const drop = $('#clip-drop');
['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', (e) => {
  if (!e.dataTransfer.files.length) return;
  clipForm.video.files = e.dataTransfer.files;
  clipForm.video.onchange();
});

clipForm.onsubmit = (e) => {
  e.preventDefault();
  const file = clipForm.video.files[0];
  const msg = $('#clip-msg');
  if (!file) { msg.textContent = 'Choose a video first.'; return; }
  const fd = new FormData();
  fd.set('length', clipChoice.length);
  fd.set('captions', clipChoice.captions);
  fd.set('words', clipChoice.words);
  fd.set('look', clipChoice.look);
  fd.set('removeText', $('#clip-notext').checked ? '1' : '0');
  fd.set('framing', clipForm.framing.value);
  fd.set('shape', clipForm.shape.value);
  fd.set('count', clipForm.count.value);
  fd.set('video', file);
  const bar = $('#clip-upload-bar');
  const btn = clipForm.querySelector('[type=submit]');
  btn.disabled = true;
  bar.hidden = false;
  // Uploading a big video can take a while, so show how far along it is.
  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/api/clips');
  xhr.upload.onprogress = (ev) => {
    if (!ev.lengthComputable) return;
    const pct = Math.round((ev.loaded / ev.total) * 100);
    bar.firstElementChild.style.width = `${pct}%`;
    msg.textContent = pct < 100 ? `Uploading… ${pct}%` : 'Starting…';
  };
  xhr.onload = async () => {
    btn.disabled = false;
    bar.hidden = true;
    bar.firstElementChild.style.width = '0';
    if (xhr.status === 401) { location.href = '/login.html'; return; }
    let data = {};
    try { data = JSON.parse(xhr.responseText); } catch {}
    if (xhr.status >= 400) { msg.textContent = data.error || `Upload failed (${xhr.status}).`; return; }
    msg.textContent = 'Got it! Finding your best clips…';
    setTimeout(() => { if (msg.textContent.startsWith('Got it')) msg.textContent = ''; }, 8000);
    clipForm.video.value = '';
    clipForm.video.onchange();
    await loadClipJobs();
    renderClips();
  };
  xhr.onerror = () => { btn.disabled = false; bar.hidden = true; msg.textContent = 'Upload failed. Check the connection to your Mac and try again.'; };
  xhr.send(fd);
};

// ---------- Checkmark on each clip card ----------
$('#clip-jobs').addEventListener('change', (e) => {
  const box = e.target.closest('[data-clip-pick]');
  if (!box) return;
  const id = Number(box.dataset.clipPick);
  box.checked ? clipState.picked.add(id) : clipState.picked.delete(id);
  drawClipJobs();
});

// ---------- Buttons on clips and videos ----------
$('#clip-jobs').addEventListener('click', async (e) => {
  const t = e.target.closest('[data-job-pick],[data-job-plan],[data-job-fix],[data-job-text],[data-job-brand],[data-job-del],[data-job-retry],[data-clip-edit],[data-clip-del],[data-clip-view],[data-clip-remake]');
  if (!t) return;
  if (t.dataset.clipView) { openClipViewer(Number(t.dataset.clipView)); return; }
  if (t.dataset.jobPick) { openPartPicker(Number(t.dataset.jobPick)); return; }
  if (t.dataset.jobPlan) { openSchedulePlanner(Number(t.dataset.jobPlan)); return; }
  if (t.dataset.jobFix) { openWordFix(Number(t.dataset.jobFix)); return; }
  if (t.dataset.jobText) { openTextAll(Number(t.dataset.jobText)); return; }
  if (t.dataset.jobBrand) { openBranding(Number(t.dataset.jobBrand)); return; }
  try {
    if (t.dataset.clipRemake) await api(`/clips/clip/${t.dataset.clipRemake}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (t.dataset.jobDel) {
      if (!confirm('Delete this video and all of its clips? Posts you already scheduled are not affected.')) return;
      await api(`/clips/${t.dataset.jobDel}`, { method: 'DELETE' });
    }
    if (t.dataset.jobRetry) await api(`/clips/${t.dataset.jobRetry}/retry`, { method: 'POST' });
    if (t.dataset.clipDel) {
      if (!confirm('Delete this clip?')) return;
      await api(`/clips/clip/${t.dataset.clipDel}`, { method: 'DELETE' });
    }
    if (t.dataset.clipEdit) { openClipEditor(Number(t.dataset.clipEdit)); return; }
    await loadClipJobs();
  } catch (err) { banner(err.message, true); }
});

function openClipEditor(id) {
  const c = findClip(id);
  if (!c) return;
  const dlg = $('#clip-dialog');
  dlg.className = c.shape === 'wide' ? 'clip-editor wide' : 'clip-editor';
  dlg.onclick = null;
  const cs = c.cap_style || { size: 'medium', place: 'auto', color: 'auto' };
  dlg.innerHTML = `<form method="dialog" class="clip-edit">
    <h2>Edit clip</h2>
    ${c.url ? `<video src="${c.preview_url || c.url}" poster="${c.poster_url || ''}" controls playsinline preload="metadata"></video>` : ''}
    <fieldset class="ce-caps">
      <legend>Captions on the video</legend>
      <div class="clip-times"><label class="field"><span>Captions</span><select name="captions">${Object.entries(CAPTION_NAMES).map(([k, v]) => `<option value="${k}"${k === c.captions ? ' selected' : ''}>${v}</option>`).join('')}</select></label></div>
      <p class="muted small">Each line pops up at its time. Change any words, tap ✕ to take a line out, or tap the time to watch that part.</p>
      <div class="ce-lines" id="ce-lines"><p class="muted small">Loading the captions…</p></div>
      <div class="row ce-line-btns"><button type="button" class="btn ghost btn-sm" id="ce-add">+ Add a line here</button><button type="button" class="btn ghost btn-sm" id="ce-heard" hidden>Go back to what was heard</button></div>
      <p class="muted small" id="ce-lines-note" hidden>New start or end times bring back the captions that were heard. Save first, then change the words.</p>
      <div class="clip-times ce-style">
        <label class="field"><span>Size</span><select name="capSize">${[['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']].map(([k, v]) => `<option value="${k}"${k === cs.size ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="field"><span>Place</span><select name="capPlace">${[['auto', 'Usual place'], ['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']].map(([k, v]) => `<option value="${k}"${k === cs.place ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
      </div>
      <div class="field"><span>Color <small id="ce-color-about"></small></span>
        <div class="ce-colors" role="radiogroup" aria-label="Caption color">${CAP_COLORS.map(([k, v, hex]) => `<button type="button" role="radio" data-color="${k}" aria-checked="${k === cs.color}" title="${v}" aria-label="${v}" style="--sw:${hex}">${k === 'auto' ? 'Auto' : ''}</button>`).join('')}</div></div>
      <label class="check"><input type="checkbox" name="capAll"> <span>Use this size, place and color on every clip of this video</span></label>
    </fieldset>
    <label class="field"><span>Post text <small>What people read under the video. Used when you schedule this clip.</small></span>
      <textarea name="postCaption" rows="4" maxlength="2200">${esc(c.post_caption || c.caption || '')}</textarea></label>
    <label class="field"><span>Name <small>(also the suggested YouTube title)</small></span><input name="title" maxlength="100" value="${esc(c.title)}"></label>
    <label class="check"><input type="checkbox" name="brand"${c.brand ? ' checked' : ''}> <span>Show this video's branding on this clip <small class="muted">(logo, name, location, phone: set it with Add branding)</small></span></label>
    <details class="ce-more"><summary>More choices <small class="muted">start and end, shape, look, sound</small></summary>
    <div class="clip-times">
      <label class="field"><span>Starts at <small id="ce-start-f">${fmtSec(c.start)}</small></span>
        <div class="nudge"><button type="button" data-nudge="start" data-by="-1">−1s</button><input type="number" name="start" step="any" min="0" value="${c.start}"><button type="button" data-nudge="start" data-by="1">+1s</button></div></label>
      <label class="field"><span>Ends at <small id="ce-end-f">${fmtSec(c.end)}</small></span>
        <div class="nudge"><button type="button" data-nudge="end" data-by="-1">−1s</button><input type="number" name="end" step="any" min="0" value="${c.end}"><button type="button" data-nudge="end" data-by="1">+1s</button></div></label>
    </div>
    <p class="muted small" id="ce-len"></p>
    ${clipState.jobs.find((j) => j.id === c.job_id)?.source_url ? '<button type="button" class="btn ghost btn-sm ce-scrub" id="ce-scrub">' + CI.cut + 'Pick start and end on the full video</button>' : ''}
    <div class="clip-times">
      <label class="field"><span>Shape</span><select name="shape">${[['tall', 'Tall, for phones'], ['wide', 'Wide, for YouTube and Facebook']].map(([k, v]) => `<option value="${k}"${k === (c.shape || 'tall') ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
      <label class="field"><span>What to show</span><select name="framing">${Object.entries(FRAMING_NAMES).map(([k, v]) => `<option value="${k}"${k === c.framing ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
      <label class="field"><span>Color look</span><select name="look">${[['off', 'None'], ['light', 'Light'], ['hollywood', '🎬 Movie']].map(([k, v]) => `<option value="${k}"${k === (c.look || 'off') ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
    </div>
    <label class="check"><input type="checkbox" name="removeText"${c.remove_text ? ' checked' : ''}> <span>Hide words already in the video <small class="muted">(lyrics, titles)</small></span></label>
    <label class="field"><span>Voice not matching the lips? <small>Move the sound a little</small></span>
      <div class="nudge"><button type="button" data-shift="-0.1" title="Sound plays sooner">Sooner</button><input type="number" name="audioShift" step="0.05" min="-2" max="2" value="${c.audio_shift || 0}" aria-label="Seconds"><button type="button" data-shift="0.1" title="Sound plays later">Later</button></div>
      <small class="muted" id="ce-shift"></small></label>
    </details>
    <div class="row"><button class="btn primary" value="save">Save</button><button class="btn ghost" value="cancel" formnovalidate>Cancel</button><span class="muted" id="ce-msg"></span></div>
  </form>`;
  const f = dlg.querySelector('form');
  const showLen = () => {
    $('#ce-start-f').textContent = fmtSec(f.start.value);
    $('#ce-end-f').textContent = fmtSec(f.end.value);
    const len = f.end.value - f.start.value;
    $('#ce-len').textContent = `Clip length: ${len > 0 ? Math.round(len) : 0} seconds${len > 90 ? ' (over 90s: fine for YouTube Shorts and TikTok, too long for a Facebook Reel)' : ''}`;
  };
  const showShift = () => {
    const v = Number(f.audioShift.value) || 0;
    // audio_shift above 0 = take the sound from later in the video = it plays sooner.
    $('#ce-shift').textContent = !v ? 'Sound plays as it was recorded.' : `Sound plays ${Math.abs(v).toFixed(2)} s ${v > 0 ? 'sooner' : 'later'}.`;
  };
  showLen(); showShift();
  f.addEventListener('input', () => { showLen(); showShift(); });
  f.querySelectorAll('[data-shift]').forEach((b) => (b.onclick = () => {
    // "Sooner" moves the sound earlier: it is taken from further into the video.
    const by = -Number(b.dataset.shift);
    f.audioShift.value = Math.max(-2, Math.min(2, Math.round((Number(f.audioShift.value) + by) * 100) / 100));
    showShift();
  }));
  f.querySelectorAll('[data-nudge]').forEach((b) => (b.onclick = () => {
    const input = f[b.dataset.nudge];
    input.value = Math.max(0, Math.round((Number(input.value) + Number(b.dataset.by)) * 10) / 10);
    showLen();
  }));
  $('#ce-scrub')?.addEventListener('click', () => openPartPicker(c.job_id, {
    start: Number(f.start.value), end: Number(f.end.value),
    done: (a, b) => { f.start.value = a; f.end.value = b; f.dispatchEvent(new Event('input')); },
  }));
  // ---- Caption lines, one by one ----
  const video = dlg.querySelector('video');
  const box = $('#ce-lines');
  let lines = [];
  let linesTouched = false; // only sent when changed, so untouched clips keep following the heard words
  let backToHeard = false;
  const drawLines = () => {
    box.innerHTML = lines.length ? lines.map((l, i) => `<div class="ce-line" data-i="${i}">
        <button type="button" class="ce-time" data-jump="${i}" aria-label="Play from ${fmtSec(l.start)}">${CI.play || '▶'}<span>${fmtSecTenth(l.start)}</span></button>
        <input type="text" value="${esc(l.text)}" data-line="${i}" maxlength="200" aria-label="Caption line ${i + 1}">
        <button type="button" class="ce-del" data-del="${i}" aria-label="Take out this line">✕</button></div>`).join('')
      : '<p class="muted small">No captions yet. Play the clip, pause where words should show, and tap Add a line here.</p>';
  };
  const touched = () => { linesTouched = true; backToHeard = false; $('#ce-heard').hidden = false; };
  api(`/clips/clip/${id}/lines`).then((r) => { lines = r.lines || []; $('#ce-heard').hidden = !r.edited; drawLines(); })
    .catch(() => { box.innerHTML = '<p class="muted small">The captions could not load. Close this and open it again.</p>'; });
  box.addEventListener('input', (e) => { const i = e.target.dataset.line; if (i == null) return; lines[i].text = e.target.value; touched(); });
  box.addEventListener('click', (e) => {
    const j = e.target.closest('[data-jump]'), d = e.target.closest('[data-del]');
    if (j && video) { video.currentTime = lines[j.dataset.jump].start; video.play().catch(() => {}); }
    if (d) { lines.splice(Number(d.dataset.del), 1); touched(); drawLines(); }
  });
  $('#ce-add').onclick = () => {
    const len = c.end - c.start;
    const at = Math.min(Math.max(0, video ? video.currentTime : 0), Math.max(0, len - 0.5));
    const next = lines.find((l) => l.start > at + 0.05);
    const line = { start: +at.toFixed(2), end: +Math.min(len, at + 2, next ? next.start : len).toFixed(2), text: '' };
    // A line already showing at this moment is shortened so the new one can show.
    const cur = lines.find((l) => l.start <= at && l.end > at);
    if (cur && cur.start < at) cur.end = +at.toFixed(2);
    lines.push(line);
    lines.sort((a, b) => a.start - b.start);
    touched(); drawLines();
    const input = box.querySelector(`[data-line="${lines.indexOf(line)}"]`);
    input?.focus();
    if (input) input.placeholder = 'Type the words';
  };
  $('#ce-heard').onclick = async () => {
    backToHeard = true; linesTouched = false; $('#ce-heard').hidden = true;
    box.innerHTML = '<p class="muted small">These go back to the heard words when you save.</p>';
  };
  // Shows which line is on screen while the clip plays.
  video?.addEventListener('timeupdate', () => {
    const t = video.currentTime;
    box.querySelectorAll('.ce-line').forEach((row) => { const l = lines[row.dataset.i]; row.classList.toggle('now', Boolean(l && t >= l.start && t < l.end)); });
  });
  const timesMoved = () => Number(f.start.value) !== c.start || Number(f.end.value) !== c.end;
  f.addEventListener('input', () => { $('#ce-lines-note').hidden = !timesMoved(); });
  // ---- Caption color ----
  let color = cs.color;
  const colorAbout = () => { $('#ce-color-about').textContent = f.captions.value === 'clean' ? '(color of all the words)' : '(color of the word being said)'; };
  colorAbout();
  f.captions.addEventListener('change', colorAbout);
  dlg.querySelectorAll('[data-color]').forEach((b) => (b.onclick = () => {
    color = b.dataset.color;
    dlg.querySelectorAll('[data-color]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
  }));

  f.onsubmit = async (e) => {
    if (e.submitter?.value !== 'save') return;
    e.preventDefault();
    const body = { start: Number(f.start.value), end: Number(f.end.value), shape: f.shape.value, framing: f.framing.value, captions: f.captions.value, look: f.look.value, removeText: f.removeText.checked, audioShift: Number(f.audioShift.value) || 0, title: f.title.value, brand: f.brand.checked,
      capStyle: { size: f.capSize.value, place: f.capPlace.value, color }, capStyleAll: f.capAll.checked };
    if (!timesMoved() && linesTouched) body.lines = lines;
    if (!timesMoved() && backToHeard) body.lines = null;
    if (f.postCaption.value.trim() !== (c.post_caption || c.caption || '').trim()) body.postCaption = f.postCaption.value;
    try {
      const r = await api(`/clips/clip/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      dlg.close();
      if (r && r.remade === false) banner('Saved.');
      await loadClipJobs();
      renderClips();
    } catch (err) { $('#ce-msg').textContent = err.message; }
  };
  dlg.showModal();
}
$('#clip-dialog').addEventListener('close', () => { const d = $('#clip-dialog'); if (!d.open) d.innerHTML = ''; }); // stops a playing preview

// ---------- "Fix words": one fix for every clip of a video and its posts ----------
// Same matching as the Mac does (src/wordfix.js): capitals and commas between words don't matter.
function wrongWords(wrong) {
  const list = String(wrong || '').split(/\s+/).map((w) => w.toLowerCase().replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}']/gu, '').replace(/^'+|'+$/g, '')).filter(Boolean);
  if (!list.length) return null;
  const word = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "['’‘]");
  return new RegExp(`(?<![\\p{L}\\p{N}'’])${list.map(word).join("[^\\p{L}\\p{N}'’]+")}(?![\\p{L}\\p{N}'’])`, 'giu');
}

// One post text and one name for every clip of a video, or none at all.
async function openTextAll(jobId) {
  const job = clipState.jobs.find((j) => j.id === jobId);
  if (!job) return;
  let waiting = 0;
  try { waiting = (await api(`/clips/${jobId}/text-all`)).waitingPosts || 0; } catch { /* older Mac */ }
  const dlg = $('#clip-dialog');
  dlg.className = 'clip-wordfix';
  dlg.onclick = null;
  dlg.innerHTML = `<form method="dialog" class="wf-form">
    <h2>Post text and name for all clips</h2>
    <p class="muted small">Type one post text and one name. They go on all ${job.clips.length} clips of this video. Leave a box empty to take it off every clip.</p>
    <label class="field"><span>Post text for all clips <small>(the words that go with the post)</small></span><textarea name="postCaption" rows="5" maxlength="2200" placeholder="Leave empty for no post text"></textarea></label>
    <label class="field"><span>Name for all clips <small>(also the YouTube title)</small></span><input name="title" maxlength="100" placeholder="Leave empty for no name" autocomplete="off"></label>
    ${waiting ? `<label class="check"><input type="checkbox" name="posts" checked> <span>Also change the ${waiting} scheduled post${waiting === 1 ? '' : 's'} from these clips that ${waiting === 1 ? "hasn't" : "haven't"} gone out yet</span></label>` : ''}
    <div class="row"><button class="btn primary" value="go" id="ta-go">Use on all clips</button><button class="btn ghost danger" type="button" id="ta-clear">Remove from all clips</button><button class="btn ghost" value="cancel" formnovalidate>Cancel</button></div>
    <p class="muted" id="ta-msg" aria-live="polite"></p>
  </form>`;
  const f = dlg.querySelector('form');
  const send = async (postCaption, title) => {
    $('#ta-msg').textContent = 'Saving…';
    try {
      const r = await api(`/clips/${jobId}/text-all`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ postCaption, title, posts: f.posts ? f.posts.checked : false }) });
      dlg.close();
      banner(`Done. ${r.clips} clip${r.clips === 1 ? '' : 's'} changed${r.posts ? `, and ${r.posts} scheduled post${r.posts === 1 ? '' : 's'}` : ''}.`);
      await loadClipJobs();
      renderClips();
    } catch (err) { $('#ta-msg').textContent = err.message; }
  };
  f.addEventListener('submit', (e) => {
    if (e.submitter?.value !== 'go') return;
    e.preventDefault();
    send(f.postCaption.value, f.title.value);
  });
  $('#ta-clear').onclick = () => {
    if (!confirm(`Take the post text and name off all ${job.clips.length} clips?`)) return;
    send('', '');
  };
  dlg.showModal();
  f.postCaption.focus();
}

async function openWordFix(jobId) {
  const job = clipState.jobs.find((j) => j.id === jobId);
  if (!job) return;
  let saved = [];
  try { saved = await api('/clips/word-fixes'); } catch { /* older Mac */ }
  const dlg = $('#clip-dialog');
  dlg.className = 'clip-wordfix';
  dlg.onclick = null;
  dlg.innerHTML = `<form method="dialog" class="wf-form">
    <h2>Fix words</h2>
    <p class="muted small">Type what the app wrote and what was really said. It is fixed in every clip of this video (words on screen and names), and in posts in Viral Post that haven't gone out yet.</p>
    <label class="field"><span>Wrong words <small>(as the app wrote them)</small></span><input name="wrong" placeholder="Example: can you can't lay" autocomplete="off" required></label>
    <label class="field"><span>Right words</span><input name="right" placeholder="Example: Candy Cane Lane" autocomplete="off" required></label>
    <p class="wf-count" id="wf-count" aria-live="polite"></p>
    <ul class="wf-list" id="wf-list"></ul>
    <label class="check"><input type="checkbox" name="remember" checked> <span>Remember this fix for new videos</span></label>
    ${saved.length ? `<details class="wf-saved"><summary>Fixes it remembers (${saved.length})</summary><ul>${saved.map((x) => `<li><span>${esc(x.wrong)} → <b>${esc(x.right)}</b></span><button type="button" class="iconbtn" data-forget="${x.id}" title="Forget this fix" aria-label="Forget this fix">${CI.trash}</button></li>`).join('')}</ul></details>` : ''}
    <div class="row"><button class="btn primary" value="go" id="wf-go">Fix everywhere</button><button class="btn ghost" value="cancel" formnovalidate>Cancel</button><span class="muted" id="wf-msg"></span></div>
  </form>`;
  const f = dlg.querySelector('form');
  const show = () => {
    const re = wrongWords(f.wrong.value);
    const hits = re ? job.clips.filter((c) => { re.lastIndex = 0; const a = re.test(c.text || ''); re.lastIndex = 0; return a || re.test(c.title || ''); }) : [];
    $('#wf-count').textContent = !re ? '' : hits.length ? `Found in ${hits.length} clip${hits.length === 1 ? '' : 's'}.` : 'Not in any clip. Check the spelling, or it may only be in a post.';
    $('#wf-list').innerHTML = hits.slice(0, 6).map((c) => `<li>${esc(c.title)}</li>`).join('') + (hits.length > 6 ? `<li class="muted">and ${hits.length - 6} more</li>` : '');
  };
  f.addEventListener('input', show);
  f.querySelector('.wf-saved')?.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-forget]'); if (!b) return;
    try { await api(`/clips/word-fixes/${b.dataset.forget}`, { method: 'DELETE' }); b.closest('li').remove(); } catch (err) { $('#wf-msg').textContent = err.message; }
  });
  f.onsubmit = async (e) => {
    if (e.submitter?.value !== 'go') return;
    e.preventDefault();
    const msg = $('#wf-msg');
    msg.textContent = 'Fixing…';
    $('#wf-go').disabled = true;
    try {
      const r = await api(`/clips/${jobId}/fix-words`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wrong: f.wrong.value, right: f.right.value, remember: f.remember.checked }) });
      dlg.close();
      const parts = [];
      parts.push(r.clips ? `${r.clips} clip${r.clips === 1 ? ' is' : 's are'} being made again with "${f.right.value.trim()}"` : 'No clips had those words');
      if (r.fixed) parts.push(`${r.fixed} post${r.fixed === 1 ? '' : 's'} in Viral Post fixed (posts waiting to go out also get the new video once it's made)`);
      if (r.alreadyOut) parts.push(`${r.alreadyOut} post${r.alreadyOut === 1 ? ' has' : 's have'} already gone out. Fix those captions in the Facebook or Instagram app`);
      banner(parts.join('. ') + '.');
      await loadClipJobs();
      renderClips();
    } catch (err) { msg.textContent = err.message; $('#wf-go').disabled = false; }
  };
  dlg.showModal();
  f.wrong.focus();
}

// ---------- "Paste a link" helper ----------
// YouTube and TikTok don't let apps download videos, so for those (and for posts that aren't on
// a connected account) this shows the official way to get the file from each one.
function youtubeId(url) {
  const m = url.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/|studio\.youtube\.com\/video\/)([\w-]{11})/i);
  return m ? m[1] : null;
}

function linkSteps(raw) {
  const url = raw.trim();
  if (!url) return '';
  const last = '<li>Come back here, click <b>Choose a long video</b> above and pick the file you saved.</li>';
  const id = youtubeId(url);
  if (id) {
    return `<p>This is a YouTube video. If it's on <b>your</b> channel, YouTube lets you download it:</p>
      <ol><li><a class="btn primary" href="https://studio.youtube.com/video/${esc(id)}/edit" target="_blank" rel="noopener">Open this video in YouTube Studio</a>
        <br><small>Sign in with the account that owns the channel if it asks.</small></li>
      <li>At the top right, click <b>⋮</b> (three dots), then <b>Download</b>. The video saves to your Downloads folder.</li>
      ${last}</ol>
      <p class="muted small">If YouTube Studio says you don't have access, the video belongs to someone else. Ask them to send you the file and their OK to post clips from it.</p>`;
  }
  if (/youtube\.com|youtu\.be/i.test(url)) return '<p>That looks like a YouTube link, but not to a single video. Open the video itself and copy its link from the address bar or the Share button.</p>';
  if (/tiktok\.com/i.test(url)) {
    return `<p>This is a TikTok video. For your own videos:</p>
      <ol><li>In the TikTok app, open the video and tap <b>Share</b> (the arrow), then <b>Save video</b>. It goes to your phone's Photos.</li>
      <li>On your iPhone, open Viral Post, go to <b>Clips</b> and pick it from Photos. Or AirDrop it to your Mac.</li></ol>`;
  }
  if (/instagram\.com/i.test(url)) {
    return `<p>This is an Instagram video. The best copy is the original on your phone (Photos app). If you don't have it anymore:</p>
      <ol><li>In Instagram, go to your profile, tap <b>☰</b>, then <b>Your activity</b> → <b>Download your information</b>, and ask for your media.</li>
      <li>Instagram emails a link when the file is ready.</li>${last}</ol>`;
  }
  if (/^https?:\/\/([\w-]+\.)*(facebook\.com|fb\.watch)\//i.test(url)) {
    return `<p>This is a Facebook video. For videos you posted:</p>
      <ol><li><a class="btn primary" href="${esc(url)}" target="_blank" rel="noopener">Open it on Facebook</a></li>
      <li>Click <b>⋯</b> (three dots) on the post, then <b>Download video</b>.</li>${last}</ol>`;
  }
  return '<p>Use the original video file from your phone, camera or computer, then click <b>Choose a long video</b> above.</p>';
}
// "Get video": brings the video in through the official ways (see src/linkimport.js). If there
// is none for this link, the official steps to get the file are shown instead.
async function getLinkedVideo() {
  const input = $('#clip-link-input');
  const out = $('#clip-link-steps');
  const btn = $('#clip-link-go');
  const url = input.value.trim();
  if (!url) { out.innerHTML = '<p>Paste a link first.</p>'; return; }
  btn.disabled = true;
  out.innerHTML = '<p class="muted">Checking the link…</p>';
  try {
    const res = await fetch('/api/clips/link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, length: clipChoice.length, captions: clipChoice.captions, words: clipChoice.words, look: clipChoice.look, removeText: $('#clip-notext').checked, framing: clipForm.framing.value, shape: clipForm.shape.value, count: clipForm.count.value }),
    });
    if (res.status === 401) { location.href = '/login.html'; return; }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const steps = res.status === 422 && ['youtube', 'tiktok', 'instagram', 'facebook'].includes(data.platform) && !/connect your/i.test(data.error || '') ? linkSteps(url) : '';
      out.innerHTML = `<p class="why">${esc(data.error || `That didn't work (${res.status}).`)}</p>${steps}`;
      return;
    }
    input.value = '';
    out.innerHTML = `<p class="why">Got it! ${data.how === 'local' ? 'This video was posted by Viral Post, so the original file was already on your Mac.' : `Bringing it in from ${esc(data.from || 'your account')}.`} Your clips will show up below.</p>`;
    await loadClipJobs();
    renderClips();
  } catch {
    out.innerHTML = '<p class="why">Could not reach your Mac. Check the connection and try again.</p>';
  } finally { btn.disabled = false; }
}
$('#clip-link-go').onclick = getLinkedVideo;
$('#clip-link-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); getLinkedVideo(); } });
$('#clip-link-input').addEventListener('input', () => { $('#clip-link-steps').innerHTML = ''; });

// ---------- "Schedule all": every clip of a video, spread over the days you pick ----------
const fmtWhen = (iso) => new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const dayIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const PLAN_KEY = 'vc-plan';
const planPrefs = () => { try { return JSON.parse(localStorage.getItem(PLAN_KEY) || '{}'); } catch { return {}; } };

// Saturday of this weekend (today if it is already Saturday or Sunday).
function weekendStart(now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dow = d.getDay();
  if (dow !== 0 && dow !== 6) d.setDate(d.getDate() + (6 - dow));
  return d;
}

// The time for each clip: as even as possible across the days, and across the hours of each day.
// Best clips go first. Times already gone today are skipped.
function planTimes(n, firstDay, lastDay, from, to, now = new Date()) {
  const [fh, fm] = from.split(':').map(Number), [th, tm] = to.split(':').map(Number);
  const days = [];
  for (let d = new Date(firstDay + 'T00:00'); dayIso(d) <= lastDay && days.length < 60; d.setDate(d.getDate() + 1)) {
    let start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), fh, fm);
    const end = new Date(d.getFullYear(), d.getMonth(), d.getDate(), th, tm);
    const soon = new Date(Math.ceil((now.getTime() + 20 * 60e3) / (15 * 60e3)) * 15 * 60e3);
    if (start < soon) start = soon;
    if (end >= start) days.push([start, end]);
  }
  if (!days.length || !n) return [];
  const out = [];
  days.forEach(([start, end], i) => {
    const k = Math.floor(n / days.length) + (i < n % days.length ? 1 : 0);
    const gap = k > 1 ? (end - start) / (k - 1) : 0;
    for (let j = 0; j < k; j++) {
      const t = new Date(start.getTime() + Math.round((gap * j) / (5 * 60e3)) * 5 * 60e3);
      out.push(k === 1 ? new Date(start.getTime() + Math.round((end - start) / 2 / (5 * 60e3)) * 5 * 60e3) : t);
    }
  });
  return out;
}

function openSchedulePlanner(jobId) {
  const job = clipState.jobs.find((j) => j.id === jobId);
  if (!job) return;
  const ready = job.clips.filter((c) => c.status === 'ready' && c.url);
  const prefs = planPrefs();
  const sat = weekendStart();
  const lastDefault = new Date(sat); lastDefault.setDate(sat.getDate() + 6);
  const accts = (typeof accounts !== 'undefined' ? accounts : []);
  const dlg = $('#clip-dialog');
  dlg.className = 'clip-planner';
  dlg.onclick = null;
  dlg.innerHTML = `<form method="dialog" class="cp-form">
    <h2>Schedule clips</h2>
    <p class="muted small">Tick the clips you want to post. Each one gets its own time, best clips first.</p>
    <div class="field"><span>Post to</span>
      <div class="cp-accts">${accts.length ? accts.map((a) => `<label><input type="checkbox" name="acct" value="${a.id}" data-platform="${a.platform}"${!prefs.accts || prefs.accts.includes(a.id) ? ' checked' : ''}>${icon(a.platform)}${esc(a.username ? '@' + a.username : a.name)}</label>`).join('') : '<span class="muted">No accounts yet. Connect one in Viral Post first.</span>'}</div></div>
    <div class="field"><span>When</span>
      <div class="seg seg-sm" id="cp-quick"><button type="button" data-days="2">This weekend</button><button type="button" data-days="7" class="on">7 days</button><button type="button" data-days="14">14 days</button></div></div>
    <div class="cp-grid">
      <label class="field"><span>First day</span><input type="date" name="first" value="${dayIso(sat)}" required></label>
      <label class="field"><span>Last day</span><input type="date" name="last" value="${dayIso(lastDefault)}" required></label>
      <label class="field"><span>Earliest time</span><input type="time" name="from" value="${prefs.from || '09:00'}" required></label>
      <label class="field"><span>Latest time</span><input type="time" name="to" value="${prefs.to || '21:00'}" required></label>
    </div>
    <label class="field"><span>Add to every caption <small>(optional, like your website or hashtags)</small></span>
      <textarea name="extra" rows="2" placeholder="Example: Learn more at yourwebsite.com #shorts">${esc(prefs.extra || '')}</textarea></label>
    <p class="cp-pace" id="cp-pace" aria-live="polite"></p>
    <div class="cp-head"><b id="cp-count"></b><span class="cp-pick"><button type="button" class="btn ghost btn-sm" id="cp-all">Tick all</button><button type="button" class="btn ghost btn-sm" id="cp-none">Untick all</button></span><label class="cp-again"><input type="checkbox" id="cp-again"> Include clips already scheduled</label></div>
    <ol class="cp-list" id="cp-list"></ol>
    <div class="row"><button class="btn primary" value="go" id="cp-go">Schedule</button><button class="btn ghost" value="cancel" formnovalidate>Cancel</button><span class="muted" id="cp-msg"></span></div>
  </form>`;
  const f = dlg.querySelector('form');
  const captions = new Map(ready.map((c) => [c.id, c.caption ?? c.title ?? '']));
  // Clips ticked on their cards come in already picked; the rest start unticked.
  const preset = ready.filter((c) => clipState.picked.has(c.id));
  const skipped = new Set(preset.length ? ready.filter((c) => !clipState.picked.has(c.id)).map((c) => c.id) : []);
  if (preset.some((c) => c.scheduled_at)) $('#cp-again').checked = true;
  const chosen = () => ready.filter((c) => !skipped.has(c.id) && ($('#cp-again').checked || !c.scheduled_at));
  const draw = () => {
    const list = chosen();
    const times = planTimes(list.length, f.first.value, f.last.value, f.from.value, f.to.value);
    const nDays = new Set(times.map(dayIso)).size || 1;
    const perDay = Math.ceil(list.length / nDays);
    const yt = [...f.querySelectorAll('[name=acct]:checked')].some((x) => x.dataset.platform === 'youtube');
    const pace = $('#cp-pace');
    pace.className = 'cp-pace' + (perDay > 3 ? ' warn' : '');
    pace.textContent = !list.length ? '' : times.length < list.length ? 'Pick days and times that are still ahead.'
      : `About ${perDay} clip${perDay === 1 ? '' : 's'} a day on each account.` + (perDay > 3 ? ' That is a lot. Platforms like 1 to 3 posts a day, so more days is safer.' : ' A safe pace.')
        + (yt && perDay > 6 ? ' YouTube only takes about 6 uploads a day, so some YouTube posts would fail.' : '');
    $('#cp-count').textContent = `${list.length} clip${list.length === 1 ? '' : 's'} picked`;
    $('#cp-go').textContent = list.length ? `Schedule ${list.length} clip${list.length === 1 ? '' : 's'}` : 'Schedule';
    const at = new Map(list.map((c, i) => [c.id, times[i]]));
    $('#cp-list').innerHTML = ready.filter((c) => $('#cp-again').checked || !c.scheduled_at).map((c) => `<li class="${skipped.has(c.id) ? 'off' : ''}" data-id="${c.id}">
        <input type="checkbox" class="cp-tick" data-pick="${c.id}"${skipped.has(c.id) ? '' : ' checked'} aria-label="Post this clip">
        ${c.poster_url ? `<img src="${c.poster_url}" alt="" loading="lazy"${c.shape === 'wide' ? ' class="wide"' : ''}>` : '<span class="cp-noimg"></span>'}
        <div class="cp-item"><div class="cp-item-top"><b>${esc(c.title)}</b><span class="cp-when">${skipped.has(c.id) ? 'Not picked' : at.get(c.id) ? esc(fmtWhen(at.get(c.id))) : ''}</span></div>
          <textarea rows="2" data-cap="${c.id}" aria-label="Caption"${skipped.has(c.id) ? ' disabled' : ''}>${esc(captions.get(c.id))}</textarea></div>
      </li>`).join('') || '<li class="muted">All clips are already scheduled. Tick "Include clips already scheduled" to schedule them again.</li>';
    $('#cp-go').disabled = !list.length || times.length < list.length;
  };
  const setDays = (n) => {
    const first = new Date(f.first.value + 'T00:00');
    const last = new Date(first); last.setDate(first.getDate() + n - 1);
    f.last.value = dayIso(last);
    draw();
  };
  $('#cp-quick').onclick = (e) => {
    const b = e.target.closest('[data-days]'); if (!b) return;
    $('#cp-quick').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    if (b.dataset.days === '2') f.first.value = dayIso(weekendStart());
    setDays(Number(b.dataset.days));
  };
  f.addEventListener('input', (e) => {
    if (e.target.dataset.cap) { captions.set(Number(e.target.dataset.cap), e.target.value); return; }
    if (['first', 'last'].includes(e.target.name)) $('#cp-quick').querySelectorAll('button').forEach((x) => x.classList.remove('on'));
    if (e.target.name !== 'extra') draw();
  });
  // A tick on each clip: ticked clips are posted. Tapping the picture or title ticks it too.
  $('#cp-list').onclick = (e) => {
    if (e.target.closest('textarea')) return;
    const li = e.target.closest('li[data-id]'); if (!li) return;
    const id = Number(li.dataset.id);
    skipped.has(id) ? skipped.delete(id) : skipped.add(id);
    draw();
  };
  $('#cp-all').onclick = () => { skipped.clear(); draw(); };
  $('#cp-none').onclick = () => { ready.forEach((c) => skipped.add(c.id)); draw(); };
  f.onsubmit = async (e) => {
    if (e.submitter?.value !== 'go') return;
    e.preventDefault();
    const accountIds = [...f.querySelectorAll('[name=acct]:checked')].map((x) => Number(x.value));
    const msg = $('#cp-msg');
    if (!accountIds.length) { msg.textContent = 'Pick at least one account.'; return; }
    const list = chosen();
    const times = planTimes(list.length, f.first.value, f.last.value, f.from.value, f.to.value);
    const extra = f.extra.value.trim();
    try { localStorage.setItem(PLAN_KEY, JSON.stringify({ accts: accountIds, from: f.from.value, to: f.to.value, extra })); } catch { /* private mode */ }
    const posts = list.map((c, i) => ({ clipId: c.id, title: c.title, scheduledAt: times[i].toISOString(), caption: [captions.get(c.id).trim(), extra].filter(Boolean).join('\n\n') }));
    msg.textContent = 'Saving…';
    $('#cp-go').disabled = true;
    try {
      const r = await api('/posts/from-clips', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accountIds, posts }) });
      dlg.close();
      list.forEach((c) => clipState.picked.delete(c.id));
      banner(`Scheduled ${r.created} clip${r.created === 1 ? '' : 's'} on ${accountIds.length} account${accountIds.length === 1 ? '' : 's'}. First one goes out ${fmtWhen(r.first)}.${r.moved ? ` ${r.moved} moved a little so each account has an hour between posts.` : ''} See them in Viral Post's calendar.`);
      await loadClipJobs();
    } catch (err) { msg.textContent = err.message; $('#cp-go').disabled = false; }
  };
  draw();
  dlg.showModal();
}

// ---------- "Pick a part": scrub through the whole video and make a clip from any part ----------
// opts.done(start, end): used by the clip editor to set new times instead of making a new clip.
async function openPartPicker(jobId, opts = {}) {
  const job = clipState.jobs.find((j) => j.id === jobId);
  if (!job?.source_url) return;
  const dur = job.duration || 0;
  let dlg = $('#clip-picker');
  if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'clip-picker'; dlg.className = 'clip-picker'; document.body.append(dlg); }
  let start = opts.start ?? 0;
  let end = opts.end ?? Math.min(dur, 30);
  let segments = [];
  const ZOOM = 60; // the close-up bar shows 2 minutes: 1 minute each side
  dlg.innerHTML = `<form method="dialog" class="pk">
    <button type="button" class="iconbtn pk-close" data-close aria-label="Close">✕</button>
    <h2>${opts.done ? 'Pick start and end' : 'Make my own clip'}</h2>
    <p class="muted small">Drag the bars to find a moment. Tap Start here, then End here.${opts.done ? ' Then Use these times.' : ' Then Make this clip.'}</p>
    <div class="pk-video"><video src="${job.source_url}" playsinline preload="metadata"></video></div>
    <p class="pk-now"><b id="pk-now">0:00.0</b> <span class="muted">of ${esc(fmtLen(dur))}</span></p>
    <label class="pk-bar"><span>Whole video</span>
      <span class="pk-track"><i class="pk-sel"></i><input type="range" id="pk-all" min="0" max="${dur}" step="0.1" value="${start}" aria-label="Whole video"></span></label>
    <label class="pk-bar"><span>Close up <small class="muted">2 minutes around here, for exact cuts</small></span>
      <span class="pk-track"><i class="pk-sel"></i><input type="range" id="pk-zoom" step="0.05" aria-label="Close up"></span></label>
    <div class="pk-nudge">
      <button type="button" data-by="-5">−5s</button><button type="button" data-by="-1">−1s</button><button type="button" data-by="-0.1">−0.1</button>
      <button type="button" id="pk-play" class="pk-play" aria-label="Play or pause">${CI.play}</button>
      <button type="button" data-by="0.1">+0.1</button><button type="button" data-by="1">+1s</button><button type="button" data-by="5">+5s</button>
    </div>
    <div class="pk-set">
      <button type="button" class="btn ghost" id="pk-start">Start here</button><b id="pk-start-t"></b>
      <button type="button" class="btn ghost" id="pk-end">End here</button><b id="pk-end-t"></b>
    </div>
    <p class="muted small" id="pk-len"></p>
    <div class="pk-near"><span class="muted small">Sentences near here (tap to jump)</span><div id="pk-near"></div></div>
    <p class="pk-words" id="pk-words"></p>
    <div class="row pk-go"><button type="button" class="btn primary" id="pk-go">${opts.done ? 'Use these times' : `${CI.cut}Make this clip`}</button>
      <button type="button" class="btn ghost" id="pk-watch">${CI.play}Watch this part</button><span class="muted" id="pk-msg" aria-live="polite"></span></div>
  </form>`;
  const v = dlg.querySelector('video');
  const all = $('#pk-all'), zoom = $('#pk-zoom');
  let zFrom = 0, zTo = Math.min(dur, ZOOM * 2), stopAt = null;
  const now = () => (want != null ? want : v.currentTime || 0);
  const setZoom = (c) => {
    zFrom = Math.max(0, Math.min(c - ZOOM, dur - ZOOM * 2));
    zTo = Math.min(dur, zFrom + ZOOM * 2);
    zoom.min = zFrom; zoom.max = zTo;
  };
  const sel = (track, a, b) => {
    const i = track.querySelector('.pk-sel');
    const lo = Number(track.querySelector('input').min), hi = Number(track.querySelector('input').max) || 1;
    const l = Math.max(0, Math.min(1, (start - lo) / (hi - lo))), r = Math.max(0, Math.min(1, (end - lo) / (hi - lo)));
    i.style.left = `${l * 100}%`; i.style.width = `${Math.max(0, r - l) * 100}%`;
  };
  const say = (t) => { $('#pk-msg').textContent = t; };
  const draw = () => {
    const t = now();
    $('#pk-now').textContent = fmtSecTenth(t);
    if (document.activeElement !== all) all.value = t;
    if (t < zFrom || t > zTo) { setZoom(t); drawNear(); }
    if (document.activeElement !== zoom) zoom.value = t;
    dlg.querySelectorAll('.pk-track').forEach((tr) => sel(tr));
    $('#pk-start-t').textContent = fmtSecTenth(start);
    $('#pk-end-t').textContent = fmtSecTenth(end);
    const len = end - start;
    $('#pk-len').textContent = `Clip length: ${len.toFixed(1)} seconds${len < 3 ? ' (needs at least 3)' : len > 180 ? ' (3 minutes at most)' : len > 90 ? ' (over 90s: fine for YouTube Shorts and TikTok, too long for a Facebook Reel)' : ''}`;
    $('#pk-go').disabled = len < 3 || len > 180;
    const said = segments.filter((s) => s.end > start + 0.2 && s.start < end - 0.2).map((s) => s.text).join(' ');
    $('#pk-words').textContent = said ? `What's said: ${said}` : (segments.length ? 'No words heard in this part.' : '');
  };
  const drawNear = () => {
    const near = segments.filter((s) => s.end > zFrom && s.start < zTo).slice(0, 30);
    $('#pk-near').innerHTML = near.length ? near.map((s) => `<button type="button" data-at="${s.start}"><b>${fmtSec(s.start)}</b> ${esc(s.text.length > 70 ? `${s.text.slice(0, 68)}…` : s.text)}</button>`).join('') : '<span class="muted small">No talking here.</span>';
  };
  // The video's own clock catches up a moment after a jump, so the bars follow the wanted time.
  let want = null;
  const seek = (t) => { want = Math.max(0, Math.min(dur, t)); v.currentTime = want; draw(); };
  v.addEventListener('seeked', () => { want = null; });
  setZoom(start);
  seek(start);
  drawNear();
  api(`/clips/${jobId}`).then((j) => { segments = (j.transcript || []).map((s) => ({ start: s.start, end: s.end, text: s.text })); drawNear(); draw(); }).catch(() => {});
  all.addEventListener('input', () => { seek(Number(all.value)); });
  all.addEventListener('change', () => { setZoom(Number(all.value)); drawNear(); draw(); });
  zoom.addEventListener('input', () => seek(Number(zoom.value)));
  v.addEventListener('timeupdate', () => {
    if (stopAt != null && now() >= stopAt) { v.pause(); stopAt = null; }
    draw();
  });
  v.addEventListener('seeked', draw);
  v.addEventListener('play', () => { $('#pk-play').innerHTML = '❚❚'; });
  v.addEventListener('pause', () => { $('#pk-play').innerHTML = CI.play; });
  v.addEventListener('error', () => say("This video can't play in this browser. Try Safari, or set the times by typing them in Edit."));
  dlg.querySelectorAll('[data-by]').forEach((b) => (b.onclick = () => seek(now() + Number(b.dataset.by))));
  $('#pk-play').onclick = () => { stopAt = null; v.paused ? v.play().catch(() => {}) : v.pause(); };
  $('#pk-near').addEventListener('click', (e) => { const b = e.target.closest('[data-at]'); if (b) seek(Number(b.dataset.at)); });
  $('#pk-start').onclick = () => { start = +now().toFixed(2); if (end < start + 3) end = Math.min(dur, start + 30); draw(); };
  $('#pk-end').onclick = () => { end = +now().toFixed(2); if (end < start + 3) start = Math.max(0, end - 30); draw(); };
  $('#pk-watch').onclick = () => { v.currentTime = start; stopAt = end; v.play().catch(() => {}); };
  $('#pk-go').onclick = async () => {
    if (opts.done) { opts.done(start, end); dlg.close(); return; }
    $('#pk-go').disabled = true;
    say('Making your clip…');
    try {
      await api(`/clips/${jobId}/clip`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ start, end }) });
      dlg.close();
      banner('Making your clip now. It shows first in this video\'s clips, with "Yours" on it.');
      await loadClipJobs();
      renderClips();
    } catch (err) { say(err.message); $('#pk-go').disabled = false; }
  };
  dlg.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => dlg.close()));
  dlg.onclose = () => { v.pause(); v.removeAttribute('src'); v.load(); };
  dlg.showModal();
}

// ---------- Branding of one video: logo, business name, location and phone on its clips ----------
const BRAND_CORNERS = { 'top-left': 'Top left', 'top-right': 'Top right', 'bottom-left': 'Bottom left', 'bottom-right': 'Bottom right' };
const BRAND_SIZES = { small: 'Small', medium: 'Medium', large: 'Big' };
async function openBranding(jobId) {
  const job = clipState.jobs.find((j) => j.id === jobId);
  if (!job) return;
  const [b, kits] = await Promise.all([api(`/clips/${jobId}/branding`), api('/clips/brands').catch(() => [])]);
  const others = clipState.jobs.filter((j) => j.id !== jobId && j.brand?.set);
  const dlg = $('#clip-dialog');
  if (!dlg.open) dlg.showModal();
  dlg.className = 'clip-wordfix clip-brand-dlg';
  dlg.onclick = null;
  dlg.innerHTML = '<div id="clip-brand-body"></div>';
  const box = $('#clip-brand-body');
  const seg = (name, opts, on) => `<div class="seg" data-seg="${name}">${Object.entries(opts).map(([k, v]) => `<button type="button" data-v="${k}"${k === on ? ' class="on"' : ''}>${v}</button>`).join('')}</div>`;
  box.innerHTML = `<form class="brand-form" id="brand-form">
    <div class="brand-title"><h2>Branding for this video</h2><button type="button" class="btn ghost brand-howto" id="brand-howto">Show me how</button></div>
    <p class="muted small">Type the business for <b>${esc(job.name)}</b>. It goes on this video's clips. Each video can have its own.</p>
    ${kits.length ? `<div class="field brand-copy"><span>Pick a saved business</span><div class="row"><select id="brand-kit">${'<option value="">Pick a business…</option>'}${kits.map((k) => `<option value="${k.id}">${esc(k.name)}</option>`).join('')}</select><button type="button" class="btn ghost" id="brand-kit-go">Use it</button><button type="button" class="linkish" id="brand-kit-del">Forget it</button></div></div>` : ''}
    ${others.length ? `<div class="field brand-copy"><span>Same as another video?</span><div class="row"><select id="brand-copy-from"><option value="">Pick a video…</option>${others.map((j) => `<option value="${j.id}">${esc(j.name)}${j.brand.name ? ` (${esc(j.brand.name)})` : ''}</option>`).join('')}</select><button type="button" class="btn ghost" id="brand-copy-go">Copy</button></div></div>` : ''}
    <div class="brand-grid">
      <div class="brand-fields">
        <div class="field"><span>Your logo</span>
          <div class="brand-logo-row">
            ${b.logo_url ? `<img class="brand-logo" src="${b.logo_url}" alt="Your logo">` : '<div class="brand-logo empty">No logo</div>'}
            <label class="btn ghost">${b.hasLogo ? 'Change logo' : 'Pick your logo'}<input type="file" name="logo" accept="image/*" hidden></label>
            ${b.hasLogo ? '<button type="button" class="linkish" id="brand-logo-del">Remove logo</button>' : ''}
          </div>
          <small class="muted">A PNG with a see-through background looks best.</small>
        </div>
        <div class="field"><span>Where the logo goes</span>${seg('corner', BRAND_CORNERS, b.corner)}</div>
        <div class="field"><span>Logo size</span>${seg('size', BRAND_SIZES, b.size)}</div>
        <label class="field"><span>Business name</span><input name="name" maxlength="60" value="${esc(b.name)}" placeholder="Example: Viral Attraction"></label>
        <label class="field"><span>Location</span><input name="location" maxlength="80" value="${esc(b.location)}" placeholder="Example: Fuquay-Varina, NC"></label>
        <label class="field"><span>Phone number</span><input name="phone" maxlength="30" value="${esc(b.phone)}" placeholder="Example: 919-555-0100" inputmode="tel"></label>
        <div class="field"><span>Where the name and phone go</span>${seg('textPlace', { top: 'Top', bottom: 'Bottom' }, b.textPlace)}</div>
        <label class="field"><span>Website</span><input name="website" maxlength="120" value="${esc(b.website)}" placeholder="Example: fuquayvarinachristmasparade.org" inputmode="url" autocapitalize="off"></label>
        <div class="field"><span>Brand color</span>
          <div class="brand-color-row"><input type="color" name="color" value="${esc(b.color || '#ffe600')}" aria-label="Brand color">
          <label class="check"><input type="checkbox" name="capColor"${b.capColor ? ' checked' : ''}> <span>Captions in this color</span></label></div>
        </div>
        <h3 class="brand-sub">Ending card <small class="muted">(the last 3 seconds)</small></h3>
        <label class="check"><input type="checkbox" name="endCard"${b.endCard ? ' checked' : ''}> <span>Show an ending card with the logo big, your words and phone</span></label>
        <label class="field"><span>Words on the ending card</span><input name="cta" maxlength="40" value="${esc(b.cta)}" list="brand-cta-list" placeholder="Example: Call now">
          <datalist id="brand-cta-list">${['Call now', 'Visit our website', 'Book today', 'Shop now', 'Donate today', 'Register now', 'Become a sponsor'].map((x) => `<option value="${x}">`).join('')}</datalist></label>
        <label class="check"><input type="checkbox" name="qr"${b.qr ? ' checked' : ''}> <span>QR code on the ending card <small class="muted">(people scan it with their phone camera to open your website)</small></span></label>
        <h3 class="brand-sub">Post text</h3>
        <label class="check"><input type="checkbox" name="addToPost"${b.addToPost ? ' checked' : ''}> <span>Add the phone and website at the end of the post text <small class="muted">(people can tap them there)</small></span></label>
        <label class="check"><input type="checkbox" name="onNew"${b.onNew ? ' checked' : ''}> <span>Put it on new clips of this video by itself <small class="muted">(like Make my own clip)</small></span></label>
      </div>
      <div class="brand-preview-wrap">
        <div class="seg brand-view" id="brand-view"><button type="button" data-view="clip" class="on">Clip</button><button type="button" data-view="end">Ending card</button></div>
        <div class="brand-preview" id="brand-preview" aria-hidden="true"><div class="bp-logo"></div><div class="bp-text"></div>
          <div class="bp-end" hidden><img class="bp-end-logo" alt=""><b class="bp-cta"></b><span class="bp-phone"></span><span class="bp-site"></span><div class="bp-qr"></div></div>
          <small>Preview</small></div>
      </div>
    </div>
    <div class="row brand-actions">
      <button class="btn primary" value="all">Put it on all ${job.clips.length} clips</button>
      <button class="btn ghost" value="save">Save only</button>
      <button class="btn ghost" value="kit" title="Keep this business to pick it for other videos">Save as a business</button>
      <button class="btn ghost" type="button" id="brand-close">Close</button>
      <span class="muted" id="brand-msg" aria-live="polite"></span>
    </div>
  </form>`;
  const f = $('#brand-form');
  const val = { corner: b.corner, size: b.size, textPlace: b.textPlace };
  let pickedLogo = b.logo_url;
  let view = 'clip';
  const siteText = (w) => w.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');
  const preview = () => {
    const p = $('#brand-preview');
    // The ending card
    const end = p.querySelector('.bp-end');
    const showEnd = view === 'end' && f.endCard.checked;
    end.hidden = !showEnd;
    p.classList.toggle('on-end', showEnd);
    const el = end.querySelector('.bp-end-logo');
    el.hidden = !pickedLogo; if (pickedLogo) el.src = pickedLogo;
    end.querySelector('.bp-cta').textContent = f.cta.value.trim();
    end.querySelector('.bp-cta').style.color = f.color.value;
    end.querySelector('.bp-phone').textContent = f.phone.value.trim();
    end.querySelector('.bp-site').textContent = siteText(f.website.value.trim());
    const qr = end.querySelector('.bp-qr');
    qr.hidden = !(f.qr.checked && f.website.value.trim());
    qr.innerHTML = b.qr_url && f.website.value.trim() === b.website ? `<img src="${b.qr_url}" alt="">` : '<span>QR code</span>';
    $('#brand-view').hidden = !f.endCard.checked;
    if (!f.endCard.checked) view = 'clip';
    const lg = p.querySelector('.bp-logo');
    lg.style.backgroundImage = pickedLogo ? `url("${pickedLogo}")` : '';
    lg.hidden = !pickedLogo;
    lg.dataset.corner = val.corner;
    lg.style.width = { small: '14%', medium: '20%', large: '28%' }[val.size];
    const lines = [f.name.value.trim(), [f.location.value.trim(), f.phone.value.trim()].filter(Boolean).join('  ·  ')].filter(Boolean);
    const t = p.querySelector('.bp-text');
    t.innerHTML = lines.map((l, i) => `<span class="${i === 0 && f.name.value.trim() ? 'big' : ''}">${esc(l)}</span>`).join('');
    t.hidden = !lines.length;
    t.dataset.place = val.textPlace;
    t.classList.toggle('below-logo', Boolean(pickedLogo) && val.corner.startsWith(val.textPlace === 'top' ? 'top' : 'bottom'));
  };
  $('#brand-view').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-view]');
    if (!btn) return;
    view = btn.dataset.view;
    $('#brand-view').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === btn));
    preview();
  });
  // Typing in the ending card boxes shows the ending card.
  f.addEventListener('focusin', (e) => {
    const name = e.target.name;
    const next = ['cta', 'qr', 'endCard', 'website'].includes(name) ? 'end' : ['corner', 'size', 'name', 'location', 'textPlace'].includes(name) ? 'clip' : null;
    if (next && next !== view && f.endCard.checked) $(`#brand-view [data-view="${next}"]`).click();
  });
  f.addEventListener('change', preview);
  f.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-seg] [data-v]');
    if (!btn) return;
    const segEl = btn.closest('[data-seg]');
    segEl.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === btn));
    val[segEl.dataset.seg] = btn.dataset.v;
    preview();
  });
  f.addEventListener('input', preview);
  f.logo.addEventListener('change', () => {
    if (!f.logo.files[0]) return;
    pickedLogo = URL.createObjectURL(f.logo.files[0]);
    // Show the picked logo right away in the little box too.
    f.querySelector('.brand-logo').outerHTML = `<img class="brand-logo" src="${pickedLogo}" alt="Your logo">`;
    preview();
  });
  $('#brand-close').onclick = () => dlg.close();
  $('#brand-logo-del')?.addEventListener('click', async () => {
    if (!confirm('Remove the logo from this video\'s branding?')) return;
    await api(`/clips/${jobId}/branding/logo`, { method: 'DELETE' });
    openBranding(jobId);
  });
  $('#brand-kit-go')?.addEventListener('click', async () => {
    const kit = Number($('#brand-kit').value);
    if (!kit) return;
    try { await api(`/clips/${jobId}/branding/use-business`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kit }) }); openBranding(jobId); } catch (err) { $('#brand-msg').textContent = err.message; }
  });
  $('#brand-kit-del')?.addEventListener('click', async () => {
    const kit = Number($('#brand-kit').value);
    if (!kit) { $('#brand-msg').textContent = 'Pick the business to forget first.'; return; }
    if (!confirm('Forget this saved business? Videos that already use it keep their branding.')) return;
    await api(`/clips/brands/${kit}`, { method: 'DELETE' });
    openBranding(jobId);
  });
  $('#brand-copy-go')?.addEventListener('click', async () => {
    const from = Number($('#brand-copy-from').value);
    if (!from) return;
    try { await api(`/clips/${jobId}/branding/copy`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from }) }); openBranding(jobId); } catch (err) { $('#brand-msg').textContent = err.message; }
  });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const all = e.submitter?.value === 'all';
    const kit = e.submitter?.value === 'kit';
    const data = new FormData();
    if (f.logo.files[0]) data.append('logo', f.logo.files[0]);
    for (const k of ['name', 'location', 'phone', 'website', 'cta', 'color']) data.append(k, f[k].value);
    for (const [k, v] of Object.entries(val)) data.append(k, v);
    for (const k of ['onNew', 'endCard', 'qr', 'addToPost', 'capColor']) data.append(k, f[k].checked ? 'true' : 'false');
    if (kit) {
      $('#brand-msg').textContent = 'Saving the business…';
      try {
        await api(`/clips/${jobId}/branding`, { method: 'POST', body: data });
        const r = await api(`/clips/${jobId}/branding/save-business`, { method: 'POST' });
        await openBranding(jobId);
        $('#brand-msg').textContent = `Saved "${r.kit.name}". Pick it on any video under "Pick a saved business".`;
      } catch (err) { $('#brand-msg').textContent = err.message; }
      return;
    }
    if (all) data.append('applyAll', 'true');
    $('#brand-msg').textContent = all ? 'Saving, then making your clips again…' : 'Saving…';
    try {
      const r = await api(`/clips/${jobId}/branding`, { method: 'POST', body: data });
      dlg.close();
      banner(all ? `Saved. ${r.remade} clip${r.remade === 1 ? ' is' : 's are'} being made again with the branding. It takes a few minutes.` : 'Branding saved. Tick "Show my branding" in Edit on any clip to put it on.');
      await loadClipJobs();
    } catch (err) { $('#brand-msg').textContent = err.message; }
  });
  preview();
  $('#brand-howto').onclick = () => brandTutorial(f, (v) => { if (f.endCard.checked && v !== view) $(`#brand-view [data-view="${v}"]`).click(); });
  // The first time, the tutorial starts by itself.
  if (!localStorage.getItem('vp-brand-tutorial')) { localStorage.setItem('vp-brand-tutorial', '1'); brandTutorial(f, (v) => { if (f.endCard.checked && v !== view) $(`#brand-view [data-view="${v}"]`).click(); }); }
}

// Step by step help inside the branding window. Each step lights up the box it is about.
const BRAND_STEPS = [
  { at: '.brand-preview-wrap', title: 'Your branding, step by step', text: 'This window puts a business on the clips of this video. The picture on the side shows how it will look. Tap <b>Next</b> to see each part.' },
  { at: '#brand-kit', title: 'Saved businesses', text: 'Already saved this business before? Pick it here and tap <b>Use it</b>. Everything fills in by itself.', skipIfMissing: true },
  { at: '.brand-logo-row', view: 'clip', title: 'Your logo', text: 'Tap <b>Pick your logo</b> and choose the picture. A PNG with a see-through background looks best.' },
  { at: '[data-seg="corner"]', view: 'clip', title: 'Where the logo goes', text: 'Tap a corner. Then pick the logo size: Small, Medium or Big.' },
  { at: 'input[name="name"]', view: 'clip', title: 'Name, place and phone', text: 'Type the business name, the town and the phone number. They show in a small band on the clip.' },
  { at: 'input[name="website"]', view: 'end', title: 'Website', text: 'Type the website, like <b>fuquayvarinachristmasparade.org</b>. It shows on the ending card and makes the QR code.' },
  { at: '.brand-color-row', title: 'Brand color', text: 'Tap the color box and pick the business color. Leave <b>Captions in this color</b> ticked to use it for the captions too.' },
  { at: 'input[name="endCard"]', view: 'end', title: 'Ending card', text: 'The last 3 seconds of each clip show the logo big, your words, the phone and the website. Tap <b>Ending card</b> above the picture to see it.' },
  { at: 'input[name="cta"]', view: 'end', title: 'Words on the ending card', text: 'Type what people should do, or pick one from the list, like <b>Call now</b> or <b>Visit our website</b>.' },
  { at: 'input[name="qr"]', view: 'end', title: 'QR code', text: 'People point their phone camera at it and your website opens.' },
  { at: 'input[name="addToPost"]', title: 'Post text', text: 'The phone and website are added at the end of the words of each post, where people can tap them.' },
  { at: '.brand-actions', title: 'Save it', text: 'Tap <b>Put it on all clips</b>. Your clips are made again with the branding. It takes a few minutes. Tap <b>Save as a business</b> to use it again on other videos.' },
];
function brandTutorial(form, setView) {
  const dlg = $('#clip-dialog');
  const steps = BRAND_STEPS.filter((st) => !st.skipIfMissing || form.querySelector(st.at));
  let i = 0;
  let box = dlg.querySelector('.brand-coach');
  if (!box) { box = document.createElement('div'); box.className = 'brand-coach'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Branding tutorial'); dlg.append(box); }
  const clear = () => dlg.querySelectorAll('.tour-glow').forEach((el) => el.classList.remove('tour-glow'));
  const close = () => { clear(); box.remove(); };
  const show = () => {
    clear();
    const st = steps[i];
    if (st.view) setView(st.view);
    let el = form.querySelector(st.at);
    if (el && el.type === 'checkbox') el = el.closest('label');
    if (el) { el.classList.add('tour-glow'); el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    const last = i === steps.length - 1;
    box.innerHTML = `<div class="bc-step">${i + 1} of ${steps.length}</div><h3>${st.title}</h3><p>${st.text}</p>
      <div class="bc-nav"><button type="button" class="btn ghost" data-bc="stop">${last ? 'Close' : 'Stop'}</button><span class="grow"></span>
      ${i > 0 ? '<button type="button" class="btn ghost" data-bc="back">Back</button>' : ''}<button type="button" class="btn primary" data-bc="next">${last ? 'Done' : 'Next'}</button></div>`;
    box.querySelector('[data-bc="next"]').focus({ preventScroll: true });
  };
  box.onclick = (e) => {
    const b = e.target.closest('[data-bc]');
    if (!b) return;
    if (b.dataset.bc === 'stop' || (b.dataset.bc === 'next' && i === steps.length - 1)) return close();
    i += b.dataset.bc === 'next' ? 1 : -1;
    show();
  };
  dlg.addEventListener('close', close, { once: true });
  show();
}
