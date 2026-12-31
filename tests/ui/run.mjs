// UI scenarios in headless Chromium with a fake Tauri that keeps files in memory, under the same content policy as the app.
// NODE_PATH=$(npm root -g) node tests/ui/run.mjs [screenshot folder] · ONLY=<part of a name> runs one scenario.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = new URL('../../src/', import.meta.url), shots = process.argv[2];
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css' };
const csp = JSON.parse(await readFile(new URL('../../src-tauri/tauri.conf.json', import.meta.url))).app.security.csp;
const server = createServer(async (q, r) => {
  const f = q.url === '/' ? 'index.html' : q.url.slice(1);
  try { const body = await readFile(new URL(f, root)); r.writeHead(200, { 'content-type': types[f.split('.').pop()] ?? 'text/plain', 'content-security-policy': csp }); r.end(body); } catch { r.writeHead(404); r.end(); }
}).listen(0);
const url = `http://localhost:${server.address().port}/`;

/** Runs in the page. window.fake = { saved: names of the written files, opened, open: answer of the next dialog } */
function fakeTauri() {
  const fake = window.fake = { saved: [], open: null, opened: '' }, real = window.fetch;
  window.fetch = async (u, o) => (String(u).startsWith('https://api.github.com/') ? new Response(JSON.stringify({ tag_name: 'v9.1.0' })) : real(u, o));
  const tile = () => { // a small plate with a groove
    const w = 256, a = new Uint8Array(8 + w * w * 4), v = new DataView(a.buffer);
    v.setUint32(0, w, true); v.setUint32(4, w, true);
    for (let y = 0, i = 8; y < w; y++) for (let x = 0; x < w; x++, i += 4) { const c = Math.abs(x - 128) < 8 || Math.abs(y - 128) < 8 ? 50 : 150 + ((x * 7 + y * 13) % 9); a.set([c, c - 10, c - 20, 255], i); }
    return a.buffer;
  };
  const OBJ = 'v -1 -1 0\nv 1 -1 0\nv 1 1 0\nv -1 1 0\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nusemtl Body\nf 1/1 2/2 3/3\nusemtl Rim\nf 1/1 3/3 4/4\n';
  const cmd = {
    load_image: tile, read_text: () => OBJ, file_exists: () => false, open_url: ({ url: u }) => { fake.opened = u; },
    save_png: (_, o) => { fake.saved.push(decodeURIComponent(o.headers['x-path'])); }, write_text: ({ path }) => { fake.saved.push(path); },
  };
  window.__TAURI__ = {
    core: { invoke: async (c, a, o) => cmd[c](a ?? {}, o) }, app: { getVersion: async () => '0.6.0' },
    dialog: { open: async () => fake.open, save: async () => null }, webview: { getCurrentWebview: () => ({ onDragDropEvent: () => {} }) },
  };
}

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const helpers = (p) => ({
  p, shot: (n) => shots && p.screenshot({ path: `${shots}/${n}.png` }), until: (fn) => p.waitForFunction(fn, null, { timeout: 15000 }),
  async open(button, path) { await p.evaluate((x) => { window.fake.open = x; }, path); await p.click(button); },
  texture: async () => { await p.evaluate(() => { window.fake.open = 'C:\\game\\Plate_Albedo.png'; }); await p.click('#btnTexture'); await p.waitForFunction(() => /256×256 · \d+ ms/.test(document.getElementById('statusR').textContent), null, { timeout: 15000 }); },
});
const scenarios = {
  async 'a texture gives its maps and is exported for Unity'({ p, texture, until, shot }) {
    await texture();
    await p.click('[data-tab=normal]'); await shot('normal');
    await p.click('#btnExport'); assert.equal(await p.inputValue('#exFolder'), 'C:\\game'); await shot('export');
    await p.click('#exGo'); await until(() => window.fake.saved.some((f) => f.endsWith('.mat')));
    const saved = await p.evaluate(() => window.fake.saved);
    for (const f of ['Plate_Normal.png', 'Plate_Normal.png.meta', 'Plate_MetallicSmoothness.png', 'Plate.mat']) assert.ok(saved.includes(`C:\\game\\${f}`), f);
  },
  async 'a model with two materials, and metal painted on the texture'({ p, open, texture, shot }) {
    await open('#btnModel', 'C:\\game\\wheel.obj'); await p.waitForSelector('.mat >> nth=1');
    assert.match(await p.textContent('#modelInfo'), /2 materials/);
    await texture(); await p.click('[data-tool=paint]');
    const b = await p.locator('#view2d').boundingBox();
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); await p.mouse.move(b.x + b.width / 2 + 60, b.y + b.height / 2, { steps: 6 }); await p.mouse.up();
    assert.equal(await p.textContent('.strokes span'), '1 brush stroke'); await shot('paint');
    await p.keyboard.press('Control+z'); assert.equal(await p.locator('.strokes').count(), 0);
  },
  async 'settings: language, color, new version'({ p, texture, until, shot }) {
    await texture(); await p.waitForSelector('#btnUpdate:not([hidden])');
    await p.click('#btnSettings'); await p.click('.base-color[title=teal]'); const plain = await p.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await p.click('[data-kind=back] [title=plum]'); assert.notEqual(await p.evaluate(() => getComputedStyle(document.body).backgroundColor), plain, 'the background follows its color'); await shot('settings');
    await p.selectOption('.base select', 'es'); await p.keyboard.press('Escape');
    assert.equal(await p.textContent('#btnTexture'), 'Abrir textura'); assert.equal(await p.textContent('.sec-head span'), 'Altura'); assert.equal(await p.textContent('#texName'), 'Plate_Albedo.png');
    await p.click('[data-tool=pick]'); await shot('spanish'); await p.click('#btnExport'); await shot('export-es'); await p.click('#exCancel');
    await p.click('#btnUpdate'); await shot('update'); await p.click('.base-main');
    await until(() => window.fake.opened === 'https://github.com/alejandrodeveloper7/MapForge/releases/latest');
    await p.click('#btnUpdate'); await p.click('.base-foot button:has-text("Saltar")'); assert.equal(await p.locator('#btnUpdate').isHidden(), true);
    await p.reload(); assert.equal(await p.textContent('#btnTexture'), 'Abrir textura');
  },
};

let failed = 0;
await Promise.all(Object.entries(scenarios).filter(([n]) => n.includes(process.env.ONLY ?? '')).map(async ([name, run]) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 880 }, locale: 'en-US' }), p = await ctx.newPage(), errors = [];
  p.setDefaultTimeout(8000); p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  try {
    await p.addInitScript(fakeTauri); await p.goto(url); await p.waitForSelector('#sliders .section');
    await run(helpers(p)); assert.deepEqual(errors, []);
    console.log('ok   ', name);
  } catch (e) { failed++; console.log('FAIL ', name, '\n', e.message, errors); if (shots) await p.screenshot({ path: `${shots}/FAIL-${failed}.png` }); }
  await ctx.close();
}));
await browser.close(); server.close();
process.exit(failed ? 1 : 0);
