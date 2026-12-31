# MapForge

![A wheel turning with only its base texture, the PBR maps MapForge generates from it, and the same wheel with every map applied](docs/images/before-after.gif)

**One texture in, a full Unity material out.** A portable Windows tool that turns one base texture into a complete PBR material for Unity. Open a model (OBJ or FBX) and its albedo, tune the generated maps while you see them on the model, and export the textures together with their Unity `.meta` files and a ready-made material. Drop the folder into your Unity project and the material already works.

It is made for 3D artists, modelers and indie developers who work with Asset Store models or AI-generated textures that only come with a color map.

![MapForge with a wheel model: the 3D preview with a metal rim, the generated normal map and the sliders](docs/screenshot.png)

**Download:** get the latest `MapForge-<version>-portable-win64.zip` (about 2.6 MB) from [Releases](../../releases), unzip it and run `MapForge.exe`. There is nothing to install, and the app works offline.

To update, close MapForge and put the new `MapForge.exe` in the place of the old one. Your settings are in the `MapForge_data` folder next to it, so leave that folder where it is.

## Highlights

- **Unity materials, ready to use:** export writes every texture with its `.meta` import settings and a `.mat` material with all the maps linked, for URP Lit, Built-in Standard or HDRP Lit.
- **Live preview on your own model:** OBJ or FBX, with a separate texture and settings for each material of the model.
- **Ambient occlusion from the geometry:** contact shadows baked on the GPU from the model's shape and added to the texture's AO.
- **Metal where you want it:** pick a color, or paint and erase metal with a brush on the texture or right on the 3D model.
- **Portable and offline:** one small .exe, no install and no account. It fits on any USB stick.

## All features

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
- **Interface:** English and Spanish, dark theme, and the background and accent colors of your choice.
- **New versions:** a notice inside the app when there is one. It can be turned off.
- **Private:** your files stay on your PC. The only connection asks GitHub, once a day at most, whether there is a new version.

Keys: P picks a color, B paints, E erases, Esc stops the tool, Ctrl+Z undoes, Ctrl+O opens a texture and Ctrl+E exports.

Requirements: Windows 10 or 11 with Microsoft Edge WebView2, which Windows 11 already includes. The .exe is not signed, so SmartScreen may warn the first time. Choose "More info" and then "Run anyway".

Something does not work, or you have an idea? [Open an issue](../../issues/new/choose).

## How it works

- Map generation runs in a Web Worker with a cache per stage, so moving a slider only recomputes the maps that depend on it and the interface stays smooth.
- Every size (blur radius, brush, detail band) is a fraction of the image, so a 1K preview and a 4K export look the same.
- The model AO renders the model from 256 directions into depth maps and tests each texel in UV space. UV seams are padded so no edges show.
- The metal color match measures distance in the OKLab color space, which follows how people see color more closely than RGB does.
- The Unity `.meta` and `.mat` files are written as Unity's own YAML text, with the GUIDs of the built-in shaders.

## Building from source

1. Install [Rust](https://rustup.rs) with the Visual Studio Build Tools ("Desktop development with C++" workload).
2. In `src-tauri`, run `cargo build --release`. The executable is written to `src-tauri/target/release/mapforge.exe`. Built this way (MSVC), it does not need `WebView2Loader.dll` next to it.

The frontend needs no build step. You can also try the interface in a browser by serving the `src` folder with any static server (for example `python -m http.server` inside `src`). In the browser, files are downloaded instead of written to a folder.

To run the tests, use `npm test` with Node 22. There is nothing to install. `node tests/ui/run.mjs` checks the interface in headless Chromium. It needs [Playwright](https://playwright.dev) installed globally and `NODE_PATH` set to the output of `npm root -g`.

## License

MapForge is source available under the [MIT License with the Commons Clause](LICENSE). You can use it for free, also at work, read the code and change it. You cannot sell MapForge, or a product or service whose value comes mostly from it.

What you make with MapForge is yours: use the maps and materials it exports in commercial games with no conditions. It includes [three.js](https://threejs.org), under the MIT License (`src/vendor/three/LICENSE`). The licenses of every library inside the app are in `THIRD-PARTY-NOTICES.txt` in the download.
