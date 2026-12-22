// MapForge UI: owns state S and the DOM. Map math lives in engine.js (run in worker.js); 3D in viewer3d.js.
import { DEFAULTS, withDefaults, PIPELINES, OUTPUTS, baseName, rgbToHex } from './engine.js';
import { createViewer } from './viewer3d.js';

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

const S = {
  settings: withDefaults(),
  pipeline: 'urp',
  albedo: null,       // {rgba, w, h, name, path}
  preview: {},        // worker display buffers by map id + w, h
  tab: 'albedo',
  view3d: 'lit',
  previewSize: 1024,
  picking: false,
  modelName: '',
  view: { zoom: 1, x: 0, y: 0, fit: true },
  exportFolder: '',
};

// ---------- worker ----------
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
let reqId = 0, inFlight = false, queued = false, exportResolve = null, lastStart = 0;
worker.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'albedoReady') {
    S.preview = { w: m.w, h: m.h, albedo: m.rgba || S.albedo.rgba };
    viewer.setAlbedo(S.preview.albedo, m.w, m.h);
    requestPreview();
  } else if (m.type === 'preview') {
    inFlight = false;
    const P = S.preview;
    for (const k of ['height', 'normal', 'ao', 'rough', 'smooth', 'metal', 'orm']) if (m[k]) P[k] = m[k];
    if (m.normal) viewer.setNormal(P.normal, P.w, P.h, S.settings.normal.flipY);
    if (m.orm) viewer.setORM(P.orm, P.w, P.h);
    syncSingle();
    draw2d();
    $('statusR').textContent = `Preview ${P.w}×${P.h} · ${Math.round(performance.now() - lastStart)} ms`;
    if (queued) { queued = false; requestPreview(); } else $('busy').hidden = true;
  } else if (m.type === 'export') {
    exportResolve && exportResolve(m);
  } else if (m.type === 'error') {
    inFlight = false; $('busy').hidden = true;
    toast('Error: ' + m.message, true);
    if (exportResolve) exportResolve(null);
  }
};

function requestPreview() {
  if (!S.albedo) return;
  if (inFlight) { queued = true; return; }
  inFlight = true; $('busy').hidden = false; lastStart = performance.now();
  worker.postMessage({ type: 'preview', id: ++reqId, settings: S.settings });
}

function sendAlbedo() {
  S.preview = {};
  inFlight = false; queued = false;
  worker.postMessage({ type: 'albedo', id: ++reqId, rgba: S.albedo.rgba, w: S.albedo.w, h: S.albedo.h, previewSize: S.previewSize });
}

// ---------- 3D ----------
const viewer = createViewer($('view3d'), { background: getComputedStyle(document.documentElement).getPropertyValue('--view-bg').trim() });

function syncSingle() {
  const P = S.preview;
  if (S.view3d === 'lit') { viewer.setView('lit'); return; }
  if (S.tab === 'albedo') { viewer.setView('albedo'); return; }
  if (P[S.tab]) viewer.setSingle(S.tab === 'normal' ? P.normal : P[S.tab], P.w, P.h);
  viewer.setView(S.tab);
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

let drag = null;
cv.addEventListener('pointerdown', (e) => {
  if (S.picking) { const uv = uvAt2d(e.clientX, e.clientY); if (uv) addPick(uv); return; }
  drag = { x: e.clientX, y: e.clientY, vx: S.view.x, vy: S.view.y }; cv.setPointerCapture(e.pointerId); cv.classList.add('drag');
});
cv.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dpr = window.devicePixelRatio || 1;
  S.view.fit = false; S.view.x = drag.vx + (e.clientX - drag.x) * dpr; S.view.y = drag.vy + (e.clientY - drag.y) * dpr; draw2d();
});
cv.addEventListener('pointerup', () => { drag = null; cv.classList.remove('drag'); });
cv.addEventListener('wheel', (e) => {
  e.preventDefault();
  const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1, mx = (e.clientX - r.left) * dpr, my = (e.clientY - r.top) * dpr;
  const k = Math.exp(-e.deltaY * 0.0015), v = S.view;
  v.fit = false; v.x = mx - (mx - v.x) * k; v.y = my - (my - v.y) * k; v.zoom *= k; draw2d();
}, { passive: false });
cv.addEventListener('dblclick', () => { S.view.fit = true; draw2d(); });

