// Live hot-swap check against the running game tab (dev server + Chrome with remote debugging).
//
//   node scripts/hot-swap-live.mjs [--observe] [cdp=http://127.0.0.1:9333] [page=http://127.0.0.1:5180/]
//
// Default: saves a visible marker into PoseHUD.update, waits for it to show, saves the original
// back, and checks that the tab never navigated (same performance.timeOrigin and navigation
// count), the tracker session is the same object, and pose results kept arriving throughout.
// The source file is always restored.
//
// --observe (also used automatically when the checkout is read-only): no edits. Checks that the
// tab has applied hot swaps in its current lifetime without ever navigating, and that the
// tracker is still producing pose results.
//
// Prints one JSON receipt; exits 1 on any failure.
import { accessSync, constants, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const [cdp = 'http://127.0.0.1:9333', pageUrl = 'http://127.0.0.1:5180/'] = args.filter((a) => !a.startsWith('--'));
const file = fileURLToPath(new URL('../src/pose/PoseHUD.js', import.meta.url));
const writable = (() => { try { accessSync(file, constants.W_OK); return true; } catch { return false; } })();
const observe = flags.has('--observe') || !writable;
const marker = ` · hot-swap-check-${Date.now()}`;
const line = /^(\s*const text = )(.+);$/m;

const target = (await (await fetch(`${cdp}/json`)).json()).find((t) => t.type === 'page' && t.url.startsWith(pageUrl));
if (!target) throw new Error(`no tab at ${pageUrl}`);
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
let seq = 0;
const waiting = new Map();
ws.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m); waiting.delete(m.id); };
const evaluate = (expression) => new Promise((resolve, reject) => {
  const id = ++seq;
  waiting.set(id, (m) => m.result?.exceptionDetails ? reject(new Error(m.result.exceptionDetails.exception?.description)) : resolve(m.result?.result?.value));
  ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shows = (text) => evaluate(`(() => {
  const label = document.querySelector('.pose-panel [role=status]')?.textContent ?? '';
  const code = String(Object.getOwnPropertyDescriptor(app.poseHud.constructor.prototype, 'update').value);
  return { label: label.includes(${JSON.stringify(text)}), code: code.includes(${JSON.stringify(text)}) };
})()`);
async function waitFor(want, timeout = 5000) {
  const start = performance.now();
  while (performance.now() - start < timeout) {
    const s = await shows(marker);
    // The label only renders in cast mode; the swapped method source is checked in every mode.
    if (s.code === want) return { at: performance.now(), ...s };
    await sleep(20);
  }
  return null;
}

const install = `(() => {
  const probe = window.__hotSwapCheck = { pose: 0, session: app.pose.session };
  app.pose.presence.update = function (...a) { probe.pose++; return Object.getPrototypeOf(this).update.apply(this, a); };
  return { origin: performance.timeOrigin, nav: performance.getEntriesByType('navigation').length, session: !!app.pose.session, modules: globalThis.__hotSwap?.modules.size ?? 0, swaps: globalThis.__hotSwap?.log.length ?? 0 };
})()`;
const remove = `(() => {
  const probe = window.__hotSwapCheck;
  delete app.pose.presence.update;
  delete window.__hotSwapCheck;
  return { origin: performance.timeOrigin, nav: performance.getEntriesByType('navigation').length, sameSession: !!probe && probe.session === app.pose.session && !!app.pose.session, poseResults: probe?.pose ?? 0, lastUpdateMs: globalThis.__hotSwap?.last?.ms ?? null, swaps: globalThis.__hotSwap?.log.map((l) => ({ file: l.file, ms: +l.ms.toFixed(1) })) ?? [] };
})()`;

let before, after, applied = null, reverted = null;
try {
  before = await evaluate(install);
  if (observe) await sleep(2000);
  else {
    const original = readFileSync(file, 'utf8');
    if (!line.test(original)) throw new Error('PoseHUD.update text line not found');
    try {
      await sleep(1000);
      const wrote = performance.now();
      writeFileSync(file, original.replace(line, (_, head, expr) => `${head}(${expr}) + ${JSON.stringify(marker)};`));
      applied = await waitFor(true);
      if (applied) applied.ms = applied.at - wrote;
    } finally {
      writeFileSync(file, original);
    }
    reverted = await waitFor(false);
    await sleep(1000);
  }
} finally {
  after = await evaluate(remove);
  ws.close();
}

const noReload = after.origin === before.origin && after.nav === before.nav && after.nav === 1;
const trackingKept = before.session && after.sameSession && after.poseResults > 0;
const receipt = observe
  ? { mode: 'observe', noReload, trackingKept, swapsThisPageLifetime: after.swaps, poseResultsIn2s: after.poseResults, timeOrigin: after.origin }
  : { mode: 'edit', noReload, trackingKept, changeShowed: !!applied, reverted: !!reverted, saveToScreenMs: applied && Math.round(applied.ms),
      clientApplyMs: after.lastUpdateMs, labelVisible: applied?.label ?? false, poseResultsDuringCheck: after.poseResults, hotModules: before.modules, timeOrigin: after.origin };
console.log(JSON.stringify(receipt, null, 1));
const ok = observe ? noReload && trackingKept && after.swaps.length > 0 : noReload && trackingKept && !!applied && !!reverted;
process.exit(ok ? 0 : 1);
