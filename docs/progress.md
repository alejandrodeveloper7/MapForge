# Progress

_Last updated: 2026-12-22 · Version: 0.3.0 (submeshes, export spinner, splitter; released by CI on merge, D-011)_

## State
v0.1.0 is released; v0.2.0 adds FBX. Both are checked in a headless browser (Chromium + SwiftShader, no Tauri): texture and OBJ
loading, live preview of every map, metal picking, preset buttons and the export pipeline in the worker.
The Windows build runs in CI on the pull request. Not yet tried by the user on Windows.

## Done (v0.3.0)
- Models with several submeshes / materials: one slot per material (by name). Each slot has its own texture,
  sliders, metal colors and preview; the Materials list (left) selects the slot the sliders edit. Dropping or
  opening several textures assigns each to the material whose name it contains, else to an empty one.
  "Copy settings to all" copies the sliders (not the metal colors). Clicking metal on another material in
  3D switches to it. Export writes every textured material, one name per material (slot name added on clashes).
- Export shows a spinner and "Exporting n/m…" on the dialog button and a spinner on the toolbar button.
- Draggable splitter between the 3D view and the texture view (remembered; double-click resets).
- Checked headless: 2-material OBJ with 2 textures matched by name, export of 8 maps, FBX single material.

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
- Presets save and load the selected material's settings only.

## Next steps
1. Try more real Store FBX files with several materials (user tests single-material Store FBX fine).
2. v2: AO baked from the model's geometry (ray casting in UV space).
3. v2: write Unity `.meta` files (import settings) and / or a `.mat` for the chosen pipeline.
4. Brush to paint the metal mask by hand (decided later by the user).