$('view3d').addEventListener('pointerdown', (e) => {
  if (!S.picking) return;
  const uv = viewer.pick(e.clientX, e.clientY);
  if (uv) { e.stopPropagation(); addPick(uv); }
}, true);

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
segment('resSeg', 'res', (r) => { S.previewSize = +r; if (S.albedo) sendAlbedo(); });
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
      const picks = S.settings.metal.picks;
      S.settings[sec.sec] = JSON.parse(JSON.stringify(DEFAULTS[sec.sec]));
      if (sec.sec === 'metal') S.settings.metal.picks = picks; // picks are cleared one by one, not by Reset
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
        row.className = 'srow'; if (it.needsPicks) row.dataset.needsPicks = '1';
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
  const wrap = document.createElement('div'); wrap.className = 'picks'; wrap.id = 'picks';
  return wrap;
}
function renderPicks() {
  const wrap = $('picks'); if (!wrap) return;
  wrap.innerHTML = '';
  const btn = document.createElement('button'); btn.id = 'btnPick';
  btn.innerHTML = '<i class="ic ic-pick"></i>';
  btn.append(S.picking ? 'Click metal…' : 'Pick metal color');
  btn.title = 'Click metal areas on the texture or the model (P). Esc to stop.';
  btn.classList.toggle('on-toggle', S.picking);
  btn.disabled = !S.albedo;
  btn.onclick = () => setPicking(!S.picking);
  wrap.appendChild(btn);
  S.settings.metal.picks.forEach((c, i) => {
    const sw = document.createElement('button'); sw.className = 'pick'; sw.style.background = rgbToHex(...c); sw.title = rgbToHex(...c) + ' · click to remove';
    sw.onclick = () => { S.settings.metal.picks.splice(i, 1); renderPicks(); changed(); };
    wrap.appendChild(sw);
  });
  const none = !S.settings.metal.picks.length;
  for (const row of document.querySelectorAll('[data-needs-picks]')) row.classList.toggle('off', none);
}

function syncControls() {
  for (const el of $('sliders').querySelectorAll('input')) {
    const v = S.settings[el.dataset.sec][el.dataset.key];
    if (el.type === 'checkbox') el.checked = v; else { el.value = v; el._val.textContent = fmt(el._it, v); }
  }
  $('chkSeamless').checked = S.settings.seamless;
  renderPicks();
}

function setPicking(on) {
  S.picking = on && !!S.albedo;
  cv.classList.toggle('picking', S.picking); $('view3d').classList.toggle('picking', S.picking);
  const b = $('badge3d'); b.textContent = 'Click metal areas · Esc to stop'; b.classList.toggle('show', S.picking);
  renderPicks();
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

let changeRaf = 0;
function changed() {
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

async function openTexture(src) {
  try {
    const name = typeof src === 'string' ? src.split(/[\\/]/).pop() : src.name;
    status(`Loading ${name}…`);
    const img = await readRGBA(src);
    S.albedo = { ...img, name, path: typeof src === 'string' ? src : '' };
    if (S.albedo.path) S.exportFolder = dirOf(S.albedo.path);
    $('texName').textContent = name; $('texName').title = S.albedo.path || name;
    $('texSize').textContent = `${img.w} × ${img.h}`;
    drawThumb();
    S.view.fit = true;
    $('btnExport').disabled = false;
    renderOutputs(); renderPicks();
    sendAlbedo();
    status(`${name} · ${img.w}×${img.h}`);
  } catch (err) { toast('Could not open the texture: ' + (err.message || err), true); status(''); }
}

function drawThumb() {
  const a = S.albedo, c = $('texThumb'), g = c.getContext('2d');
  const tmp = document.createElement('canvas'); tmp.width = a.w; tmp.height = a.h;
  tmp.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(a.rgba.buffer, a.rgba.byteOffset, a.w * a.h * 4), a.w, a.h), 0, 0);
  g.clearRect(0, 0, c.width, c.height);
  const k = Math.min(c.width / a.w, c.height / a.h);
  g.drawImage(tmp, (c.width - a.w * k) / 2, (c.height - a.h * k) / 2, a.w * k, a.h * k);
}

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
    const mb = $('shapeSeg').querySelector('[data-shape=model]');
    mb.disabled = false; mb.title = name;
    for (const x of $('shapeSeg').children) x.classList.toggle('on', x === mb);
    $('modelInfo').textContent = `${name} · ${info.meshes} mesh${info.meshes > 1 ? 'es' : ''}`;
    if (!info.hasUV) toast('This model has no UVs, so the texture cannot be mapped onto it.', true);
  } catch (err) { toast('Could not open the model: ' + (err.message || err), true); }
}

function routeOpen(src) {
  const e = ext(typeof src === 'string' ? src : src.name);
  if (TEX_EXTS.includes(e)) return openTexture(src);
  if (MODEL_EXTS.includes(e)) return openModel(src);
  toast(`Unsupported file type: .${e}`, true);
}

