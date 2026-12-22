# Progress

_Last updated: 2026-12-22 · Version: 0.2.0 (user tested it, feedback below) (FBX import; released automatically by CI on merge, D-011)_

## State
v0.1.0 is released; v0.2.0 adds FBX. Both are checked in a headless browser (Chromium + SwiftShader, no Tauri): texture and OBJ
loading, live preview of every map, metal picking, preset buttons and the export pipeline in the worker.
The Windows build runs in CI on the pull request. Not yet tried by the user on Windows.

## Done (v0.2.0)
- FBX import (binary, zlib-compressed binary and ASCII), through three.js `FBXLoader`. The file's materials
  and texture paths are ignored; centimetre-scale models are normalised like OBJ. Checked headless with
  generated FBX cubes in all three encodings. Not yet tried on real Store / DCC exports.

## Done (v0.1.0)
- Open a base texture (PNG, JPG, TGA, BMP) and an OBJ model (one material, v1 scope); drag & drop both.
- Preview on the model or on a sphere / cube / plane, with light angle, environment strength and tiling.
- Maps from the albedo, all live with sliders (preview at 512 / 1K / 2K in a Web Worker):
  - Height: fine / medium / large bands, "Remove lighting", smooth, contrast, invert.
  - Normal: strength, flip green (DirectX). OpenGL by default, as Unity expects.
  - AO: cavities from the height, radius, strength.
  - Roughness: base, brightness → smoothness, rougher cavities. Smoothness = 1 − roughness.
  - Metallic: base metallic + metal mask by picked colors (click on the texture or the model), tolerance,
    edge softness, metal amount, metal roughness.
- Seamless option (wrapped edges) for tiling textures.
- Unity packing: URP Lit and Built-in Standard (_Normal, _MetallicSmoothness, _Occlusion, _Height 16-bit),
  HDRP Lit (_Normal, _MaskMap, _Height), Separate maps. Import hints shown in the app and the README.
- Export to a folder (default: the texture's folder), with name stem (albedo suffixes stripped), skip or overwrite.
- Save / load presets (JSON). Reset per section, reset all, double-click a slider to reset it.
- 14 engine tests (node:test). CI builds the portable zip on Windows with exe metadata and manifest.
- Automatic releases: merging to `main` with a new version creates the tag and the GitHub Release (D-011).

## Known limitations
- Maps come from the albedo only. Textures with strong baked lighting need "Remove lighting"; flat
  textures give flat maps.
- The preview approximates Unity's lighting (three.js MeshStandardMaterial, room environment), it is not identical.
- Height is not shown as displacement in 3D (only through the normal map).
- One material per model.

## Next steps
User feedback 2026-12-22 on v0.2.0: "it's great". Do these in the next phase, not before:
1. Export feedback: show a spinning spinner on or next to the Export button while it works (today it only
   changes the text to "Exporting…").
2. Draggable splitter between the 3D view and the 2D texture view, so the space can be shared as wanted.

Then:
3. Try FBX files from the Asset Store (multi-material, skinned, embedded textures) and fix what breaks.
4. v2: AO baked from the model's geometry (ray casting in UV space).
5. v2: write Unity `.meta` files (import settings) and / or a `.mat` for the chosen pipeline.
6. Brush to paint the metal mask by hand (decided later by the user).
