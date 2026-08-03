import { timingSafeEqual } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { srcModule } from './src-module.js';

export function loopbackRequest(req) {
  const host = req.headers.host ?? '';
  if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host) ||
      !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return false;
  if (!req.headers.origin) return true;
  try { return new URL(req.headers.origin).host === host; } catch { return false; }
}

export function bodySyncServer(code) {
  return {
    name: 'body-sync',
    configureServer(server) {
      const { httpServer, middlewares } = server;
      const sensors = srcModule(server, '/src/force/SensorBus.js');
      middlewares.use((req, res, next) => {
        if (/^\/(?:body-camera(?:-[a-z0-9]+)?|neuro|oura)(?:[/?]|$)/.test(req.url) && !loopbackRequest(req)) {
          res.writeHead(403).end();
        } else next();
      });
      if (!httpServer) return;
      const relay = new WebSocketServer({ noServer: true, maxPayload: 256 });
      const peers = new Map();
      httpServer.on('upgrade', (req, socket, head) => {
        const url = new URL(req.url, 'http://localhost');
        if (url.pathname !== '/body-phone') return;
        const role = url.searchParams.get('role');
        const supplied = Buffer.from(url.searchParams.get('code') ?? '');
        const expected = Buffer.from(code ?? '');
        let originHost;
        try { originHost = new URL(req.headers.origin).host; } catch { /* No browser origin. */ }
        if (expected.length < 16 || supplied.length !== expected.length || !timingSafeEqual(supplied, expected) ||
            !['game', 'phone'].includes(role) || originHost !== req.headers.host) {
          socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
          return;
        }
        relay.handleUpgrade(req, socket, head, (ws) => {
          peers.get(role)?.close(1000, 'replaced');
          peers.set(role, ws);
          let last = -Infinity;
          ws.on('error', () => ws.terminate());
          ws.on('close', () => { if (peers.get(role) === ws) peers.delete(role); });
          ws.on('message', async (bytes, binary) => {
            if (role !== 'phone' || binary || peers.get(role) !== ws) return;
            const now = performance.now();
            if (now - last < 8) return;
            try {
              const { orientation } = await sensors();
              const pose = JSON.parse(bytes.toString());
              if (!orientation(pose)) return;
              last = now;
              const game = peers.get('game');
              if (game?.readyState === WebSocket.OPEN && !game.bufferedAmount) game.send(JSON.stringify(pose));
            } catch { /* Ignore invalid wire data. */ }
          });
        });
      });
      httpServer.once('close', () => {
        for (const client of relay.clients) client.terminate();
        relay.close();
      });
    }
  };
}
