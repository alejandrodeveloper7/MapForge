// MapForge engine: pure functions. RGBA buffers in, maps out. No DOM, no Tauri, no globals.
// Every spatial size is a fraction of the image's longest side, so a downscaled preview and the
// full-size export give the same look (D-004).

// ---------- color ----------
const SRGB_TO_LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) { const c = i / 255; SRGB_TO_LIN[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }

/** sRGB 0–255 → OKLab [L, a, b]. Same math as HueGroups' engine. */
export function rgbToOklab(r, g, b) {
  const lr = SRGB_TO_LIN[r], lg = SRGB_TO_LIN[g], lb = SRGB_TO_LIN[b];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function rgbToHex(r, g, b) { return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase(); }

/** Perceptual lightness 0–1 per pixel (OKLab L, cheap approximation via linear luminance cube root). */
export function luminance(rgba, w, h) {
  const n = w * h, out = new Float32Array(n);
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const y = 0.2126 * SRGB_TO_LIN[rgba[o]] + 0.7152 * SRGB_TO_LIN[rgba[o + 1]] + 0.0722 * SRGB_TO_LIN[rgba[o + 2]];
    out[i] = Math.cbrt(y);
  }
  return out;
}

// ---------- resampling ----------
/** Box-filter downscale so the longest side is ≤ maxSide. Returns {data, w, h} (same buffer if already small). */
export function downscale(rgba, w, h, maxSide) {
  const s = Math.max(w, h);
  if (s <= maxSide) return { data: rgba, w, h };
  const k = maxSide / s, nw = Math.max(1, Math.round(w * k)), nh = Math.max(1, Math.round(h * k));
  const out = new Uint8ClampedArray(nw * nh * 4);
  const acc = new Float64Array(4);
  for (let y = 0; y < nh; y++) {
    const y0 = Math.floor(y * h / nh), y1 = Math.max(y0 + 1, Math.floor((y + 1) * h / nh));
    for (let x = 0; x < nw; x++) {
      const x0 = Math.floor(x * w / nw), x1 = Math.max(x0 + 1, Math.floor((x + 1) * w / nw));
      acc.fill(0);
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
        const o = (yy * w + xx) * 4; acc[0] += rgba[o]; acc[1] += rgba[o + 1]; acc[2] += rgba[o + 2]; acc[3] += rgba[o + 3];
      }
      const c = (x1 - x0) * (y1 - y0), o = (y * nw + x) * 4;
      out[o] = acc[0] / c; out[o + 1] = acc[1] / c; out[o + 2] = acc[2] / c; out[o + 3] = acc[3] / c;
    }
  }
  return { data: out, w: nw, h: nh };
}

// ---------- blur ----------
function boxPass(src, dst, w, h, r, wrap, horizontal) {
  const len = horizontal ? w : h, lines = horizontal ? h : w;
  const step = horizontal ? 1 : w, lineStep = horizontal ? w : 1;
  const inv = 1 / (2 * r + 1);
  const at = wrap ? (i) => ((i % len) + len) % len : (i) => (i < 0 ? 0 : i >= len ? len - 1 : i);
  for (let l = 0; l < lines; l++) {
    const base = l * lineStep;
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += src[base + at(i) * step];
    for (let i = 0; i < len; i++) {
      dst[base + i * step] = sum * inv;
      sum += src[base + at(i + r + 1) * step] - src[base + at(i - r) * step];
    }
  }
}

/** Box radii for 3 passes that approximate a Gaussian of the given sigma (px). */
function boxRadii(sigma) {
  const ideal = Math.sqrt((12 * sigma * sigma) / 3 + 1);
  let wl = Math.floor(ideal); if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const m = Math.round((12 * sigma * sigma - 3 * wl * wl - 12 * wl - 9) / (-4 * wl - 4));
  return [0, 1, 2].map((i) => ((i < m ? wl : wu) - 1) / 2);
}

/** Gaussian blur (3 box passes, O(n) per pass). `wrap` = tileable edges, else clamped. Returns a new array. */
export function blur(src, w, h, sigma, wrap = false) {
  const out = Float32Array.from(src);
  if (!(sigma >= 0.5)) return out;
  const tmp = new Float32Array(src.length);
  const maxR = Math.floor((Math.min(w, h) - 1) / 2);
  for (const r0 of boxRadii(sigma)) {
    const r = Math.min(Math.round(r0), wrap ? maxR : 1 << 30);
    if (r < 1) continue;
    boxPass(out, tmp, w, h, Math.min(r, w - 1), wrap, true);
    boxPass(tmp, out, w, h, Math.min(r, h - 1), wrap, false);
  }
  return out;
}

