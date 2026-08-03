import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import WebSocket from 'ws';
import { bodySyncServer, loopbackRequest } from '../server/body-sync.js';

const code = 'fixture-only-not-a-password';

test('relay forwards validated phone quaternions and rejects missing code and foreign Origin', { timeout: 5000 }, async (t) => {
  const server = createServer();
  const clients = [];
  t.after(() => {
    for (const client of clients) client.terminate();
    server.close();
  });
  bodySyncServer(code).configureServer({ httpServer: server, middlewares: { use() {} } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const host = `127.0.0.1:${server.address().port}`;
  const origin = `http://${host}`;
  const connect = (role, key, headers = { Origin: origin }) => {
    const socket = new WebSocket(`ws://${host}/body-phone?${new URLSearchParams({ role, code: key })}`, { headers });
    clients.push(socket);
    return socket;
  };
  await assert.rejects(once(connect('phone', ''), 'open'), /403/);
  await assert.rejects(once(connect('phone', code, { Origin: 'https://other.example' }), 'open'), /403/);
  const game = connect('game', code);
  const phone = connect('phone', code);
  await Promise.all([once(game, 'open'), once(phone, 'open')]);
  const orientation = [0, 0.6, 0, 0.8];
  const receipt = once(game, 'message');
  phone.send('[0,0,0,2]');
  phone.send(JSON.stringify(orientation));
  assert.deepEqual(JSON.parse((await receipt)[0].toString()), orientation);
});

test('private dev bridges require loopback host, peer and browser origin', () => {
  const request = (host, remoteAddress, origin) => ({ headers: { host, origin }, socket: { remoteAddress } });
  assert.equal(loopbackRequest(request('localhost:5173', '::1', 'http://localhost:5173')), true);
  assert.equal(loopbackRequest(request('localhost:5173', '192.0.2.2')), false);
  assert.equal(loopbackRequest(request('public.example', '127.0.0.1')), false);
  assert.equal(loopbackRequest(request('localhost:5173', '127.0.0.1', 'https://other.example')), false);
});
