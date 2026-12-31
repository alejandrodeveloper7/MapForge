MapForge {{VERSION}} - portable
==========================

Run MapForge.exe. No install needed, nothing else to copy.
App data is stored in "MapForge_data" next to the exe (when the folder is writable).

First launch: Windows SmartScreen may say "Windows protected your PC" because the
exe isn't digitally signed. Click "More info" > "Run anyway".

Requires Microsoft Edge WebView2 Runtime (already included in Windows 11 and updated
Windows 10). If the app doesn't open, install it from:
https://developer.microsoft.com/microsoft-edge/webview2/

To update without losing your settings
1. Close MapForge.
2. Put the new MapForge.exe in the place of the old one.
Your settings are in "MapForge_data", next to the exe: leave that folder where it is.

Connections: once a day at most, MapForge asks GitHub whether there is a new version. It sends nothing about you or
your files, and you can turn it off in Settings. There are no other connections.

License: free to use, also at work. Selling MapForge is not allowed. See LICENSE.txt and THIRD-PARTY-NOTICES.txt.

How to use
- Open the base texture (PNG, JPG, TGA, BMP) and, optionally, the model (OBJ or FBX). You can also drop files
  on the window. The model's own materials and textures are ignored. Without a model the maps are previewed on a sphere, cube or plane.
- Tick "Seamless" for tiling textures so the maps wrap at the edges.
- Pick the Unity material: URP Lit, Built-in Standard, HDRP Lit, or Separate maps.
- Adjust the sliders on the right. Double-click a slider to reset it.
  Height: fine / medium / large detail and "Remove lighting" for textures with baked light.
  Normal: strength (OpenGL, as Unity expects). AO: radius and strength; with a model, "From model" adds
  shadows baked from the model's shape and "Model reach" sets how far parts shadow each other.
  Roughness: base value, how brightness changes it, rougher cavities.
  Metallic: "Pick color" (P) and click metal parts; "Paint" (B) / "Erase" (E) and drag on the texture or the
  model to fix the mask by hand. Ctrl+Z undoes a stroke, Esc stops the tool.
- The tabs above the 2D view show each map. "Selected map" shows it on the model too.
- Export (Ctrl+E) writes PNG files next to the texture by default, with suffixes such as _Normal,
  _MetallicSmoothness, _MaskMap, _Occlusion and _Height (16-bit).

Unity files
- With "Unity files (.meta + material)" ticked (default), export also writes the .meta of every map with the
  right import settings and a material (.mat) for the chosen pipeline with the maps already linked. Export into a
  folder of your Unity project and it is ready. The albedo is linked if it has a .meta or is in the same folder.

Unity import settings (what the .meta files set for you)
- _Normal: Texture Type = Normal map.
- Every other map except the albedo: untick sRGB (Color Texture).
- URP Lit / Standard: _MetallicSmoothness goes in Metallic Map, Smoothness Source = Metallic Alpha.
- HDRP Lit: _MaskMap goes in Mask Map (R metallic, G AO, B detail mask, A smoothness).

Models with several materials
- Each material of the model gets its own texture and sliders. Pick the material in the "Materials" list
  (left) and open or drop its texture. Dropping several textures at once assigns each to the material whose
  name it contains. "Copy settings to all" gives every material the current sliders.
- Export writes the maps of every material that has a texture.
- Drag the line between the 3D view and the texture view to resize them (double-click resets).
