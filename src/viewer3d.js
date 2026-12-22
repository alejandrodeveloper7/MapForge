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
    /** Texture UV (0–1, v down like image rows) under a canvas point, or null. */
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
    render: request,
  };
}
