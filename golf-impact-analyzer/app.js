import * as imaging from './imaging.js?v=3';

// ---------- storage ----------

const LS_KEYS = {
  templates: 'gia.templates',
  stickers: 'gia.stickers',
  activeStickerId: 'gia.activeStickerId',
  shots: 'gia.shots',
  settings: 'gia.settings',
};

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
function saveJSON(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}
function uid() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function getTemplates() { return loadJSON(LS_KEYS.templates, []); }
function saveTemplates(t) { saveJSON(LS_KEYS.templates, t); }
function getStickers() { return loadJSON(LS_KEYS.stickers, []); }
function saveStickers(s) { saveJSON(LS_KEYS.stickers, s); }
function getActiveStickerId() { return localStorage.getItem(LS_KEYS.activeStickerId) || ''; }
function setActiveStickerId(id) { localStorage.setItem(LS_KEYS.activeStickerId, id); }
function getShots() { return loadJSON(LS_KEYS.shots, []); }
function saveShots(s) { saveJSON(LS_KEYS.shots, s); }
function getSettings() {
  return loadJSON(LS_KEYS.settings, { sensitivity: 55, minBlobSizeCells: 4, matchThreshold: 0.18 });
}
function saveSettings(s) { saveJSON(LS_KEYS.settings, s); }

function getActiveSticker() {
  const id = getActiveStickerId();
  const stickers = getStickers();
  return stickers.find((s) => s.id === id) || stickers[0];
}
function getTemplateById(id) {
  return getTemplates().find((t) => t.id === id);
}
function getActiveTemplate() {
  const sticker = getActiveSticker();
  return (sticker && getTemplateById(sticker.templateId)) || getTemplates()[0];
}

function seedIfEmpty() {
  let templates = getTemplates();
  if (templates.length === 0) {
    templates = [{
      id: uid(),
      name: 'Seticek Standard',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      axisU: { label: 'Spin', positiveEndLabel: 'Fade Spin', negativeEndLabel: 'Draw Spin', stops: [] },
      axisV: { label: 'Loss of distance', positiveEndLabel: 'Right side', negativeEndLabel: 'Left side', stops: [] },
      quadrants: { pp: '-10%', pn: '-20%', np: '-5%', nn: '-15%' },
    }];
    saveTemplates(templates);
  }
  let stickers = getStickers();
  if (stickers.length === 0) {
    const sticker = { id: uid(), templateId: templates[0].id, label: 'Sticker 1', startedAt: Date.now() };
    stickers = [sticker];
    saveStickers(stickers);
    setActiveStickerId(sticker.id);
  } else if (!getActiveStickerId()) {
    setActiveStickerId(stickers[0].id);
  }
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// ---------- router ----------

const routes = {
  '#new': renderNewShot,
  '#history': renderHistory,
  '#trends': renderTrends,
  '#settings': renderSettings,
};

function updateHeader() {
  const sticker = getActiveSticker();
  document.getElementById('activeStickerLabel').textContent = sticker ? sticker.label : 'No active sticker';
}

function route() {
  const hash = routes[location.hash] ? location.hash : '#new';
  if (hash !== location.hash) {
    location.hash = hash;
    return;
  }
  document.querySelectorAll('.tabs a').forEach((a) => {
    a.classList.toggle('active', a.getAttribute('href') === hash);
  });
  updateHeader();
  const app = document.getElementById('app');
  app.innerHTML = '';
  routes[hash](app);
}

// ---------- New Shot wizard ----------

function freshNewShotState() {
  return {
    step: 'capture',
    baseCanvas: null,
    canvas: null,
    ctx: null,
    taps: [],
    affine: null,
    sensitivity: undefined,
    minBlobSizeCells: undefined,
    blobs: [],
    manualBlobs: [],
    selected: new Set(),
  };
}
let newShotState = freshNewShotState();

function renderNewShot(container) {
  newShotState = freshNewShotState();
  const template = getActiveTemplate();
  const sticker = getActiveSticker();
  if (!sticker || !template) {
    container.innerHTML = '<p class="hint">No active sticker/template yet. Go to Settings to create one.</p>';
    return;
  }
  const wrap = document.createElement('div');
  wrap.className = 'wizard';
  container.appendChild(wrap);
  renderNewShotStep(wrap, template);
}

function renderNewShotStep(wrap, template) {
  wrap.innerHTML = '';
  if (newShotState.step === 'capture') renderCaptureStep(wrap, template);
  else if (newShotState.step === 'calibrate') renderCalibrateStep(wrap, template);
  else if (newShotState.step === 'detect') renderDetectStep(wrap, template);
  else if (newShotState.step === 'confirm') renderConfirmStep(wrap, template);
}

function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = reject;
    img.src = url;
  });
}

