# Decisions

Format: **ID · date · title** – decision, why, alternatives rejected. Never delete; mark superseded.

**D-001 · 2026-12-20 · Same stack as HueGroups: Tauri 2 + plain ES modules**
Small portable exe using the system WebView2, and the CI release, exe metadata, manifest, portable data dir
and docs harness are reused as they are. Electron (100+ MB) and .NET (60–80 MB, no free 3D preview) rejected.

**D-002 · 2026-12-20 · three.js r187, vendored, as the only JS dependency**
Needed for the 3D preview: OBJ loading (FBX next), orbit camera, a PBR material close to Unity Lit, an
environment for reflections. Writing those by hand is weeks of work for a worse result. Vendored unmodified
in `src/vendor/three/` with its MIT license and an import map, so no npm install, bundler or CDN is needed
and the exe works offline. Only the three addons in use are copied. Updating = copy the new files.
Babylon.js rejected (bigger, less common loaders setup); a custom WebGL renderer rejected (no FBX).

**D-003 · 2026-12-20 · Map generation on the CPU in a Web Worker, not in shaders**
The engine stays pure JS, testable in Node, and identical for preview and export. A 1K preview takes
~80–600 ms per change in a worker (only changed stages rerun, see `MapGenerator`), which keeps the UI fluid.
GPU shaders would be faster but untestable in CI and would need a second implementation for 16-bit export.

**D-004 · 2026-12-20 · Every size is a fraction of the image's longest side**
Blur radii (`SCALES`, AO radius, smooth) and the normal strength scale with resolution, so the downscaled
preview and the full-size export look the same. Tested in "preview and export look alike".

**D-005 · 2026-12-20 · Height = band-pass layers of luminance + removable low frequencies**
Three difference-of-Gaussian bands (fine / medium / large) and the remainder. The remainder is mostly baked
lighting, so "Remove lighting" scales it down. All bands share one normalisation (M-001). Final range by the
1 % / 99 % quantiles so one outlier does not flatten the map.

**D-006 · 2026-12-20 · Metallic by picked colors (OKLab distance), brush later**
Scope for v1. Same OKLab math as HueGroups. A per-color cache keeps 4K masks fast.

**D-007 · 2026-12-20 · Unity packing and conventions**
URP Lit and Built-in Standard: `_MetallicSmoothness` (RGB metallic, A smoothness; Source = Metallic Alpha),
`_Occlusion`, `_Normal`, `_Height`. HDRP Lit: `_MaskMap` (R metallic, G AO, B detail mask = 1, A smoothness).
Normals in OpenGL convention (green up) like Unity, with a DirectX flip for other engines. Height is 16-bit
gray PNG (8-bit causes stepping in parallax). Default pipeline URP (the most common one for new projects).

**D-008 · 2026-12-20 · OBJ first, FBX in the next iteration** _(FBX added in 0.2.0, see D-012)_
Scope choice to ship v1 sooner. The loader code is isolated in `viewer3d.js` (`loadOBJ`), so FBX is one more addon and method.

**D-009 · 2026-12-20 · `save_png` takes an `x-format` header (rgba8 / gray16)**
One generic command instead of one per format, same raw-body IPC as HueGroups.

**D-010 · 2026-12-20 · The app also runs in a plain browser**
`IS_TAURI` false → file inputs, downloads (height as 8-bit there) and a `window.__mapforge` test hook.
Used to check the UI headless with Playwright; not a shipped feature.

**D-011 · 2026-12-20 · Releases publish themselves on merge to main**
Releases must be automatic. On every push to `main` the workflow reads the version from
`tauri.conf.json`; if `gh release view vX.Y.Z` finds no release, `softprops/action-gh-release` creates the tag
on that commit and publishes the zip. So "bump version + merge" is the whole release, and merges without a
bump only build. Pushing a tag by hand still works. Rejected: releasing on every merge with an auto-incremented
version (versions would drift from Cargo.toml / the manifest), and pushing tags from the development environment (not allowed there).

