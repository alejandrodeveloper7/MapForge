// 3D preview: three.js scene with a PBR material close to Unity's Lit. Owns WebGL only, no app state.
import * as THREE from 'three';
import { OrbitControls } from './vendor/three/addons/controls/OrbitControls.js';
import { OBJLoader } from './vendor/three/addons/loaders/OBJLoader.js';
import { FBXLoader } from './vendor/three/addons/loaders/FBXLoader.js';
import { RoomEnvironment } from './vendor/three/addons/environments/RoomEnvironment.js';

/** RGBA8 image (rows top-down) → DataTexture. Rows are flipped so v = 0 is the bottom, as in OBJ / Unity. */
function makeTexture(rgba, w, h, srgb) {
  const flipped = new Uint8Array(w * h * 4), row = w * 4;
  for (let y = 0; y < h; y++) flipped.set(rgba.subarray((h - 1 - y) * row, (h - y) * row), y * row);
  const t = new THREE.DataTexture(flipped, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** Slot id used for primitive shapes and models with one material. */
export const DEFAULT_SLOT = 'm0';
const EMPTY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/58BAwAI/AL+hc2rNAAAAABJRU5ErkJggg==';

const SHAPES = {
  sphere: () => new THREE.SphereGeometry(1, 160, 80),
  cube: () => new THREE.BoxGeometry(1.5, 1.5, 1.5),
  plane: () => new THREE.PlaneGeometry(2.4, 2.4),
  cylinder: () => new THREE.CylinderGeometry(0.9, 0.9, 1.8, 96, 1),
};

// ---------- model AO bake (GPU) ----------
// For many directions around the model: render a depth map from that direction, then draw the meshes of one
// material in UV space and test each texel's world position against it. Additive blending sums, per texel,
// cosine-weighted visibility (R), weight (G) and sample count (A). Occluders farther than `reach` count less.
const BAKE_VS = `
varying vec3 vPos; varying vec3 vNrm;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vPos = wp.xyz; vNrm = normalize(mat3(modelMatrix) * normal);
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}`;
const BAKE_FS = `
uniform sampler2D depthMap; uniform mat4 shadowVP; uniform vec3 dir; uniform float range; uniform float reach; uniform float texel;
varying vec3 vPos; varying vec3 vNrm;
void main() {
  vec3 n = normalize(vNrm);
  float c = dot(n, dir), w = max(c, 0.0);
  float bias = texel * (1.5 + 3.0 * sqrt(max(0.0, 1.0 - w * w)) / max(w, 0.15));
  vec4 sc = shadowVP * vec4(vPos + n * texel, 1.0);
  vec3 p = sc.xyz / sc.w * 0.5 + 0.5;
  float occ = 0.0;
  if (w > 0.0 && p.x > 0.0 && p.x < 1.0 && p.y > 0.0 && p.y < 1.0) {
    float delta = (p.z - texture2D(depthMap, p.xy).x) * range;
    if (delta > bias) occ = 1.0 - smoothstep(reach * 0.5, reach, delta);
  }
  gl_FragColor = vec4(w * (1.0 - occ), w, 0.0, 1.0);
}`;

/** Evenly spread unit directions on a sphere (Fibonacci). */
function sphereDirs(n) {
  const out = [], ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - ((i + 0.5) / n) * 2, r = Math.sqrt(1 - y * y), a = i * ga;
    out.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r));
  }
  return out;
}