function setupWorkingCanvas(img) {
  const maxDim = 1400;
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.round(img.width * scale);
  const h = Math.round(img.height * scale);

  const base = document.createElement('canvas');
  base.width = w;
  base.height = h;
  base.getContext('2d').drawImage(img, 0, 0, w, h);

  const display = document.createElement('canvas');
  display.width = w;
  display.height = h;

  newShotState.baseCanvas = base;
  newShotState.canvas = display;
  newShotState.ctx = display.getContext('2d');
}

function redrawBase() {
  newShotState.ctx.drawImage(newShotState.baseCanvas, 0, 0);
}

function canvasEventToPixel(canvas, evt) {
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  return { x: (evt.clientX - rect.left) * scaleX, y: (evt.clientY - rect.top) * scaleY };
}

function renderCaptureStep(wrap, template) {
  wrap.innerHTML = `
    <h2>1. Photograph the sticker</h2>
    <p class="hint">Take a new photo of the impact sticker, or choose one from your photo library.</p>
    <div class="capture-buttons">
      <label class="file-button" for="cameraInput">Take Photo</label>
      <input type="file" accept="image/*" capture="environment" id="cameraInput" class="visually-hidden">
      <label class="file-button" for="libraryInput">Choose from Library</label>
      <input type="file" accept="image/*" id="libraryInput" class="visually-hidden">
    </div>
  `;

  const onPhotoChosen = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const img = await loadImageFile(file);
    setupWorkingCanvas(img);
    newShotState.step = 'calibrate';
    renderNewShotStep(wrap, template);
  };

  wrap.querySelector('#cameraInput').addEventListener('change', onPhotoChosen);
  wrap.querySelector('#libraryInput').addEventListener('change', onPhotoChosen);
}

function redrawCalibrationOverlay() {
  redrawBase();
  const ctx = newShotState.ctx;
  const colors = ['#ff5a5f', '#3fa7ff', '#3fd67a'];
  newShotState.taps.forEach((p, i) => {
    ctx.beginPath();
    ctx.arc(p.x, p.y, 12, 0, Math.PI * 2);
    ctx.strokeStyle = colors[i];
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
    ctx.fillStyle = colors[i];
    ctx.fill();
  });
}

function renderCalibrateStep(wrap, template) {
  const instructions = [
    'Tap the crosshair center of the grid.',
    `Tap a point on the grid toward "${template.axisU.positiveEndLabel}".`,
    `Tap a point on the grid toward "${template.axisV.positiveEndLabel}".`,
  ];
  const canvas = newShotState.canvas;
  canvas.className = 'photo-canvas';

  wrap.innerHTML = `
    <h2>2. Calibrate</h2>
    <p class="hint" id="calibHint">${instructions[newShotState.taps.length]}</p>
    <div class="canvas-wrap"></div>
    <div class="wizard-actions">
      <button type="button" id="undoTapBtn" ${newShotState.taps.length === 0 ? 'disabled' : ''}>Undo last tap</button>
    </div>
  `;
  wrap.querySelector('.canvas-wrap').appendChild(canvas);
  redrawCalibrationOverlay();

  canvas.onclick = (evt) => {
    if (newShotState.taps.length >= 3) return;
    const p = canvasEventToPixel(canvas, evt);
    newShotState.taps.push(p);
    redrawCalibrationOverlay();

    if (newShotState.taps.length === 3) {
      const [p0, p1, p2] = newShotState.taps;
      const affine = imaging.computeAffine(p0, p1, p2);
      if (!affine) {
        alert('Those three points are too close to a straight line — please retap.');
        newShotState.taps = [];
        redrawCalibrationOverlay();
        wrap.querySelector('#calibHint').textContent = instructions[0];
        wrap.querySelector('#undoTapBtn').disabled = true;
        return;
      }
      newShotState.affine = affine;
      newShotState.step = 'detect';
      renderNewShotStep(wrap, template);
      return;
    }

    wrap.querySelector('#calibHint').textContent = instructions[newShotState.taps.length];
    wrap.querySelector('#undoTapBtn').disabled = false;
  };

  wrap.querySelector('#undoTapBtn').addEventListener('click', () => {
    newShotState.taps.pop();
    redrawCalibrationOverlay();
    wrap.querySelector('#calibHint').textContent = instructions[newShotState.taps.length];
    wrap.querySelector('#undoTapBtn').disabled = newShotState.taps.length === 0;
  });
}