async function browseTexture() {
  if (!IS_TAURI) return $('fileTexture').click();
  const p = await T.dialog.open({ filters: [{ name: 'Textures', extensions: TEX_EXTS }] });
  if (p) openTexture(p);
}
async function browseModel() {
  if (!IS_TAURI) return $('fileModel').click();
  const p = await T.dialog.open({ filters: [{ name: 'Models', extensions: MODEL_EXTS }] });
  if (p) openModel(p);
}
$('btnTexture').onclick = browseTexture;
$('emptyBrowse').onclick = (e) => { e.preventDefault(); browseTexture(); };
$('dropCard').onclick = (e) => { if (e.target.id !== 'emptyBrowse') browseTexture(); };
$('btnModel').onclick = browseModel;
$('fileTexture').onchange = (e) => { if (e.target.files[0]) openTexture(e.target.files[0]); e.target.value = ''; };
$('fileModel').onchange = (e) => { if (e.target.files[0]) openModel(e.target.files[0]); e.target.value = ''; };

// drag & drop
const overlay = $('dropOverlay');
if (IS_TAURI) {
  T.webview.getCurrentWebview().onDragDropEvent((ev) => {
    const p = ev.payload;
    if (p.type === 'enter' || p.type === 'over') overlay.classList.add('show');
    else if (p.type === 'leave') overlay.classList.remove('show');
    else if (p.type === 'drop') { overlay.classList.remove('show'); for (const path of p.paths) routeOpen(path); }
  });
} else {
  window.addEventListener('dragover', (e) => { e.preventDefault(); overlay.classList.add('show'); });
  window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) overlay.classList.remove('show'); });
  window.addEventListener('drop', (e) => { e.preventDefault(); overlay.classList.remove('show'); for (const f of e.dataTransfer.files) routeOpen(f); });
}

// ---------- export ----------
function openExport() {
  if (!S.albedo) return;
  $('exFolder').value = S.exportFolder;
  $('exName').value = baseName(S.albedo.name);
  $('exFolder').parentElement.parentElement.hidden = !IS_TAURI;
  $('exNote').textContent = `${PIPELINES[S.pipeline].label} · ${S.albedo.w}×${S.albedo.h}`;
  outputLines($('exFiles'), $('exName').value);
  $('exportModal').hidden = false;
}
$('exName').oninput = () => outputLines($('exFiles'), $('exName').value);
$('btnExport').onclick = openExport;
$('exCancel').onclick = () => { $('exportModal').hidden = true; };
$('exPick').onclick = async () => { const d = await T.dialog.open({ directory: true, defaultPath: S.exportFolder || undefined }); if (d) { S.exportFolder = d; $('exFolder').value = d; } };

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

$('exGo').onclick = async () => {
  const name = $('exName').value.trim() || baseName(S.albedo.name);
  const folder = $('exFolder').value.trim();
  if (IS_TAURI && !folder) { toast('Choose a folder first.', true); return; }
  $('exGo').disabled = true; $('exGo').textContent = 'Exporting…';
  try {
    const result = await new Promise((resolve) => {
      exportResolve = resolve;
      worker.postMessage({ type: 'export', id: ++reqId, settings: S.settings, pipeline: S.pipeline });
    });
    exportResolve = null;
    if (!result) return;
    let written = 0, skipped = 0;
    for (const f of result.files) {
      const file = name + OUTPUTS[f.id].suffix + '.png';
      if (!IS_TAURI) { download(file, result.w, result.h, f); written++; continue; }
      const path = folder + sep(folder) + file;
      if (!$('exOverwrite').checked && await T.core.invoke('file_exists', { path })) { skipped++; continue; }
      await T.core.invoke('save_png', rawBody(result.w, result.h, f.data), { headers: { 'x-path': encodeURIComponent(path), 'x-format': f.format } });
      written++;
    }
    S.exportFolder = folder;
    $('exportModal').hidden = true;
    toast(`Exported ${written} map${written === 1 ? '' : 's'}` + (skipped ? ` · ${skipped} skipped (already exist)` : '') + '.');
  } catch (err) { toast('Export failed: ' + (err.message || err), true); }
  finally { $('exGo').disabled = false; $('exGo').textContent = 'Export'; }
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
  else if (!e.ctrlKey && k === 'p') setPicking(!S.picking);
  else if (k === 'escape') { if (!$('exportModal').hidden) $('exportModal').hidden = true; else setPicking(false); }
});

buildTabs();
buildPipelines();
buildSliders();
draw2d();

// Test hook for headless checks in a plain browser (no Tauri).
if (!IS_TAURI) window.__mapforge = { S, openTexture, openModel, addPick, viewer };
