# MapForge

![MapForge: a crate model with its generated PBR maps, the normal map on the right and the sliders](docs/screenshot.png)

A portable Windows tool that turns one base texture into a complete PBR material for Unity. Open a model (OBJ or FBX) and its albedo, tune the generated maps while you see them on the model, and export the textures together with their Unity `.meta` files and a ready-made material. Drop the folder into your Unity project and the material already works.

It is made for 3D artists, modelers and indie developers who work with Asset Store models or AI-generated textures that only come with a color map.

**Download:** get the latest `MapForge-<version>-portable-win64.zip` (about 2.6 MB) from [Releases](../../releases), unzip it and run `MapForge.exe`. There is nothing to install, and the app works offline.

## Features

- **PBR maps from one texture**, all updated live as you move the sliders:
  - Height, built from fine, medium and large detail, with an option that removes light and shadows baked into the photo.
  - Normal in OpenGL format (green up), as Unity expects, with a DirectX option for other engines.
  - Ambient occlusion from the texture's cavities.
  - Roughness and smoothness, driven by brightness and cavities, with their own roughness for metal parts.
  - Metallic, only where you mark it.
  - Seamless mode for tiling textures, so every map wraps at the edges.
- **3D and 2D preview:**
  - A PBR view close to Unity's Lit shader, with light angle, environment strength and tiling.
  - Preview on your model or on a sphere, cube or plane.
  - A 2D tab for each map, with zoom and pan. "Selected map" also shows that map on the model.
  - A movable splitter between the 3D and 2D views.
- **Models with several materials:**
  - OBJ and FBX (binary, compressed or ASCII).
  - Each material of the model gets its own texture, sliders and preview.
  - Drop several textures at once and each one goes to the material whose name it contains.
  - "Copy settings to all" applies one material's settings to the rest.
- **Ambient occlusion from the model's geometry:**
  - Contact shadows from the model's own shape are baked on the GPU and multiplied into the texture's AO.
  - "From model" sets how much is added and "Model reach" how far apart parts still shadow each other.
  - The bake runs again by itself when the model, the texture or the reach changes.
- **Metal mask:**
  - **Pick color:** click a metal part on the texture or on the model, and every part with that color becomes metal, with tolerance and soft edges.
  - **Paint and Erase:** drag on the texture or directly on the 3D model. The 2D cursor shows the real brush size, and Ctrl+Z undoes a stroke.
  - Strokes are stored independently of resolution, so the preview and a 4K export match.
- **Export ready for Unity:**
  - Channels packed for each pipeline:

    | Pipeline | Files |
    | --- | --- |
    | URP Lit, Built-in Standard | `_Normal`, `_MetallicSmoothness` (metallic in RGB, smoothness in alpha), `_Occlusion`, `_Height` |
    | HDRP Lit | `_Normal`, `_MaskMap`, `_Height` |
    | Separate maps | One PNG per map, for other engines |

  - Height is written as a 16-bit PNG.
  - **Unity files:** a `.meta` for each texture with its import settings already set (Normal map type, sRGB off on data maps, alpha, full max size), and a `.mat` material with every map linked and Smoothness Source set to Metallic Alpha. No Unity plugin or script is needed.
  - Exporting again over the same files keeps their GUIDs, so materials that use them stay linked.
  - Every material of the model is exported in one go.
- **Presets:** save and load your settings as JSON.

Keys: P picks a color, B paints, E erases, Esc stops the tool, Ctrl+Z undoes, Ctrl+O opens a texture and Ctrl+E exports.

Requirements: Windows 10 or 11 with Microsoft Edge WebView2, which Windows 11 already includes. The .exe is not signed, so SmartScreen may warn the first time. Choose "More info" and then "Run anyway".

## How it works

- Map generation runs in a Web Worker with a cache per stage, so moving a slider only recomputes the maps that depend on it and the interface stays smooth.
- Every size (blur radius, brush, detail band) is a fraction of the image, so a 1K preview and a 4K export look the same.
- The model AO renders the model from 256 directions into depth maps and tests each texel in UV space. UV seams are padded so no edges show.
- The metal color match measures distance in the OKLab color space, which follows how people see color more closely than RGB does.
- The Unity `.meta` and `.mat` files are written as Unity's own YAML text, with the GUIDs of the built-in shaders.

## Project layout

Read [`CLAUDE.md`](CLAUDE.md) before changing code. The project documentation lives in [`docs/`](docs/): progress, architecture, catalog, decisions and mistakes.

- `src/engine.js`: the pure map engine (RGBA buffers in, maps out) and the Unity channel packing.
- `src/unity.js`: the pure generator of Unity `.meta` and `.mat` text.
- `src/worker.js`: runs the engine off the UI thread.
- `src/viewer3d.js`: the three.js scene, model loading, picking and the GPU AO bake.
- `src/app.js`, `src/index.html`, `src/styles.css`: the interface and its state.
- `src/vendor/three/`: three.js, vendored unmodified. It is the only JS dependency, and nothing is loaded from the internet.
- `src-tauri/`: the native Rust shell. It decodes and encodes images and reads and writes files.
- `tests/`: engine and Unity file tests.

## Releases

Every push to `main` is built on Windows by GitHub Actions (`.github/workflows/build-release.yml`). If the version has no release yet, one is published with `MapForge-<version>-portable-win64.zip`.

To ship a version, bump it in `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, the root package in `src-tauri/Cargo.lock` and the `assemblyIdentity` in `src-tauri/windows-app-manifest.xml`, then merge into `main`.

## Building on Windows

1. Install [Rust](https://rustup.rs) with the Visual Studio Build Tools ("Desktop development with C++" workload).
2. In `src-tauri`, run `cargo build --release`. The executable is written to `src-tauri/target/release/mapforge.exe`. Built this way (MSVC), it does not need `WebView2Loader.dll` next to it.

The frontend needs no build step. You can also try the interface in a browser by serving the `src` folder with any static server (for example `python -m http.server` inside `src`). In the browser, files are downloaded instead of written to a folder.

## Tests

`npm test` runs the engine and Unity file tests with Node 22. There is nothing to install.
