// Bulk import from the Trinity folder, missed posts, account lights and the Results page.
// Uses the helpers from app.js ($, esc, api, icon, NAMES, banner, ...).
(() => {
  if (typeof THIS_APP === 'undefined' || THIS_APP.key !== 'scheduler') return;
  const post = (path, body) => api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const size = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);
  const NY = { timeZone: 'America/New_York' };
  const nyTime = (iso) => new Date(iso).toLocaleString('en-US', { ...NY, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  // ---------- 1 and 2. Bulk import from the folder (only on the Mac itself) ----------
  api('/folder-import/status').then((s) => {
    if (!s.available) return;
    const pop = $('#cal-more .more-pop');
    if (!pop || $('#folder-import')) return;
    pop.insertAdjacentHTML('afterbegin', `<button type="button" class="more-item" id="folder-import" title="Reads ${esc(s.csv)} in ${esc(s.folder)}">Add posts from my Trinity folder</button>`);
    $('#folder-import').onclick = () => openFolderImport(s);
  }).catch(() => {});

  async function openFolderImport(s) {
    const dlg = $('#post-dialog');
    dlg.innerHTML = `<div class="fi-dlg"><h2 style="margin-top:0">Add posts from your folder</h2>
      <p class="muted">Reads <b>${esc(s.csv)}</b> in <b>${esc(s.folder)}</b>. The videos are read straight from that folder. Nothing is scheduled until you press Approve all.</p>
      <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn" id="fi-read">Read ${esc(s.csv)} again</button><button class="btn ghost" id="fi-close">Close</button></div>
      <div id="fi-body"><p class="muted">Reading…</p></div></div>`;
    if (!dlg.open) dlg.showModal();
    $('#fi-close').onclick = () => dlg.close();
    $('#fi-read').onclick = () => load();
    load();

    async function load() {
      const body = $('#fi-body');
      body.innerHTML = '<p class="muted">Reading the file and checking each video…</p>';
      let p;
      try { p = await post('/folder-import/preview'); } catch (e) { body.innerHTML = `<p class="fi-bad">${esc(e.message)}</p>`; return; }
      if (p.error) { body.innerHTML = `<p class="fi-bad">${esc(p.error)}</p>`; return; }
      const c = p.counts;
      const ready = c.rows - c.problems - c.already;
      body.innerHTML = `
        <div class="fi-sum">
          <span><b>${plural(c.rows, 'row')}</b></span>
          <span class="fi-ok-t">${ready} ready (${plural(c.posts, 'post')})</span>
          ${c.problems ? `<span class="fi-bad-t">${c.problems} with a problem</span>` : ''}
          ${c.repeats ? `<span class="fi-warn-t">${c.repeats} repeat a video</span>` : ''}
          ${c.already ? `<span class="muted">${c.already} already on the calendar</span>` : ''}
        </div>
        ${c.problems ? '<p class="fi-bad">Fix the rows marked in red in posts.csv, save it, then press Read posts.csv again. Approve all works once every row is OK.</p>' : ''}
        ${c.repeats ? `<p class="fi-warn">Heads up: ${plural(c.repeats, 'row')} ${c.repeats === 1 ? 'uses' : 'use'} a video that is already scheduled or posted on the same account within 21 days.</p>` : ''}
        <ol class="fi-list">${p.rows.map(rowHtml).join('')}</ol>
        <div class="row fi-actions" style="gap:8px;flex-wrap:wrap">
          <button class="btn primary" id="fi-approve" ${c.problems || !ready ? 'disabled' : ''}>Approve all (${plural(c.posts, 'post')})</button>
          ${c.repeats && !c.problems ? `<button class="btn" id="fi-approve-norep">Approve all except the ${plural(c.repeats, 'repeat')}</button>` : ''}
          <span class="muted" id="fi-msg" aria-live="polite"></span></div>`;
      const go = async (skipRepeats) => {
        if (!skipRepeats && c.repeats && !confirm(`${plural(c.repeats, 'row')} repeat a video on the same account within 21 days. Schedule them anyway?`)) return;
        $('#fi-msg').textContent = 'Scheduling…';
        body.querySelectorAll('button').forEach((b) => (b.disabled = true));
        try {
          const r = await post('/folder-import/approve', { token: p.token, skipRepeats });
          dlg.close();
          banner(r.created ? `Scheduled ${plural(r.created, 'post')} from ${plural(r.rows, 'row')}. The first one goes ${r.firstText} New York time.${r.skipped ? ` ${r.skipped} skipped.` : ''}` : 'Nothing new to schedule.');
          if (r.first) { calMonth = startOfMonth(new Date(r.first)); goToDate?.(new Date(r.first)); }
          renderCalendar();
        } catch (e) {
          $('#fi-msg').textContent = e.message;
          body.querySelectorAll('button').forEach((b) => (b.disabled = false));
          if (e.status === 409) load();
        }
      };
      $('#fi-approve')?.addEventListener('click', () => go(false));
      $('#fi-approve-norep')?.addEventListener('click', () => go(true));
    }
  }
  const goToDate = (d) => { try { calWeek = startOfWeek(d); calDay = startOfDay(d); calYear = d.getFullYear(); jumpToToday = false; } catch { /* older page */ } };

  function rowHtml(r) {
    const cls = r.problems.length ? 'bad' : r.repeats.length ? 'warn' : r.already ? 'done' : 'ok';
    const light = { bad: '🔴', warn: '🟡', done: '⚪', ok: '🟢' }[cls];
    const pls = new Set(r.accounts.map((a) => a.platform));
    return `<li class="fi-row ${cls}">
      <div class="fi-top"><span aria-hidden="true">${light}</span><b>Row ${r.row}</b>
        <span class="fi-file">${esc(r.fileName || '(no file)')}${r.file ? ` <small>${r.file.type === 'video' ? 'video' : 'photo'}, ${size(r.file.size)}</small>` : ''}</span>
        ${r.ai ? '<span class="fi-ai" title="Gets the AI label on each app">AI label</span>' : ''}</div>
      <div class="fi-when">${r.whenText ? `${esc(r.whenText)} <small>New York</small>` : ''}</div>
      <div class="fi-accts">${r.accounts.map((a) => `<span class="fi-acct">${icon(a.platform)} ${esc(a.name)}</span>`).join('')}</div>
      ${pls.has('facebook') || !pls.size ? `<div class="fi-cap"><small>Facebook caption</small> ${esc((r.fbCaption || r.igCaption || '').slice(0, 220)) || '<i class="muted">none</i>'}</div>` : ''}
      ${pls.has('instagram') || pls.has('tiktok') || pls.has('youtube') ? `<div class="fi-cap"><small>${['instagram', 'tiktok', 'youtube'].filter((x) => pls.has(x)).map((x) => NAMES[x]).join(' and ')} caption</small> ${esc((r.igCaption || r.fbCaption || '').slice(0, 220)) || '<i class="muted">none</i>'}</div>` : ''}
      ${r.problems.map((x) => `<div class="fi-bad">✗ ${esc(x)}</div>`).join('')}
      ${r.repeats.map((x) => `<div class="fi-warn">⚠ Same video on ${esc(NAMES[x.platform] || x.platform)} ${esc(x.account)}: ${x.status === 'in this file' ? `row ${x.row} of this file` : x.status === 'published' ? 'posted' : 'scheduled'} ${esc(x.whenText)}${x.permalink ? ` · <a href="${esc(x.permalink)}" target="_blank" rel="noopener">open</a>` : ''}</div>`).join('')}
      ${r.notes.map((x) => `<div class="muted small">${esc(x)}</div>`).join('')}
    </li>`;
  }

  // ---------- 3. Missed posts: ask before sending late ----------
  let missedShown = '';
  async function checkMissed(force = false) {
    let r;
    try { r = await api('/missed'); } catch { return; }
    const items = r.items || [];
    drawMissedCard(items);
    const sig = items.map((i) => i.target_id).join(',');
    if (!items.length || (!force && sig === missedShown)) return;
    const dlg = $('#post-dialog');
    if (dlg.open && !force) return; // don't jump over something you're doing; the card stays
    missedShown = sig;
    openMissed(items);
  }
  function drawMissedCard(items) {
    const ov = $('#cal-overview');
    if (!ov) return;
    $('#ov-missed')?.remove();
    if (!items.length) return;
    ov.insertAdjacentHTML('afterbegin', `<button class="ov-card bad" id="ov-missed"><span class="ov-label">Missed posts</span><b class="ov-num bad">${items.length}</b><span class="muted small">Not sent late. Tap to send or skip.</span></button>`);
    $('#ov-missed').onclick = (e) => { e.stopPropagation(); checkMissed(true); };
  }
  function openMissed(items) {
    const dlg = $('#post-dialog');
    dlg.innerHTML = `<div class="fi-dlg"><h2 style="margin-top:0">${plural(items.length, 'post')} missed</h2>
      <p>The iMac was asleep or Viral Post was closed when ${items.length === 1 ? 'this was' : 'these were'} due. Nothing was sent late. Do you want to send ${items.length === 1 ? 'it' : 'them'} now?</p>
      <ul class="fi-list mi-list">${items.map((it) => `<li class="fi-row"><label class="mi-item"><input type="checkbox" data-mi="${it.target_id}" checked>
        ${it.thumb_url ? `<img class="nf-thumb" src="${it.thumb_url}" alt="" loading="lazy">` : '<span class="nf-thumb"></span>'}
        <span><span>${icon(it.platform)} <b>${esc(it.account_name)}</b></span><br><span class="muted small">Was due ${esc(nyTime(it.due_at))} New York time</span><br>
        <span class="small">${esc((it.title || it.caption || '').slice(0, 100))}</span></span></label></li>`).join('')}</ul>
      <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:12px">
        <button class="btn primary" id="mi-send">Send now</button>
        <button class="btn" id="mi-skip">Don't send</button>
        <button class="btn ghost" id="mi-later">Later</button>
        <span class="muted" id="mi-msg" aria-live="polite"></span></div>
      <p class="muted small">Sent ones go one minute apart. Skipped ones stay on the calendar as not sent. You can also drag a post to a new time instead.</p></div>`;
    if (!dlg.open) dlg.showModal();
    const picked = () => [...dlg.querySelectorAll('[data-mi]:checked')].map((b) => Number(b.dataset.mi));
    $('#mi-later').onclick = () => dlg.close();
    $('#mi-send').onclick = async () => {
      const ids = picked();
      if (!ids.length) { $('#mi-msg').textContent = 'Tick at least one.'; return; }
      const r = await post('/missed/send', { targetIds: ids });
      dlg.close(); banner(`${plural(r.sent, 'post')} will go out now, one minute apart.`); renderCalendar();
    };
    $('#mi-skip').onclick = async () => {
      const ids = picked();
      if (!ids.length) { $('#mi-msg').textContent = 'Tick at least one.'; return; }
      if (!confirm(`Don't send ${plural(ids.length, 'post')}? ${ids.length === 1 ? 'It stays' : 'They stay'} on the calendar as not sent.`)) return;
      const r = await post('/missed/skip', { targetIds: ids });
      dlg.close(); banner(`${plural(r.skipped, 'post')} will not be sent.`); renderCalendar();
    };
  }
  // When the app opens, when the Mac wakes up (the page shows again), and every 2 minutes.
  setTimeout(() => checkMissed(), 1500);
  setInterval(() => checkMissed(), 120e3);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(() => checkMissed(), 1000); });
  // The Calendar redraws its cards; put the Missed card back after each redraw.
  const ov = $('#cal-overview');
  if (ov) new MutationObserver(() => { if (!$('#ov-missed')) api('/missed').then((r) => drawMissedCard(r.items || [])).catch(() => {}); }).observe(ov, { childList: true });

  // ---------- 5. Account check: a light for each account ----------
  const LIGHT = { ok: ['🟢', 'Works'], soon: ['🟡', 'Reconnect soon'], bad: ['🔴', 'Signed out'], unknown: ['⚪', 'Not checked'] };
  window.drawAccountHealth = async (fresh = false) => {
    const list = $('#account-list');
    if (!list) return;
    let r;
    try { r = fresh ? await post('/accounts/health/check') : await api('/accounts/health'); } catch { return; }
    const stale = r.accounts.some((a) => !a.checked_at || Date.now() - Date.parse(a.checked_at) > 6 * 3600e3);
    for (const h of r.accounts) {
      const row = list.querySelector(`[data-remove="${h.account_id}"]`)?.closest('.account');
      if (!row) continue;
      row.querySelector('.acct-light')?.remove();
      const [dot, word] = LIGHT[h.state] || LIGHT.unknown;
      const reconnect = h.state === 'bad' || h.state === 'soon'
        ? ` <a class="btn small-btn" href="/auth/${h.platform === 'instagram' ? 'facebook' : h.platform}">Reconnect</a>` : '';
      row.querySelector('.grow').insertAdjacentHTML('beforeend', `<div class="acct-light ${h.state}"><span aria-hidden="true">${dot}</span> ${h.message.startsWith(word) ? '' : `<b>${word}.</b> `}<span>${esc(h.message)}</span>${reconnect}${h.checked_at ? ` <small class="muted">Checked ${esc(new Date(h.checked_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}</small>` : ''}</div>`);
    }
    const head = $('#view-accounts .view-head .row');
    if (head && !$('#acct-check')) {
      head.insertAdjacentHTML('beforeend', '<button type="button" class="btn" id="acct-check">Check all accounts now</button>');
      $('#acct-check').onclick = async (e) => { e.target.disabled = true; e.target.textContent = 'Checking…'; await window.drawAccountHealth(true); e.target.disabled = false; e.target.textContent = 'Check all accounts now'; };
    }
    if (stale && !fresh) window.drawAccountHealth(true);
  };

  // ---------- 6. Results: every post with status, live link, error and numbers ----------
  const RS = { days: 30, status: '', platform: '' };
  const WORD = { published: 'Posted', scheduled: 'Scheduled', publishing: 'Going out now', failed: "Didn't work", missed: 'Missed, waiting for you' };
  const n = (v) => (v == null ? '–' : Number(v).toLocaleString());
  window.renderResults = async () => {
    const box = $('#results-body');
    if (!box) return;
    box.innerHTML = '<p class="muted">Loading…</p>';
    let r;
    try { r = await api(`/results?days=${RS.days}${RS.status ? `&status=${RS.status}` : ''}${RS.platform ? `&platform=${RS.platform}` : ''}`); } catch (e) { box.innerHTML = `<p class="fi-bad">${esc(e.message)}</p>`; return; }
    const tabs = [['', 'All', r.counts.all || 0], ['published', 'Posted', r.counts.published || 0], ['scheduled', 'Scheduled', r.counts.scheduled || 0], ['failed', "Didn't work", r.counts.failed || 0], ['missed', 'Missed', r.counts.missed || 0]];
    box.innerHTML = `
      <div class="row rs-filters" style="gap:8px;flex-wrap:wrap;margin-bottom:12px">
        <div class="seg">${tabs.map(([k, w, c]) => `<button type="button" data-rs-status="${k}" class="${RS.status === k ? 'on' : ''}">${w} ${c}</button>`).join('')}</div>
        <select id="rs-platform" aria-label="App"><option value="">All apps</option>${Object.entries(NAMES).map(([k, w]) => `<option value="${k}"${RS.platform === k ? ' selected' : ''}>${w}</option>`).join('')}</select>
        <select id="rs-days" aria-label="How far back">${[7, 30, 90, 365].map((d) => `<option value="${d}"${RS.days === d ? ' selected' : ''}>Last ${d} days</option>`).join('')}</select>
        <button type="button" class="btn" id="rs-refresh">Refresh numbers</button>
      </div>
      ${r.items.length ? `<div class="rs-table" role="table">
        <div class="rs-row rs-headrow" role="row"><span>When (New York)</span><span>Account</span><span>Post</span><span>Status</span><span>Views</span><span>Likes</span><span>Comments</span><span>Link</span></div>
        ${r.items.map((it) => `<div class="rs-row ${it.status}" role="row">
          <span>${esc(nyTime(it.published_at || it.scheduled_at))}</span>
          <span>${icon(it.platform)} ${esc(it.account_name)}</span>
          <span class="rs-post">${it.thumb_url ? `<img class="nf-thumb" src="${esc(it.thumb_url)}" alt="" loading="lazy">` : ''}<span>${esc((it.title || it.caption || '').slice(0, 80)) || '<i class="muted">no caption</i>'}${it.ai ? ' <span class="fi-ai">AI</span>' : ''}</span></span>
          <span><span class="rs-pill ${it.status}">${WORD[it.status] || it.status}</span></span>
          <span class="rs-n" data-label="Views">${n(it.views)}</span><span class="rs-n" data-label="Likes">${n(it.likes)}</span><span class="rs-n" data-label="Comments">${n(it.comments)}</span>
          <span>${it.permalink ? `<a href="${esc(it.permalink)}" target="_blank" rel="noopener">Open ↗</a>` : '<span class="muted">–</span>'}</span>
          ${it.error && it.status !== 'published' ? `<span class="rs-err">${esc(it.error)}</span>` : ''}
        </div>`).join('')}</div>` : '<p class="muted">No posts here.</p>'}
      <p class="muted small">Numbers come from each app and update every 3 hours. TikTok drafts in the TikTok inbox show numbers once they are posted. Instagram and Facebook may hide views on some posts.</p>`;
    box.querySelectorAll('[data-rs-status]').forEach((b) => (b.onclick = () => { RS.status = b.dataset.rsStatus; window.renderResults(); }));
    $('#rs-platform').onchange = (e) => { RS.platform = e.target.value; window.renderResults(); };
    $('#rs-days').onchange = (e) => { RS.days = Number(e.target.value); window.renderResults(); };
    $('#rs-refresh').onclick = async (e) => { e.target.disabled = true; e.target.textContent = 'Asking each app…'; try { await post('/analytics/refresh'); } catch { /* shown below */ } window.renderResults(); };
    box.querySelectorAll('.rs-row[role="row"]:not(.rs-headrow)').forEach((row, i) => {
      row.ondblclick = () => openPost(r.items[i].post_id);
    });
  };
  if ((location.hash.slice(1).split('?')[0] || '') === 'results') window.renderResults();
  if ((location.hash.slice(1).split('?')[0] || '') === 'accounts') setTimeout(() => window.drawAccountHealth(), 300);
})();
