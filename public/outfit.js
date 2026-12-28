// Outfit video maker (New post step 3). Pick photos or short clips of each outfit, type a
// label for each one and one line on top, and the Mac makes one tall TikTok-style video with
// quick cuts. The video then goes into New post like a file you picked yourself.
(function () {
  const dlg = document.getElementById('outfit-dialog');
  const openBtn = document.getElementById('outfit-open');
  if (!dlg || !openBtn) return;
  const form = document.getElementById('compose-form') || document.querySelector('form [name=media]')?.form;
  let picked = []; // [{ file, url, label }]
  let presets = null; // from the Mac: ready-made ones, then your own
  let preset = null; // the one picked now

  async function loadPresets() {
    try { presets = await (await fetch('/api/outfit-presets')).json(); } catch { presets = []; }
    if (!Array.isArray(presets)) presets = [];
  }
  // Picking a preset fills in the top line, seconds, AI tag and each picture's label.
  function usePreset(name) {
    remember();
    preset = presets.find((p) => p.name === name) || null;
    if (preset) {
      dlg.dataset.top = preset.top || '';
      dlg.dataset.sec = String(preset.photoSec || 2);
      dlg.dataset.ai = preset.aiTag === false ? '0' : '1';
      dlg.dataset.place = preset.place === 'middle' ? 'middle' : 'edges';
      picked.forEach((p, i) => { p.label = preset.labels?.[i] ?? p.label; });
    }
    draw();
  }
  function presetBox() {
    if (!preset) return '';
    const prompts = (preset.prompts || []).map((p, i) => `
      <div class="of-prompt"><div><b>${escH(p.title || `Picture ${i + 1}`)}</b><p>${escH(p.text)}</p></div>
        <button type="button" class="btn" data-copy="${i}">Copy</button></div>`).join('');
    return `<div class="of-preset">
      ${preset.how ? `<p>${escH(preset.how)}</p>` : ''}
      ${prompts ? `<details open><summary>Words for your AI picture tool (${preset.prompts.length})</summary>${prompts}</details>` : ''}
      ${preset.labels?.some(Boolean) ? `<p class="muted">Labels in order: ${preset.labels.filter(Boolean).map(escH).join(', ')}</p>` : ''}
    </div>`;
  }
  async function savePreset() {
    remember();
    const name = (prompt('Name for this preset:', preset && !preset.builtIn ? preset.name : '') || '').trim();
    if (!name) return;
    const body = {
      name, how: preset?.how || '', top: dlg.dataset.top || '', photoSec: Number(dlg.dataset.sec || 2), aiTag: dlg.dataset.ai !== '0', place: dlg.dataset.place === 'middle' ? 'middle' : 'edges',
      labels: picked.length ? picked.map((p) => p.label) : (preset?.labels || []), prompts: preset?.prompts || [],
    };
    const res = await fetch('/api/outfit-presets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) return draw(out.error || 'The preset could not be saved.');
    presets = out.presets; preset = presets.find((p) => p.name === out.preset.name) || null;
    draw(`Saved. Next time, pick "${out.preset.name}" at the top.`);
  }
  async function deletePreset() {
    if (!preset || preset.builtIn || !confirm(`Remove the preset "${preset.name}"?`)) return;
    const res = await fetch(`/api/outfit-presets/${encodeURIComponent(preset.name)}`, { method: 'DELETE' });
    const out = await res.json().catch(() => ({}));
    if (res.ok) { presets = out.presets; preset = null; }
    draw(res.ok ? 'Preset removed.' : out.error);
  }

  const escH = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const aiPicked = () => (window.accounts || (typeof accounts !== 'undefined' ? accounts : []))
    .some((a) => a.ai && form?.querySelector(`[name=accountIds][value="${a.id}"]:checked`));

  function draw(msg = '') {
    dlg.innerHTML = `
      <h2>👗 Make an outfit video</h2>
      <label class="field"><span>Start from a preset <small>(you don't have to)</small></span>
        <select id="of-preset"><option value="">No preset</option>${(presets || []).map((p) => `<option value="${escH(p.name)}"${preset?.name === p.name ? ' selected' : ''}>${escH(p.name)}${p.builtIn ? '' : ' (mine)'}</option>`).join('')}</select></label>
      ${presetBox()}
      <p class="muted">Pick a photo or short clip for each outfit, in order. Each photo shows for a moment with a slow zoom. Clips keep their length (up to 15 seconds). Add a sound in the TikTok app before you post.</p>
      <label class="field"><span><b>1</b> Photos or clips of each outfit</span>
        <input type="file" id="of-files" class="big-file" multiple accept="image/jpeg,image/png,video/mp4,video/quicktime"></label>
      <button type="button" class="btn vk-open-inline" id="of-vk">👑 Pick from ViralKing AI</button>
      <div class="of-list" id="of-list">${picked.map((p, i) => `
        <div class="of-item">
          ${p.file.type.startsWith('video') ? `<video src="${p.url}" muted playsinline></video>` : `<img src="${p.url}" alt="">`}
          <div class="of-item-text">
            <small class="muted">Outfit ${i + 1}</small>
            <textarea rows="2" data-i="${i}" placeholder="Label, for example:&#10;Light Denim + Navy">${escH(p.label)}</textarea>
            <div class="of-item-btns">
              <button type="button" class="btn ghost" data-up="${i}" ${i ? '' : 'disabled'} aria-label="Move up">↑</button>
              <button type="button" class="btn ghost" data-down="${i}" ${i < picked.length - 1 ? '' : 'disabled'} aria-label="Move down">↓</button>
              <button type="button" class="btn ghost" data-del="${i}">Remove</button>
            </div>
          </div>
        </div>`).join('')}</div>
      <label class="field"><span><b>2</b> Words on top the whole time <small>(the hook)</small></span>
        <input type="text" id="of-top" maxlength="120" placeholder="finally found the coziest fall set" value="${escH(dlg.dataset.top || '')}"></label>
      <label class="field"><span><b>3</b> How long each photo shows</span>
        <select id="of-sec">${[1.5, 2, 2.5, 3, 4].map((s) => `<option value="${s}"${String(s) === (dlg.dataset.sec || '2') ? ' selected' : ''}>${s} seconds</option>`).join('')}</select></label>
      <label class="field"><span><b>4</b> Where the words go</span>
        <select id="of-place"><option value="edges"${dlg.dataset.place !== 'middle' ? ' selected' : ''}>At the top, above her head (keeps face and outfit clear)</option><option value="middle"${dlg.dataset.place === 'middle' ? ' selected' : ''}>Across the middle</option></select></label>
      <label class="check"><input type="checkbox" id="of-ai"${dlg.dataset.ai !== '0' ? ' checked' : ''}> <span><b>Show "AI-generated" in the corner</b> <small class="muted">Keep this on for Trinity and other AI videos.</small></span></label>
      <p class="of-msg" id="of-msg" aria-live="polite">${escH(msg)}</p>
      <div class="row end">
        <button type="button" class="btn ghost" id="of-save">Save as my preset</button>
        ${preset && !preset.builtIn ? '<button type="button" class="btn ghost" id="of-del">Remove preset</button>' : ''}
        <button type="button" class="btn ghost" id="of-cancel">Cancel</button>
        <button type="button" class="btn primary" id="of-make" ${picked.length ? '' : 'disabled'}>Make my video</button>
      </div>`;
    dlg.querySelector('#of-files').onchange = (e) => {
      for (const file of e.target.files) picked.push({ file, url: URL.createObjectURL(file), label: preset?.labels?.[picked.length] || '' });
      remember(); draw();
    };
    dlg.querySelector('#of-cancel').onclick = () => dlg.close();
    dlg.querySelector('#of-vk').onclick = async () => {
      remember();
      const files = window.viralKingPick ? await window.viralKingPick({ multiple: true }) : [];
      for (const file of files) picked.push({ file, url: URL.createObjectURL(file), label: preset?.labels?.[picked.length] || '' });
      draw();
    };
    dlg.querySelector('#of-make').onclick = make;
    dlg.querySelector('#of-preset').onchange = (e) => usePreset(e.target.value);
    dlg.querySelector('#of-save').onclick = savePreset;
    dlg.querySelector('#of-del')?.addEventListener('click', deletePreset);
    dlg.querySelectorAll('[data-copy]').forEach((b) => { b.onclick = async () => {
      const text = preset.prompts[Number(b.dataset.copy)].text;
      try { await navigator.clipboard.writeText(text); } catch {
        const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove();
      }
      b.textContent = 'Copied ✓'; setTimeout(() => { b.textContent = 'Copy'; }, 2000);
    }; });
    dlg.querySelector('#of-list').oninput = (e) => { const i = e.target.dataset.i; if (i !== undefined) picked[i].label = e.target.value; };
    dlg.querySelector('#of-list').onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const d = b.dataset;
      if (d.del !== undefined) { URL.revokeObjectURL(picked[d.del].url); picked.splice(Number(d.del), 1); }
      if (d.up !== undefined) { const i = Number(d.up); [picked[i - 1], picked[i]] = [picked[i], picked[i - 1]]; }
      if (d.down !== undefined) { const i = Number(d.down); [picked[i + 1], picked[i]] = [picked[i], picked[i + 1]]; }
      remember(); draw();
    };
  }
  function remember() {
    const top = dlg.querySelector('#of-top'); if (top) dlg.dataset.top = top.value;
    const sec = dlg.querySelector('#of-sec'); if (sec) dlg.dataset.sec = sec.value;
    const ai = dlg.querySelector('#of-ai'); if (ai) dlg.dataset.ai = ai.checked ? '1' : '0';
    const pl = dlg.querySelector('#of-place'); if (pl) dlg.dataset.place = pl.value;
  }

  async function make() {
    remember();
    const btn = dlg.querySelector('#of-make');
    btn.disabled = true; btn.textContent = 'Making your video…';
    dlg.querySelector('#of-msg').textContent = 'This takes about a minute on your Mac. Keep this window open.';
    const fd = new FormData();
    picked.forEach((p) => fd.append('files', p.file, p.file.name));
    fd.set('labels', JSON.stringify(picked.map((p) => p.label)));
    fd.set('top', dlg.dataset.top || '');
    fd.set('photoSec', dlg.dataset.sec || '2');
    fd.set('aiTag', dlg.dataset.ai === '0' ? '0' : '1');
    fd.set('place', dlg.dataset.place === 'middle' ? 'middle' : 'edges');
    try {
      const res = await fetch('/api/outfit-video', { method: 'POST', body: fd });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || 'The outfit video could not be made.');
      const blob = await (await fetch(out.url)).blob();
      const file = new File([blob], out.file, { type: 'video/mp4' });
      const dt = new DataTransfer();
      dt.items.add(file);
      form.media.files = dt.files;
      form.media.dispatchEvent(new Event('change', { bubbles: true }));
      form.dispatchEvent(new Event('input', { bubbles: true }));
      dlg.innerHTML = `<h2>Your outfit video is ready</h2>
        <video src="${out.url}" controls playsinline autoplay muted loop></video>
        <p>It is ${out.seconds} seconds long and is now in step 3 of New post. Pick a time and tap Schedule it.</p>
        <div class="row end"><a class="btn ghost" href="${out.url}" download="${escH(out.file)}">Save a copy</a><button type="button" class="btn primary" id="of-done">Done</button></div>`;
      dlg.querySelector('#of-done').onclick = () => dlg.close();
      picked = [];
    } catch (err) {
      draw(err.message);
    }
  }

  openBtn.onclick = async () => {
    if (!('ai' in dlg.dataset) && aiPicked()) dlg.dataset.ai = '1';
    if (!presets) await loadPresets();
    draw();
    dlg.showModal();
    dlg.scrollTop = 0;
  };
})();