**D-012 · 2026-12-22 · FBX through three.js FBXLoader, file bytes via `read_bytes`**
Same vendored three.js r187; FBXLoader needs `libs/fflate.module.js` (zlib arrays, MIT) and `curves/NURBS*`.
`src/vendor/three/addons/` now mirrors three's `examples/jsm` folders so the addons' relative imports work
unmodified. The FBX's texture paths point to the artist's disk, so a `LoadingManager` URL modifier answers
every texture request with a 1×1 PNG (no 404s, no errors); our material replaces theirs anyway.
A generic Rust `read_bytes` command returns the file as binary IPC. Rejected: converting FBX in Rust
(no mature crate; three's loader is the de-facto JS one) and asking users to convert to OBJ.

**D-013 · 2026-12-22 · Material slots for models with several submeshes**
Store models often use several materials. A slot per distinct material name in the model (OBJ `usemtl`, FBX materials); meshes and
geometry groups keep their material index and get our per-slot materials (`userData.slotIds`). Each slot has its
own albedo, settings and preview, and the worker keeps one `MapGenerator` per slot. The app keeps `S.albedo /
S.settings / S.preview` as getters on the active slot, so single-material code paths did not change.
On a new model, slots with the same name keep their texture and settings; a lone previous slot hands its
texture to the first new slot (texture opened before the model). Textures are matched to slots by name
(`matchSlot`). Rejected: one texture for the whole model (wrong for multi-material Store assets) and one tab
per material in the 2D view (the list + active slot is simpler and scales to many materials).

**D-014 · 2026-12-22 · Splitter position in localStorage**
The WebView's storage already lives in the portable `MapForge_data/` folder, so no file of ours is needed.

**D-015 · 2026-12-22 · Unity `.meta` files and a material written on export**
Saves setting up each texture and the material by hand in Unity (an easy step to get wrong, such as the
Smoothness Source). Plain text written by the app, no Unity needed:
- Texture `.meta` (TextureImporter, serializedVersion 12) with only the fields that matter set on purpose;
  Unity fills anything missing with its defaults. `maxTextureSize` = the texture's own size so 4K maps are not
  cut to the 2048 default.
- Material YAML referencing built-in shaders by their stable GUIDs (`SHADERS` in unity.js: URP Lit
  `933532a4…`, HDRP Lit `6e4ae406…`, built-in Standard fileID 46), textures by GUID, and the keywords that
  enable each map. No URP `AssetVersion` sub-asset: URP's material postprocessor adds it on import.
- GUIDs of existing `.meta` files are reused, otherwise random (crypto.getRandomValues).
- The albedo is only linked when Unity can resolve it: its own `.meta`, or one we write when it is in the
  export folder. We never write next to an albedo outside the export folder (the user's source files).
Rejected: a Unity editor script / package (needs installing in every project) and copying the albedo into the
export folder (duplicates large files).

**D-016 · 2026-12-22 · Metal brush strokes stored as UV points in the settings**
Strokes are `{m: paint|erase, r: radius (fraction of the longest side), p: [u, v, …]}` in `settings.metal.strokes`
and rasterised by the engine (`paintStrokes`) after the color mask, in order. Same idea as D-004: the preview and
the 4K export paint the same thing, presets keep them, the worker needs no bitmap. The app fills gaps between
points (a third of the radius apart); on the model it joins points only when close in UV space.
Rejected: a painted bitmap per slot (tied to one resolution, big to send to the worker on every move).

**D-017 · 2026-12-22 · Model AO baked on the GPU in the viewer, mixed in by the engine**
The viewer owns WebGL, so `viewer.bakeAO` renders, for 256 directions, a depth map of the whole model and then
the slot's meshes in UV space (vertex position = UV), testing each texel against it; additive float blending
sums cosine-weighted visibility. Occluders beyond "reach" fade out so a big model does not go dark everywhere.
The worker pads seams (`dilate`) and the engine multiplies it into AO (`combineAO`), resampled to any size.
Rejected: CPU ray casting in the worker (needs a BVH, seconds to minutes on Store models) and three.js
addons (no AO baker ships with three.js). Needs float render targets (EXT_color_buffer_float), which WebView2 has.

**D-018 · 2026-12-25 · README screenshot taken headless, stored in `docs/`**
The public README opens with `docs/screenshot.png` (2880×1720): a 2-material crate OBJ with wood and metal-plate
textures (procedural test textures, no third-party assets; see M-008), one plate color picked as metal, Lit view, Normal tab. Taken in headless Chromium (SwiftShader) at
device scale 2 from the browser build, with the status bar text set to a neutral line. Retake it the same way
after visible UI changes. Rejected: a Windows capture by hand (not reproducible from here).

**D-019 · 2026-12-25 · MIT license** (superseded by D-023)
Anyone may use, change and sell the code if the copyright notice stays.
Copyright holder is the GitHub user `alejandrodeveloper7`. `LICENSE` at the root, `license = "MIT"` in Cargo.toml.
three.js keeps its own MIT notice in `src/vendor/three/LICENSE`.

**D-020 · 2026-12-25 · README showcase images rendered headless and composed in Python**
`before-after.png` (base texture only → the generated maps → the result) opens the README, in the same card
style as HueGroups' before/after image; `turntable.gif` shows the crate turning with the base texture only
next to the same view with MapForge's maps. Both use the procedural test textures (no third-party assets) and
come from the browser build in headless Chromium: the 3D pane is made full-window, the view is set with
mouse drags and the wheel, frames are read from the WebGL canvas, and the "base texture only" pass drops the
normal and ORM textures in the viewer (`setNormal` / `setORM` with null). Pillow lays out the cards, ffmpeg
builds the GIF (palette per run, 780 px wide, about 3.5 MB) and an MP4 for other uses.
Rejected: a screen recording of the whole app (small model, busy frame) and a light sweep only (the change
was too subtle to read in a GIF).

**D-021 · 2026-12-26 · Animated README hero with a wheel, figure-eight orbit**
The README now opens with `before-after.gif`: the three cards of D-020 with the project's own wheel model and
texture (no third-party assets) turning on the left and right cards while the maps stay still.
The camera follows a figure-eight (yaw ±26°, pitch ±12°, 48 frames, closed loop in whole-pixel drags) instead of
a sideways swing, because tilting shows the light moving over the relief and the metal reflections much better.
The wheel's metal mask is painted with brush strokes over the rim: the model is read with the vendored FBXLoader
and every UV triangle within the outer 15 % of the wheel's radius counts as rubber. The app screenshot
(D-018) was retaken with the same wheel, and the crate turntable GIF was dropped: a plain box shows the maps
less clearly than a wheel with a metal rim. Rejected: a sideways-only turn (flatter, reads like any 3D viewer) and a still image
(the reflections are the point).

**D-022 · 2026-12-31 · Common base as a copied folder**
Settings, languages, color and the notice of new versions are the same in several apps. `src/common/` is copied unchanged and has
a version number. A package or a submodule was rejected: the apps have no build step, and one repository should be enough to build.
The app only tells about new versions: updating by itself would need a signature and replace an exe that is in use.

**D-023 · 2026-12-31 · MIT with the Commons Clause**
Anyone can use, read and change the app, also at work, but not sell it. It is "source available", not open source. Plain MIT
was replaced because it allows reselling the app. What the app exports has no conditions.

**D-024 · 2026-12-31 · Content policy with the hash of the import map**
The window had no limits (`csp: null`). Now it loads only its own files and can only contact `api.github.com`. The import map that
three.js needs is an inline script, so it is allowed by its hash instead of allowing every inline script.

**D-025 · 2026-12-31 · The background takes the hue of a color, never its light**
The person chooses among six backgrounds, besides the original colors. Only their hue is used: every grey keeps its place between dark
and light and gets a bit more light, so the hue is seen and the text stays readable. The greys are variables of `:root`, listed in
`GREYS` (`setup.js`). A free color was rejected: a light or strong one would leave text that cannot be read.
The area behind the 3D and 2D views (`--view-bg`) never changes: a tinted surround misleads when judging the colors of a texture.
