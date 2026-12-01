import { readFile } from 'node:fs/promises';
import { loopbackRequest } from './body-sync.js';

export async function neuroSkillBridge(url, tokenFile) {
  let target;
  let authorization;
  try {
    if (url) {
      const endpoint = new URL(url);
      if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) {
        throw new Error('Expected a NeuroSkill HTTP(S) origin');
      }
      const token = tokenFile ? (await readFile(tokenFile, 'utf8')).trim() : '';
      if (tokenFile && !token) throw new Error('Empty NeuroSkill token');
      if (token) authorization = `Bearer ${token}`;
      const response = await fetch(new URL('/v1/version', endpoint), {
        headers: authorization ? { Authorization: authorization } : {},
        redirect: 'error',
        signal: AbortSignal.timeout(1500)
      });
      if (response.ok && response.headers.get('content-type')?.startsWith('application/json')) {
        const info = await response.json();
        if (info.daemon === 'skill-daemon' && info.protocol_version === 1) target = endpoint.origin;
      } else await response.body?.cancel();
    }
  } catch { /* An absent or incompatible daemon leaves the bridge off. */ }

  return {
    plugin: {
      name: 'neuroskill-availability',
      configureServer({ middlewares }) {
        middlewares.use('/neuro/availability', (req, res) => {
          if (!loopbackRequest(req)) return res.writeHead(403).end();
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          res.end(JSON.stringify({ available: Boolean(target) }));
        });
      }
    },
    proxy: target ? {
      '^/neuro/v1/events$': {
        target,
        ws: true,
        rewrite: () => '/v1/events',
        bypass: (req, res) => res || !loopbackRequest(req) ? false : undefined,
        configure(proxy) {
          proxy.on('proxyReqWs', (proxyReq) => {
            proxyReq.removeHeader('authorization');
            if (authorization) proxyReq.setHeader('Authorization', authorization);
          });
        }
      }
    } : {}
  };
}