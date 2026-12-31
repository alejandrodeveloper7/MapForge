# MapForge – working rules

Portable Windows 11 desktop app (Tauri 2 + vanilla JS + vendored three.js) that generates Unity PBR maps
(normal, height, AO, roughness/smoothness, metallic) from a base texture and previews them on a 3D model.

## Before touching code
1. Read `docs/progress.md` (current state, next steps).
2. Read `docs/catalog.md` before creating **any** function, module, dependency or UI pattern.
   If something similar exists, reuse or extend it. Do not duplicate.
3. Skim `docs/mistakes.md` so known errors are not repeated.
4. For structural changes, read `docs/architecture.md` and the relevant entries in `docs/decisions.md`.

## After every change (same commit)
- `docs/progress.md`: update state, done items, next steps.
- `docs/catalog.md`: add / change / remove every module, export, command, dependency or reusable helper you touched.
- `docs/decisions.md`: add an entry for any non-obvious choice (what, why, alternatives rejected).
- `docs/mistakes.md`: add any bug or wrong approach worth not repeating, with the fix.
- `docs/architecture.md`: update if layers, data flow or file layout changed.

## Checks and releases
- Run `npm test` (Node 22, no install) before every commit. CI runs it too.
- UI changes: `NODE_PATH=$(npm root -g) node tests/ui/run.mjs [screenshot folder]` (needs Playwright installed globally;
  `ONLY=<part of a name>` runs one scenario). A new flow adds a scenario. The app also runs in a plain browser (`IS_TAURI` in app.js).
- Release: bump the version (see below) and merge to `main`. GitHub Actions builds on Windows and, when no
  release `vX.Y.Z` exists yet, creates the tag and publishes `MapForge-X.Y.Z-portable-win64.zip` (D-011).
  A merge without a version bump builds but publishes nothing. Never hand-build release zips.

## Code rules
- `src/engine.js` is pure: no DOM, no Tauri, no globals. Only RGBA buffers in, maps out.
  Anything about map generation or Unity channel packing lives there. Sizes are fractions of the image (D-004).
- `src/unity.js` is pure too: Unity `.meta` / `.mat` text from GUIDs and sizes. Shader GUIDs live in `SHADERS`.
- `src/worker.js` only runs the engine off the UI thread. No logic of its own beyond message plumbing.
- `src/viewer3d.js` owns three.js / WebGL. No app state, no engine math.
- `src/app.js` owns UI state (`S`) and DOM. It calls the engine (via the worker) and the viewer, never re-implements them.
- Rust (`src-tauri/src/main.rs`) only does what the webview cannot: file I/O, image decode/encode,
  native window setup. Keep commands small and generic.
- No new runtime dependency without a decision entry. The only JS dependency is three.js, vendored in
  `src/vendor/three/` unmodified (D-002). Never load anything from a CDN.
- Every text of the interface lives in `src/i18n.js`, in English and Spanish at the same time. Names of Unity's own options stay in English.
- `src/common/` is the common base shared by several apps. Never edit it for MapForge only: read its `README.md` first.
- The only address the app contacts is `api.github.com` (`csp` in `tauri.conf.json`). The import map of `index.html` is allowed
  by its hash there: a test fails when they differ. `open_url` opens only pages of this repository.
- The license is MIT with the Commons Clause: write "source available", never "open source".
- Dark theme only; colors come from the CSS variables in `src/styles.css`. A new grey (surface, line, dim text) is one more variable there and in `GREYS` (`src/setup.js`), or it ignores the background color.
- Unity conventions: normal maps are OpenGL (green up); smoothness = 1 − roughness; mask channels in `OUTPUTS` / `packOutput`.
- Bump the version in `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, the root package in `src-tauri/Cargo.lock`
  and the `assemblyIdentity` in `src-tauri/windows-app-manifest.xml` together (CI fails if they differ).
