# Mistakes already made (do not repeat)

**M-001 · Normalising each height band to unit RMS amplified noise**
The first height version scaled every band to the same RMS so the sliders felt equal. On smooth or small
images the fine band is only quantisation noise, and scaling it up filled the height with grain; the preview
and the export also stopped matching. Fixed by one shared normalisation for all bands plus fixed gains (D-005).

**M-002 · Comparing a downscaled pixel with the top-left source pixel**
The "preview = export" test compared preview pixel (x, y) with source pixel (4x, 4y) and failed by a phase
shift. A box-downscaled pixel stands for the whole 4×4 block: compare with the block average.

**M-003 · Gray maps shown through the lit pipeline look wrong**
A map shown with `MeshBasicMaterial` as a linear texture gets sRGB-encoded and tone-mapped on output, so it
looks brighter than the file. Single-map views use an sRGB texture and `toneMapped: false`.

**M-004 · Release depended on pushing a tag**
The first workflow (copied from HueGroups) only published on a pushed `vX.Y.Z` tag, but the development environment
could not push tags, so v0.1.0 was merged and never released. Fixed by D-011: CI creates the tag itself.

**M-005 · `[hidden]` lost against a class with `display`**
`.card { display: flex }` beat `[hidden] { display: none }` (same specificity, later rule), so the Materials card
showed with one material. `[hidden]` is now `display: none !important`.

**M-006 · FBXLoader's fallback material is named `__DEFAULT`**
Shown as a material called "__DEFAULT". Names starting with `__` are displayed as "Default".

**M-007 · The same CSS class defined twice in styles.css**
`.badge` had a rule with `top: 12px` and a later one with `bottom: 12px`; both applied, so the picking badge
stretched over the whole 3D view. Search styles.css (and the catalog's UI patterns) before adding a class. The
badge is gone: tool instructions now sit under the tool buttons.

**M-008 · A test texture with built-in artifacts used for the README screenshot**
The first screenshot's plate texture faked baked light with a rotated gradient; the rotation left black
corners with straight edges, which showed as dark triangles on the crate and diagonal lines in the normal map
(the app was right to turn them into relief). Check a texture for artifacts before using it in a showcase;
fake lighting with a full-frame gradient that needs no rotation.

**M-009 · A content policy blocks the inline import map**
With `script-src 'self'` the import map of `index.html` is blocked and three.js does not load. Its hash goes in the policy
(D-024). Any edit of the map, even a space, changes the hash: `tests/common.test.mjs` compares both.

**M-010 · The button rules of the app changed the color swatches**
`button:hover` of `styles.css` painted over the swatches of the common settings. Rules of `common.css` for buttons need more
weight than the ones of the app. Check hover and pressed states when the base is copied to another app.

## Inherited from HueGroups (same stack)
- Build with MSVC on CI so `WebView2Loader.dll` is linked statically (HueGroups M-003).
- FileDescription is only set by the rcedit step in CI; tauri-build ignores it (HueGroups M-005).
