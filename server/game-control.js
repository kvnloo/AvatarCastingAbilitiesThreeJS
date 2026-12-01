import { randomUUID, timingSafeEqual } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { loopbackRequest } from './body-sync.js';
import { srcModule } from './src-module.js';

const commandPath = '/game-control/command';
const gamePath = '/game-control/game';

async function readCommand(req, validCommand) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 4096) throw new Error('body_too_large');
    chunks.push(chunk);
  }
  const command = JSON.parse(Buffer.concat(chunks).toString());
  if (!validCommand(command)) throw new Error('invalid_command');
  return command;
}

export function gameControlServer({ token = '', audit = (row) => console.info('[game-control]', JSON.stringify(row)) } = {}) {
  const secret = Buffer.from(token);
  return {
    name: 'game-control',
    configureServer(server) {
      const { httpServer, middlewares } = server;
      if (!httpServer) return;
      const commands = srcModule(server, '/src/control/commands.js');
      const sockets = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
      let game;
      let pending;
      let windowStart = 0;
      let count = 0;
      let reading = 0;
      const finish = (status, result) => {
        if (!pending) return;
        const { reply, timer } = pending;
        pending = undefined;
        clearTimeout(timer);
        reply(status, result);
      };
      const upgrade = (req, socket, head) => {
        if (req.url !== gamePath) return;
        if (!req.headers.origin || !loopbackRequest(req) || game?.readyState === WebSocket.OPEN) {
          socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
          return;
        }
        sockets.handleUpgrade(req, socket, head, (peer) => {
          game = peer;
          peer.on('error', () => peer.terminate());
          peer.on('close', () => {
            if (game !== peer) return;
            game = undefined;
            finish(503, { error: 'game_disconnected' });
          });
          peer.on('message', (raw, binary) => {
            if (binary || game !== peer || !pending) return;
            try {
              const { id, result } = JSON.parse(raw.toString());
              if (id !== pending.id || !result || typeof result !== 'object' || Array.isArray(result)) return;
              finish(result.error ? 422 : 200, result);
            } catch { /* Invalid receipts do not settle commands. */ }
          });
        });
      };
      httpServer.on('upgrade', upgrade);
      httpServer.on('close', () => sockets.close());

      middlewares.use(async (req, res, next) => {
        if (req.url?.split('?')[0] !== commandPath) return next();
        const id = randomUUID();
        let command;
        const reply = (status, result) => {
          audit({ at: new Date().toISOString(), id, command: command?.command ?? null, status, error: result.error ?? null });
          res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ id, ...result }));
        };
        const supplied = Buffer.from(req.headers.authorization ?? '');
        const expected = Buffer.concat([Buffer.from('Bearer '), secret]);
        const authorized = secret.length >= 24 && supplied.length === expected.length && timingSafeEqual(supplied, expected);
        if (req.headers.origin || req.headers['sec-fetch-site'] || (!loopbackRequest(req) && !authorized)) {
          return reply(403, { error: 'forbidden' });
        }
        if (req.method !== 'POST') return reply(405, { error: 'post_required' });
        if (req.headers['content-type']?.split(';')[0] !== 'application/json') return reply(415, { error: 'json_required' });
        const now = performance.now();
        if (now - windowStart >= 1000) { windowStart = now; count = 0; }
        if (count >= 8 || reading >= 4) return reply(429, { error: 'rate_limited' });
        let validCommand;
        try {
          ({ validCommand } = await commands());
        } catch (error) {
          console.error('[game-control] command schema failed to load', error);
          return reply(500, { error: 'commands_unavailable' });
        }
        count++;
        reading++;
        const deadline = setTimeout(() => req.destroy(), 2000);
        try {
          command = await readCommand(req, validCommand);
        } catch (error) {
          return reply(error.message === 'body_too_large' ? 413 : 400, { error: 'invalid_command' });
        } finally {
          reading--;
          clearTimeout(deadline);
        }
        if (game?.readyState !== WebSocket.OPEN) return reply(503, { error: 'no_game_tab' });
        if (pending) return reply(409, { error: 'game_busy' });
        pending = { id, reply, timer: setTimeout(() => finish(504, { error: 'game_timeout' }), 4000) };
        game.send(JSON.stringify({ id, command }), (error) => {
          if (error && pending?.id === id) finish(503, { error: 'game_disconnected' });
        });
      });
    }
  };
}
