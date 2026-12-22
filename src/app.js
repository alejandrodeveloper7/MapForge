// MapForge UI: owns state S and the DOM. Map math lives in engine.js (run in worker.js); 3D in viewer3d.js.
import { DEFAULTS, withDefaults, PIPELINES, OUTPUTS, baseName, rgbToHex, matchSlot, exportNames } from './engine.js';
import { createViewer, DEFAULT_SLOT } from './viewer3d.js';
import { newGuid, metaGuid, textureMeta, materialMeta, materialYAML, hasMaterial } from './unity.js';

const T = window.__TAURI__;
const IS_TAURI = !!(T && T.core);
const $ = (id) => document.getElementById(id);
const TEX_EXTS = ['png', 'jpg', 'jpeg', 'tga', 'bmp'];
const MODEL_EXTS = ['obj', 'fbx'];
const ext = (p) => String(p).split('.').pop().toLowerCase();
const sep = (p) => (p.includes('\\') ? '\\' : '/');
const dirOf = (p) => { const i = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/')); return i > 0 ? p.slice(0, i) : ''; };

/** Map tabs: id → label, and which preview buffer from the worker shows it. */
const MAPS = [
  { id: 'albedo', label: 'Albedo' }, { id: 'height', label: 'Height' }, { id: 'normal', label: 'Normal' },
  { id: 'ao', label: 'AO' }, { id: 'rough', label: 'Rough' }, { id: 'smooth', label: 'Smooth' }, { id: 'metal', label: 'Metal' },
];

/** Slider definitions. Sections map 1:1 to the engine settings (DEFAULTS). */
const SECTIONS = [
  { sec: 'height', title: 'Height', items: [
    { key: 'fine', label: 'Fine detail', min: 0, max: 1, step: 0.01 },
    { key: 'medium', label: 'Medium detail', min: 0, max: 1, step: 0.01 },
    { key: 'large', label: 'Large shapes', min: 0, max: 1, step: 0.01 },
    { key: 'delight', label: 'Remove lighting', min: 0, max: 1, step: 0.01, tip: 'Removes baked light and shadow gradients from the height' },
    { key: 'smooth', label: 'Smooth', min: 0, max: 1, step: 0.01 },
    { key: 'contrast', label: 'Contrast', min: 0, max: 1, step: 0.01 },
    { key: 'invert', label: 'Invert (dark = high)', check: true },
  ] },
  { sec: 'normal', title: 'Normal', items: [
    { key: 'strength', label: 'Strength', min: 0, max: 1, step: 0.01 },
    { key: 'flipY', label: 'Flip green (DirectX)', check: true, tip: 'Unity uses OpenGL (Y+). Only tick this for other engines.' },
  ] },
  { sec: 'ao', title: 'Ambient occlusion', items: [
    { key: 'radius', label: 'Radius', min: 0.05, max: 1, step: 0.01 },
    { key: 'strength', label: 'Strength', min: 0, max: 1, step: 0.01 },
    { key: 'model', label: 'From model', min: 0, max: 1, step: 0.01, needsModel: true, tip: 'Shadows baked from the shape of the 3D model (open a model first)' },
    { key: 'reach', label: 'Model reach', min: 0.02, max: 1, step: 0.01, needsModel: true, tip: 'How far away parts of the model still darken each other' },
  ] },
  { sec: 'rough', title: 'Roughness', items: [
    { key: 'base', label: 'Roughness', min: 0, max: 1, step: 0.01 },
    { key: 'variation', label: 'Bright = smooth', min: -1, max: 1, step: 0.01, tip: 'How much the texture brightness changes roughness. Negative: bright = rough.' },
    { key: 'cavity', label: 'Rough cavities', min: 0, max: 1, step: 0.01 },
  ] },
  { sec: 'metal', title: 'Metallic', picks: true, items: [
    { key: 'base', label: 'Base metallic', min: 0, max: 1, step: 0.01, tip: 'Metallic everywhere (1 for an all-metal prop)' },
    { key: 'tolerance', label: 'Tolerance', min: 0, max: 1, step: 0.01, needsPicks: true },
    { key: 'softness', label: 'Edge softness', min: 0, max: 1, step: 0.01, needsPicks: true },
    { key: 'value', label: 'Metal amount', min: 0, max: 1, step: 0.01, needsPicks: true },
    { key: 'roughness', label: 'Metal roughness', min: 0, max: 1, step: 0.01, needsPicks: true },
  ] },
];

/** One material slot (submesh material) of the model: its own texture, settings and preview maps. */
const newSlot = (id, name) => ({
  id, name,
  albedo: null,              // {rgba, w, h, name, path}
  settings: withDefaults(),
  preview: {},               // worker display buffers by map id + w, h
});

const S = {
  slots: [newSlot(DEFAULT_SLOT, 'Default')],
  active: 0,
  pipeline: 'urp',
  tab: 'albedo',
  view3d: 'lit',
  previewSize: 1024,
  tool: null,                // metal tools: null | 'pick' | 'paint' | 'erase'
  brush: Math.min(0.2, Math.max(0.002, +localStorage.getItem('mapforge.brush') || 0.02)), // radius, fraction of the longest side
  modelSerial: 0,            // bumps on every model load (model AO bakes are keyed on it)
  modelName: '',
  view: { zoom: 1, x: 0, y: 0, fit: true },
  exportFolder: '',
};
const cur = () => S.slots[S.active];
const slotById = (id) => S.slots.find((x) => x.id === id);
// S.albedo / S.settings / S.preview always mean the active slot's.
for (const k of ['albedo', 'settings', 'preview']) Object.defineProperty(S, k, { get: () => cur()[k], set: (v) => { cur()[k] = v; } });

// ---------- worker ----------
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
let reqId = 0, inFlight = null, exportResolve = null, lastStart = 0;
const pending = new Set(); // slot ids waiting for a preview (one request in flight, latest settings win)
worker.onmessage = (e) => {
  const m = e.data, sl = slotById(m.slot);
  if (m.type === 'albedoReady') {
    if (!sl || !sl.albedo) return;
    sl.preview = { w: m.w, h: m.h, albedo: m.rgba || sl.albedo.rgba };
    viewer.setAlbedo(sl.id, sl.preview.albedo, m.w, m.h);
    requestPreview(sl);
    scheduleBakes(50);
    if (sl === cur()) draw2d();
  } else if (m.type === 'preview') {
    inFlight = null;
    if (sl && !m.skipped) {
      const P = sl.preview;
      for (const k of ['height', 'normal', 'ao', 'rough', 'smooth', 'metal', 'orm']) if (m[k]) P[k] = m[k];
      if (m.normal) viewer.setNormal(sl.id, P.normal, P.w, P.h, sl.settings.normal.flipY);
      if (m.orm) viewer.setORM(sl.id, P.orm, P.w, P.h);
      syncSingle([sl]);
      if (sl === cur()) { draw2d(); $('statusR').textContent = `Preview ${P.w}×${P.h} · ${Math.round(performance.now() - lastStart)} ms`; }
      renderSlots();
    }
    pump();
  } else if (m.type === 'export') {
    exportResolve && exportResolve(m);
  } else if (m.type === 'error') {
    inFlight = null;
    toast('Error: ' + m.message, true);
    if (exportResolve) exportResolve(null);
    pump();
  }
};

function requestPreview(sl = cur()) {
  if (!sl || !sl.albedo) return;
  pending.add(sl.id);
  pump();
}
function pump() {
  if (inFlight) return;
  const id = pending.values().next().value;
  if (id === undefined) { $('busy').hidden = true; return; }
  pending.delete(id);
  const sl = slotById(id);
  if (!sl || !sl.albedo) return pump();
  inFlight = id; $('busy').hidden = false; lastStart = performance.now();
  worker.postMessage({ type: 'preview', id: ++reqId, slot: id, settings: sl.settings });
}

function sendAlbedo(sl = cur()) {
  sl.preview = {};
  worker.postMessage({ type: 'albedo', id: ++reqId, slot: sl.id, rgba: sl.albedo.rgba, w: sl.albedo.w, h: sl.albedo.h, previewSize: S.previewSize });
}

// ---------- 3D ----------
const viewer = createViewer($('view3d'), { background: getComputedStyle(document.documentElement).getPropertyValue('--view-bg').trim() });

/** 3D view mode, and the single map shown on each slot when the 3D view shows the selected map. */
function syncSingle(list = S.slots) {
  const mode = S.view3d === 'lit' ? 'lit' : S.tab === 'albedo' ? 'albedo' : S.tab;
  if (mode !== 'lit' && mode !== 'albedo') for (const sl of list) { const P = sl.preview; if (P[mode]) viewer.setSingle(sl.id, P[mode], P.w, P.h); }
  viewer.setView(mode);
}

// ---------- 2D view ----------
const cv = $('view2d'), ctx = cv.getContext('2d');
let bitmapKey = '', bitmap = null;
function currentBuffer() {
  const P = S.preview;
  if (!P.w) return null;
  return S.tab === 'albedo' ? P.albedo : P[S.tab];
}
function draw2d() {
  const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  cv.width = Math.max(1, Math.round(r.width * dpr)); cv.height = Math.max(1, Math.round(r.height * dpr));
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, cv.width, cv.height);
  const buf = currentBuffer(), P = S.preview;
  $('empty').hidden = !!S.albedo;
  if (!buf) return;
  const key = S.tab + ':' + P.w + ':' + (buf.__v || (buf.__v = Math.random()));
  if (key !== bitmapKey) {
    bitmap = document.createElement('canvas'); bitmap.width = P.w; bitmap.height = P.h;
    bitmap.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(buf.buffer, buf.byteOffset, P.w * P.h * 4), P.w, P.h), 0, 0);
    bitmapKey = key;
  }
  const v = S.view;
  if (v.fit) { v.zoom = Math.min(cv.width / P.w, cv.height / P.h) * 0.94; v.x = (cv.width - P.w * v.zoom) / 2; v.y = (cv.height - P.h * v.zoom) / 2; }
  ctx.imageSmoothingEnabled = v.zoom < 2;
  const tiles = S.settings.seamless ? 1 : 0; // show neighbours faintly for tiling textures
  for (let ty = -tiles; ty <= tiles; ty++) for (let tx = -tiles; tx <= tiles; tx++) {
    ctx.globalAlpha = tx || ty ? 0.35 : 1;
    ctx.drawImage(bitmap, v.x + tx * P.w * v.zoom, v.y + ty * P.h * v.zoom, P.w * v.zoom, P.h * v.zoom);
  }
  ctx.globalAlpha = 1;
  if (brushing() && cursor2d) { // brush outline at its real size
    const r = cv.getBoundingClientRect(), x = (cursor2d.x - r.left) * dpr, y = (cursor2d.y - r.top) * dpr;
    const rad = Math.max(2, S.brush * Math.max(P.w, P.h) * v.zoom);
    ctx.lineWidth = 1.5 * dpr;
    ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.beginPath(); ctx.arc(x, y, rad + dpr, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = S.tool === 'erase' ? '#ff8a8a' : '#ffffff'; ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.stroke();
  }
}
new ResizeObserver(() => draw2d()).observe(cv);

