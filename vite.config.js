import { defineConfig, loadEnv } from 'vite';
import { readFileSync } from 'node:fs';
import { bodySyncServer, loopbackRequest } from './server/body-sync.js';
import { gameControlServer } from './server/game-control.js';
import { hotSwap, watchIgnored } from './server/hot-swap.js';
import { studioReviewServer } from './server/studio-review.js';

/**
 * Dev-only bridges for Force mode. Both run server-side so secrets never reach
 * page JavaScript:
 *   /neuro/*          → the local NeuroSkill daemon (Muse EEG), bearer token attached here
 *   /oura/readiness   → today's Oura readiness score, if OURA_TOKEN is set
 */
const NEURO_URL = process.env.NEUROSKILL_URL ?? 'http://127.0.0.1:8765';
const NEURO_TOKEN_FILE =
  process.env.NEUROSKILL_TOKEN_FILE ??
  '<private:mount-path>/workspace/zer0/services/neuroskill/home/.config/skill/daemon/auth.token';

function neuroToken() {
  try {
    return readFileSync(NEURO_TOKEN_FILE, 'utf8').trim();
  } catch {
    return '';
  }
}

function ouraReadiness() {
  return {
    name: 'oura-readiness',
    configureServer(server) {
      server.middlewares.use('/oura/readiness', async (_req, res) => {
        const token = process.env.OURA_TOKEN;
        res.setHeader('content-type', 'application/json');
        // No token is a normal setup, not an error: the HUD falls back to manual entry.
        if (!token) return res.end('{"score":null,"reason":"OURA_TOKEN not set"}');
        try {
          const day = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
          const r = await fetch(
            `https://api.ouraring.com/v2/usercollection/daily_readiness?start_date=${day}`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          const data = (await r.json()).data ?? [];
          res.end(JSON.stringify({ score: data.at(-1)?.score ?? null, day: data.at(-1)?.day ?? null }));
        } catch (err) {
          res.statusCode = 502;
          res.end(JSON.stringify({ error: String(err) }));
        }
      });
    }
  };
}

// Phone MJPEG feeds: BODY_MJPEG_URL is the S22 (/body-camera), BODY_MJPEG_URL_S25 the S25
// (/body-camera-s25). Either may come from the environment or a gitignored .env.local.
const cameraEnv = { ...loadEnv('development', process.cwd(), 'BODY_MJPEG_URL'), ...process.env };
const cameras = Object.fromEntries([['s22', cameraEnv.BODY_MJPEG_URL], ['s25', cameraEnv.BODY_MJPEG_URL_S25]]
  .filter(([, url]) => url).map(([name, url]) => {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(`BODY_MJPEG_URL for ${name} must be HTTP(S)`);
    return [name, parsed];
  }));

export default defineConfig({
  base: './',
  define: { __BODY_CAMERAS__: JSON.stringify(Object.keys(cameras)) },
  // hotSwap: saves patch the running game (camera, tracker and scene stay up) instead of reloading the tab.
  plugins: [hotSwap(), bodySyncServer(process.env.BODY_PHONE_CODE), ouraReadiness(), gameControlServer({ token: process.env.GAME_CONTROL_TOKEN }), studioReviewServer({ root: process.env.STUDIO_REVIEW_DIR })],
  server: {
    host: '127.0.0.1',
    port: 5173,
    open: false,
    watch: { ignored: [watchIgnored(import.meta.dirname)] },
    proxy: {
      ...Object.fromEntries(Object.entries(cameras).map(([name, url]) => [
        name === 's22' ? '^/body-camera(?:\\?|$)' : `^/body-camera-${name}(?:\\?|$)`,
        { target: url.origin, changeOrigin: true, rewrite: () => url.pathname + url.search }
      ])),
      '^/neuro(?:[/?]|$)': {
        target: NEURO_URL,
        ws: true,
        rewrite: (path) => path.replace(/^\/neuro/, ''),
        configure: (proxy) => {
          const auth = (proxyReq) => proxyReq.setHeader('Authorization', `Bearer ${neuroToken()}`);
          proxy.on('proxyReq', auth);
          proxy.on('proxyReqWs', (proxyReq, req, socket) => {
            if (!loopbackRequest(req)) {
              proxyReq.destroy();
              socket.destroy();
            } else auth(proxyReq);
          });
        }
      }
    }
  },
  build: {
    rollupOptions: { input: ['index.html', 'body-phone.html', 'dashboard.html', 'camera-panel.html'] },
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 2000
  },
  // Large binary assets (FBX / HDR) live in /public and are served untouched.
  assetsInclude: ['**/*.fbx', '**/*.hdr']
});