export function createViewer(canvas, { background = '#0e0f13' } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(background);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.6;

  const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 100);
  let userMoved = false;
  /** Frame a radius-1.25 sphere in both directions, whatever the pane's aspect. */
  function fitCamera() {
    const half = THREE.MathUtils.degToRad(camera.fov / 2), fit = Math.min(Math.tan(half), Math.tan(half) * camera.aspect);
    const d = 1.25 / Math.sin(Math.atan(fit));
    camera.position.set(0, 0.35, 1).normalize().multiplyScalar(d);
    controls.target.set(0, 0, 0);
    controls.update();
  }
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.addEventListener('start', () => { userMoved = true; });

  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  scene.add(sun, sun.target);

  /**
   * One material slot per material of the model (submesh). Each has its own lit and unlit material
   * and its own textures. Primitive shapes show the active slot.
   */
  const slots = new Map();
  function slot(id) {
    let sl = slots.get(id);
    if (!sl) {
      sl = {
        lit: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 1 }),
        flat: new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
        tex: { albedo: null, normal: null, orm: null, single: null },
        flipY: false,
      };
      slots.set(id, sl);
      syncSlot(sl);
    }
    return sl;
  }
  const root = new THREE.Group();
  scene.add(root);
  let shape = 'sphere', model = null, view = 'lit', repeat = 1, active = DEFAULT_SLOT;
  let raf = 0, dirty = true;

  function setLight(azimuthDeg, elevationDeg = 35) {
    const a = THREE.MathUtils.degToRad(azimuthDeg), e = THREE.MathUtils.degToRad(elevationDeg);
    sun.position.set(Math.sin(a) * Math.cos(e) * 5, Math.sin(e) * 5, Math.cos(a) * Math.cos(e) * 5);
    request();
  }
  setLight(-40);

  const matOf = (id) => { const sl = slot(id); return view === 'lit' ? sl.lit : sl.flat; };
  function applyMaterial() {
    root.traverse((o) => {
      if (!o.isMesh) return;
      const ids = o.userData.slotIds || [active];
      o.material = o.userData.multi ? ids.map(matOf) : matOf(ids[0]);
    });
    request();
  }

  function rebuild() {
    root.clear();
    if (shape === 'model' && model) root.add(model);
    else root.add(new THREE.Mesh((SHAPES[shape] || SHAPES.sphere)()));
    applyMaterial();
  }

  function swap(sl, key, t) {
    if (sl.tex[key]) sl.tex[key].dispose();
    sl.tex[key] = t;
    if (t) t.repeat.set(repeat, repeat);
    syncSlot(sl);
  }

  function syncSlot(sl) {
    const { lit, flat, tex } = sl;
    lit.map = tex.albedo;
    lit.color.set(tex.albedo ? 0xffffff : 0x9a9eab); // untextured slots stay neutral gray
    lit.normalMap = tex.normal;
    lit.normalScale.set(1, sl.flipY ? -1 : 1);
    lit.aoMap = lit.roughnessMap = lit.metalnessMap = tex.orm;
    lit.roughness = tex.orm ? 1 : 0.6; lit.metalness = tex.orm ? 1 : 0;
    lit.needsUpdate = true;
    flat.map = view === 'albedo' ? tex.albedo : tex.single;
    flat.color.set(flat.map ? 0xffffff : 0x3a3d48);
    flat.needsUpdate = true;
    request();
  }

  function resize() {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    renderer.setSize(r.width, r.height, false);
    camera.aspect = r.width / r.height;
    camera.updateProjectionMatrix();
    if (!userMoved) fitCamera();
    request();
  }
  new ResizeObserver(resize).observe(canvas);

  function frame() {
    raf = 0;
    const moving = controls.update();
    if (dirty || moving) { renderer.render(scene, camera); dirty = false; }
    if (moving) request();
  }
  function request() { dirty = true; if (!raf) raf = requestAnimationFrame(frame); }
  controls.addEventListener('change', request);

  /** Centre a loaded object, scale it to a 2-unit box and show it. Shared by every model format. */
  function useModel(g) {
    let meshes = 0, hasUV = true;
    const found = new Map(); // material → slot id, by name so meshes that share a material share a slot
    const order = [];
    const idOf = (m, k) => {
      // FBXLoader names its fallback material '__DEFAULT'; show it as 'Default'.
      const raw = m && m.name && !/^__/.test(m.name) ? m.name : '';
      const name = raw || (m && m.name ? 'Default' : `Material ${k + 1}`);
      if (!found.has(name)) { found.set(name, 'm' + found.size); order.push({ id: found.get(name), name }); }
      return found.get(name);
    };
    g.traverse((o) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      o.userData.multi = Array.isArray(o.material);
      o.userData.slotIds = mats.map((m, k) => idOf(m, found.size + k));
      for (const m of mats) if (m && m.dispose) m.dispose();
      meshes++;
      if (!o.geometry.attributes.uv) hasUV = false;
      if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
      o.frustumCulled = false; // skinned meshes keep bind-pose bounds
    });
    if (!meshes) throw new Error('No meshes found in the file.');
    g.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(g), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
    const k = 2 / (Math.max(size.x, size.y, size.z) || 1);
    const wrap = new THREE.Group();
    wrap.add(g);
    wrap.scale.setScalar(k);
    wrap.position.set(-c.x * k, -c.y * k, -c.z * k);
    if (model) model.traverse((o) => o.geometry && o.geometry.dispose());
    model = wrap;
    shape = 'model';
    rebuild();
    return { meshes, hasUV, slots: order };
  }

  rebuild();

  return {
    /** Parse OBJ text. Returns {meshes, hasUV}. One material for every mesh (v1). */
    loadOBJ(text) { return useModel(new OBJLoader().parse(text)); },
    /** Parse an FBX file (binary or ASCII). Its own materials and textures are ignored. */
    loadFBX(buffer) {
      // The file's texture paths point to the artist's disk: answer every request with an empty image.
      const manager = new THREE.LoadingManager();
      manager.setURLModifier(() => EMPTY_PNG);
      return useModel(new FBXLoader(manager).parse(buffer, ''));
    },
    setShape(s) { shape = s; rebuild(); },
    get hasModel() { return !!model; },
    /** Slot shown on primitive shapes. */
    setActiveSlot(id) { active = id; if (shape !== 'model' || !model) applyMaterial(); },
    /** Drop every slot's textures (new model or new set of slots). */
    clearSlots() { for (const sl of slots.values()) { for (const k of Object.keys(sl.tex)) if (sl.tex[k]) sl.tex[k].dispose(); sl.lit.dispose(); sl.flat.dispose(); } slots.clear(); applyMaterial(); },
    setAlbedo(id, rgba, w, h) { swap(slot(id), 'albedo', rgba ? makeTexture(rgba, w, h, true) : null); },
    setNormal(id, rgba, w, h, isDirectX) { const sl = slot(id); sl.flipY = !!isDirectX; swap(sl, 'normal', rgba ? makeTexture(rgba, w, h, false) : null); },
    setORM(id, rgba, w, h) { swap(slot(id), 'orm', rgba ? makeTexture(rgba, w, h, false) : null); },
    /** 'lit' = full material; 'albedo'; or any other name shows the gray map given to setSingle. */
    setView(v) { view = v; for (const sl of slots.values()) syncSlot(sl); applyMaterial(); },
    /** Gray map shown unlit, exactly as stored in the file (sRGB in = sRGB out). */
    setSingle(id, rgba, w, h) { swap(slot(id), 'single', rgba ? makeTexture(rgba, w, h, true) : null); },
    setRepeat(n) { repeat = n; for (const sl of slots.values()) for (const t of Object.values(sl.tex)) if (t) t.repeat.set(n, n); request(); },
    setLight,
    setEnvironment(intensity) { scene.environmentIntensity = intensity; request(); },
    resetCamera() { userMoved = false; fitCamera(); request(); },
    /** Texture UV (0–1, v down like image rows) and material slot under a canvas point, or null. */
    pick(clientX, clientY) {
      const r = canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
      const ray = new THREE.Raycaster();
      ray.setFromCamera(ndc, camera);
      const hit = ray.intersectObject(root, true).find((h) => h.uv);
      if (!hit) return null;
      const fr = (v) => v - Math.floor(v);
      const ids = hit.object.userData.slotIds || [active];
      const slotId = ids[(hit.face && hit.face.materialIndex) || 0] || ids[0];
      return { u: fr(hit.uv.x * repeat), v: 1 - fr(hit.uv.y * repeat), slot: slotId };
    },
    /** Turn camera orbiting on or off (off while a brush stroke is drawn on the model). */
    setOrbit(on) { controls.enabled = !!on; },
    /**
     * Bake ambient occlusion from the loaded model's geometry for one material slot, at w × h texels.
     * reach: how far occluders count, as a fraction of the model's size. Returns {data: Float32Array (AO 0–1,
     * rows top-down like images), cover: Uint8Array (1 where a UV triangle covers the texel), w, h} or null
     * when there is no model. Overlapping UVs get the average of the parts that share them.
     */
    bakeAO(slotId, w, h, { reach = 0.25, dirs = 256, depthSize = 2048 } = {}) {
      if (!model) return null;
      if (!renderer.extensions.has('EXT_color_buffer_float')) throw new Error('This graphics card cannot bake AO (no float render targets).');
      model.updateMatrixWorld(true);
      const sphere = new THREE.Box3().setFromObject(model).getBoundingSphere(new THREE.Sphere());
      const R = sphere.radius || 1, C = sphere.center;
      const depthRT = new THREE.WebGLRenderTarget(depthSize, depthSize, { depthTexture: new THREE.DepthTexture(depthSize, depthSize) });
      const acc = new THREE.WebGLRenderTarget(w, h, { type: THREE.FloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
      const depthMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false });
      const hidden = new THREE.MeshBasicMaterial({ visible: false });
      const uvMat = new THREE.ShaderMaterial({
        vertexShader: BAKE_VS, fragmentShader: BAKE_FS, side: THREE.DoubleSide, depthTest: false, depthWrite: false,
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquation: THREE.AddEquation,
        uniforms: {
          depthMap: { value: depthRT.depthTexture }, shadowVP: { value: new THREE.Matrix4() }, dir: { value: new THREE.Vector3() },
          range: { value: 3 * R }, reach: { value: Math.max(1e-3, reach * 2 * R) }, texel: { value: (2 * R) / depthSize },
        },
      });
      const depthScene = new THREE.Scene(), uvScene = new THREE.Scene();
      const copy = (o, mat) => { const m = new THREE.Mesh(o.geometry, mat); m.matrixAutoUpdate = false; m.matrix.copy(o.matrixWorld); m.frustumCulled = false; return m; };
      let any = false;
      model.traverse((o) => {
        if (!o.isMesh) return;
        depthScene.add(copy(o, depthMat));
        const ids = o.userData.slotIds || [DEFAULT_SLOT];
        if (!ids.includes(slotId)) return;
        any = true;
        uvScene.add(copy(o, o.userData.multi ? ids.map((id) => (id === slotId ? uvMat : hidden)) : uvMat));
      });
      const cam = new THREE.OrthographicCamera(-R, R, R, -R, 0.5 * R, 3.5 * R);
      const prev = { target: renderer.getRenderTarget(), autoClear: renderer.autoClear, color: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha() };
      const out = { data: new Float32Array(w * h).fill(1), cover: new Uint8Array(w * h), w, h };
      try {
        renderer.setClearColor(0x000000, 0);
        renderer.setRenderTarget(acc); renderer.clear();
        if (any) {
          renderer.autoClear = false;
          for (const d of sphereDirs(dirs)) {
            cam.position.copy(C).addScaledVector(d, 2 * R);
            cam.up.set(Math.abs(d.y) > 0.99 ? 1 : 0, Math.abs(d.y) > 0.99 ? 0 : 1, 0);
            cam.lookAt(C); cam.updateMatrixWorld(true);
            uvMat.uniforms.shadowVP.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
            uvMat.uniforms.dir.value.copy(d);
            renderer.setRenderTarget(depthRT); renderer.clear();
            renderer.render(depthScene, cam);
            renderer.setRenderTarget(acc);
            renderer.render(uvScene, cam);
          }
          const px = new Float32Array(w * h * 4);
          renderer.readRenderTargetPixels(acc, 0, 0, w, h, px);
          for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const i = ((h - 1 - y) * w + x) * 4, o = y * w + x; // GL rows go up, image rows go down
            if (px[i + 3] > 0) { out.cover[o] = 1; out.data[o] = px[i + 1] > 0 ? px[i] / px[i + 1] : 1; }
          }
        }
      } finally {
        renderer.setRenderTarget(prev.target); renderer.autoClear = prev.autoClear; renderer.setClearColor(prev.color, prev.alpha);
        depthRT.depthTexture.dispose(); depthRT.dispose(); acc.dispose(); depthMat.dispose(); hidden.dispose(); uvMat.dispose();
        request();
      }
      return out;
    },
    render: request,
  };
}