/** Canvas point → texture UV (0–1, v down) or null. */
function uvAt2d(clientX, clientY) {
  const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1, P = S.preview, v = S.view;
  if (!P.w) return null;
  const u = ((clientX - r.left) * dpr - v.x) / (P.w * v.zoom), w = ((clientY - r.top) * dpr - v.y) / (P.h * v.zoom);
  if (!S.settings.seamless && (u < 0 || u > 1 || w < 0 || w > 1)) return null;
  return { u: u - Math.floor(u), v: w - Math.floor(w) };
}

let drag = null, cursor2d = null;
const brushing = () => S.tool === 'paint' || S.tool === 'erase';
cv.addEventListener('pointerdown', (e) => {
  if (e.button === 0 && S.tool === 'pick') { const uv = uvAt2d(e.clientX, e.clientY); if (uv) addPick(uv); return; }
  if (e.button === 0 && brushing()) {
    const uv = uvAt2d(e.clientX, e.clientY); if (!uv) return;
    beginStroke(); strokePoint(uv, Infinity); cv.setPointerCapture(e.pointerId); return;
  }
  drag = { x: e.clientX, y: e.clientY, vx: S.view.x, vy: S.view.y }; cv.setPointerCapture(e.pointerId); cv.classList.add('drag');
});
cv.addEventListener('pointerleave', () => { cursor2d = null; if (brushing()) draw2d(); });
cv.addEventListener('pointermove', (e) => {
  if (brushing()) { cursor2d = { x: e.clientX, y: e.clientY }; if (stroke) { const uv = uvAt2d(e.clientX, e.clientY); if (uv) strokePoint(uv, 0.5); } draw2d(); }
  if (!drag) return;
  const dpr = window.devicePixelRatio || 1;
  S.view.fit = false; S.view.x = drag.vx + (e.clientX - drag.x) * dpr; S.view.y = drag.vy + (e.clientY - drag.y) * dpr; draw2d();
});
cv.addEventListener('pointerup', () => { drag = null; endStroke(); cv.classList.remove('drag'); });
cv.addEventListener('contextmenu', (e) => e.preventDefault()); // right drag pans while a brush is on
cv.addEventListener('wheel', (e) => {
  e.preventDefault();
  const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1, mx = (e.clientX - r.left) * dpr, my = (e.clientY - r.top) * dpr;
  const k = Math.exp(-e.deltaY * 0.0015), v = S.view;
  v.fit = false; v.x = mx - (mx - v.x) * k; v.y = my - (my - v.y) * k; v.zoom *= k; draw2d();
}, { passive: false });
cv.addEventListener('dblclick', () => { S.view.fit = true; draw2d(); });