// ---------- helpers ----------
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

function rms(f) { let s = 0; for (let i = 0; i < f.length; i++) s += f[i] * f[i]; return Math.sqrt(s / f.length) || 1; }

/** Value at quantile q (0–1) via a 2048-bin histogram. */
export function quantile(f, q) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < f.length; i++) { const v = f[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
  if (!(hi > lo)) return lo;
  const B = 2048, hist = new Uint32Array(B), k = (B - 1) / (hi - lo);
  for (let i = 0; i < f.length; i++) hist[((f[i] - lo) * k) | 0]++;
  const target = q * f.length;
  let acc = 0;
  for (let b = 0; b < B; b++) { acc += hist[b]; if (acc >= target) return lo + b / k; }
  return hi;
}

/** Spatial scales (fraction of the longest side) used by the height bands and AO. */
export const SCALES = { fine: 0.003, medium: 0.015, large: 0.06 };

// ---------- maps ----------
/**
 * Height 0–1 from luminance: three band-pass layers (fine / medium / large shapes) plus the low-frequency remainder, which mostly holds baked lighting.
 * `delight` 1 removes that remainder completely.
 */
export function heightFromLuma(lum, w, h, p, wrap) {
  const S = Math.max(w, h), n = w * h;
  const g1 = blur(lum, w, h, SCALES.fine * S, wrap);
  const g2 = blur(g1, w, h, Math.sqrt(Math.max(0, (SCALES.medium * S) ** 2 - (SCALES.fine * S) ** 2)), wrap);
  const g3 = blur(g2, w, h, Math.sqrt(Math.max(0, (SCALES.large * S) ** 2 - (SCALES.medium * S) ** 2)), wrap);
  const bands = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  let mean = 0;
  for (let i = 0; i < n; i++) mean += g3[i];
  mean /= n;
  for (let i = 0; i < n; i++) {
    bands[0][i] = lum[i] - g1[i]; bands[1][i] = g1[i] - g2[i]; bands[2][i] = g2[i] - g3[i]; bands[3][i] = g3[i] - mean;
  }
  // All bands share one scale (the overall detail level) so a band that holds only noise, such as the
  // fine band of a smooth or tiny image, is never boosted (M-001). Fixed gains favour finer bands a bit.
  const norm = rms(bands[0]) + rms(bands[1]) + rms(bands[2]) + rms(bands[3]);
  const wts = [p.fine * 2, p.medium * 1.5, p.large, (1 - p.delight) * 0.5].map((v) => v / norm);
  let out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = bands[0][i] * wts[0] + bands[1][i] * wts[1] + bands[2][i] * wts[2] + bands[3][i] * wts[3];
  if (p.smooth > 0) out = blur(out, w, h, p.smooth * 0.01 * S, wrap);
  const lo = quantile(out, 0.01), hi = quantile(out, 0.99), span = hi - lo || 1;
  const c = 2 ** ((p.contrast - 0.5) * 2);
  for (let i = 0; i < n; i++) {
    let v = 0.5 + (((out[i] - lo) / span) - 0.5) * c;
    v = clamp01(v);
    out[i] = p.invert ? 1 - v : v;
  }
  return out;
}

/**
 * Tangent-space normal map (RGBA8) from height. OpenGL convention (green = up), which is what Unity
 * expects; `flipY` gives DirectX. Strength is scaled by resolution so preview and export match.
 */
export function normalFromHeight(hgt, w, h, p, wrap) {
  const out = new Uint8ClampedArray(w * h * 4);
  const k = p.strength * 30 * (Math.max(w, h) / 1024) / 8;
  const ix = wrap ? (x) => (x + w) % w : (x) => (x < 0 ? 0 : x >= w ? w - 1 : x);
  const iy = wrap ? (y) => (y + h) % h : (y) => (y < 0 ? 0 : y >= h ? h - 1 : y);
  const gy = p.flipY ? -1 : 1;
  for (let y = 0; y < h; y++) {
    const ym = iy(y - 1) * w, y0 = y * w, yp = iy(y + 1) * w;
    for (let x = 0; x < w; x++) {
      const xm = ix(x - 1), xp = ix(x + 1);
      const tl = hgt[ym + xm], t = hgt[ym + x], tr = hgt[ym + xp];
      const l = hgt[y0 + xm], r = hgt[y0 + xp];
      const bl = hgt[yp + xm], b = hgt[yp + x], br = hgt[yp + xp];
      const dx = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dy = (bl + 2 * b + br) - (tl + 2 * t + tr); // image rows go down, texture v goes up
      let nx = -dx * k, ny = dy * k * gy, nz = 1;
      const inv = 1 / Math.hypot(nx, ny, nz);
      nx *= inv; ny *= inv; nz *= inv;
      const o = (y0 + x) * 4;
      out[o] = (nx * 0.5 + 0.5) * 255 + 0.5; out[o + 1] = (ny * 0.5 + 0.5) * 255 + 0.5; out[o + 2] = (nz * 0.5 + 0.5) * 255 + 0.5; out[o + 3] = 255;
    }
  }
  return out;
}

/** Ambient occlusion 0–1 (1 = open) from cavities in the height map at two scales. */
export function aoFromHeight(hgt, w, h, p, wrap) {
  const S = Math.max(w, h), n = w * h, out = new Float32Array(n);
  const sa = p.radius * 0.03 * S;
  const b1 = blur(hgt, w, h, sa, wrap), b2 = blur(hgt, w, h, sa * 0.3, wrap);
  const gain = p.strength * 6;
  for (let i = 0; i < n; i++) {
    const cav = Math.max(0, b1[i] - hgt[i]) * 0.6 + Math.max(0, b2[i] - hgt[i]) * 0.4;
    out[i] = clamp01(1 - cav * gain);
  }
  return out;
}

/** Metal mask 0–1: OKLab distance to the nearest picked color, with a soft edge. */
export function metalMask(rgba, w, h, p) {
  const n = w * h, out = new Float32Array(n);
  if (!p.picks.length) return out;
  const picks = p.picks.map((c) => rgbToOklab(c[0], c[1], c[2]));
  const t0 = p.tolerance * 0.2, t1 = t0 + p.softness * 0.1 + 0.002;
  const cache = new Map();
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const key = (rgba[o] << 16) | (rgba[o + 1] << 8) | rgba[o + 2];
    let m = cache.get(key);
    if (m === undefined) {
      const lab = rgbToOklab(rgba[o], rgba[o + 1], rgba[o + 2]);
      let d = Infinity;
      for (const q of picks) d = Math.min(d, Math.hypot(lab[0] - q[0], lab[1] - q[1], lab[2] - q[2]));
      m = 1 - smoothstep(t0, t1, d);
      if (cache.size < 1 << 20) cache.set(key, m);
    }
    out[i] = m;
  }
  return out;
}

