# Progress

_Last updated: 2026-12-31 · Version: 0.7.0 · Status: finished_

## State
**Finished** on 2026-12-23, after testing v0.5.0 on Windows with real Asset Store models
and Unity: maps, model AO, metal brush and the Unity .meta / material export all work as intended. Every
release (v0.1.0 to v0.5.0) is published by CI. Reopen only for new bugs, UX fixes or new features.

## Done (v0.7.0)
- Background color, besides the accent: six dark backgrounds from the common base (D-025).

## Done (v0.6.0)
- Common base (`src/common/`): settings, English and Spanish, app color, notice of new versions, link for bugs and ideas (D-022).
- The window can only load its own files and ask GitHub for versions (D-024).
- MIT with the Commons Clause (D-023), licenses of the libraries in the zip, forms for issues.
- UI scenarios in headless Chromium with a fake Tauri (`tests/ui/run.mjs`).
- To check by hand on Windows: opening the download page, and an FBX model and a full export under the new content policy.

## Done after v0.5.0 (docs only)
- The repo is public: README written for users (screenshot at the top, features, how it works, building from
  source). Developer notes stay in `CLAUDE.md` and `docs/`. Screenshot `docs/screenshot.png`, taken headless (D-018).
  Docs reworded to read well publicly (no personal details or quotes).
- README: five highlights at the top, the full list under "All features"; screenshot retaken with a clean
  test texture (M-008). MIT license added (D-019).
- README showcase images (D-020): `docs/images/before-after.gif` (a wheel turning: base texture only → generated maps
  → result) at the top (D-021). The app screenshot also shows the wheel now; the crate images are gone.

## Done (v0.5.0)
- Metal tools: Pick color / Paint / Erase buttons with the instructions shown right under them while a tool is
  on (replaces the badge that stretched over the 3D view, M-007). Keys P / B / E, Esc stops.
- Brush: paint or erase metal by dragging on the texture (round cursor at the real brush size; right-drag pans)
  or on the model. Strokes are stored as UV points in the material's settings, so they work at any resolution
  and are saved in presets (D-016). Undo (Ctrl+Z), Clear, stroke count; brush size remembered. On the model,
  points are only joined when close in UV space, so a stroke never draws a line across another UV island.
  Erase also removes metal that a picked color made. Reset / Copy settings to all keep strokes, like picks.
- Model AO: AO baked on the GPU from the model's geometry (256 directions, depth maps, drawn in UV space) and
  multiplied into the AO map. Sliders "From model" (amount) and "Model reach" (how far parts shadow each
  other) in Ambient occlusion; only active with a model. Baked per material at up to 1024 px, seams padded,
  re-baked when the model, texture size or reach changes, and before export (D-017). Roughness keeps the
  texture AO only.
- Checked in Unity: the v0.4.0 .meta files and URP material import correctly.

## Done (v0.4.0)
- Export option "Unity files (.meta + material)" (on by default, remembered). Every map gets a `.meta` with the
  right import settings (Normal map type; sRGB off on data maps; alpha used where it holds smoothness; max size
  = the texture's size). One material per textured slot: URP Lit, Standard or HDRP Lit (none for Separate maps),
  with every map linked by GUID, Smoothness Source = Metallic Alpha and the map keywords on (D-015).
- Existing `.meta` GUIDs are reused when overwriting, so materials that already use the files stay linked.
- The albedo is linked through its own `.meta`; if it has none and sits in the export folder, one is written.
  Otherwise the material's Base Map stays empty and the app says so.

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
None planned. Backlog, if the project is reopened:
- Brush outline in the 3D view (only the 2D view shows it now).
- Model AO for UVs outside 0–1 (tiling UVs are baked as they are; they overlap now).
- Odd cases from more Store FBX files with several materials, if they show up.