// 3D view: pick or paint on the model. A press on empty space still orbits the camera.
$('view3d').addEventListener('pointerdown', (e) => {
  if (!S.tool || e.button !== 0) return;
  const hit = viewer.pick(e.clientX, e.clientY);
  if (!hit) return;
  e.stopPropagation();
  const i = S.slots.findIndex((x) => x.id === hit.slot);
  if (i >= 0 && i !== S.active) selectSlot(i); // a click on another material switches to it
  if (!S.albedo) { toast('This material has no texture yet.', true); return; }
  if (S.tool === 'pick') { addPick(hit); return; }
  viewer.setOrbit(false);
  beginStroke(hit.slot); strokePoint(hit, Infinity);
  $('view3d').setPointerCapture(e.pointerId);
}, true);
$('view3d').addEventListener('pointermove', (e) => {
  if (!stroke || !stroke.slot) return;
  const hit = viewer.pick(e.clientX, e.clientY);
  // Only join points that are close in UV space: a jump means another UV island, not a line across the texture.
  if (hit && hit.slot === stroke.slot) strokePoint(hit, stroke.r * 6);
});
for (const ev of ['pointerup', 'pointercancel']) $('view3d').addEventListener(ev, () => { if (stroke && stroke.slot) { endStroke(); viewer.setOrbit(true); } });

// ---------- tabs / segments ----------
function buildTabs() {
  $('mapTabs').innerHTML = '';
  for (const m of MAPS) {
    const b = document.createElement('button');
    b.textContent = m.label; b.dataset.tab = m.id; b.classList.toggle('on', m.id === S.tab);
    b.onclick = () => { S.tab = m.id; for (const x of $('mapTabs').children) x.classList.toggle('on', x.dataset.tab === m.id); syncSingle(); draw2d(); };
    $('mapTabs').appendChild(b);
  }
}

function segment(id, attr, onPick) {
  const seg = $(id);
  seg.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    for (const x of seg.children) x.classList.toggle('on', x === b);
    onPick(b.dataset[attr]);
  });
}
segment('shapeSeg', 'shape', (s) => viewer.setShape(s));
segment('view3dSeg', 'v', (v) => { S.view3d = v; syncSingle(); });
segment('resSeg', 'res', (r) => { S.previewSize = +r; for (const sl of S.slots) if (sl.albedo) sendAlbedo(sl); });
segment('pipeSeg', 'pipe', (p) => { S.pipeline = p; renderOutputs(); });

function buildPipelines() {
  $('pipeSeg').innerHTML = '';
  for (const [id, p] of Object.entries(PIPELINES)) {
    const b = document.createElement('button'); b.dataset.pipe = id; b.textContent = p.label; b.classList.toggle('on', id === S.pipeline);
    $('pipeSeg').appendChild(b);
  }
  renderOutputs();
}

function outputLines(list, name) {
  list.innerHTML = '';
  for (const id of PIPELINES[S.pipeline].outputs) {
    const o = OUTPUTS[id], li = document.createElement('li');
    const b = document.createElement('b'); b.textContent = (name || 'Name') + o.suffix + '.png';
    const hint = document.createElement('span'); hint.textContent = o.hint;
    li.append(b, document.createElement('br'), hint);
    list.appendChild(li);
  }
}
function addLine(list, file, hint) {
  const li = document.createElement('li'), b = document.createElement('b'), h = document.createElement('span');
  b.textContent = file; h.textContent = hint;
  li.append(b, document.createElement('br'), h); list.appendChild(li);
}
function renderOutputs() { outputLines($('outList'), S.albedo ? baseName(S.albedo.name) : ''); }

// ---------- sliders ----------
const fmt = (it, v) => (it.min < 0 ? (v > 0 ? '+' : '') : '') + Number(v).toFixed(2);
function buildSliders() {
  const root = $('sliders'); root.innerHTML = '';
  for (const sec of SECTIONS) {
    const box = document.createElement('div'); box.className = 'section';
    const head = document.createElement('div'); head.className = 'sec-head';
    const t = document.createElement('span'); t.textContent = sec.title;
    const rs = document.createElement('button'); rs.textContent = 'Reset'; rs.title = 'Reset this section';
    rs.onclick = () => {
      const { picks, strokes } = S.settings.metal;
      S.settings[sec.sec] = JSON.parse(JSON.stringify(DEFAULTS[sec.sec]));
      if (sec.sec === 'metal') Object.assign(S.settings.metal, { picks, strokes }); // cleared on their own, not by Reset
      syncControls(); changed();
    };
    head.append(t, rs); box.appendChild(head);
    if (sec.picks) box.appendChild(buildPicks());
    for (const it of sec.items) {
      const row = document.createElement(it.check ? 'label' : 'div');
      if (it.tip) row.title = it.tip;
      if (it.check) {
        row.className = 'check';
        const c = document.createElement('input'); c.type = 'checkbox'; c.dataset.sec = sec.sec; c.dataset.key = it.key;
        c.onchange = () => { S.settings[sec.sec][it.key] = c.checked; changed(); };
        row.append(c, document.createTextNode(' ' + it.label));
      } else {
        row.className = 'srow'; if (it.needsPicks) row.dataset.needsPicks = '1'; if (it.needsModel) row.dataset.needsModel = '1';
        const lab = document.createElement('span'); lab.className = 'lab'; lab.textContent = it.label;
        const r = document.createElement('input'); r.type = 'range'; r.min = it.min; r.max = it.max; r.step = it.step; r.dataset.sec = sec.sec; r.dataset.key = it.key;
        const val = document.createElement('span'); val.className = 'val';
        r.oninput = () => { S.settings[sec.sec][it.key] = +r.value; val.textContent = fmt(it, r.value); changed(); };
        r.ondblclick = () => { S.settings[sec.sec][it.key] = DEFAULTS[sec.sec][it.key]; syncControls(); changed(); };
        r._val = val; r._it = it;
        row.append(lab, r, val);
      }
      box.appendChild(row);
    }
    root.appendChild(box);
  }
  syncControls();
}