/**
 * Paint brush strokes over a mask (in place). A stroke is {m: 1 paint | 0 erase, r: radius as a fraction of the
 * longest side, p: [u, v, u, v, …]} with u, v in 0–1 (v down). Each point stamps a disc with a soft rim; strokes
 * apply in order, so a later erase wins over an earlier paint. `wrap` repeats stamps across tiling edges.
 */
export function paintStrokes(mask, w, h, strokes, wrap = false) {
  const S = Math.max(w, h);
  for (const st of strokes) {
    const R = Math.max(0.75, st.r * S), inner = R * 0.6, R2 = R * R, paint = st.m === 1;
    const rr = Math.ceil(R);
    for (let k = 0; k + 1 < st.p.length; k += 2) {
      const cx = st.p[k] * w - 0.5, cy = st.p[k + 1] * h - 0.5;
      for (let dy = -rr; dy <= rr; dy++) {
        let y = Math.round(cy) + dy;
        if (wrap) y = ((y % h) + h) % h; else if (y < 0 || y >= h) continue;
        const ddy = Math.round(cy) + dy - cy;
        for (let dx = -rr; dx <= rr; dx++) {
          const ddx = Math.round(cx) + dx - cx, d2 = ddx * ddx + ddy * ddy;
          if (d2 > R2) continue;
          let x = Math.round(cx) + dx;
          if (wrap) x = ((x % w) + w) % w; else if (x < 0 || x >= w) continue;
          const d = Math.sqrt(d2), a = d <= inner ? 1 : 1 - smoothstep(inner, R, d), i = y * w + x;
          if (paint) { if (a > mask[i]) mask[i] = a; } else if (1 - a < mask[i]) mask[i] = 1 - a;
        }
      }
    }
  }
  return mask;
}

/**
 * Bilinear sample of a gray map {data, w, h} (any size) at w × h. Used for the model AO, which is baked once
 * at its own size and then used for the preview and the full-size export alike.
 */