function allBlobs() {
  return [...newShotState.blobs, ...newShotState.manualBlobs];
}

function recomputeDefaultSelection() {
  const news = allBlobs().filter((b) => b.status === 'new');
  newShotState.selected = new Set(news.length === 1 ? [news[0].key] : []);
}

function runDetection() {
  const { baseCanvas, affine } = newShotState;
  const box = imaging.scanBoxFromAffine(affine, baseCanvas.width, baseCanvas.height);
  const ctx = baseCanvas.getContext('2d');
  const imageData = ctx.getImageData(box.x, box.y, box.width, box.height);
  const rawBlobs = imaging.detectBlobs(imageData, box, {
    sensitivity: newShotState.sensitivity,
    minBlobSizeCells: newShotState.minBlobSizeCells,
  });

  const activeSticker = getActiveSticker();
  const prevPoints = getShots()
    .filter((s) => s.stickerId === activeSticker.id)
    .map((s) => ({ u: s.gridU, v: s.gridV }));
  const settings = getSettings();
  const classified = imaging.classifyBlobs(rawBlobs, affine, prevPoints, settings.matchThreshold);

  newShotState.blobs = classified.map((b, i) => ({ ...b, key: `auto-${i}` }));
  recomputeDefaultSelection();
}

function findNearestBlob(p, maxDist) {
  let best = null;
  let bestDist = Infinity;
  for (const b of allBlobs()) {
    const d = Math.hypot(p.x - b.centroidPixel.x, p.y - b.centroidPixel.y);
    if (d < maxDist && d < bestDist) {
      best = b;
      bestDist = d;
    }
  }
  return best;
}

function toggleSelection(key) {
  if (newShotState.selected.has(key)) newShotState.selected.delete(key);
  else newShotState.selected.add(key);
}

function addManualBlob(p) {
  const { u, v } = newShotState.affine.toGrid(p);
  const key = `manual-${newShotState.manualBlobs.length}`;
  newShotState.manualBlobs.push({ centroidPixel: p, u, v, status: 'new', sizeCells: null, key });
  newShotState.selected.add(key);
}

function renderDetectOverlay() {
  redrawBase();
  const ctx = newShotState.ctx;
  for (const b of allBlobs()) {
    const selected = newShotState.selected.has(b.key);
    ctx.beginPath();
    ctx.arc(b.centroidPixel.x, b.centroidPixel.y, selected ? 15 : 10, 0, Math.PI * 2);
    ctx.lineWidth = selected ? 4 : 2;
    ctx.strokeStyle = selected ? '#ff9800' : (b.status === 'new' ? '#3fd67a' : '#9aa0a6');
    ctx.stroke();
  }
}

function renderBlobList(wrap) {
  const container = wrap.querySelector('#blobList');
  const blobs = allBlobs();
  if (blobs.length === 0) {
    container.innerHTML = '<p class="hint">No marks detected. Try raising sensitivity, or tap directly on the photo to mark a spot manually.</p>';
    return;
  }
  container.innerHTML = blobs.map((b) => `
    <label class="blob-row">
      <input type="checkbox" data-key="${b.key}" ${newShotState.selected.has(b.key) ? 'checked' : ''}>
      <span class="tag ${b.status}">${b.status}${b.key.startsWith('manual') ? ' (manual)' : ''}</span>
      <span>u=${b.u.toFixed(2)}, v=${b.v.toFixed(2)}</span>
    </label>
  `).join('');
  container.querySelectorAll('input[type=checkbox]').forEach((cb) => {
    cb.addEventListener('change', () => {
      toggleSelection(cb.dataset.key);
      renderDetectOverlay();
    });
  });
}