function buildPicks() {
  const wrap = document.createElement('div'); wrap.className = 'picks-box'; wrap.id = 'picks';
  return wrap;
}

/** Metal tools: pick colors, paint, erase. The hint sits right under the buttons while a tool is on. */
const TOOLS = [
  { id: 'pick', icon: 'ic-pick', label: 'Pick color', key: 'P', hint: 'Click the metal parts on the model or on the texture. Esc to stop.' },
  { id: 'paint', icon: 'ic-brush', label: 'Paint', key: 'B', hint: 'Drag on the model or the texture to paint metal. Ctrl+Z undoes, Esc stops. Right-drag pans the texture.' },
  { id: 'erase', icon: 'ic-erase', label: 'Erase', key: 'E', hint: 'Drag to remove metal, also where a picked color made it metal. Ctrl+Z undoes, Esc stops.' },
];
function renderPicks() {
  const wrap = $('picks'); if (!wrap) return;
  wrap.innerHTML = '';
  const m = S.settings.metal;
  const row = document.createElement('div'); row.className = 'tools';
  for (const t of TOOLS) {
    const b = document.createElement('button'); b.dataset.tool = t.id;
    b.innerHTML = `<i class="ic ${t.icon}"></i>`; b.append(t.label);
    b.title = `${t.hint.split('.')[0]} (${t.key})`;
    b.classList.toggle('on-toggle', S.tool === t.id);
    b.disabled = !S.albedo;
    b.onclick = () => setTool(S.tool === t.id ? null : t.id);
    row.appendChild(b);
  }
  wrap.appendChild(row);
  const tool = TOOLS.find((t) => t.id === S.tool);
  if (tool) { const h = document.createElement('div'); h.className = 'tool-hint'; h.textContent = tool.hint; wrap.appendChild(h); }
  if (brushing()) {
    const r = document.createElement('div'); r.className = 'srow';
    const lab = document.createElement('span'); lab.className = 'lab'; lab.textContent = 'Brush size';
    const inp = document.createElement('input'); inp.type = 'range'; inp.min = 0.003; inp.max = 0.15; inp.step = 0.001; inp.value = S.brush;
    const val = document.createElement('span'); val.className = 'val'; val.textContent = (S.brush * 100).toFixed(1) + '%';
    inp.oninput = () => { S.brush = +inp.value; val.textContent = (S.brush * 100).toFixed(1) + '%'; localStorage.setItem('mapforge.brush', S.brush); draw2d(); };
    r.title = 'Brush radius, as a share of the texture size';
    r.append(lab, inp, val); wrap.appendChild(r);
  }
  if (m.picks.length) {
    const sw = document.createElement('div'); sw.className = 'picks';
    m.picks.forEach((c, i) => {
      const b = document.createElement('button'); b.className = 'pick'; b.style.background = rgbToHex(...c); b.title = rgbToHex(...c) + ' · click to remove';
      b.onclick = () => { m.picks.splice(i, 1); renderPicks(); changed(); };
      sw.appendChild(b);
    });
    wrap.appendChild(sw);
  }
  if (m.strokes.length) {
    const st = document.createElement('div'); st.className = 'strokes';
    const t = document.createElement('span'); t.textContent = `${m.strokes.length} brush stroke${m.strokes.length > 1 ? 's' : ''}`;
    const undo = document.createElement('button'); undo.textContent = 'Undo'; undo.title = 'Remove the last stroke (Ctrl+Z)'; undo.onclick = undoStroke;
    const clr = document.createElement('button'); clr.textContent = 'Clear'; clr.title = 'Remove every brush stroke of this material';
    clr.onclick = () => { m.strokes = []; renderPicks(); changed(); };
    st.append(t, undo, clr); wrap.appendChild(st);
  }
  const none = !m.picks.length;
  for (const r of document.querySelectorAll('[data-needs-picks]')) r.classList.toggle('off', none && !m.strokes.length);
  for (const r of document.querySelectorAll('[data-needs-model]')) r.classList.toggle('off', !viewer.hasModel);
}

function syncControls() {
  for (const el of $('sliders').querySelectorAll('input')) {
    const v = S.settings[el.dataset.sec][el.dataset.key];
    if (el.type === 'checkbox') el.checked = v; else { el.value = v; el._val.textContent = fmt(el._it, v); }
  }
  $('chkSeamless').checked = S.settings.seamless;
  renderPicks();
}

function setTool(t) {
  S.tool = t && S.albedo ? t : null;
  if (!brushing()) cursor2d = null;
  cv.classList.toggle('picking', S.tool === 'pick'); cv.classList.toggle('brush', brushing());
  $('view3d').classList.toggle('picking', !!S.tool);
  renderPicks(); draw2d();
}

// ---------- brush strokes (metal mask) ----------
// A stroke is stored in the slot's settings (metal.strokes) as UV points, so it works at any resolution (D-016).
let stroke = null;
function beginStroke(slotId = null) {
  stroke = { m: S.tool === 'paint' ? 1 : 0, r: S.brush, p: [], slot: slotId };
  S.settings.metal.strokes.push(stroke);
}
/** Add a point; fill the gap to the last one with stamps a third of the radius apart if it is within `join`. */
function strokePoint(uv, join) {
  const p = stroke.p, n = p.length;
  if (n) {
    const du = uv.u - p[n - 2], dv = uv.v - p[n - 1], d = Math.hypot(du, dv), step = stroke.r / 3;
    if (d < step * 0.5) return;
    if (d <= join) for (let t = step; t < d; t += step) p.push(p[n - 2] + (du * t) / d, p[n - 1] + (dv * t) / d);
  }
  p.push(uv.u, uv.v);
  changed();
}
function endStroke() {
  if (!stroke) return;
  delete stroke.slot;
  stroke = null;
  renderPicks();
}
function undoStroke() {
  if (!S.settings.metal.strokes.length) return;
  S.settings.metal.strokes.pop(); renderPicks(); changed();
}

