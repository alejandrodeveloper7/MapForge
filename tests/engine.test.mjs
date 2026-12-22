// Engine tests: node --test (Node 22, no dependencies). Textures are generated procedurally.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blur, downscale, luminance, heightFromLuma, normalFromHeight, aoFromHeight, metalMask, quantile,
  MapGenerator, DEFAULTS, withDefaults, PIPELINES, OUTPUTS, packOutput, packORM, baseName, stem, rgbToOklab,
  matchSlot, exportNames, paintStrokes, dilate, resampleGray, combineAO,
} from '../src/engine.js';

/** Gray RGBA image from a function f(x, y) → 0–255. */
function img(w, h, f) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = f(x, y), o = (y * w + x) * 4;
    if (Array.isArray(v)) { d[o] = v[0]; d[o + 1] = v[1]; d[o + 2] = v[2]; } else d[o] = d[o + 1] = d[o + 2] = v;
    d[o + 3] = 255;
  }
  return d;
}
/** Bright disc on a dark background: a "bump". */
const bump = (w, h) => img(w, h, (x, y) => (Math.hypot(x - w / 2, y - h / 2) < w / 14 ? 200 : 60));
/** Dark ring "groove" in a mid-gray field. */
const groove = (w, h) => img(w, h, (x, y) => (Math.abs(Math.hypot(x - w / 2, y - h / 2) - w / 4) < w / 80 ? 40 : 150));
const px = (w, x, y) => (y * w + x) * 4;

test('blur keeps the mean and flattens a constant field exactly', () => {
  const w = 37, h = 23, f = new Float32Array(w * h).map((_, i) => (i * 7919) % 13);
  for (const wrap of [false, true]) {
    const b = blur(f, w, h, 4, wrap);
    const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
    if (wrap) assert.ok(Math.abs(mean(b) - mean(f)) < 1e-3);
    const c = blur(new Float32Array(w * h).fill(3), w, h, 6, wrap);
    assert.ok(c.every((v) => Math.abs(v - 3) < 1e-5));
  }
  assert.deepEqual(Array.from(blur(f, w, h, 0.2)), Array.from(f), 'tiny sigma = copy');
});

test('wrapped blur is seamless: left and right edges agree', () => {
  const w = 64, h = 8, f = new Float32Array(w * h);
  for (let y = 0; y < h; y++) f[y * w] = 1; // spike on the left edge
  const b = blur(f, w, h, 3, true);
  assert.ok(Math.abs(b[1] - b[w - 1]) < 1e-5, 'spike spreads to both sides through the seam');
});

test('downscale averages and keeps aspect', () => {
  const d = img(8, 4, (x) => (x % 2 ? 255 : 0));
  const r = downscale(d, 8, 4, 4);
  assert.equal(r.w, 4); assert.equal(r.h, 2);
  assert.ok(Math.abs(r.data[0] - 127.5) < 1);
  assert.equal(downscale(d, 8, 4, 16).data, d, 'no-op when already small');
});

test('height: bright bump is high, delight removes a lighting gradient', () => {
  const w = 256, h = 256, rgba = bump(w, h), lum = luminance(rgba, w, h);
  const hm = heightFromLuma(lum, w, h, DEFAULTS.height, false);
  assert.ok(hm[128 * w + 128] > hm[5 * w + 5] + 0.2, `center ${hm[128 * w + 128]} higher than corner ${hm[5 * w + 5]}`);
  assert.ok(hm.every((v) => v >= 0 && v <= 1));
  const inv = heightFromLuma(lum, w, h, { ...DEFAULTS.height, invert: true }, false);
  assert.ok(Math.abs(inv[128 * w + 128] - (1 - hm[128 * w + 128])) < 1e-6);

  // A pure left→right lighting ramp: with delight = 1 almost nothing is left of it.
  const ramp = luminance(img(w, h, (x) => 40 + x * 1.5), w, h);
  const spread = (a) => quantile(a, 0.95) - quantile(a, 0.05);
  const keep = heightFromLuma(ramp, w, h, { ...DEFAULTS.height, fine: 0, medium: 0, large: 0, delight: 0 }, false);
  const gone = heightFromLuma(ramp, w, h, { ...DEFAULTS.height, fine: 0, medium: 0, large: 0, delight: 1 }, false);
  assert.ok(spread(keep) > 0.5);
  assert.ok(spread(gone) < 0.05, `lighting ramp removed (spread ${spread(gone)})`);
});