function renderDetectStep(wrap, template) {
  const settings = getSettings();
  if (newShotState.sensitivity === undefined) newShotState.sensitivity = settings.sensitivity;
  if (newShotState.minBlobSizeCells === undefined) newShotState.minBlobSizeCells = settings.minBlobSizeCells;

  const canvas = newShotState.canvas;
  wrap.innerHTML = `
    <h2>3. Detect impact</h2>
    <div class="canvas-wrap"></div>
    <div class="controls">
      <label>Sensitivity <input type="range" id="sensitivity" min="0" max="100" value="${newShotState.sensitivity}"></label>
      <label>Min mark size <input type="range" id="minSize" min="1" max="30" value="${newShotState.minBlobSizeCells}"></label>
    </div>
    <div id="blobList"></div>
    <p class="hint">Tap a marker on the photo to select it, or tap an empty spot to mark it manually.</p>
    <div class="wizard-actions">
      <button type="button" id="backBtn">Back</button>
      <button type="button" id="continueBtn">Continue</button>
    </div>
  `;
  wrap.querySelector('.canvas-wrap').appendChild(canvas);

  runDetection();
  renderDetectOverlay();
  renderBlobList(wrap);

  canvas.onclick = (evt) => {
    const p = canvasEventToPixel(canvas, evt);
    const rect = canvas.getBoundingClientRect();
    const scale = canvas.width / rect.width;
    const hit = findNearestBlob(p, 16 * scale);
    if (hit) toggleSelection(hit.key);
    else addManualBlob(p);
    renderDetectOverlay();
    renderBlobList(wrap);
  };

  wrap.querySelector('#sensitivity').addEventListener('input', (e) => {
    newShotState.sensitivity = Number(e.target.value);
    runDetection();
    renderDetectOverlay();
    renderBlobList(wrap);
  });
  wrap.querySelector('#minSize').addEventListener('input', (e) => {
    newShotState.minBlobSizeCells = Number(e.target.value);
    runDetection();
    renderDetectOverlay();
    renderBlobList(wrap);
  });

  wrap.querySelector('#backBtn').addEventListener('click', () => {
    newShotState.step = 'calibrate';
    newShotState.taps = [];
    newShotState.affine = null;
    renderNewShotStep(wrap, template);
  });
  wrap.querySelector('#continueBtn').addEventListener('click', () => {
    const selected = allBlobs().filter((b) => newShotState.selected.has(b.key));
    if (selected.length === 0) {
      alert('Select at least one impact mark to log.');
      return;
    }
    newShotState.step = 'confirm';
    renderNewShotStep(wrap, template);
  });
}

function makeThumbnail(baseCanvas, center, outSize = 200) {
  const cropSize = Math.max(20, Math.min(260, baseCanvas.width, baseCanvas.height));
  const half = cropSize / 2;
  const sx = Math.max(0, Math.min(baseCanvas.width - cropSize, center.x - half));
  const sy = Math.max(0, Math.min(baseCanvas.height - cropSize, center.y - half));
  const out = document.createElement('canvas');
  out.width = outSize;
  out.height = outSize;
  out.getContext('2d').drawImage(baseCanvas, sx, sy, cropSize, cropSize, 0, 0, outSize, outSize);
  return out.toDataURL('image/jpeg', 0.6);
}

function saveShotsFromSelection(selected, readings, club, note, template) {
  const activeSticker = getActiveSticker();
  const shots = getShots();
  const timestamp = Date.now();
  selected.forEach((b, i) => {
    shots.push({
      id: uid(),
      stickerId: activeSticker.id,
      templateId: template.id,
      timestamp,
      createdAt: Date.now(),
      club,
      note,
      gridU: b.u,
      gridV: b.v,
      quadrant: readings[i].quadrant,
      axisUReading: readings[i].axisUReading,
      axisVReading: readings[i].axisVReading,
      quadrantLabel: readings[i].quadrantLabel,
      thumbnail: makeThumbnail(newShotState.baseCanvas, b.centroidPixel),
    });
  });
  saveShots(shots);
}

