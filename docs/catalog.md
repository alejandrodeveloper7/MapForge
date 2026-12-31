# Catalog – what exists (check here before creating anything)

Keep this in sync with the code. If you add, rename or remove something listed here, update it in
the same commit.

## Dependencies
| Name | Version | Where | Why |
|---|---|---|---|
| tauri | 2 (`custom-protocol`) | Rust | Window + WebView2 + IPC |
| tauri-build | 2 | Rust build | Codegen, Windows resources (version info, manifest) |
| tauri-plugin-dialog | 2 | Rust + `T.dialog` in JS | Native open / save / folder dialogs |
| image | 0.25 (png, jpeg, bmp, tga, gif) | Rust | Decode input, encode PNG (RGBA8 and Gray16) |
| serde, serde_json | 1 | Rust | Command args |
| three.js | r187, vendored | `src/vendor/three/` | 3D preview (D-002). Addons (folders mirror `examples/jsm`, D-012): `loaders/OBJLoader`, `loaders/FBXLoader`, `controls/OrbitControls`, `environments/RoomEnvironment`, `libs/fflate.module` (zlib, MIT), `curves/NURBSCurve`, `curves/NURBSUtils` |
| rcedit | v2.0.0 | CI only | Sets FileDescription etc. on the exe |

Supported inputs: textures `png jpg jpeg tga bmp` (`TEX_EXTS` in app.js), models `obj fbx` (`MODEL_EXTS`).

## Common base and texts
| Name | What |
|---|---|
| `src/common/` | The same folder in several apps, see its `README.md`: `core.js` (versions, languages, contrast, `tint`, settings; pure), `texts.js`, `base.js` (`createBase`), `dialog.js` (`wireBase`: both dialogs and the check), `common.css` |
| `src/setup.js` | `GREYS` (variables that follow the background color), `REPO`, `base`, `t(key, ...args)`, `onBaseChange(fn)` |
| `src/i18n.js` | `TEXTS`: every text in both languages. Sliders `<sec>.<key>`, sections `sec.<sec>`, tabs `map.<id>`, pipelines `pipe.<id>`, tools `tool.<id>` |
| `scripts/notices.mjs` | Writes `THIRD-PARTY-NOTICES.txt` for the zip (Rust libraries, WebView2 loader, three.js, fflate). CI runs it |
| `.github/ISSUE_TEMPLATE/` | Forms for bugs and ideas |

## Rust commands (`src-tauri/src/main.rs`)
| Command | Signature | Notes |
|---|---|---|
| `load_image` | `(path) → binary [w u32 LE][h u32 LE][rgba…]` | Any supported format → RGBA8 |
| `save_png` | raw body `[w][h][pixels…]`, headers `x-path` (URI-encoded), `x-format` `rgba8` \| `gray16` | gray16 = u16 LE per pixel. Creates parent dirs |
| `read_bytes` | `(path) → binary file bytes` | FBX models |
| `read_text` / `write_text` | `(path) → String` / `(path, text)` | OBJ files, presets |
| `file_exists` | `(path) → bool` | Export skip-existing |
| `open_url` | `(url)` | Only pages of this repository, in the browser |
| helper `percent_decode` | `&str → String` | For the `x-path` header |
| helper `portable_data_dir` | `→ Option<PathBuf>` | `MapForge_data/` beside exe if writable |

## Engine (`src/engine.js`) – pure, reusable
| Export | Purpose |
|---|---|
| `rgbToOklab(r,g,b)`, `rgbToHex` | Color helpers (same math as HueGroups) |
| `luminance(rgba,w,h)` | Perceptual lightness 0–1 (cube root of linear luminance) |
| `downscale(rgba,w,h,maxSide)` | Box-filter downscale → `{data,w,h}` (same buffer if already small) |
| `blur(f,w,h,sigma,wrap)` | Gaussian via 3 box passes, O(n); `wrap` = tileable |
| `quantile(f,q)` | Histogram quantile |
| `SCALES` | Height band sizes as fractions of the longest side (D-004) |
| `heightFromLuma(lum,w,h,p,wrap)` | Height 0–1 (D-005) |
| `normalFromHeight(h,w,h,p,wrap)` | RGBA8 tangent normal, OpenGL, resolution-independent strength |
| `aoFromHeight(h,w,h,p,wrap)` | AO 0–1 from cavities at two scales |
| `metalMask(rgba,w,h,p)` | 0–1 mask by OKLab distance to `p.picks` |
| `paintStrokes(mask,w,h,strokes,wrap)` | Brush strokes over a mask, in place (D-016) |
| `resampleGray({data,w,h},w,h)` | Bilinear resize of a gray map |
| `dilate(gray,cover,w,h,passes)` | Pad uncovered texels from neighbours (UV seams) |
| `combineAO(tex,model,n,amount)` | Texture AO × model AO |
| `roughnessMap(lum,ao,mask,n,p,metal)` / `metallicMap(mask,n,metal)` | Final roughness / metallic |
| `DEFAULTS`, `withDefaults(partial)` | Settings shape and safe merge (presets, junk dropped) |
| `class MapGenerator` | `update(settings) → {height, normal, aoTex, ao, color, mask, rough, metal, changed}` with a stage cache; `setModelAO({data,w,h}|null)` |
| `PIPELINES` | Unity material → list of outputs |
| `OUTPUTS` | Output → `suffix`, `format`, import `hint` |
| `packOutput(id,maps)` | → `{format, data}` for export |
| `packORM(maps)` | R AO, G roughness, B metallic (3D preview texture) |
| `grayToRGBA(f,invert)`, `grayTo16(f)` | Display / export conversions |
| `stem(path)`, `baseName(path)` | File stem; stem without `_Albedo`, `_BaseColor`, `_Diffuse`… |
| `matchSlot(textureName, [{name, hasTexture}])` | Slot index for a texture by name, else first empty, else -1 (D-013) |
| `exportNames([{name, texture}])` | Export base name per slot; slot name appended on clashes |