test('normal: flat height is (128,128,255); slopes point the right way (OpenGL, Y+)', () => {
  const w = 256, h = 256, c = 128;
  const flat = normalFromHeight(new Float32Array(w * h).fill(0.5), w, h, DEFAULTS.normal, false);
  assert.deepEqual([flat[0], flat[1], flat[2], flat[3]], [128, 128, 255, 255]);

  const hm = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) hm[y * w + x] = Math.max(0, 1 - Math.hypot(x - c, y - c) / 15);
  const n = normalFromHeight(hm, w, h, DEFAULTS.normal, false);
  assert.ok(n[px(w, c + 8, c)] > 140, 'right side of the bump faces +X (red up)');
  assert.ok(n[px(w, c - 8, c)] < 116, 'left side faces −X');
  assert.ok(n[px(w, c, c - 8) + 1] > 140, 'top side (v up) faces +Y (green up)');
  assert.ok(n[px(w, c, c + 8) + 1] < 116, 'bottom side faces −Y');
  const dx = normalFromHeight(hm, w, h, { ...DEFAULTS.normal, flipY: true }, false);
  assert.ok(dx[px(w, c, c - 8) + 1] < 116, 'DirectX flips green');
});

test('normal strength does not depend on resolution (preview = export)', () => {
  const mk = (S) => {
    const hm = new Float32Array(S * S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) hm[y * S + x] = x / S; // same slope per texture
    return normalFromHeight(hm, S, S, DEFAULTS.normal, false)[px(S, S / 2, S / 2)];
  };
  assert.ok(Math.abs(mk(256) - mk(1024)) <= 1);
});

test('AO darkens a groove and leaves flat areas open', () => {
  const w = 160, h = 160, rgba = groove(w, h), lum = luminance(rgba, w, h);
  const hm = heightFromLuma(lum, w, h, DEFAULTS.height, false);
  const ao = aoFromHeight(hm, w, h, DEFAULTS.ao, false);
  const inGroove = ao[80 * w + 80 + 40], flat = ao[80 * w + 80];
  assert.ok(inGroove < flat - 0.1, `groove ${inGroove} vs flat ${flat}`);
  assert.ok(ao.every((v) => v >= 0 && v <= 1));
});

test('metal mask follows picked colors with tolerance', () => {
  const w = 20, h = 10;
  const rgba = img(w, h, (x) => (x < 10 ? [180, 182, 190] : [140, 70, 30])); // steel | rust
  const none = metalMask(rgba, w, h, DEFAULTS.metal);
  assert.ok(none.every((v) => v === 0));
  const m = metalMask(rgba, w, h, { ...DEFAULTS.metal, picks: [[178, 180, 188]] });
  assert.equal(m[0], 1); assert.equal(m[15], 0);
  const wide = metalMask(rgba, w, h, { ...DEFAULTS.metal, picks: [[178, 180, 188]], tolerance: 3 });
  assert.equal(wide[15], 1, 'huge tolerance takes everything');
});

test('generator: stage cache recomputes only what changed', () => {
  const w = 64, h = 64, g = new MapGenerator(bump(w, h), w, h);
  const a = g.update(DEFAULTS);
  assert.deepEqual([...a.changed].sort(), ['ao', 'height', 'mask', 'metal', 'normal', 'rough']);
  const b = g.update(withDefaults({ normal: { strength: 0.9 } }));
  assert.deepEqual([...b.changed], ['normal']);
  const c = g.update(withDefaults({ normal: { strength: 0.9 }, metal: { value: 0.5, base: 0.2 } }));
  assert.deepEqual([...c.changed], ['metal']);
  assert.ok(c.metal.every((v) => Math.abs(v - 0.2) < 1e-6), 'base metallic everywhere without picks');
  const d = g.update(withDefaults({ normal: { strength: 0.9 }, metal: { value: 0.5, base: 0.2 }, seamless: true }));
  assert.ok(d.changed.has('height') && d.changed.has('normal') && d.changed.has('rough'));
});

test('roughness: metal areas take the metal roughness; brighter = smoother by default', () => {
  const w = 20, h = 10;
  const rgba = img(w, h, (x) => (x < 10 ? [200, 200, 205] : [60, 50, 40]));
  const g = new MapGenerator(rgba, w, h);
  const plain = g.update(DEFAULTS);
  assert.ok(plain.rough[5 * w + 2] < plain.rough[5 * w + 17], 'bright side smoother');
  const m = g.update(withDefaults({ metal: { picks: [[200, 200, 205]], roughness: 0.1 } }));
  assert.ok(Math.abs(m.rough[5 * w + 2] - 0.1) < 1e-6);
  assert.equal(m.metal[5 * w + 2], 1); assert.equal(m.metal[5 * w + 17], 0);
});