function renderConfirmStep(wrap, template) {
  const selected = allBlobs().filter((b) => newShotState.selected.has(b.key));
  const shots = getShots();
  const clubs = Array.from(new Set(shots.map((s) => s.club).filter(Boolean)));

  wrap.innerHTML = `
    <h2>4. Confirm &amp; save</h2>
    <div class="canvas-wrap"></div>
    <div id="readings"></div>
    <div class="form-row">
      <label>Club
        <input type="text" id="clubInput" list="clubList" placeholder="e.g. 7 iron">
      </label>
      <datalist id="clubList">${clubs.map((c) => `<option value="${escapeHtml(c)}">`).join('')}</datalist>
    </div>
    <div class="form-row">
      <label>Note (optional)<textarea id="noteInput"></textarea></label>
    </div>
    <div class="wizard-actions">
      <button type="button" id="backBtn">Back</button>
      <button type="button" id="saveBtn">Save ${selected.length > 1 ? `(${selected.length} shots)` : 'shot'}</button>
    </div>
  `;
  wrap.querySelector('.canvas-wrap').appendChild(newShotState.canvas);
  redrawBase();
  const ctx = newShotState.ctx;
  selected.forEach((b) => {
    ctx.beginPath();
    ctx.arc(b.centroidPixel.x, b.centroidPixel.y, 15, 0, Math.PI * 2);
    ctx.strokeStyle = '#ff9800';
    ctx.lineWidth = 4;
    ctx.stroke();
  });

  const readings = selected.map((b) => imaging.resolveReading(template, b.u, b.v));
  wrap.querySelector('#readings').innerHTML = readings.map((r) => `
    <div class="reading-card">
      <div>${escapeHtml(r.axisUReading)}</div>
      <div>${escapeHtml(r.axisVReading)}</div>
      <div class="quadrant-label">Quadrant value: ${escapeHtml(r.quadrantLabel || '—')}</div>
    </div>
  `).join('');

  wrap.querySelector('#backBtn').addEventListener('click', () => {
    newShotState.step = 'detect';
    renderNewShotStep(wrap, template);
  });

  wrap.querySelector('#saveBtn').addEventListener('click', () => {
    const club = wrap.querySelector('#clubInput').value.trim();
    const note = wrap.querySelector('#noteInput').value.trim();
    saveShotsFromSelection(selected, readings, club, note, template);
    newShotState = freshNewShotState();
    location.hash = '#history';
    route();
  });
}

// ---------- History ----------

function applyFilters(shots, state) {
  return shots.filter((s) => {
    if (state.club && s.club !== state.club) return false;
    if (state.stickerId && s.stickerId !== state.stickerId) return false;
    if (state.from && s.timestamp < new Date(state.from).getTime()) return false;
    if (state.to && s.timestamp > new Date(state.to).getTime() + 86400000) return false;
    return true;
  });
}

function shotCardHtml(s) {
  const date = new Date(s.timestamp).toLocaleString();
  return `
    <div class="shot-card" data-shot-id="${s.id}">
      <img src="${s.thumbnail}" alt="Impact thumbnail">
      <div class="shot-info">
        <div class="shot-date">${date}</div>
        <div>${escapeHtml(s.club || 'No club noted')}</div>
        <div>${escapeHtml(s.axisUReading)}</div>
        <div>${escapeHtml(s.axisVReading)}</div>
        <div class="quadrant-label">${escapeHtml(s.quadrantLabel || '')}</div>
        ${s.note ? `<div class="shot-note">${escapeHtml(s.note)}</div>` : ''}
        <button type="button" class="delete-btn" data-id="${s.id}">Delete</button>
      </div>
    </div>
  `;
}

function renderHistory(container) {
  const state = { club: '', from: '', to: '', stickerId: '' };
  const shots = getShots();
  const stickers = getStickers();
  const clubs = Array.from(new Set(shots.map((s) => s.club).filter(Boolean))).sort();

  container.innerHTML = `
    <h2>History</h2>
    <div class="filters">
      <select id="clubFilter"><option value="">All clubs</option>${clubs.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('')}</select>
      <select id="stickerFilter"><option value="">All stickers</option>${stickers.map((s) => `<option value="${s.id}">${escapeHtml(s.label)}</option>`).join('')}</select>
      <input type="date" id="fromFilter">
      <input type="date" id="toFilter">
    </div>
    <div id="shotList"></div>
  `;

  const list = container.querySelector('#shotList');

  function refresh() {
    const filtered = applyFilters(getShots(), state).sort((a, b) => b.timestamp - a.timestamp);
    if (filtered.length === 0) {
      list.innerHTML = '<p class="hint">No shots match these filters yet.</p>';
      return;
    }
    list.innerHTML = filtered.map(shotCardHtml).join('');
    list.querySelectorAll('.shot-card').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('.delete-btn')) return;
        card.classList.toggle('expanded');
      });
    });
    list.querySelectorAll('.delete-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!confirm('Delete this shot?')) return;
        saveShots(getShots().filter((s) => s.id !== btn.dataset.id));
        refresh();
      });
    });
  }

  container.querySelector('#clubFilter').addEventListener('change', (e) => { state.club = e.target.value; refresh(); });
  container.querySelector('#stickerFilter').addEventListener('change', (e) => { state.stickerId = e.target.value; refresh(); });
  container.querySelector('#fromFilter').addEventListener('change', (e) => { state.from = e.target.value; refresh(); });
  container.querySelector('#toFilter').addEventListener('change', (e) => { state.to = e.target.value; refresh(); });

  refresh();

  const focusId = sessionStorage.getItem('gia.focusShotId');
  if (focusId) {
    sessionStorage.removeItem('gia.focusShotId');
    const el = list.querySelector(`[data-shot-id="${focusId}"]`);
    if (el) {
      el.classList.add('expanded');
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }
}

