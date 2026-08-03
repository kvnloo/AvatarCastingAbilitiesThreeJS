import { open, readdir, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { loopbackRequest } from './body-sync.js';

const png = /^[a-z0-9][a-z0-9_-]{0,79}\.png$/i;
const approvalId = /^[0-9a-f]{32}\.json$/;
const fields = ['what', 'why', 'risk', 'undo', 'choices'];
const text = (value) => typeof value === 'string' && value.length > 0 && value.length <= 1600;
const asset = (file) => `/api/studio-review/art/${file}`;

async function bounded(path, max) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > max) throw new Error('Invalid review file');
    const buffer = Buffer.alloc(stat.size);
    const { bytesRead } = await handle.read(buffer, 0, stat.size, 0);
    return buffer.subarray(0, bytesRead);
  } finally { await handle.close(); }
}

async function readJson(path) {
  return JSON.parse((await bounded(path, 128_000)).toString());
}

function artItems(raw) {
  if (!Array.isArray(raw)) throw new Error('Expected review list');
  return raw.slice(0, 30).flatMap((item, i) => {
    if (!item || !text(item.title)) return [];
    if (item.kind === 'compare' && [item.before, item.after].every((file) => typeof file === 'string' && png.test(file))) {
      return [{ id: `art-${i}`, kind: item.kind, title: item.title, before: asset(item.before), after: asset(item.after), beforeLabel: text(item.beforeLabel) ? item.beforeLabel : 'Before', afterLabel: text(item.afterLabel) ? item.afterLabel : 'After' }];
    }
    if (['image', 'sheet'].includes(item.kind) && typeof item.file === 'string' && png.test(item.file)) {
      return [{ id: `art-${i}`, kind: item.kind, title: item.title, before: asset(item.file) }];
    }
    return [];
  });
}

async function approvals(root, now) {
  const dir = join(root, 'approvals');
  const names = await readdir(dir).catch((err) => { if (err.code === 'ENOENT') return []; throw err; });
  const cards = await Promise.all(names.filter((name) => approvalId.test(name)).slice(0, 50).map(async (name) => {
    const card = await readJson(join(dir, name)).catch(() => null);
    if (!card || !Number.isFinite(card.until) || card.until <= now || card.until > now + 900_000 || !fields.every((field) => text(card[field]))) return null;
    return { id: name.slice(0, -5), kind: 'approval', title: 'Pending approval', until: card.until, ...Object.fromEntries(fields.map((field) => [field, card[field]])) };
  }));
  return cards.filter(Boolean).sort((a, b) => a.until - b.until);
}

export function studioReviewServer({ root = join(homedir(), '.local/share/studio-review') } = {}) {
  return {
    name: 'studio-review',
    configureServer({ middlewares }) {
      middlewares.use((req, res, next) => {
        const path = req.url.split('?')[0];
        if (path === '/dashboard' || path === '/dashboard/') {
          if (!loopbackRequest(req)) return res.writeHead(403).end();
          req.url = '/dashboard.html';
          return next();
        }
        if (path !== '/api/studio-review' && !path.startsWith('/api/studio-review/')) return next();
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
        if (!loopbackRequest(req) || req.headers['sec-fetch-site'] === 'cross-site') return res.writeHead(403).end();
        if (req.method !== 'GET') return res.writeHead(405, { Allow: 'GET' }).end();
        void (async () => {
          const items = artItems(await readJson(join(root, 'art.json')).catch((err) => { if (err.code === 'ENOENT') return []; throw err; }));
          if (path === '/api/studio-review') {
            const cards = await approvals(root, Date.now());
            return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify([...cards, ...items]));
          }
          if (!items.some((item) => [item.before, item.after].includes(path))) return res.writeHead(404).end();
          const art = join(root, 'art');
          if (await realpath(art) !== join(await realpath(root), 'art')) return res.writeHead(404).end();
          const data = await bounded(join(art, path.split('/').at(-1)), 24_000_000);
          if (!data.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return res.writeHead(404).end();
          res.writeHead(200, { 'Content-Type': 'image/png' }).end(data);
        })().catch((err) => res.writeHead(err.code === 'ENOENT' || err.code === 'ELOOP' ? 404 : 503).end());
      });
    }
  };
}