test('Unity packing: channel layouts per pipeline', () => {
  const w = 8, h = 8, g = new MapGenerator(img(w, h, () => [190, 190, 195]), w, h);
  const maps = g.update(withDefaults({ metal: { picks: [[190, 190, 195]], roughness: 0.2 } }));
  const ms = packOutput('metallicSmoothness', maps).data;
  assert.deepEqual([ms[0], ms[1], ms[2], ms[3]], [255, 255, 255, 204], 'R(GB) metallic, A smoothness');
  const mm = packOutput('maskMap', maps).data;
  assert.equal(mm[0], 255); assert.equal(mm[1], Math.round(maps.ao[0] * 255)); assert.equal(mm[2], 255); assert.equal(mm[3], 204);
  const hgt = packOutput('height', maps);
  assert.equal(hgt.format, 'gray16'); assert.ok(hgt.data instanceof Uint16Array);
  const sm = packOutput('smoothness', maps).data, ro = packOutput('roughness', maps).data;
  assert.equal(sm[0] + ro[0], 255);
  const orm = packORM(maps);
  assert.deepEqual([orm[1], orm[2]], [51, 255]);
  for (const p of Object.values(PIPELINES)) for (const o of p.outputs) assert.ok(OUTPUTS[o], `${o} described`);
  assert.deepEqual(PIPELINES.urp.outputs, ['normal', 'metallicSmoothness', 'occlusion', 'height']);
  assert.deepEqual(PIPELINES.hdrp.outputs, ['normal', 'maskMap', 'height']);
});

test('preview and export look alike (sizes are relative)', () => {
  const big = 512, small = 128;
  const rgba = img(big, big, (x, y) => 128 + 50 * Math.sin((x / big) * 6.283 * 5) * Math.cos((y / big) * 6.283 * 3) + 30 * Math.sin((x + y) / big * 6.283 * 11)), sm = downscale(rgba, big, big, small);
  const A = new MapGenerator(rgba, big, big).update(DEFAULTS), B = new MapGenerator(sm.data, sm.w, sm.h).update(DEFAULTS);
  let diff = 0;
  for (let y = 0; y < small; y++) for (let x = 0; x < small; x++) {
    let a = 0; // average the 4×4 block the preview pixel stands for
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) a += A.height[(y * 4 + j) * big + x * 4 + i];
    diff += Math.abs(a / 16 - B.height[y * small + x]);
  }
  assert.ok(diff / (small * small) < 0.05, `mean height diff ${diff / (small * small)}`);
});

test('withDefaults ignores junk and keeps types', () => {
  const s = withDefaults({ height: { fine: 'x', medium: 0.9 }, metal: { picks: [[300, -2, 5], 'bad'] }, evil: 1 });
  assert.equal(s.height.fine, DEFAULTS.height.fine);
  assert.equal(s.height.medium, 0.9);
  assert.deepEqual(s.metal.picks, [[255, 0, 5]]);
  assert.equal(s.evil, undefined);
  assert.notEqual(s.metal.picks, DEFAULTS.metal.picks);
});

test('names: albedo suffixes are stripped', () => {
  assert.equal(stem('C:\\a\\Rock_Albedo.png'), 'Rock_Albedo');
  assert.equal(baseName('C:\\a\\Rock_Albedo.png'), 'Rock');
  assert.equal(baseName('/x/crate_basecolor.tga'), 'crate');
  assert.equal(baseName('Barrel.jpg'), 'Barrel');
  assert.ok(Math.abs(rgbToOklab(255, 255, 255)[0] - 1) < 1e-3);
});

test('slots: textures go to the slot with the matching name, else the first empty one', () => {
  const slots = [{ name: 'Body', hasTexture: false }, { name: 'Wheels', hasTexture: false }, { name: 'Glass_Mat', hasTexture: true }];
  assert.equal(matchSlot('Truck_Wheels_Albedo.png', slots), 1);
  assert.equal(matchSlot('C:\\x\\glass_mat_basecolor.tga', slots), 2);
  assert.equal(matchSlot('random.png', slots), 0);
  assert.equal(matchSlot('random.png', slots.map((s) => ({ ...s, hasTexture: true }))), -1);
});

test('slots: export names clash → slot name added', () => {
  assert.deepEqual(exportNames([{ name: 'A', texture: 'Rock_Albedo.png' }, { name: 'B', texture: 'Moss.png' }]), ['Rock', 'Moss']);
  assert.deepEqual(exportNames([{ name: 'Body', texture: 'atlas.png' }, { name: 'Trim 2', texture: 'x/atlas.png' }]), ['atlas_Body', 'atlas_Trim_2']);
});