export function resampleGray(src, w, h) {
  if (src.w === w && src.h === h) return src.data;
  const out = new Float32Array(w * h), sw = src.w, sh = src.h, d = src.data;
  for (let y = 0; y < h; y++) {
    const fy = Math.min(sh - 1, Math.max(0, ((y + 0.5) * sh) / h - 0.5)), y0 = Math.floor(fy), y1 = Math.min(sh - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(sw - 1, Math.max(0, ((x + 0.5) * sw) / w - 0.5)), x0 = Math.floor(fx), x1 = Math.min(sw - 1, x0 + 1), tx = fx - x0;
      const a = d[y0 * sw + x0] + (d[y0 * sw + x1] - d[y0 * sw + x0]) * tx;
      const b = d[y1 * sw + x0] + (d[y1 * sw + x1] - d[y1 * sw + x0]) * tx;
      out[y * w + x] = a + (b - a) * ty;
    }
  }
  return out;
}

/**
 * Fill texels that no UV triangle covered (cover[i] = 0) from covered neighbours, `passes` texels deep, so
 * texture filtering at UV seams does not pull in the empty background. Remaining holes become 1 (open).
 */
export function dilate(gray, cover, w, h, passes = 8) {
  const v = Float32Array.from(gray), c = Uint8Array.from(cover, (x) => (x ? 1 : 0));
  for (let p = 0; p < passes; p++) {
    const add = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (c[i]) continue;
      let s = 0, n = 0;
      for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
        const yy = y + j, xx = x + k;
        if (yy < 0 || yy >= h || xx < 0 || xx >= w) continue;
        const q = yy * w + xx; if (c[q]) { s += v[q]; n++; }
      }
      if (n) add.push(i, s / n);
    }
    if (!add.length) break;
    for (let k = 0; k < add.length; k += 2) { v[add[k]] = add[k + 1]; c[add[k]] = 1; }
  }
  for (let i = 0; i < v.length; i++) if (!c[i]) v[i] = 1;
  return v;
}

/** Texture AO times the model AO (baked from the geometry), blended in by `amount` 0–1. */
export function combineAO(tex, model, n, amount) {
  if (!model || !(amount > 0)) return tex;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = tex[i] * (1 - amount + amount * model[i]);
  return out;
}

/** Roughness 0–1 from luminance (brighter = smoother when variation > 0), cavities and the metal mask. */
export function roughnessMap(lum, ao, mask, n, p, metal) {
  const lo = quantile(lum, 0.01), hi = quantile(lum, 0.99), span = hi - lo || 1;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const l = clamp01((lum[i] - lo) / span);
    let r = p.base + p.variation * (0.5 - l) + p.cavity * (1 - ao[i]);
    r = r + (metal.roughness - r) * mask[i];
    out[i] = clamp01(r);
  }
  return out;
}

export function metallicMap(mask, n, metal) {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.max(metal.base, mask[i] * metal.value);
  return out;
}

// ---------- settings ----------
export const DEFAULTS = Object.freeze({
  seamless: false,
  height: { fine: 0.6, medium: 0.5, large: 0.3, delight: 0.7, smooth: 0, contrast: 0.5, invert: false },
  normal: { strength: 0.4, flipY: false },
  ao: { radius: 0.4, strength: 0.5, model: 1, reach: 0.25 },
  rough: { base: 0.65, variation: 0.3, cavity: 0.25 },
  metal: { picks: [], strokes: [], tolerance: 0.3, softness: 0.4, value: 1, roughness: 0.3, base: 0 },
});

/** Deep copy of DEFAULTS merged with a partial settings object (unknown keys are dropped). */
export function withDefaults(partial = {}) {
  const out = JSON.parse(JSON.stringify(DEFAULTS));
  if (typeof partial.seamless === 'boolean') out.seamless = partial.seamless;
  for (const sec of ['height', 'normal', 'ao', 'rough', 'metal']) {
    const src = partial[sec];
    if (!src || typeof src !== 'object') continue;
    for (const k of Object.keys(out[sec])) if (k in src && typeof src[k] === typeof out[sec][k]) out[sec][k] = src[k];
  }
  out.metal.strokes = (out.metal.strokes || [])
    .filter((st) => st && Array.isArray(st.p) && st.p.length >= 2 && st.r > 0)
    .map((st) => ({ m: st.m === 0 ? 0 : 1, r: Math.min(0.5, +st.r), p: st.p.map((v) => Math.max(0, Math.min(1, +v || 0))) }));
  out.metal.picks = (out.metal.picks || []).filter((c) => Array.isArray(c) && c.length === 3).map((c) => c.map((v) => Math.max(0, Math.min(255, v | 0))));
  return out;
}

