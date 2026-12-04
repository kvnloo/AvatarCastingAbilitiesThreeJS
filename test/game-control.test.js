import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { test } from 'node:test';
import { createServer } from 'vite';
import { WebSocket } from 'ws';
import { gameControlServer } from '../server/game-control.js';

const token = 'fixture-only-abcdefghijklmnopqrstuvwxyz';
async function setup(t, host = '127.0.0.1') {
  const log = [];
  const server = await createServer({ configFile: false, logLevel: 'silent',
    server: { host, port: 0, ws: false, allowedHosts: ['game.test'] },
    plugins: [gameControlServer({ token, audit: (row) => log.push(row) })] });
  await server.listen();
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  const post = (command, headers) => new Promise((resolve, reject) => {
    const req = request(`${origin}/game-control/command`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }
    }, async (res) => {
      try {
        const chunks = [];
        for await (const chunk of res) chunks.push(chunk);
        resolve({ status: res.statusCode, ...JSON.parse(Buffer.concat(chunks).toString()) });
      } catch (error) { reject(error); }
    });
    req.on('error', reject);
    req.end(JSON.stringify(command));
  });
  return { origin, post, log };
}

test('command replay crosses the dev server, waits for a game receipt, and logs outcomes', async (t) => {
  const { origin, post, log } = await setup(t);
  assert.equal((await post({ command: 'get_state' })).error, 'no_game_tab');
  const peer = new WebSocket(`${origin.replace('http:', 'ws:')}/game-control/game`, { origin });
  await once(peer, 'open');
  t.after(() => peer.terminate());
  let element = 'fire';
  peer.on('message', (raw) => {
    const { id, command } = JSON.parse(raw);
    if (command.command === 'set_element') element = command.element;
    peer.send(JSON.stringify({ id: 'wrong-id', result: { element: 'wrong' } }));
    peer.send(JSON.stringify({ id, result: { element } }));
  });
  const replay = [
    [{ command: 'get_state' }, 'fire'],
    [{ command: 'set_element', element: 'water' }, 'water'],
    [{ command: 'get_state' }, 'water']
  ];
  for (const [command, expected] of replay) {
    const result = await post(command);
    assert.equal(result.element, expected);
    assert.equal(log.at(-1).id, result.id);
  }
  assert.equal((await post({ command: 'cast', gesture: 'push', aim: { x: 2, y: 0 } })).status, 400);
  assert.equal((await post({ command: 'cast', gesture: 'push', move: 'water-push' })).status, 400);
  assert.equal((await post({ command: 'get_state', extra: true })).status, 400);
  assert.deepEqual(log.map((row) => row.status), [503, 200, 200, 200, 400, 400, 400]);
  // The limit is 8 per second. A concurrent burst of 9 must trip it whatever the window holds already
  // (the sequential calls above can straddle a window boundary on a loaded machine). Requests that pass
  // the limit while another command is in flight get 409 game_busy.
  const burst = (await Promise.all(Array.from({ length: 9 }, () => post({ command: 'get_state' })))).map((r) => r.status);
  assert.ok(burst.includes(429), JSON.stringify(burst));
  assert.ok(burst.every((status) => [200, 409, 429].includes(status)), JSON.stringify(burst));
  assert.deepEqual(log.slice(7).map((row) => row.status).sort(), [...burst].sort());
  peer.close();
  await once(peer, 'close');
});

test('browser callers and non-loopback host names are denied unless a native caller presents the token', async (t) => {
  const { origin, post } = await setup(t);
  const command = { command: 'get_state' };
  assert.equal((await post(command, { origin, authorization: `Bearer ${token}` })).status, 403);
  assert.equal((await post(command, { host: 'game.test' })).status, 403);
  assert.equal((await post(command, { host: 'game.test', authorization: 'Bearer wrong' })).status, 403);
  assert.equal((await post(command, { host: 'game.test', authorization: `Bearer ${token}` })).status, 503);
  const foreign = new WebSocket(`${origin.replace('http:', 'ws:')}/game-control/game`, { origin: 'http://foreign.test' });
  const [error] = await once(foreign, 'error');
  assert.match(error.message, /403/);
});