## Unity files (`src/unity.js`) – pure
| Export | Purpose |
|---|---|
| `SHADERS` | Shader references per pipeline (URP Lit, Standard, HDRP Lit) |
| `newGuid(bytes16)`, `metaGuid(text)` | New GUID from random bytes; GUID of an existing .meta |
| `maxSizeFor(w,h)` | Unity max-size option that keeps full resolution |
| `IMPORT` | Per output: `kind` color / normal / data, `alpha` |
| `textureMeta(guid,id,w,h)`, `materialMeta(guid)` | .meta text |
| `materialYAML(pipeline,name,guids)`, `hasMaterial(pipeline)` | Material text; Separate maps has none |

## Worker (`src/worker.js`)
One `MapGenerator` per material slot. Messages in (all carry `slot`): `albedo {rgba,w,h,previewSize}`, `drop`,
`preview {settings}`, `export {settings,pipeline}`, `modelAO {ao: {data,cover,w,h}|null}` (dilated, kept across albedo changes). Out (all carry `slot`): `albedoReady {w,h,rgba|null}`,
`preview {w,h,changed[], skipped?, height?, normal?, ao?, rough?, smooth?, metal?, orm?}`, `export {w,h,files[{id,format,data}]}`, `error {message}`.

## 3D viewer (`src/viewer3d.js`)
`createViewer(canvas, {background})` → `loadOBJ(text)` / `loadFBX(arrayBuffer)` → `{meshes, hasUV}`, `setShape('model'|'sphere'|'cube'|'plane'|'cylinder')`,
`DEFAULT_SLOT`, `setActiveSlot(id)`, `clearSlots()`, `setAlbedo(id,…)`, `setNormal(id,rgba,w,h,isDirectX)`, `setORM(id,…)`, `setSingle(id,…)`, `setView('lit'|'albedo'|other)`, `setRepeat`,
`setLight(azimuth, elevation)`, `setEnvironment(intensity)`, `resetCamera`, `pick(clientX, clientY) → {u,v,slot}|null`, `setOrbit(on)`, `bakeAO(slotId,w,h,{reach,dirs,depthSize}) → {data,cover,w,h}|null` (D-017, `sphereDirs`, `BAKE_VS/FS`). `loadOBJ`/`loadFBX` also return `slots [{id,name}]`.
Internal `slot(id)` (lit + flat material and textures per slot), `syncSlot`, `useModel(object3d)` centres / scales any loaded model, assigns material slots and shows it (reuse it for new formats); `EMPTY_PNG` answers FBX texture requests; `makeTexture(rgba,w,h,srgb)` flips rows (image top-down → texture v up); `fitCamera` frames the object for any aspect.

## App (`src/app.js`) – reusable helpers
| Name | Purpose |
|---|---|
| `$`, `IS_TAURI`, `ext`, `sep`, `dirOf` | DOM / path helpers |
| `MAPS` | 2D tabs |
| `SECTIONS` | Declarative slider / checkbox definitions; `buildSliders` renders them, `syncControls` refreshes |
| `segment(id, attr, onPick)` | Segmented button group behaviour |
| `newSlot`, `cur()`, `slotById` | Material slots; `S.albedo/settings/preview` are getters on the active one |
| `requestPreview(slot)` / `pump` / `sendAlbedo(slot)` | Worker requests: queue of slot ids, one in flight, latest settings win |
| `setSlots(list)`, `selectSlot(i)`, `renderSlots`, `renderTexInfo` | Slots from a new model, selection, Materials list |
| `openTextures(list)` | Several textures → slots by name (`matchSlot`) |
| `drawThumbInto(canvas, albedo)` | Letterboxed thumbnail |
| `guid`, `exists`, `readGuid`, `writeText`, `writeTextureMeta`, `albedoGuid` | Unity files on export (D-015) |
| `addLine(list, file, hint)` | Extra line in an output list |
| `exportSlots`, `setExporting(text)` | Export jobs per slot; spinner / progress on the Export buttons |
| `setSplit`, `initSplitter`, `SPLIT_KEY` | 3D / 2D splitter (localStorage) |
| `readRGBA(src)` | Path (Tauri) or File (browser) → `{w,h,rgba}` |
| `toArrayBuffer(buf)` | Binary IPC answer → ArrayBuffer |
| `openTexture(src, slot)`, `openModel`, `routeOpen(list)` | Loading by extension (models first, then textures; OBJ as text, FBX as bytes) |
| `uvAt2d`, `addPick`, `TOOLS`, `setTool(t)`, `brushing()` | Metal tools (pick / paint / erase); hint under the buttons |
| `beginStroke`, `strokePoint(uv, join)`, `endStroke`, `undoStroke` | Brush strokes (D-016) |
| `scheduleBakes`, `runBakes`, `bakeSize` | Model AO bakes per slot, keyed on model / size / reach (D-017) |
| `outputLines(list, name)` | Renders the output file list with Unity hints (sidebar and export dialog) |
| `rawBody(w,h,data)` | `[w][h][bytes]` body for `save_png` |
| `toast`, `status` | Messages |
| `renderTexts` | Everything that shows a text; also after changing the language |

## UI patterns (styles.css)
`.card`, `.section`, `.seg`, `.srow`, `.tools` + `.tool-hint` (tool buttons and their instructions), `.strokes`, `.mat` (list row with thumbnail), `.splitter`, `.spinner` (shown inside any element with `.loading`), `[hidden]` is `!important`.
