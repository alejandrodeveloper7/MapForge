// Runs the engine off the UI thread. Messages in: {type:'preview'|'export', ...}. No DOM, no Tauri.
import { MapGenerator, downscale, packOutput, packORM, grayToRGBA, PIPELINES } from './engine.js';

/** Per material slot: {preview: MapGenerator on the downscaled albedo, full: {rgba, w, h}} (export). */
const slots = new Map();

/** Display buffers for the 2D view / 3D single-map view, plus the packed ORM texture. */
function previewPayload(preview, maps, changed) {
  const out = { w: preview.w, h: preview.h, changed: [...changed] };
  const tr = [];
  const put = (k, buf) => { out[k] = buf; tr.push(buf.buffer); };
  if (changed.has('height')) put('height', grayToRGBA(maps.height));
  if (changed.has('normal')) put('normal', maps.normal.slice());
  if (changed.has('ao')) put('ao', grayToRGBA(maps.ao));
  if (changed.has('rough')) { put('rough', grayToRGBA(maps.rough)); put('smooth', grayToRGBA(maps.rough, true)); }
  if (changed.has('metal')) put('metal', grayToRGBA(maps.metal));
  if (changed.size) put('orm', packORM(maps));
  return [out, tr];
}

self.onmessage = (e) => {
  const m = e.data;
  try {
    if (m.type === 'albedo') {
      const p = downscale(m.rgba, m.w, m.h, m.previewSize);
      slots.set(m.slot, { full: { rgba: m.rgba, w: m.w, h: m.h }, preview: new MapGenerator(p.data, p.w, p.h) });
      self.postMessage({ type: 'albedoReady', id: m.id, slot: m.slot, w: p.w, h: p.h, rgba: p.data === m.rgba ? null : p.data });
    } else if (m.type === 'drop') {
      slots.delete(m.slot);
    } else if (m.type === 'preview') {
      const sl = slots.get(m.slot);
      if (!sl) { self.postMessage({ type: 'preview', id: m.id, slot: m.slot, skipped: true, changed: [] }); return; }
      const maps = sl.preview.update(m.settings);
      const [payload, tr] = previewPayload(sl.preview, maps, maps.changed);
      self.postMessage({ type: 'preview', id: m.id, slot: m.slot, ...payload }, tr);
    } else if (m.type === 'export') {
      const { full } = slots.get(m.slot);
      const gen = new MapGenerator(full.rgba, full.w, full.h);
      const maps = gen.update(m.settings);
      const files = PIPELINES[m.pipeline].outputs.map((id) => ({ id, ...packOutput(id, maps) }));
      self.postMessage({ type: 'export', id: m.id, slot: m.slot, w: full.w, h: full.h, files }, files.map((f) => f.data.buffer));
    }
  } catch (err) {
    self.postMessage({ type: 'error', id: m.id, slot: m.slot, message: String(err && err.message || err) });
  }
};