function addPick(uv) {
  const a = S.albedo, x = Math.min(a.w - 1, Math.floor(uv.u * a.w)), y = Math.min(a.h - 1, Math.floor(uv.v * a.h));
  // average a 3×3 block so one noisy pixel does not decide the color
  let r = 0, g = 0, b = 0, c = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const xx = Math.min(a.w - 1, Math.max(0, x + i)), yy = Math.min(a.h - 1, Math.max(0, y + j)), o = (yy * a.w + xx) * 4;
    r += a.rgba[o]; g += a.rgba[o + 1]; b += a.rgba[o + 2]; c++;
  }
  S.settings.metal.picks.push([Math.round(r / c), Math.round(g / c), Math.round(b / c)]);
  renderPicks(); changed();
}

// ---------- model AO (baked on the GPU by the viewer, mixed in by the engine) ----------
let bakeTimer = 0;
function scheduleBakes(delay = 250) { clearTimeout(bakeTimer); bakeTimer = setTimeout(runBakes, delay); }
/** Bake size: the texture's aspect, longest side 1024 at most (AO from the shape is soft, the engine scales it). */
function bakeSize(a) { const k = Math.min(1, 1024 / Math.max(a.w, a.h)); return [Math.max(1, Math.round(a.w * k)), Math.max(1, Math.round(a.h * k))]; }
/** Bake every textured slot whose model, size or reach changed since its last bake. */
function runBakes() {
  clearTimeout(bakeTimer);
  if (!viewer.hasModel) return;
  for (const sl of S.slots) {
    if (!sl.albedo || !(sl.settings.ao.model > 0)) continue;
    const [w, h] = bakeSize(sl.albedo), key = `${S.modelSerial}:${w}x${h}:${sl.settings.ao.reach}`;
    if (sl.bakeKey === key) continue;
    sl.bakeKey = key;
    try {
      const t0 = performance.now(), ao = viewer.bakeAO(sl.id, w, h, { reach: sl.settings.ao.reach });
      worker.postMessage({ type: 'modelAO', slot: sl.id, ao }, ao ? [ao.data.buffer, ao.cover.buffer] : []);
      requestPreview(sl);
      status(`Model AO baked${S.slots.length > 1 ? ' for ' + sl.name : ''} · ${Math.round(performance.now() - t0)} ms`);
    } catch (err) { toast('Could not bake the model AO: ' + (err.message || err), true); }
  }
}

let changeRaf = 0;
function changed() {
  scheduleBakes();
  if (changeRaf) return;
  changeRaf = requestAnimationFrame(() => { changeRaf = 0; requestPreview(); draw2d(); });
}

// ---------- scene controls ----------
$('slLight').oninput = (e) => { viewer.setLight(+e.target.value); $('vLight').textContent = e.target.value + '°'; };
$('slEnv').oninput = (e) => { viewer.setEnvironment(+e.target.value); $('vEnv').textContent = (+e.target.value).toFixed(2); };
$('slTile').oninput = (e) => { viewer.setRepeat(+e.target.value); $('vTile').textContent = e.target.value + '×'; };
$('chkSeamless').onchange = (e) => { S.settings.seamless = e.target.checked; changed(); };
$('btnCam').onclick = () => viewer.resetCamera();

// ---------- loading ----------
/** Binary IPC answers arrive as an ArrayBuffer (or a number array in older runtimes). */
function toArrayBuffer(buf) { return buf instanceof ArrayBuffer ? buf : new Uint8Array(buf).buffer; }

async function readRGBA(src) {
  if (typeof src === 'string') {
    const ab = toArrayBuffer(await T.core.invoke('load_image', { path: src })), dv = new DataView(ab);
    const w = dv.getUint32(0, true), h = dv.getUint32(4, true);
    return { w, h, rgba: new Uint8ClampedArray(ab, 8, w * h * 4) };
  }
  const bmp = await createImageBitmap(src);
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  const g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
  return { w: bmp.width, h: bmp.height, rgba: g.getImageData(0, 0, bmp.width, bmp.height).data };
}

async function openTexture(src, sl = cur()) {
  try {
    const name = typeof src === 'string' ? src.split(/[\\/]/).pop() : src.name;
    status(`Loading ${name}…`);
    const img = await readRGBA(src);
    sl.albedo = { ...img, name, path: typeof src === 'string' ? src : '' };
    if (sl.albedo.path) S.exportFolder = dirOf(sl.albedo.path);
    if (sl === cur()) S.view.fit = true;
    $('btnExport').disabled = false;
    renderSlots(); renderTexInfo(); renderOutputs(); renderPicks();
    sendAlbedo(sl);
    status(`${name} · ${img.w}×${img.h}` + (S.slots.length > 1 ? ` → ${sl.name}` : ''));
  } catch (err) { toast('Could not open the texture: ' + (err.message || err), true); status(''); }
}

/** Several textures at once (drop): each goes to the material whose name it contains, else to an empty one. */
function openTextures(list) {
  if (list.length === 1) return openTexture(list[0]);
  const taken = new Set();
  for (const src of list) {
    const name = typeof src === 'string' ? src : src.name;
    const i = matchSlot(name, S.slots.map((x, k) => ({ name: x.name, hasTexture: !!x.albedo || taken.has(k) })));
    const k = i >= 0 ? i : S.active;
    taken.add(k);
    openTexture(src, S.slots[k]);
  }
}

/** Draw an albedo into a small canvas, letterboxed. */
function drawThumbInto(c, a) {
  const g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  if (!a) return;
  const tmp = document.createElement('canvas'); tmp.width = a.w; tmp.height = a.h;
  tmp.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(a.rgba.buffer, a.rgba.byteOffset, a.w * a.h * 4), a.w, a.h), 0, 0);
  const k = Math.min(c.width / a.w, c.height / a.h);
  g.drawImage(tmp, (c.width - a.w * k) / 2, (c.height - a.h * k) / 2, a.w * k, a.h * k);
}