test('brush: paint fills a disc, erase wins when later, radius is relative to the image', () => {
  for (const S of [64, 256]) {
    const m = paintStrokes(new Float32Array(S * S), S, S, [{ m: 1, r: 0.1, p: [0.5, 0.5] }]);
    const at = (u, v) => m[Math.floor(v * S) * S + Math.floor(u * S)];
    assert.equal(at(0.5, 0.5), 1);
    assert.ok(at(0.56, 0.5) > 0.9, 'inside');
    assert.equal(at(0.7, 0.5), 0, 'outside');
  }
  const S = 64, full = new Float32Array(S * S).fill(1);
  paintStrokes(full, S, S, [{ m: 0, r: 0.1, p: [0.5, 0.5] }]);
  assert.equal(full[32 * S + 32], 0);
  assert.equal(full[0], 1);
  const both = paintStrokes(new Float32Array(S * S), S, S, [{ m: 1, r: 0.3, p: [0.5, 0.5] }, { m: 0, r: 0.05, p: [0.5, 0.5] }]);
  assert.equal(both[32 * S + 32], 0, 'erase after paint');
  assert.equal(both[32 * S + 40], 1, 'paint around it stays');
});

test('brush: wraps across edges only for tiling textures', () => {
  const S = 64;
  const a = paintStrokes(new Float32Array(S * S), S, S, [{ m: 1, r: 0.05, p: [0, 0.5] }], false);
  const b = paintStrokes(new Float32Array(S * S), S, S, [{ m: 1, r: 0.05, p: [0, 0.5] }], true);
  assert.equal(a[32 * S + S - 1], 0);
  assert.ok(b[32 * S + S - 1] > 0.9);
});

test('generator: strokes paint the metal mask; color picks are not recomputed for a stroke', () => {
  const w = 64, h = 64, g = new MapGenerator(img(w, h, () => 120), w, h);
  const s = withDefaults();
  let r = g.update(s);
  assert.equal(r.metal[32 * w + 32], 0);
  const color = g.maps.color;
  s.metal.strokes.push({ m: 1, r: 0.1, p: [0.5, 0.5] });
  r = g.update(s);
  assert.equal(r.metal[32 * w + 32], 1);
  assert.ok(r.changed.has('mask') && r.changed.has('metal') && !r.changed.has('height'));
  assert.equal(g.maps.color, color, 'color mask cached');
  assert.equal(r.metal[0], 0);
});

test('model AO: dilate fills seams, resample keeps values, combine multiplies by amount', () => {
  const w = 8, h = 1, gray = new Float32Array([0.2, 0.2, 0, 0, 0, 0, 0, 0]), cover = new Uint8Array([1, 1, 0, 0, 0, 0, 0, 0]);
  const d = dilate(gray, cover, w, h, 2);
  assert.ok(Math.abs(d[2] - 0.2) < 1e-6 && Math.abs(d[3] - 0.2) < 1e-6, 'two texels deep');
  assert.equal(d[7], 1, 'far holes are open');
  const big = resampleGray({ data: new Float32Array(16).fill(0.25), w: 4, h: 4 }, 10, 6);
  assert.equal(big.length, 60); assert.ok(big.every((v) => Math.abs(v - 0.25) < 1e-6));
  const tex = new Float32Array([1, 0.5]), model = new Float32Array([0.5, 0.5]);
  assert.deepEqual([...combineAO(tex, model, 2, 1)], [0.5, 0.25]);
  assert.deepEqual([...combineAO(tex, model, 2, 0.5)], [0.75, 0.375]);
  assert.equal(combineAO(tex, null, 2, 1), tex);
});

test('generator: model AO darkens AO only, not roughness, and resizes to the map', () => {
  const w = 32, h = 32, g = new MapGenerator(img(w, h, () => 120), w, h);
  const s = withDefaults(), before = g.update(s);
  const ao0 = before.ao[0], rough0 = before.rough[0];
  g.setModelAO({ data: new Float32Array(16 * 16).fill(0.5), w: 16, h: 16 });
  const after = g.update(s);
  assert.ok(after.changed.has('ao') && !after.changed.has('rough'));
  assert.ok(Math.abs(after.ao[0] - ao0 * 0.5) < 1e-5);
  assert.equal(after.rough[0], rough0);
  s.ao.model = 0;
  assert.ok(Math.abs(g.update(s).ao[0] - ao0) < 1e-6);
});

test('withDefaults keeps valid strokes and drops junk', () => {
  const s = withDefaults({ metal: { strokes: [{ m: 0, r: 0.05, p: [0.1, 2, 0.3, 0.4] }, { r: 0, p: [1, 1] }, 'x', { m: 1, r: 0.1, p: [] }] } });
  assert.equal(s.metal.strokes.length, 1);
  assert.deepEqual(s.metal.strokes[0], { m: 0, r: 0.05, p: [0.1, 1, 0.3, 0.4] });
  assert.deepEqual(withDefaults().metal.strokes, []);
});