// ---------- Trends ----------

function renderTrendSvg(shots) {
  const template = getActiveTemplate();
  const size = 320;
  const half = size / 2;
  const unit = 90;
  const clamp = (v) => Math.max(-half + 12, Math.min(half - 12, v));
  const dots = shots.map((s) => {
    const x = half + clamp(s.gridV * unit);
    const y = half - clamp(s.gridU * unit);
    return `<circle class="trend-dot" data-id="${s.id}" cx="${x}" cy="${y}" r="6"></circle>`;
  }).join('');

  const labels = template ? `
    <text x="${half}" y="14" text-anchor="middle" class="axis-label">${escapeHtml(template.axisU.positiveEndLabel)}</text>
    <text x="${half}" y="${size - 6}" text-anchor="middle" class="axis-label">${escapeHtml(template.axisU.negativeEndLabel)}</text>
    <text x="6" y="${half - 6}" text-anchor="start" class="axis-label">${escapeHtml(template.axisV.negativeEndLabel)}</text>
    <text x="${size - 6}" y="${half - 6}" text-anchor="end" class="axis-label">${escapeHtml(template.axisV.positiveEndLabel)}</text>
  ` : '';

  return `
    <svg viewBox="0 0 ${size} ${size}" class="trend-svg">
      <line x1="0" y1="${half}" x2="${size}" y2="${half}" class="axis-line"></line>
      <line x1="${half}" y1="0" x2="${half}" y2="${size}" class="axis-line"></line>
      ${labels}
      ${dots}
    </svg>
  `;
}

function renderTrendStats(shots) {
  if (shots.length === 0) return '<p class="hint">No shots to analyze yet.</p>';
  const counts = { pp: 0, pn: 0, np: 0, nn: 0 };
  shots.forEach((s) => { counts[s.quadrant] = (counts[s.quadrant] || 0) + 1; });
  const template = getActiveTemplate();
  const fadeCount = shots.filter((s) => s.gridU >= 0).length;
  const drawCount = shots.length - fadeCount;
  const dominant = fadeCount === drawCount
    ? 'Even'
    : fadeCount > drawCount
      ? (template?.axisU.positiveEndLabel || 'Positive axis')
      : (template?.axisU.negativeEndLabel || 'Negative axis');

  return `
    <ul class="stats-list">
      <li>Total shots: ${shots.length}</li>
      <li>Dominant tendency: ${escapeHtml(dominant)}</li>
      <li>Quadrant counts: ${Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(', ')}</li>
    </ul>
  `;
}

function renderTrends(container) {
  const state = { club: '', from: '', to: '', stickerId: '' };
  const shots = getShots();
  const stickers = getStickers();
  const clubs = Array.from(new Set(shots.map((s) => s.club).filter(Boolean))).sort();

  container.innerHTML = `
    <h2>Trends</h2>
    <div class="filters">
      <select id="clubFilter"><option value="">All clubs</option>${clubs.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('')}</select>
      <select id="stickerFilter"><option value="">All stickers</option>${stickers.map((s) => `<option value="${s.id}">${escapeHtml(s.label)}</option>`).join('')}</select>
      <input type="date" id="fromFilter">
      <input type="date" id="toFilter">
    </div>
    <div id="trendChart"></div>
    <div id="trendStats"></div>
  `;

  function refresh() {
    const filtered = applyFilters(getShots(), state);
    container.querySelector('#trendChart').innerHTML = renderTrendSvg(filtered);
    container.querySelector('#trendStats').innerHTML = renderTrendStats(filtered);
    container.querySelectorAll('.trend-dot').forEach((dot) => {
      dot.addEventListener('click', () => {
        sessionStorage.setItem('gia.focusShotId', dot.dataset.id);
        if (location.hash === '#history') route();
        else location.hash = '#history';
      });
    });
  }

  container.querySelector('#clubFilter').addEventListener('change', (e) => { state.club = e.target.value; refresh(); });
  container.querySelector('#stickerFilter').addEventListener('change', (e) => { state.stickerId = e.target.value; refresh(); });
  container.querySelector('#fromFilter').addEventListener('change', (e) => { state.from = e.target.value; refresh(); });
  container.querySelector('#toFilter').addEventListener('change', (e) => { state.to = e.target.value; refresh(); });

  refresh();
}