// ---------- generator with stage cache ----------
/**
 * Holds one albedo and regenerates only the stages whose settings changed.
 * Stages: lum → height → normal, height → aoTex (+ model AO) → ao, albedo → color mask (+ brush) → mask,
 * (lum, aoTex, mask) → rough, mask → metal. Roughness uses the texture AO only, so the model AO amount
 * does not change it.
 */
export class MapGenerator {
  constructor(rgba, w, h) {
    this.rgba = rgba; this.w = w; this.h = h; this.n = w * h;
    this.lum = luminance(rgba, w, h);
    this.keys = {}; this.maps = {};
    this.model = null; this.modelVersion = 0; // model AO at this size (Float32Array) or null
  }

  /** Model AO baked from the geometry, {data, w, h} at any size, or null. */
  setModelAO(src) {
    this.model = src ? resampleGray(src, this.w, this.h) : null;
    this.modelVersion++;
  }

  _stage(name, key, fn) {
    if (this.keys[name] !== key) { this.maps[name] = fn(); this.keys[name] = key; return true; }
    return false;
  }

  /** Returns {height, normal, ao, rough, metal, mask, changed:Set}. Float maps are 0–1; normal is RGBA8. */
  update(settings) {
    const s = withDefaults(settings), { w, h, n } = this, wrap = s.seamless;
    const changed = new Set();
    const kH = JSON.stringify([wrap, s.height]);
    if (this._stage('height', kH, () => heightFromLuma(this.lum, w, h, s.height, wrap))) changed.add('height');
    const kN = kH + JSON.stringify(s.normal);
    if (this._stage('normal', kN, () => normalFromHeight(this.maps.height, w, h, s.normal, wrap))) changed.add('normal');
    const kT = kH + JSON.stringify([s.ao.radius, s.ao.strength]);
    this._stage('aoTex', kT, () => aoFromHeight(this.maps.height, w, h, s.ao, wrap));
    const kA = kT + JSON.stringify([s.ao.model, this.model ? this.modelVersion : -1]);
    if (this._stage('ao', kA, () => combineAO(this.maps.aoTex, this.model, n, s.ao.model))) changed.add('ao');
    const kC = JSON.stringify([s.metal.picks, s.metal.tolerance, s.metal.softness]);
    this._stage('color', kC, () => metalMask(this.rgba, w, h, s.metal));
    const kM = kC + JSON.stringify([wrap, s.metal.strokes]);
    if (this._stage('mask', kM, () => (s.metal.strokes.length ? paintStrokes(Float32Array.from(this.maps.color), w, h, s.metal.strokes, wrap) : this.maps.color))) changed.add('mask');
    const kR = kT + kM + JSON.stringify([s.rough, s.metal.roughness]);
    if (this._stage('rough', kR, () => roughnessMap(this.lum, this.maps.aoTex, this.maps.mask, n, s.rough, s.metal))) changed.add('rough');
    const kMe = kM + JSON.stringify([s.metal.value, s.metal.base]);
    if (this._stage('metal', kMe, () => metallicMap(this.maps.mask, n, s.metal))) changed.add('metal');
    return { ...this.maps, changed };
  }
}

// ---------- Unity packing ----------
export const PIPELINES = Object.freeze({
  urp: { label: 'URP Lit', outputs: ['normal', 'metallicSmoothness', 'occlusion', 'height'] },
  standard: { label: 'Built-in Standard', outputs: ['normal', 'metallicSmoothness', 'occlusion', 'height'] },
  hdrp: { label: 'HDRP Lit', outputs: ['normal', 'maskMap', 'height'] },
  separate: { label: 'Separate maps', outputs: ['normal', 'height', 'ao', 'roughness', 'smoothness', 'metallic'] },
});

/** What each output is, its file suffix, and how Unity must import it. */
export const OUTPUTS = Object.freeze({
  normal: { suffix: '_Normal', format: 'rgba8', hint: 'Texture Type: Normal map' },
  metallicSmoothness: { suffix: '_MetallicSmoothness', format: 'rgba8', hint: 'sRGB off · R metallic, A smoothness (Source: Metallic Alpha)' },
  maskMap: { suffix: '_MaskMap', format: 'rgba8', hint: 'sRGB off · R metallic, G AO, B detail mask, A smoothness' },
  occlusion: { suffix: '_Occlusion', format: 'rgba8', hint: 'sRGB off' },
  height: { suffix: '_Height', format: 'gray16', hint: 'sRGB off · 16-bit' },
  ao: { suffix: '_AO', format: 'rgba8', hint: 'sRGB off' },
  roughness: { suffix: '_Roughness', format: 'rgba8', hint: 'sRGB off' },
  smoothness: { suffix: '_Smoothness', format: 'rgba8', hint: 'sRGB off' },
  metallic: { suffix: '_Metallic', format: 'rgba8', hint: 'sRGB off' },
});

