import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer as http } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { createLogger, createServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import { NeuroSkillSource } from '../src/force/sources/NeuroSkillSource.js';

const bind = async (server) => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
};

async function game(t, url, tokenPath) {
  for (const [name, value] of Object.entries({ NEUROSKILL_URL: url, NEUROSKILL_TOKEN_FILE: tokenPath })) {
    const previous = process.env[name];
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
  const errors = [];
  const logger = createLogger('silent');
  logger.error = (line) => errors.push(line);
  const vite = await createServer({ customLogger: logger, server: { port: 0, hmr: false, watch: null } });
  t.after(() => vite.close());
  await vite.listen();
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
  return { errors, origin, ws: `${origin.replace('http:', 'ws:')}/neuro/v1/events` };
}

test('absent NeuroSkill never opens a socket or schedules a reconnect', async (t) => {
  const upstream = http();
  const url = await bind(upstream);
  await new Promise((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
  const { origin, ws, errors } = await game(t, url);
  let fetches = 0, sockets = 0;
  const originalFetch = fetch;
  t.mock.method(globalThis, 'fetch', (path, options) => {
    ++fetches;
    return originalFetch(new URL(path, origin), options);
  });
  t.mock.method(globalThis, 'WebSocket', function () { ++sockets; });
  const source = new NeuroSkillSource(ws);
  t.after(() => source.dispose());
  await wait(3250);
  assert.equal(source.status, 'not installed');
  assert.equal(fetches, 1);
  assert.equal(sockets, 0);
  assert.deepEqual(errors, []);
});

test('a generic HTTP server on the configured port is not a NeuroSkill daemon', async (t) => {
  const paths = [];
  const unrelated = http((req, res) => {
    paths.push(req.url);
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
  });
  const url = await bind(unrelated);
  t.after(() => unrelated.close());
  const { origin, errors } = await game(t, url);
  assert.deepEqual(await (await fetch(`${origin}/neuro/availability`)).json(), { available: false });
  assert.deepEqual(paths, ['/v1/version']);
  assert.deepEqual(errors, []);
});

test('verified NeuroSkill relays only a same-origin WebSocket and attaches the configured token', async (t) => {
  const token = 'fixture-token';
  const dir = await mkdtemp(join(tmpdir(), 'neuroskill-test-'));
  const tokenPath = join(dir, 'token');
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(tokenPath, token);
  const hits = [];
  const daemon = http((req, res) => {
    hits.push([req.url, req.headers.authorization]);
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"daemon":"skill-daemon","protocol_version":1}');
  });
  const url = await bind(daemon);
  const stream = new WebSocketServer({ server: daemon });
  t.after(() => {
    for (const socket of stream.clients) socket.terminate();
    stream.close();
    daemon.close();
  });
  stream.on('connection', (socket, req) => {
    hits.push([req.url, req.headers.authorization]);
    socket.on('message', (bytes) => {
      if (JSON.parse(bytes).events.includes('EegBands')) {
        socket.send(JSON.stringify({ type: 'EegBands', payload: { focus: 57, relaxation: 23 } }));
      }
    });
  });
  const { origin, ws, errors } = await game(t, url, tokenPath);
  assert.deepEqual(await (await fetch(`${origin}/neuro/availability`)).json(), { available: true });
  assert.equal((await fetch(`${origin}/neuro/v1/events`)).status, 404);
  const offOrigin = new WebSocket(ws, { origin: 'http://unrelated.invalid', handshakeTimeout: 1500 });
  await assert.rejects(once(offOrigin, 'open'), /404/);
  const client = new WebSocket(ws, { origin, handshakeTimeout: 1500 });
  t.after(() => client.terminate());
  await once(client, 'open');
  const message = once(client, 'message');
  client.send('{"command":"subscribe","events":["EegBands"]}');
  assert.equal(JSON.parse((await message)[0]).payload.focus, 57);
  assert.deepEqual(hits, [['/v1/version', `Bearer ${token}`], ['/v1/events', `Bearer ${token}`]]);
  assert.deepEqual(errors, []);
});
