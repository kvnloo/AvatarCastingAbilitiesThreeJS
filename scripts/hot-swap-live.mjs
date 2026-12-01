// Live hot-swap check against the running game tab (dev server + Chrome with remote debugging).
//
//   node scripts/hot-swap-live.mjs [cdp=http://127.0.0.1:9333] [page=http://127.0.0.1:5180/]
//
// Saves a visible marker into PoseHUD.update, waits for it to show, saves the original back,
// and checks that the tab never navigated (same performance.timeOrigin and navigation count),
// the tracker session is the same object, and pose results kept arriving throughout.
// Prints one JSON receipt; exits 1 on any failure. The source file is always restored.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const [cdp = 'http://127.0.0.1:9333', pageUrl = 'http://127.0.0.1:5180/'] = process.argv.slice(2);
const file = fileURLToPath(new URL('../src/pose/PoseHUD.js', import.meta.url));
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

const before = await evaluate(`(() => {
  const probe = window.__hotSwapCheck = { pose: 0, session: app.pose.session };
  app.pose.presence.update = function (...a) { probe.pose++; return Object.getPrototypeOf(this).update.apply(this, a); };
  return { origin: performance.timeOrigin, nav: performance.getEntriesByType('navigation').length, session: !!app.pose.session, modules: globalThis.__hotSwap?.modules.size ?? 0 };
})()`);

const original = readFileSync(file, 'utf8');
if (!line.test(original)) throw new Error('PoseHUD.update text line not found');
let applied, reverted;
try {
  await sleep(1000);
  const posesBefore = await evaluate('__hotSwapCheck.pose');
  const wrote = performance.now();
  writeFileSync(file, original.replace(line, (_, head, expr) => `${head}(${expr}) + ${JSON.stringify(marker)};`));
  applied = await waitFor(true);
  if (applied) applied.ms = applied.at - wrote;
  const posesDuring = await evaluate('__hotSwapCheck.pose');
  applied = applied && { ...applied, posesWhileSwapping: posesDuring - posesBefore };
} finally {
  writeFileSync(file, original);
}
reverted = await waitFor(false);
await sleep(1000);
const after = await evaluate(`(() => {
  const probe = window.__hotSwapCheck;
  delete app.pose.presence.update;
  delete window.__hotSwapCheck;
  return { origin: performance.timeOrigin, nav: performance.getEntriesByType('navigation').length, sameSession: probe.session === app.pose.session && !!app.pose.session, poseResults: probe.pose, lastUpdateMs: globalThis.__hotSwap?.last?.ms ?? null };
})()`);
ws.close();

const receipt = {
  noReload: after.origin === before.origin && after.nav === before.nav,
  trackingKept: before.session && after.sameSession && after.poseResults > 0,
  changeShowed: !!applied, reverted: !!reverted,
  saveToScreenMs: applied && Math.round(applied.ms), clientApplyMs: after.lastUpdateMs, labelVisible: applied?.label ?? false,
  poseResultsDuringCheck: after.poseResults, hotModules: before.modules, timeOrigin: after.origin
};
console.log(JSON.stringify(receipt, null, 1));
process.exit(receipt.noReload && receipt.trackingKept && receipt.changeShowed && receipt.reverted ? 0 : 1);