function renderTexInfo() {
  const a = S.albedo;
  $('texTitle').textContent = S.slots.length > 1 ? `Texture · ${cur().name}` : 'Texture';
  $('texName').textContent = a ? a.name : 'No texture';
  $('texName').title = a ? a.path || a.name : '';
  $('texSize').textContent = a ? `${a.w} × ${a.h}` : 'PNG, JPG, TGA, BMP';
  drawThumbInto($('texThumb'), a);
}

/** Materials list (only shown when the model has more than one). */
function renderSlots() {
  const many = S.slots.length > 1;
  $('matCard').hidden = !many;
  $('matCount').textContent = S.slots.length;
  const list = $('matList'); list.innerHTML = '';
  S.slots.forEach((sl, i) => {
    const row = document.createElement('div'); row.className = 'mat' + (i === S.active ? ' on' : '');
    const c = document.createElement('canvas'); c.width = 28; c.height = 28; drawThumbInto(c, sl.albedo);
    const txt = document.createElement('div'); txt.className = 'txt';
    const nm = document.createElement('div'); nm.className = 'nm'; nm.textContent = sl.name;
    const sz = document.createElement('div'); sz.className = 'sz'; sz.textContent = sl.albedo ? sl.albedo.name : 'No texture';
    txt.append(nm, sz); row.append(c, txt);
    row.onclick = () => selectSlot(i);
    list.appendChild(row);
  });
  $('btnExport').disabled = !S.slots.some((x) => x.albedo);
}

function selectSlot(i) {
  if (i === S.active || !S.slots[i]) return;
  S.active = i;
  viewer.setActiveSlot(cur().id);
  S.view.fit = true;
  renderSlots(); renderTexInfo(); renderOutputs(); syncControls(); draw2d();
}

$('btnCopyAll').onclick = () => {
  const src = cur().settings;
  for (const sl of S.slots) {
    if (sl === cur()) continue;
    const { picks, strokes } = sl.settings.metal; // picked colors and brush strokes belong to each texture
    sl.settings = withDefaults(JSON.parse(JSON.stringify(src)));
    Object.assign(sl.settings.metal, { picks, strokes });
    requestPreview(sl);
  }
  toast(`Settings copied to ${S.slots.length - 1} material${S.slots.length > 2 ? 's' : ''} (metal colors and brush strokes kept).`);
};

async function openModel(src) {
  try {
    const name = typeof src === 'string' ? src.split(/[\\/]/).pop() : src.name;
    let info;
    if (ext(name) === 'fbx') {
      const buf = typeof src === 'string' ? toArrayBuffer(await T.core.invoke('read_bytes', { path: src })) : await src.arrayBuffer();
      info = viewer.loadFBX(buf);
    } else {
      info = viewer.loadOBJ(typeof src === 'string' ? await T.core.invoke('read_text', { path: src }) : await src.text());
    }
    S.modelName = name;
    S.modelSerial++;
    setSlots(info.slots);
    scheduleBakes(50);
    const mb = $('shapeSeg').querySelector('[data-shape=model]');
    mb.disabled = false; mb.title = name;
    for (const x of $('shapeSeg').children) x.classList.toggle('on', x === mb);
    $('modelInfo').textContent = `${name} · ${info.meshes} mesh${info.meshes > 1 ? 'es' : ''} · ${info.slots.length} material${info.slots.length > 1 ? 's' : ''}`;
    if (!info.hasUV) toast('This model has no UVs, so the texture cannot be mapped onto it.', true);
  } catch (err) { toast('Could not open the model: ' + (err.message || err), true); }
}

/**
 * New model → new material slots. A slot keeps the texture and settings of the old slot with the same
 * name; a lone old slot (no model before) hands its texture to the first new slot.
 */
function setSlots(list) {
  const old = S.slots, activeName = cur().name;
  for (const sl of old) worker.postMessage({ type: 'drop', slot: sl.id });
  viewer.clearSlots();
  S.slots = list.map(({ id, name }, k) => {
    const prev = old.find((o) => o.name === name) || (old.length === 1 && k === 0 ? old[0] : null);
    const sl = newSlot(id, name);
    if (prev) { sl.albedo = prev.albedo; sl.settings = prev.settings; }
    return sl;
  });
  S.active = Math.max(0, S.slots.findIndex((x) => x.name === activeName));
  viewer.setActiveSlot(cur().id);
  for (const sl of S.slots) if (sl.albedo) sendAlbedo(sl);
  pending.clear();
  renderSlots(); renderTexInfo(); renderOutputs(); syncControls(); draw2d();
}

/** Files from a dialog or a drop: models first (they define the materials), then textures. */
async function routeOpen(list) {
  const kind = (src) => ext(typeof src === 'string' ? src : src.name);
  const models = list.filter((f) => MODEL_EXTS.includes(kind(f))), textures = list.filter((f) => TEX_EXTS.includes(kind(f)));
  for (const f of list) if (!MODEL_EXTS.includes(kind(f)) && !TEX_EXTS.includes(kind(f))) toast(`Unsupported file type: .${kind(f)}`, true);
  if (models.length) await openModel(models[models.length - 1]);
  if (textures.length) openTextures(textures);
}

async function browseTexture() {
  if (!IS_TAURI) return $('fileTexture').click();
  const p = await T.dialog.open({ filters: [{ name: 'Textures', extensions: TEX_EXTS }] });
  if (p) openTexture(p);
}
$('texInfo').onclick = browseTexture;
async function browseModel() {
  if (!IS_TAURI) return $('fileModel').click();
  const p = await T.dialog.open({ filters: [{ name: 'Models', extensions: MODEL_EXTS }] });
  if (p) openModel(p);
}
$('btnTexture').onclick = browseTexture;
$('emptyBrowse').onclick = (e) => { e.preventDefault(); browseTexture(); };
$('dropCard').onclick = (e) => { if (e.target.id !== 'emptyBrowse') browseTexture(); };
$('btnModel').onclick = browseModel;
$('fileTexture').onchange = (e) => { if (e.target.files.length) openTextures([...e.target.files]); e.target.value = ''; };
$('fileModel').onchange = (e) => { if (e.target.files[0]) openModel(e.target.files[0]); e.target.value = ''; };

