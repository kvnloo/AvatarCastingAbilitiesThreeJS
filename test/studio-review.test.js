import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { studioReviewServer } from '../server/studio-review.js';
import { dividerGrab } from '../src/dashboard/grab.js';

function hand(x, distance, side = 'Left') {
  const points = Array.from({ length: 21 }, () => [0.5, 0.5, 0]);
  points[0] = [.5, .6, 0];
  points[9] = [.5, .4, 0];
  points[4] = [1 - x - distance / 2, .5, 0];
  points[8] = [1 - x + distance / 2, .5, 0];
  return { points, side };
}

test('a pinch grabs only near the divider after opening, without snapping', () => {
  const grab = dividerGrab();
  assert.equal(grab.sample([hand(.48, .02)], .5).dragging, false);
  grab.sample([hand(.48, .10)], .5);
  const start = grab.sample([hand(.48, .02)], .5);
  assert.equal(start.dragging, true);
  assert.equal(start.split, .5);
  const drag = grab.sample([hand(.75, .02)], .5);
  assert.ok(Math.abs(drag.split - .77) < 1e-8);
  assert.equal(grab.sample([hand(.8, .06)], .77).dragging, true);
  assert.equal(grab.sample([hand(.8, .10)], .77).dragging, false);
  assert.equal(grab.sample([hand(.2, .02)], .77).dragging, false);
  assert.equal(grab.sample([hand(.77, .02)], .77).dragging, false);
});

test('loss of the grabbed hand does not transfer the drag to another hand', () => {
  const grab = dividerGrab();
  grab.sample([hand(.5, .10)], .5);
  assert.equal(grab.sample([hand(.5, .02)], .5).dragging, true);
  assert.equal(grab.sample([hand(.9, .02, 'Right')], .5), null);
  assert.equal(grab.sample([hand(.5, .02)], .5).dragging, false);
});

function middleware(root) {
  let fn;
  studioReviewServer({ root }).configureServer({ middlewares: { use(handler) { fn = handler; } } });
  return (url, options = {}) => new Promise((resolve) => {
    const req = { url, method: options.method ?? 'GET', headers: { host: '127.0.0.1:5180', ...options.headers }, socket: { remoteAddress: '127.0.0.1' } };
    const response = { headers: {}, setHeader(name, value) { this.headers[name] = value; }, writeHead(status, headers) { this.status = status; Object.assign(this.headers, headers); return this; }, end(body) { resolve({ ...this, body }); } };
    fn(req, response, () => resolve({ rewritten: req.url }));
  });
}

test('dashboard shows only registered art and pending approval copies and cannot resolve approvals', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'studio-review-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jAicAAAAASUVORK5CYII=', 'base64');
  await mkdir(join(root, 'art'));
  await mkdir(join(root, 'approvals'));
  await writeFile(join(root, 'art', 'a.png'), image);
  await symlink('a.png', join(root, 'art', 'b.png'));
  await writeFile(join(root, 'art.json'), JSON.stringify([
    { kind: 'compare', title: 'Round one', before: 'a.png', after: 'b.png' },
    { kind: 'image', title: 'Not published', file: '../secret.png' },
  ]));
  const card = { what: 'Smoke check', why: 'Fixture', risk: 'None', undo: 'Not applicable', choices: 'Voice or Telegram', until: Date.now() + 60_000 };
  await writeFile(join(root, 'approvals', 'a'.repeat(32) + '.json'), JSON.stringify(card));
  await writeFile(join(root, 'approvals', 'b'.repeat(32) + '.json'), JSON.stringify({ ...card, until: 1 }));
  const request = middleware(root);
  assert.deepEqual(await request('/dashboard/'), { rewritten: '/dashboard.html' });
  assert.deepEqual(await request('/'), { rewritten: '/' });
  const response = await request('/api/studio-review');
  assert.equal(response.status, 200);
  assert.equal(response.headers['Cache-Control'], 'no-store');
  assert.deepEqual(JSON.parse(response.body).map(({ kind }) => kind), ['approval', 'compare']);
  assert.equal((await request('/api/studio-review', { method: 'POST' })).status, 405);
  assert.equal((await request('/api/studio-review', { headers: { origin: 'https://example.com' } })).status, 403);
  assert.equal((await request('/api/studio-review/art/%2e%2e%2fart.json')).status, 404);
  assert.equal((await request('/api/studio-review/art/b.png')).status, 404);
  assert.deepEqual((await request('/api/studio-review/art/a.png')).body, image);
});