// ---------- Settings ----------

function templateEditorHtml(t) {
  return `
    <div class="template-editor" data-template-id="${t.id}">
      <div class="form-row"><label>Name <input type="text" data-field="name" value="${escapeHtml(t.name)}"></label></div>
      <fieldset>
        <legend>Axis U (vertical)</legend>
        <label>Label <input type="text" data-field="axisU.label" value="${escapeHtml(t.axisU.label)}"></label>
        <label>Positive end (up) <input type="text" data-field="axisU.positiveEndLabel" value="${escapeHtml(t.axisU.positiveEndLabel)}"></label>
        <label>Negative end (down) <input type="text" data-field="axisU.negativeEndLabel" value="${escapeHtml(t.axisU.negativeEndLabel)}"></label>
      </fieldset>
      <fieldset>
        <legend>Axis V (horizontal)</legend>
        <label>Label <input type="text" data-field="axisV.label" value="${escapeHtml(t.axisV.label)}"></label>
        <label>Positive end (right) <input type="text" data-field="axisV.positiveEndLabel" value="${escapeHtml(t.axisV.positiveEndLabel)}"></label>
        <label>Negative end (left) <input type="text" data-field="axisV.negativeEndLabel" value="${escapeHtml(t.axisV.negativeEndLabel)}"></label>
      </fieldset>
      <fieldset>
        <legend>Quadrant values (as printed on the sticker)</legend>
        <label>Top-right <input type="text" data-field="quadrants.pp" value="${escapeHtml(t.quadrants.pp)}"></label>
        <label>Top-left <input type="text" data-field="quadrants.pn" value="${escapeHtml(t.quadrants.pn)}"></label>
        <label>Bottom-right <input type="text" data-field="quadrants.np" value="${escapeHtml(t.quadrants.np)}"></label>
        <label>Bottom-left <input type="text" data-field="quadrants.nn" value="${escapeHtml(t.quadrants.nn)}"></label>
      </fieldset>
      <button type="button" class="delete-template">Delete template</button>
    </div>
  `;
}

function updateTemplateFromForm(root, templateId) {
  const templates = getTemplates();
  const t = templates.find((x) => x.id === templateId);
  if (!t) return;
  root.querySelectorAll('[data-field]').forEach((input) => {
    const path = input.dataset.field.split('.');
    let obj = t;
    for (let i = 0; i < path.length - 1; i++) obj = obj[path[i]];
    obj[path[path.length - 1]] = input.value;
  });
  t.updatedAt = Date.now();
  saveTemplates(templates);
}

function renderStickerList(container) {
  const stickers = getStickers();
  const activeId = getActiveStickerId();
  const shots = getShots();
  container.querySelector('#stickerList').innerHTML = stickers.map((s) => {
    const count = shots.filter((sh) => sh.stickerId === s.id).length;
    return `
      <div class="sticker-row ${s.id === activeId ? 'active' : ''}">
        <span>${escapeHtml(s.label)} — ${count} shot${count === 1 ? '' : 's'}</span>
        ${s.id === activeId ? '<em>Active</em>' : `<button type="button" class="switch-sticker" data-id="${s.id}">Switch to this</button>`}
      </div>
    `;
  }).join('');
  container.querySelectorAll('.switch-sticker').forEach((btn) => {
    btn.addEventListener('click', () => {
      setActiveStickerId(btn.dataset.id);
      renderSettings(container);
      updateHeader();
    });
  });
}