// drag & drop
const overlay = $('dropOverlay');
if (IS_TAURI) {
  T.webview.getCurrentWebview().onDragDropEvent((ev) => {
    const p = ev.payload;
    if (p.type === 'enter' || p.type === 'over') overlay.classList.add('show');
    else if (p.type === 'leave') overlay.classList.remove('show');
    else if (p.type === 'drop') { overlay.classList.remove('show'); routeOpen(p.paths); }
  });
} else {
  window.addEventListener('dragover', (e) => { e.preventDefault(); overlay.classList.add('show'); });
  window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) overlay.classList.remove('show'); });
  window.addEventListener('drop', (e) => { e.preventDefault(); overlay.classList.remove('show'); routeOpen([...e.dataTransfer.files]); });
}

// ---------- export ----------
/** Slots that will be exported (those with a texture) and their default names. */
function exportSlots() {
  const list = S.slots.filter((x) => x.albedo);
  const names = exportNames(list.map((x) => ({ name: x.name, texture: x.albedo.name })));
  return list.map((sl, i) => ({ sl, name: names[i] }));
}

function openExport() {
  const list = exportSlots();
  if (!list.length) return;
  $('exFolder').value = S.exportFolder;
  $('exFolder').parentElement.parentElement.hidden = !IS_TAURI;
  $('exNote').textContent = PIPELINES[S.pipeline].label + (list.length > 1 ? ` · ${list.length} materials` : ` · ${list[0].sl.albedo.w}×${list[0].sl.albedo.h}`);
  const box = $('exSlots'); box.innerHTML = '';
  for (const { sl, name } of list) {
    const f = document.createElement('div'); f.className = 'field';
    const lab = document.createElement('label'); lab.textContent = list.length > 1 ? `Name · ${sl.name}` : 'Name';
    const inp = document.createElement('input'); inp.spellcheck = false; inp.value = name; inp.dataset.slot = sl.id;
    const ul = document.createElement('ul'); ul.className = 'outputs files';
    const lines = () => { outputLines(ul, inp.value); if ($('exUnity').checked && hasMaterial(S.pipeline)) addLine(ul, inp.value + '.mat', `${PIPELINES[S.pipeline].label} material, maps linked`); };
    inp.oninput = lines; inp._lines = lines;
    lines();
    f.append(lab, inp, ul); box.appendChild(f);
  }
  $('exportModal').hidden = false;
}
$('btnExport').onclick = openExport;
$('exUnity').onchange = () => { for (const inp of $('exSlots').querySelectorAll('input[data-slot]')) inp._lines(); localStorage.setItem('mapforge.unityFiles', $('exUnity').checked ? '1' : '0'); };
$('exUnity').checked = localStorage.getItem('mapforge.unityFiles') !== '0';
$('exCancel').onclick = () => { if (!exporting) $('exportModal').hidden = true; };
$('exPick').onclick = async () => { const d = await T.dialog.open({ directory: true, defaultPath: S.exportFolder || undefined }); if (d) { S.exportFolder = d; $('exFolder').value = d; } };

/** Busy state of the Export button: spinner + progress text, or back to normal. */
let exporting = false;
function setExporting(text) {
  exporting = !!text;
  const b = $('exGo');
  b.disabled = exporting; $('exCancel').disabled = exporting; $('btnExport').classList.toggle('loading', exporting);
  b.classList.toggle('loading', exporting);
  b.querySelector('.label').textContent = text || 'Export';
}

function rawBody(w, h, data) {
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  const body = new Uint8Array(8 + bytes.length), dv = new DataView(body.buffer);
  dv.setUint32(0, w, true); dv.setUint32(4, h, true); body.set(bytes, 8);
  return body;
}

/** Browser fallback (dev only): download through a canvas. 16-bit height is saved as 8-bit there. */
function download(name, w, h, f) {
  let rgba = f.data;
  if (f.format === 'gray16') { rgba = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) { const v = f.data[i] >> 8; rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = v; rgba[i * 4 + 3] = 255; } }
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, w * h * 4), w, h), 0, 0);
  c.toBlob((b) => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); });
}

// ---------- Unity files (.meta + material) ----------
const guid = () => newGuid(crypto.getRandomValues(new Uint8Array(16)));
const exists = (path) => (IS_TAURI ? T.core.invoke('file_exists', { path }) : Promise.resolve(false));
const readGuid = async (metaPath) => ((await exists(metaPath)) ? metaGuid(await T.core.invoke('read_text', { path: metaPath })) : null);

/** Text file: written in the app, downloaded in a plain browser. */
async function writeText(folder, file, text) {
  if (!IS_TAURI) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text])); a.download = file; a.click(); return; }
  await T.core.invoke('write_text', { path: folder + sep(folder) + file, text });
}

/**
 * Write the .meta of one exported map, keeping the GUID of a .meta that is already there (so materials that
 * use the file stay linked). Returns the GUID. A map that was skipped keeps its .meta untouched.
 */
async function writeTextureMeta(folder, file, id, w, h, skippedPng) {
  const metaPath = folder + sep(folder) + file + '.meta';
  const old = IS_TAURI ? await readGuid(metaPath) : null;
  if (skippedPng && old) return old;
  const g = old || guid();
  await writeText(folder, file + '.meta', textureMeta(g, id, w, h));
  return g;
}

/** GUID of the albedo: from its .meta, or a new .meta when the albedo sits in the export folder. Else null. */
async function albedoGuid(sl, folder) {
  const p = sl.albedo.path;
  if (!IS_TAURI || !p) return null;
  const old = await readGuid(p + '.meta');
  if (old) return old;
  const same = (x) => x.replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase(); // Windows paths
  if (same(dirOf(p)) !== same(folder)) return null;
  const g = guid();
  await T.core.invoke('write_text', { path: p + '.meta', text: textureMeta(g, 'albedo', sl.albedo.w, sl.albedo.h) });
  return g;
}