const b8 = (v) => (v * 255 + 0.5) | 0;

/** Gray float map 0–1 → RGBA8 (for display and gray exports). `invert` gives 1 − v. */
export function grayToRGBA(f, invert = false) {
  const out = new Uint8ClampedArray(f.length * 4);
  for (let i = 0, o = 0; i < f.length; i++, o += 4) { const v = b8(invert ? 1 - f[i] : f[i]); out[o] = out[o + 1] = out[o + 2] = v; out[o + 3] = 255; }
  return out;
}

/** Gray float map 0–1 → Uint16Array 0–65535. */
export function grayTo16(f) {
  const out = new Uint16Array(f.length);
  for (let i = 0; i < f.length; i++) out[i] = (clamp01(f[i]) * 65535 + 0.5) | 0;
  return out;
}

/** Build one output buffer. Returns {format, data} (rgba8 → Uint8ClampedArray, gray16 → Uint16Array). */
export function packOutput(id, maps) {
  const n = maps.height.length;
  const { format } = OUTPUTS[id];
  if (id === 'normal') return { format, data: maps.normal };
  if (id === 'height') return { format, data: grayTo16(maps.height) };
  if (id === 'occlusion' || id === 'ao') return { format, data: grayToRGBA(maps.ao) };
  if (id === 'roughness') return { format, data: grayToRGBA(maps.rough) };
  if (id === 'smoothness') return { format, data: grayToRGBA(maps.rough, true) };
  if (id === 'metallic') return { format, data: grayToRGBA(maps.metal) };
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const m = b8(maps.metal[i]), s = b8(1 - maps.rough[i]);
    if (id === 'metallicSmoothness') { out[o] = out[o + 1] = out[o + 2] = m; out[o + 3] = s; }
    else if (id === 'maskMap') { out[o] = m; out[o + 1] = b8(maps.ao[i]); out[o + 2] = 255; out[o + 3] = s; }
    else throw new Error('Unknown output ' + id);
  }
  return { format, data: out };
}

/** Packed AO / roughness / metallic in R / G / B (preview texture for the 3D view). */
export function packORM(maps) {
  const n = maps.height.length, out = new Uint8ClampedArray(n * 4);
  for (let i = 0, o = 0; i < n; i++, o += 4) { out[o] = b8(maps.ao[i]); out[o + 1] = b8(maps.rough[i]); out[o + 2] = b8(maps.metal[i]); out[o + 3] = 255; }
  return out;
}

/** File name stem without extension, from a path or name. */
export function stem(p) { const name = String(p).split(/[\\/]/).pop(); const i = name.lastIndexOf('.'); return i > 0 ? name.slice(0, i) : name; }

/** Strip common albedo suffixes so "Rock_Albedo" exports as "Rock_Normal", not "Rock_Albedo_Normal". */
export function baseName(p) { return stem(p).replace(/[_\- ](albedo|basecolor|base_color|basemap|diffuse|color|col|diff|d)$/i, ''); }

// ---------- material slots (naming) ----------
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Which slot a texture belongs to, by name: a slot whose name is inside the texture name (or the
 * other way round), else the first slot still without a texture, else -1.
 * slots: [{name, hasTexture}].
 */
export function matchSlot(textureName, slots) {
  const t = norm(baseName(textureName));
  let best = -1, bestLen = 0;
  slots.forEach((s, i) => {
    const n = norm(s.name);
    if (n.length > bestLen && t && n && (t.includes(n) || n.includes(t))) { best = i; bestLen = n.length; }
  });
  if (best >= 0) return best;
  return slots.findIndex((s) => !s.hasTexture);
}

/** Export base names, one per slot: the texture's base name, plus the slot name when two would clash. */
export function exportNames(slots) {
  const base = slots.map((s) => baseName(s.texture));
  return base.map((b, i) => (base.indexOf(b) !== base.lastIndexOf(b) ? `${b}_${String(slots[i].name).replace(/[^\w\-]+/g, '_')}` : b));
}