function renderDetectionDefaults(container) {
  const settings = getSettings();
  container.querySelector('#defaultSensitivity').value = settings.sensitivity;
  container.querySelector('#defaultMinSize').value = settings.minBlobSizeCells;
  container.querySelector('#defaultMatchThreshold').value = settings.matchThreshold;

  container.querySelector('#defaultSensitivity').addEventListener('change', (e) => {
    const s = getSettings(); s.sensitivity = Number(e.target.value); saveSettings(s);
  });
  container.querySelector('#defaultMinSize').addEventListener('change', (e) => {
    const s = getSettings(); s.minBlobSizeCells = Number(e.target.value); saveSettings(s);
  });
  container.querySelector('#defaultMatchThreshold').addEventListener('change', (e) => {
    const s = getSettings(); s.matchThreshold = Number(e.target.value); saveSettings(s);
  });
}

function renderTemplateList(container) {
  const templates = getTemplates();
  container.querySelector('#templateList').innerHTML = templates.map(templateEditorHtml).join('');

  templates.forEach((t) => {
    const root = container.querySelector(`[data-template-id="${t.id}"]`);
    if (!root) return;
    root.querySelectorAll('input').forEach((input) => {
      input.addEventListener('change', () => updateTemplateFromForm(root, t.id));
    });
    const delBtn = root.querySelector('.delete-template');
    delBtn.addEventListener('click', () => {
      if (!confirm('Delete this template?')) return;
      saveTemplates(getTemplates().filter((x) => x.id !== t.id));
      renderSettings(container);
    });
  });
}

function renderSettings(container) {
  container.innerHTML = `
    <h2>Settings</h2>

    <section class="settings-section">
      <h3>Sticker sessions</h3>
      <div id="stickerList"></div>
      <h4>Start a new sticker</h4>
      <div class="form-row">
        <label>Label <input type="text" id="newStickerLabel" placeholder="e.g. Sticker 2"></label>
      </div>
      <div class="form-row">
        <label>Template <select id="newStickerTemplate"></select></label>
      </div>
      <button type="button" id="createStickerBtn">Start new sticker</button>
    </section>

    <section class="settings-section">
      <h3>Detection defaults</h3>
      <div class="form-row"><label>Sensitivity <input type="range" min="0" max="100" id="defaultSensitivity"></label></div>
      <div class="form-row"><label>Min mark size <input type="range" min="1" max="30" id="defaultMinSize"></label></div>
      <div class="form-row"><label>Match threshold <input type="number" step="0.01" min="0" id="defaultMatchThreshold"></label></div>
    </section>

    <section class="settings-section">
      <h3>Grid templates</h3>
      <div id="templateList"></div>
      <button type="button" id="addTemplateBtn">Add template</button>
    </section>
  `;

  const templates = getTemplates();
  container.querySelector('#newStickerTemplate').innerHTML = templates.map((t) => `<option value="${t.id}">${escapeHtml(t.name)}</option>`).join('');

  renderStickerList(container);
  renderDetectionDefaults(container);
  renderTemplateList(container);

  container.querySelector('#createStickerBtn').addEventListener('click', () => {
    const label = container.querySelector('#newStickerLabel').value.trim();
    const templateId = container.querySelector('#newStickerTemplate').value;
    if (!label || !templateId) {
      alert('Enter a label and choose a template.');
      return;
    }
    const stickers = getStickers();
    const sticker = { id: uid(), templateId, label, startedAt: Date.now() };
    stickers.push(sticker);
    saveStickers(stickers);
    setActiveStickerId(sticker.id);
    renderSettings(container);
    updateHeader();
  });

  container.querySelector('#addTemplateBtn').addEventListener('click', () => {
    const newTemplates = getTemplates();
    newTemplates.push({
      id: uid(),
      name: 'New template',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      axisU: { label: 'Axis U', positiveEndLabel: 'Up', negativeEndLabel: 'Down', stops: [] },
      axisV: { label: 'Axis V', positiveEndLabel: 'Right', negativeEndLabel: 'Left', stops: [] },
      quadrants: { pp: '', pn: '', np: '', nn: '' },
    });
    saveTemplates(newTemplates);
    renderSettings(container);
  });

  if (sessionStorage.getItem('gia.focusNewSticker')) {
    sessionStorage.removeItem('gia.focusNewSticker');
    const labelInput = container.querySelector('#newStickerLabel');
    labelInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
    labelInput.focus();
  }
}

// ---------- init ----------

function init() {
  seedIfEmpty();
  document.getElementById('newStickerBtn').addEventListener('click', () => {
    sessionStorage.setItem('gia.focusNewSticker', '1');
    if (location.hash === '#settings') route();
    else location.hash = '#settings';
  });
  window.addEventListener('hashchange', route);
  route();
}

document.addEventListener('DOMContentLoaded', init);