$('exGo').onclick = async () => {
  const folder = $('exFolder').value.trim();
  if (IS_TAURI && !folder) { toast('Choose a folder first.', true); return; }
  const jobs = [...$('exSlots').querySelectorAll('input[data-slot]')].map((inp) => ({ sl: slotById(inp.dataset.slot), name: inp.value.trim() }));
  const unity = $('exUnity').checked, overwrite = $('exOverwrite').checked;
  let written = 0, skipped = 0, mats = 0, noAlbedo = 0;
  runBakes(); // a reach change may still be waiting for its bake
  try {
    for (let n = 0; n < jobs.length; n++) {
      const { sl } = jobs[n], name = jobs[n].name || baseName(sl.albedo.name);
      setExporting(jobs.length > 1 ? `Exporting ${n + 1}/${jobs.length}…` : 'Exporting…');
      const result = await new Promise((resolve) => {
        exportResolve = resolve;
        worker.postMessage({ type: 'export', id: ++reqId, slot: sl.id, settings: sl.settings, pipeline: S.pipeline });
      });
      exportResolve = null;
      if (!result) return;
      const guids = {};
      for (const f of result.files) {
        const file = name + OUTPUTS[f.id].suffix + '.png';
        let skip = false;
        if (!IS_TAURI) download(file, result.w, result.h, f);
        else {
          const path = folder + sep(folder) + file;
          skip = !overwrite && await T.core.invoke('file_exists', { path });
          if (!skip) await T.core.invoke('save_png', rawBody(result.w, result.h, f.data), { headers: { 'x-path': encodeURIComponent(path), 'x-format': f.format } });
        }
        if (skip) skipped++; else written++;
        if (unity) guids[f.id] = await writeTextureMeta(folder, file, f.id, result.w, result.h, skip);
      }
      if (unity && hasMaterial(S.pipeline)) {
        guids.albedo = await albedoGuid(sl, folder);
        if (!guids.albedo) noAlbedo++;
        const mat = name + '.mat';
        if (overwrite || !(await exists(folder + sep(folder) + mat))) {
          const matGuid = (IS_TAURI && await readGuid(folder + sep(folder) + mat + '.meta')) || guid();
          await writeText(folder, mat, materialYAML(S.pipeline, name, guids));
          await writeText(folder, mat + '.meta', materialMeta(matGuid));
          mats++;
        }
      }
    }
    S.exportFolder = folder;
    $('exportModal').hidden = true;
    toast(`Exported ${written} map${written === 1 ? '' : 's'}` + (mats ? ` and ${mats} material${mats === 1 ? '' : 's'}` : '')
      + (skipped ? ` · ${skipped} skipped (already exist)` : '') + '.'
      + (noAlbedo ? ' The albedo is in another folder without a .meta: assign Base Map in Unity.' : ''), noAlbedo > 0);
  } catch (err) { toast('Export failed: ' + (err.message || err), true); }
  finally { setExporting(null); }
};

// ---------- presets ----------
function presetJSON() { return JSON.stringify({ app: 'MapForge', version: 1, pipeline: S.pipeline, settings: S.settings }, null, 2); }
function applyPreset(text) {
  try {
    const p = JSON.parse(text);
    S.settings = withDefaults(p.settings || {});
    if (PIPELINES[p.pipeline]) { S.pipeline = p.pipeline; buildPipelines(); }
    syncControls(); changed(); toast('Preset loaded.');
  } catch { toast('That file is not a MapForge preset.', true); }
}
$('btnSavePreset').onclick = async () => {
  const fileName = (S.albedo ? baseName(S.albedo.name) : 'mapforge') + '.mapforge.json';
  if (!IS_TAURI) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([presetJSON()])); a.download = fileName; a.click(); return; }
  const p = await T.dialog.save({ defaultPath: fileName, filters: [{ name: 'MapForge preset', extensions: ['json'] }] });
  if (p) { await T.core.invoke('write_text', { path: p, text: presetJSON() }); toast('Preset saved.'); }
};
$('btnLoadPreset').onclick = async () => {
  if (!IS_TAURI) return $('filePreset').click();
  const p = await T.dialog.open({ filters: [{ name: 'MapForge preset', extensions: ['json'] }] });
  if (p) applyPreset(await T.core.invoke('read_text', { path: p }));
};
$('filePreset').onchange = async (e) => { if (e.target.files[0]) applyPreset(await e.target.files[0].text()); e.target.value = ''; };
$('btnResetAll').onclick = () => { S.settings = withDefaults(); syncControls(); changed(); };

// ---------- splitter between the 3D and 2D views ----------
const SPLIT_KEY = 'mapforge.split';
function setSplit(f) {
  f = Math.min(0.85, Math.max(0.15, f));
  $('pane3d').style.flex = `${f} 1 0`; $('pane2d').style.flex = `${1 - f} 1 0`;
  return f;
}
function initSplitter() {
  const bar = $('splitter'), center = bar.parentElement;
  setSplit(+localStorage.getItem(SPLIT_KEY) || 0.5);
  let dragging = false;
  bar.addEventListener('pointerdown', (e) => { dragging = true; bar.setPointerCapture(e.pointerId); bar.classList.add('drag'); document.body.classList.add('resizing'); });
  bar.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const r = center.getBoundingClientRect();
    localStorage.setItem(SPLIT_KEY, setSplit((e.clientX - r.left) / r.width));
  });
  const end = () => { dragging = false; bar.classList.remove('drag'); document.body.classList.remove('resizing'); };
  bar.addEventListener('pointerup', end); bar.addEventListener('pointercancel', end);
  bar.addEventListener('dblclick', () => { localStorage.setItem(SPLIT_KEY, setSplit(0.5)); });
}

// ---------- misc ----------
let toastTimer = 0;
function toast(msg, err = false) {
  const t = $('toast'); t.textContent = msg; t.classList.toggle('err', err); t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, err ? 6000 : 3000);
}
function status(msg) { $('statusL').textContent = msg; }

window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' && e.target.type !== 'range' && e.target.type !== 'checkbox') return;
  const k = e.key.toLowerCase();
  if (e.ctrlKey && k === 'o') { e.preventDefault(); browseTexture(); }
  else if (e.ctrlKey && k === 'e') { e.preventDefault(); openExport(); }
  else if (e.ctrlKey && k === 'z') { e.preventDefault(); undoStroke(); }
  else if (!e.ctrlKey && TOOLS.some((t) => t.key.toLowerCase() === k)) { const t = TOOLS.find((x) => x.key.toLowerCase() === k).id; setTool(S.tool === t ? null : t); }
  else if (k === 'escape') { if (!$('exportModal').hidden) { if (!exporting) $('exportModal').hidden = true; } else setTool(null); }
});

buildTabs();
buildPipelines();
buildSliders();
renderSlots();
renderTexInfo();
draw2d();
initSplitter();

// Test hook for headless checks in a plain browser (no Tauri).
if (!IS_TAURI) window.__mapforge = { S, openTexture, openModel, routeOpen, addPick, selectSlot, setTool, viewer, worker };
