# Architecture

```
MapForge.exe (Rust, Tauri 2)           WebView2 window (src/)
┌─────────────────────────┐   IPC     ┌───────────────────────────────────────────────┐
│ main.rs                 │◄─────────►│ app.js     UI state S, DOM, 2D view, export   │
│  load_image  (decode)   │  invoke   │   │ postMessage            │ calls            │
│  save_png  rgba8/gray16 │           │   ▼                        ▼                  │
│  read_bytes / read_text │
│  write_text             │           │ worker.js              viewer3d.js            │
│  file_exists            │           │   │ imports              three.js (vendored)  │
│  dialog plugin          │           │   ▼                      OBJ, orbit, PBR      │
│  portable data dir      │           │ engine.js  pure map engine                    │
└─────────────────────────┘           └───────────────────────────────────────────────┘
```

## Layers
| Layer | File | Responsibility | Must not |
|---|---|---|---|
| Native shell | `src-tauri/src/main.rs` | Window, file I/O, image decode / PNG encode (8 and 16 bit), dialogs, portable data dir | Contain map logic |
| Engine | `src/engine.js` | Luminance, blur, height, normal, AO, metal mask, roughness, metallic, Unity packing, settings | Touch DOM, Tauri, WebGL or globals |
| Unity files | `src/unity.js` | `.meta` / `.mat` text for exported maps (D-015) | Touch DOM, Tauri or files |
| Worker | `src/worker.js` | Runs the engine off the UI thread: preview generator + export at full size | Hold logic beyond message plumbing |
| 3D viewer | `src/viewer3d.js` | three.js scene, textures, OBJ / FBX, camera, light, UV picking | Know about app state or compute maps |
| App / UI | `src/app.js` | State `S`, sliders, tabs, 2D view, picking, loading, export, presets | Re-implement engine or viewer code |
| Common base | `src/common/`, `src/setup.js`, `src/i18n.js` | Settings, languages, colors, new versions | Know about maps; be edited for one app |
| Markup / style | `src/index.html`, `src/styles.css` | Layout, import map for three, dark theme via CSS variables | Inline colors outside variables |

## Data flow
Every step below runs per material slot; worker messages and viewer textures are keyed by slot id.

1. **Load texture**: path → `invoke('load_image')` → `[w u32][h u32][rgba…]`. Browser: `createImageBitmap`.
   `S.albedo = {rgba, w, h, name, path}`.
2. **To the worker**: `{type:'albedo'}` with the full RGBA and `previewSize`. The worker keeps the full image
   for export and builds a `MapGenerator` on a box-downscaled copy; replies `albedoReady`.
3. **Preview**: each slider change (rAF-batched, one request in flight, latest wins) sends `{type:'preview', settings}`.
   `MapGenerator.update` reruns only stages whose settings changed (height → normal / AO, mask → roughness / metallic)
   and the worker returns display buffers for the changed maps plus a packed ORM texture (R AO, G rough, B metal).
4. **Show**: the viewer gets albedo / normal / ORM textures (`MeshStandardMaterial`) or a single map (unlit);
   the 2D view draws the selected tab's buffer.
5. **Pick metal**: click on the 2D view (canvas → UV) or the 3D view (raycast → UV) → 3×3 average of the
   full-size albedo → `S.settings.metal.picks`. **Paint / erase**: drags add UV points to
   `S.settings.metal.strokes`; the engine paints them over the color mask (D-016).
5b. **Model AO**: with a model loaded, `runBakes` calls `viewer.bakeAO(slot)` (GPU) → `{type:'modelAO'}` → the
   worker pads seams and gives it to the slot's generators, which multiply it into AO (D-017).
6. **Export**: `{type:'export', settings, pipeline}` → the worker builds a new generator at full size and
   `packOutput` for each output of `PIPELINES[pipeline]` → `invoke('save_png', raw, {headers: x-path, x-format})`.
7. **Unity files** (option): per map `textureMeta` (GUID reused from an existing .meta), then `materialYAML`
   + `materialMeta` per slot, via `write_text`.

## State (`S` in app.js)
`slots[] {id, name, albedo, settings, preview}` (one per model material, D-013), `active`; `S.albedo`, `S.settings`,
`S.preview` are getters on the active slot. `preview {w, h, albedo, height, normal, ao, rough, smooth, metal, orm}`.
Also `pipeline`, `tab`, `view3d` ('lit' | 'map'), `previewSize`, `tool` (null | pick | paint | erase), `brush`, `modelSerial`, `modelName`,
`view {zoom, x, y, fit}` (2D view), `exportFolder`.

## File layout
```
src/            index.html, styles.css, app.js, setup.js, i18n.js, worker.js, viewer3d.js, engine.js, unity.js
src/common/     common base, copied as it is to several apps
src/vendor/three/  three.module.js, three.core.js, LICENSE, addons/{loaders,controls,environments,libs,curves}/ (mirrors examples/jsm)
src-tauri/      Cargo.toml, Cargo.lock, build.rs, tauri.conf.json, windows-app-manifest.xml, capabilities/, icons/, src/main.rs
tests/          engine.test.mjs (procedural textures, no fixtures), unity.test.mjs, common.test.mjs, i18n.test.mjs; ui/run.mjs (Playwright, fake Tauri)
packaging/      README.txt (goes into the zip)
docs/           progress, decisions, architecture, catalog, mistakes; screenshot.png (app screenshot);
                images/before-after.gif (README showcase, D-020, D-021)
LICENSE         MIT with the Commons Clause (D-023)
README.md       public page for users: screenshot, features, how it works, building from source
scripts/        cross-windows-gnu.toml (emergency local cross build, see HueGroups D-012), notices.mjs (licenses in the zip)
.github/workflows/build-release.yml
```
