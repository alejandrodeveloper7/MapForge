// Unity asset files written next to the exported maps: texture .meta files (import settings) and a
// material (.mat + .meta) for the chosen pipeline. Pure text generation: no DOM, no Tauri, no globals.

/** Built-in shader references (stable GUIDs shipped by Unity / its render pipeline packages). */
export const SHADERS = Object.freeze({
  urp: '{fileID: 4800000, guid: 933532a4fcc9baf4fa0491de14d08ed7, type: 3}',      // Universal Render Pipeline/Lit
  standard: '{fileID: 46, guid: 0000000000000000f000000000000000, type: 0}',      // Standard (built-in)
  hdrp: '{fileID: 4800000, guid: 6e4ae4064600d784cac1e41a9e6f2e59, type: 3}',     // HDRP/Lit
});

/** 32 lowercase hex chars from 16 random bytes (caller supplies the bytes, e.g. crypto.getRandomValues). */
export function newGuid(bytes) {
  if (!bytes || bytes.length < 16) throw new Error('newGuid needs 16 random bytes');
  return Array.from(bytes.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** GUID inside an existing .meta file, or null. Reusing it keeps every reference in the project valid. */
export function metaGuid(text) {
  const m = /^guid:\s*([0-9a-f]{32})\s*$/m.exec(String(text || ''));
  return m ? m[1] : null;
}

/** Smallest Unity max-size option that keeps the texture at full resolution. */
export function maxSizeFor(w, h) {
  const s = Math.max(w, h);
  for (const v of [32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384]) if (v >= s) return v;
  return 16384;
}

/**
 * How Unity must import each output. kind: 'color' (albedo, sRGB), 'normal' (Normal map type),
 * 'data' (sRGB off). alpha: the file's alpha channel carries data (smoothness).
 */
export const IMPORT = Object.freeze({
  albedo: { kind: 'color', alpha: false },
  normal: { kind: 'normal', alpha: false },
  metallicSmoothness: { kind: 'data', alpha: true },
  maskMap: { kind: 'data', alpha: true },
  occlusion: { kind: 'data', alpha: false },
  height: { kind: 'data', alpha: false },
  ao: { kind: 'data', alpha: false },
  roughness: { kind: 'data', alpha: false },
  smoothness: { kind: 'data', alpha: false },
  metallic: { kind: 'data', alpha: false },
});

/** TextureImporter .meta. Fields Unity does not find here get its defaults on import. */
export function textureMeta(guid, id, w, h) {
  const imp = IMPORT[id];
  if (!imp) throw new Error('Unknown output ' + id);
  const srgb = imp.kind === 'color' ? 1 : 0;
  const type = imp.kind === 'normal' ? 1 : 0;
  const size = maxSizeFor(w, h);
  return `fileFormatVersion: 2
guid: ${guid}
TextureImporter:
  internalIDToNameTable: []
  externalObjects: {}
  serializedVersion: 12
  mipmaps:
    mipMapMode: 0
    enableMipMap: 1
    sRGBTexture: ${srgb}
    linearTexture: 0
    fadeOut: 0
    borderMipMap: 0
    mipMapsPreserveCoverage: 0
    alphaTestReferenceValue: 0.5
    mipMapFadeDistanceStart: 1
    mipMapFadeDistanceEnd: 3
  bumpmap:
    convertToNormalMap: 0
    externalNormalMap: 0
    heightScale: 0.25
    normalMapFilter: 0
    flipGreenChannel: 0
  isReadable: 0
  streamingMipmaps: 0
  streamingMipmapsPriority: 0
  grayScaleToAlpha: 0
  generateCubemap: 6
  cubemapConvolution: 0
  seamlessCubemap: 0
  textureFormat: 1
  maxTextureSize: ${size}
  textureSettings:
    serializedVersion: 2
    filterMode: 1
    aniso: 1
    mipBias: 0
    wrapU: 0
    wrapV: 0
    wrapW: 0
  nPOTScale: 1
  lightmap: 0
  compressionQuality: 50
  spriteMode: 0
  spriteExtrude: 1
  spriteMeshType: 1
  alignment: 0
  spritePivot: {x: 0.5, y: 0.5}
  spritePixelsToUnits: 100
  spriteBorder: {x: 0, y: 0, z: 0, w: 0}
  spriteGenerateFallbackPhysicsShape: 1
  alphaUsage: ${imp.alpha ? 1 : 0}
  alphaIsTransparency: 0
  spriteTessellationDetail: -1
  textureType: ${type}
  textureShape: 1
  singleChannelComponent: 0
  maxTextureSizeSet: 0
  compressionQualitySet: 0
  textureFormatSet: 0
  applyGammaDecoding: 0
  platformSettings:
  - serializedVersion: 3
    buildTarget: DefaultTexturePlatform
    maxTextureSize: ${size}
    resizeAlgorithm: 0
    textureFormat: -1
    textureCompression: 1
    compressionQuality: 50
    crunchedCompression: 0
    allowsAlphaSplitting: 0
    overridden: 0
    androidETC2FallbackOverride: 0
    forceMaximumCompressionQuality_BC6H_BC7: 0
  spriteSheet:
    serializedVersion: 2
    sprites: []
    outline: []
    physicsShape: []
    bones: []
    spriteID:
    internalID: 0
    vertices: []
    indices:
    edges: []
    weights: []
    secondaryTextures: []
  spritePackingTag:
  pSDRemoveMatte: 0
  userData:
  assetBundleName:
  assetBundleVariant:
`;
}

/** .meta of a .mat file. */
export function materialMeta(guid) {
  return `fileFormatVersion: 2
guid: ${guid}
NativeFormatImporter:
  externalObjects: {}
  mainObjectFileID: 2100000
  userData:
  assetBundleName:
  assetBundleVariant:
`;
}

const texRef = (guid) => (guid ? `{fileID: 2800000, guid: ${guid}, type: 3}` : '{fileID: 0}');

/** Which material property each output goes to, per pipeline, and the keywords that turn the maps on. */
const LAYOUT = {
  urp: {
    albedo: ['_BaseMap', '_MainTex'], normal: ['_BumpMap'], metallicSmoothness: ['_MetallicGlossMap'], occlusion: ['_OcclusionMap'], height: ['_ParallaxMap'],
    keywords: { normal: '_NORMALMAP', metallicSmoothness: '_METALLICSPECGLOSSMAP', occlusion: '_OCCLUSIONMAP', height: '_PARALLAXMAP' },
    floats: { _WorkflowMode: 1, _Metallic: 0, _Smoothness: 1, _SmoothnessTextureChannel: 0, _BumpScale: 1, _OcclusionStrength: 1, _Parallax: 0.005, _Surface: 0, _Cull: 2, _AlphaClip: 0, _ReceiveShadows: 1, _SpecularHighlights: 1, _EnvironmentReflections: 1 },
    colors: { _BaseColor: '{r: 1, g: 1, b: 1, a: 1}', _Color: '{r: 1, g: 1, b: 1, a: 1}' },
  },
  standard: {
    albedo: ['_MainTex'], normal: ['_BumpMap'], metallicSmoothness: ['_MetallicGlossMap'], occlusion: ['_OcclusionMap'], height: ['_ParallaxMap'],
    keywords: { normal: '_NORMALMAP', metallicSmoothness: '_METALLICGLOSSMAP', height: '_PARALLAXMAP' },
    floats: { _Mode: 0, _Metallic: 0, _Glossiness: 0.5, _GlossMapScale: 1, _SmoothnessTextureChannel: 0, _BumpScale: 1, _OcclusionStrength: 1, _Parallax: 0.005, _SpecularHighlights: 1, _GlossyReflections: 1 },
    colors: { _Color: '{r: 1, g: 1, b: 1, a: 1}' },
  },
  hdrp: {
    albedo: ['_BaseColorMap', '_MainTex'], normal: ['_NormalMap'], maskMap: ['_MaskMap'], height: ['_HeightMap'],
    keywords: { normal: '_NORMALMAP', maskMap: '_MASKMAP' },
    extraKeywords: ['_NORMALMAP_TANGENT_SPACE'],
    floats: { _Metallic: 0, _Smoothness: 1, _SmoothnessRemapMin: 0, _SmoothnessRemapMax: 1, _AORemapMin: 0, _AORemapMax: 1, _MetallicRemapMin: 0, _MetallicRemapMax: 1, _NormalScale: 1, _DisplacementMode: 0, _HeightAmplitude: 0.02, _HeightCenter: 0.5, _HeightMapParametrization: 0, _HeightMin: -1, _HeightMax: 1, _MaterialID: 1, _SurfaceType: 0 },
    colors: { _BaseColor: '{r: 1, g: 1, b: 1, a: 1}', _Color: '{r: 1, g: 1, b: 1, a: 1}' },
  },
};

/** True when the pipeline gets a generated material (Separate maps does not). */
export const hasMaterial = (pipeline) => !!LAYOUT[pipeline];

/**
 * Material YAML. guids: {albedo?, normal?, metallicSmoothness?, occlusion?, maskMap?, height?} → texture GUIDs.
 * A missing GUID leaves that slot empty and its keyword off.
 */
export function materialYAML(pipeline, name, guids) {
  const L = LAYOUT[pipeline];
  if (!L) throw new Error('No material for pipeline ' + pipeline);
  const keywords = [...(L.extraKeywords || [])];
  for (const [id, kw] of Object.entries(L.keywords)) if (guids[id]) keywords.push(kw);
  keywords.sort();
  const tex = [];
  for (const id of ['albedo', 'normal', 'metallicSmoothness', 'occlusion', 'maskMap', 'height']) {
    for (const prop of L[id] || []) tex.push(`    - ${prop}:\n        m_Texture: ${texRef(guids[id])}\n        m_Scale: {x: 1, y: 1}\n        m_Offset: {x: 0, y: 0}`);
  }
  const floats = Object.entries(L.floats).map(([k, v]) => `    - ${k}: ${v}`);
  const colors = Object.entries(L.colors).map(([k, v]) => `    - ${k}: ${v}`);
  const safeName = String(name).replace(/[\r\n]/g, ' ');
  return `%YAML 1.1
%TAG !u! tag:unity3d.com,2011:
--- !u!21 &2100000
Material:
  serializedVersion: 8
  m_ObjectHideFlags: 0
  m_CorrespondingSourceObject: {fileID: 0}
  m_PrefabInstance: {fileID: 0}
  m_PrefabAsset: {fileID: 0}
  m_Name: ${safeName}
  m_Shader: ${SHADERS[pipeline]}
  m_Parent: {fileID: 0}
  m_ModifiedSerializedProperties: 0
  m_ValidKeywords:${keywords.length ? '\n' + keywords.map((k) => `  - ${k}`).join('\n') : ' []'}
  m_InvalidKeywords: []
  m_LightmapFlags: 4
  m_EnableInstancingVariants: 0
  m_DoubleSidedGI: 0
  m_CustomRenderQueue: -1
  stringTagMap:
    RenderType: Opaque
  disabledShaderPasses: []
  m_LockedProperties:
  m_SavedProperties:
    serializedVersion: 3
    m_TexEnvs:
${tex.join('\n')}
    m_Ints: []
    m_Floats:
${floats.join('\n')}
    m_Colors:
${colors.join('\n')}
  m_BuildTextureStacks: []
`;
}
