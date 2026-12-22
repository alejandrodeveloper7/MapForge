// Unity file generation tests (node:test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { newGuid, metaGuid, maxSizeFor, textureMeta, materialMeta, materialYAML, hasMaterial, IMPORT, SHADERS } from '../src/unity.js';
import { PIPELINES, OUTPUTS } from '../src/engine.js';

const G = (n) => String(n).repeat(32).slice(0, 32);

test('guid: 32 hex chars, read back from a meta', () => {
  const g = newGuid(new Uint8Array(16).map((_, i) => i * 17));
  assert.match(g, /^[0-9a-f]{32}$/);
  assert.equal(metaGuid(textureMeta(g, 'normal', 512, 512)), g);
  assert.equal(metaGuid(materialMeta(g)), g);
  assert.equal(metaGuid('fileFormatVersion: 2\nno guid here'), null);
  assert.throws(() => newGuid(new Uint8Array(4)));
});

test('texture meta: normal map type, sRGB only on albedo, alpha only where it holds smoothness', () => {
  const get = (txt, key) => Number(new RegExp(`^\\s*${key}: (-?\\d+)`, 'm').exec(txt)[1]);
  const n = textureMeta(G(1), 'normal', 2048, 2048);
  assert.equal(get(n, 'textureType'), 1);
  assert.equal(get(n, 'maxTextureSize'), 2048);
  const ms = textureMeta(G(2), 'metallicSmoothness', 4096, 2048);
  assert.equal(get(ms, 'sRGBTexture'), 0); assert.equal(get(ms, 'textureType'), 0); assert.equal(get(ms, 'alphaUsage'), 1);
  assert.equal(get(ms, 'maxTextureSize'), 4096, 'never downscaled by the default 2048');
  assert.equal(get(textureMeta(G(3), 'albedo', 100, 100), 'sRGBTexture'), 1);
  assert.equal(get(textureMeta(G(4), 'occlusion', 100, 100), 'alphaUsage'), 0);
  for (const p of Object.values(PIPELINES)) for (const o of p.outputs) assert.ok(IMPORT[o], `${o} has import settings`);
  assert.ok(Object.keys(OUTPUTS).every((o) => IMPORT[o]));
  assert.equal(maxSizeFor(1000, 3000), 4096);
});

test('material: shader, texture links and keywords per pipeline', () => {
  const urp = materialYAML('urp', 'Rock', { albedo: G('a'), normal: G('b'), metallicSmoothness: G('c'), occlusion: G('d'), height: G('e') });
  assert.ok(urp.includes(`m_Shader: ${SHADERS.urp}`));
  assert.ok(urp.includes('m_Name: Rock'));
  assert.match(urp, /- _BaseMap:\n\s+m_Texture: \{fileID: 2800000, guid: a{32}, type: 3\}/);
  assert.match(urp, /- _MetallicGlossMap:\n\s+m_Texture: \{fileID: 2800000, guid: c{32}/);
  assert.match(urp, /_SmoothnessTextureChannel: 0/, 'smoothness from Metallic Alpha');
  for (const kw of ['_METALLICSPECGLOSSMAP', '_NORMALMAP', '_OCCLUSIONMAP', '_PARALLAXMAP']) assert.ok(urp.includes(`  - ${kw}`), kw);

  const noAlbedo = materialYAML('urp', 'X', { normal: G('b') });
  assert.match(noAlbedo, /- _BaseMap:\n\s+m_Texture: \{fileID: 0\}/);
  assert.ok(!noAlbedo.includes('_METALLICSPECGLOSSMAP'));

  const hd = materialYAML('hdrp', 'H', { normal: G('b'), maskMap: G('c') });
  assert.ok(hd.includes(SHADERS.hdrp) && hd.includes('  - _MASKMAP') && hd.includes('  - _NORMALMAP_TANGENT_SPACE'));
  assert.match(hd, /- _MaskMap:\n\s+m_Texture: \{fileID: 2800000, guid: c{32}/);

  const st = materialYAML('standard', 'S', { metallicSmoothness: G('c') });
  assert.ok(st.includes(SHADERS.standard) && st.includes('  - _METALLICGLOSSMAP') && st.includes('_GlossMapScale: 1'));

  assert.equal(hasMaterial('separate'), false);
  assert.throws(() => materialYAML('separate', 'x', {}));
  assert.ok(!materialYAML('urp', 'a\nb', {}).includes('a\nb'), 'name cannot break the YAML');
});
