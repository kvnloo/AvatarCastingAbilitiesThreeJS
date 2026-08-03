import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { instrument, watchIgnored } from '../server/hot-swap.js';

const runtime = pathToFileURL(new URL('../src/dev/hotSwap.js', import.meta.url).pathname).href;
const dir = await mkdtemp(join(tmpdir(), 'hot-swap-'));
let n = 0;

// Evaluate one generation of a module the way Vite would after a save: same hot.data, new copy.
async function load(source, hot) {
  const code = instrument(source).replace('"/src/dev/hotSwap.js"', JSON.stringify(runtime)).replaceAll('import.meta.hot', 'globalThis.__testHot');
  const file = join(dir, `gen${n++}.mjs`);
  await writeFile(file, code);
  globalThis.__testHot = hot;
  return import(pathToFileURL(file).href);
}
const hotContext = () => ({ data: {}, ownerPath: '/src/x.js', accept() {}, on() {}, invalidate() {} });

const gen = (greeting, extra = '') => `
const label = (v) => '${greeting} ' + v;
export const config = { speed: 1, nested: { color: 'red' } };
export function shout(v) { return label(v).toUpperCase(); }
export class Feed {
  #count = 0;
  constructor(name) { this.name = name; }
  tick() { this.#count++; return label(this.name) + ' ' + this.#count; }
  get count() { return this.#count; }${extra}
}
export const feed = new Feed('s22');
`;

test('instrument keeps every source line in place and makes the module self-accepting', () => {
  const src = "export const a = 1;\nclass B { #x = 1; m() { return #x in this && this.#x; } }\nexport { B };";
  const out = instrument(src);
  const lines = out.split('\n');
  assert.equal(lines[0], 'export let   a = 1;');
  assert.match(lines[1], /class B \{ \$x = 1; m\(\) \{ return '\$x' in this && this\.\$x; \} \}/);
  assert.match(out, /import\.meta\.hot\.accept\(/);
  assert.match(out, /case "a": a = __v; break; case "B": B = __v; break;/);
});

test('a save swaps methods, functions and data into the live program without rebuilding it', async () => {
  const hot = hotContext();
  const first = await load(gen('hi'), hot);
  const live = first.feed;
  assert.equal(live.tick(), 'hi s22 1');
  first.config.speed = 3; // runtime tuning

  const second = await load(gen('yo').replace("color: 'red'", "color: 'blue'"), hot);
  // Same singleton, private state kept, new method code.
  assert.equal(second.feed, live);
  assert.equal(live.tick(), 'yo s22 2');
  assert.equal(live.count, 2);
  // Importers of the first copy now call the new function (ES live binding re-pointed).
  assert.equal(first.shout('a'), 'YO A');
  // Data: the source edit lands, the runtime tuning survives, the object identity holds.
  assert.equal(second.config, first.config);
  assert.deepEqual(first.config, { speed: 3, nested: { color: 'blue' } });
  // The class identity holds too, so instanceof keeps working across copies.
  assert.equal(second.Feed, first.Feed);
  assert.ok(new second.Feed('s25') instanceof first.Feed);
});

test('a constructor edit rebuilds opted-in instances in place and re-points their owners', async () => {
  const hot = hotContext();
  const overlay = (title) => `export class Overlay {
  constructor(root) { this.root = root; this.title = '${title}'; this.disposed = false; }
  hotRestore(prev) { this.lesson = prev.lesson; prev.dispose(); }
  dispose() { this.disposed = true; }
}`;
  const first = await load(overlay('Old'), hot);
  const old = new first.Overlay('hud');
  old.lesson = 'rock-orbit';
  globalThis.app = { tutorial: old };
  await load(overlay('New'), hot);
  const fresh = globalThis.app.tutorial;
  assert.notEqual(fresh, old);
  assert.deepEqual({ ...fresh }, { root: 'hud', title: 'New', disposed: false, lesson: 'rock-orbit' });
  assert.equal(old.disposed, true);
  delete globalThis.app;
});

test('only game sources are watched', () => {
  const ignored = watchIgnored('/repo');
  for (const file of ['/repo/src/core/App.js', '/repo/data/bending/moves.json', '/repo/index.html', '/repo/vite.config.js', '/repo/server/body-sync.js', '/repo/src'])
    assert.equal(ignored(file), false, file);
  for (const file of ['/repo/test/x.test.mjs', '/repo/scripts/out/a.png', '/repo/captures/frame.jpg', '/repo/README.md', '/repo/src/shot.png', '/repo/src/x.js.swp', '/repo/build.log'])
    assert.equal(ignored(file), true, file);
});
