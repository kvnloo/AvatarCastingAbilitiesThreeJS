import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { spells } from '../src/hp/spells.js';
import { resample } from '../src/hp/gesture.js';
import { features, pcmWav } from '../src/hp/voice.js';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright-core');
const url = process.env.HP_URL ?? 'http://127.0.0.1:5179/';
const out = resolve(process.argv[2] ?? '.git/hp-evidence');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--no-sandbox', '--disable-gpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--window-size=1200,850'], headless: true });
const errors = [];
const events = [];
const frames = [];
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 720 } });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (e) => { if (e.type() === 'error') errors.push(`${e.location().url} ${e.text()}`); });
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
  await page.goto(url);
  await page.waitForFunction(() => window.app, null, { timeout: 45000 });
  const cdp = await page.context().newCDPSession(page);
  cdp.on('Page.screencastFrame', ({ sessionId, data, metadata }) => {
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    if (metadata.timestamp !== undefined) frames.push({ at: metadata.timestamp, data });
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: 1200, maxHeight: 720 });
  await page.locator('.mode-card[data-mode=hp]').click();
  await page.locator('.hp-spell').selectOption('wingardium-leviosa');
  const value = (selector) => page.locator(selector).textContent();
  const count = () => page.evaluate(() => window.app.spells.matches);
  const waitFor = (selector, text) => page.locator(selector).filter({ hasText: text }).waitFor({ timeout: 10000 });
  async function settings(open) {
    const p = page.locator('.hp-settings');
    if (await p.evaluate((node) => node.open) !== open) await p.locator(':scope > summary').click();
    if (open && !await p.locator('details').evaluate((node) => node.open)) await p.locator('details > summary').click();
  }
  async function wand(id, duration = 1550) {
    const { points } = spells.find((s) => s.id === id);
    const samples = resample(points).map((tip, i, a) => ({ source: 'wand', mode: 'sim', at: 25 + i * duration / (a.length - 1), data: { tip, tracker: 'pointer', quality: 1, frameId: i } }));
    await page.locator('.hp-replay').setInputFiles({ name: 'wand.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ version: 1, samples })) });
    await waitFor('.hp-result', 'Wand replay loaded');
  }
  async function voice(id, external = false) {
    const file = external ? join(process.env.HP_SYNTHETIC_DIR, `${id}.wav`) : new URL(`../test/fixtures/hp/${id}.wav`, import.meta.url);
    const buffer = readFileSync(file);
    await page.locator('.hp-audio').setInputFiles({ name: `synthetic-${id}.wav`, mimeType: 'audio/wav', buffer });
    await waitFor('.hp-result', 'Audio replay loaded');
    return features(pcmWav(Uint8Array.from(buffer).buffer)).voicedEndMs;
  }
  await page.evaluate(() => {
    const slate = document.createElement('div');
    slate.id = 'hp-replay-slate';
    slate.textContent = 'SYNTHETIC REPLAY · Generated voice and wand path';
    slate.style.cssText = 'position:fixed;top:105px;left:22px;z-index:9999;pointer-events:none;background:#141022;color:#fff1ce;padding:10px 14px;border:1px solid #ab885c;border-radius:8px;font:bold 14px system-ui';
    document.body.append(slate);
  });
  const caption = (text) => page.evaluate((label) => {
    document.getElementById('hp-replay-slate').textContent = `${label}  ·  SYNTHETIC REPLAY`;
  }, text);
  await caption('Wingardium Leviosa · 1 of 10');
  await page.locator('.hp-watch').click();
  await delay(1500);
  await settings(true);
  await wand('lumos');
  await settings(false);
  await page.locator('.hp-arm').click();
  await page.locator('.hp-result[data-verdict=retry]').waitFor();
  assert.match(await value('.hp-lesson'), /Lesson 1/);
  assert.equal(await count(), 0);
  await delay(900);
  await settings(true);
  await wand('wingardium-leviosa');
  await voice('wingardium');
  await settings(false);
  await page.locator('.hp-arm').click();
  await waitFor('.hp-lesson', 'Lesson 2');
  assert.equal(await count(), 0);
  await delay(450);
  await page.locator('.hp-arm').click();
  await waitFor('.hp-lesson', 'Lesson 3');
  assert.equal(await count(), 0);
  const timing = () => page.evaluate(() => {
    const { voice, result } = window.app.spells.lastAttempt;
    const chips = [...document.querySelectorAll('.hp-syllables span')];
    return { inferenceMs: voice.inferenceMs, endpointMs: voice.submittedAt - voice.endAt,
      audioEndToVerdictMs: voice.verdictAt - voice.endAt, pronunciation: voice.pronunciation,
      syllables: voice.syllables?.map(({ label, score }) => `${label} ${score}`),
      visibleChips: chips.filter((chip) => chip.getBoundingClientRect().height > 0).map((chip) => chip.textContent), ...result };
  });
  events.push({ lesson: 'voice', ...await timing() });
  assert.equal(events.at(-1).syllables.length, 8);
  assert.deepEqual(events.at(-1).visibleChips, events.at(-1).syllables);
  await page.waitForFunction(() => !!document.querySelector('.hp-syllables span'));
  await page.screenshot({ path: join(out, 'syllables.jpg'), type: 'jpeg' });
  await delay(1400);
  await page.locator('.hp-arm').click();
  await waitFor('.hp-lesson', 'Lesson complete');
  assert.equal(await count(), 1);
  events.push({ lesson: 'both', id: 'wingardium-leviosa', clipAt: frames.at(-1).at - frames[0].at, ...await timing() });
  await page.waitForFunction(() => window.app.spells.effects.prop.position.y > 1.7);
  await page.screenshot({ path: join(out, 'desktop.jpg'), type: 'jpeg' });
  await delay(2300);
  assert.equal(await count(), 1);
  if (process.env.HP_SYNTHETIC_DIR) {
    await page.locator('.hp-toggle').click();
    for (const spell of spells.filter(({ id }) => id !== 'wingardium-leviosa')) {
      const { id, name } = spell;
      await caption(`${name} · ${await count() + 1} of 10`);
      await page.locator('.hp-spell').selectOption(id);
      await settings(true);
      const end = await voice(id, !['lumos', 'nox'].includes(id));
      await wand(id, Math.max(350, end - 55));
      await settings(false);
      const before = await count();
      await page.locator('.hp-arm').click();
      await page.locator('.hp-result[data-verdict=pass], .hp-result[data-verdict=retry]').waitFor();
      const verdict = await value('.hp-result');
      assert.ok(verdict.startsWith(`${name}!`), `${id}: ${verdict}`);
      assert.equal(await count(), before + 1);
      events.push({ lesson: 'free cast', id, clipAt: frames.at(-1).at - frames[0].at, ...await timing() });
      await page.waitForFunction(() => window.app.spells.effects.elapsed > 2.35);
    }
    assert.equal(await count(), 10);
  }
  await cdp.send('Page.stopScreencast');
  assert.ok(frames.length > 35, `Only ${frames.length} captured frames`);
  const list = [];
  for (let i = 0; i < frames.length; i++) {
    const name = `frame-${String(i).padStart(4, '0')}.jpg`;
    writeFileSync(join(out, name), Buffer.from(frames[i].data, 'base64'));
    list.push(`file '${name}'`, `duration ${Math.max(0.025, (frames[i + 1]?.at ?? frames[i].at + 0.1) - frames[i].at)}`);
  }
  writeFileSync(join(out, 'frames.txt'), list.join('\n'));
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '1', '-i', join(out, 'frames.txt'),
    '-vf', 'fps=24,pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p', '-c:v', 'libx264', '-movflags', '+faststart', join(out, 'hp-lesson-replay.mp4')]);
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await mobile.goto(url);
  await mobile.waitForFunction(() => window.app, null, { timeout: 45000 });
  await mobile.locator('.mode-card[data-mode=hp]').tap();
  assert.deepEqual(await mobile.evaluate(() => [innerWidth, document.documentElement.scrollWidth]), [390, 390]);
  await mobile.screenshot({ path: join(out, 'phone.jpg'), type: 'jpeg' });
  for (const mode of ['force', 'walk', 'casting']) {
    await page.locator(`.mode-card[data-mode=${mode}]`).click();
    await page.locator('.hp').waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => window.app._mode), mode);
  }
  const receipt = { git: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), url, frames: frames.length, browser: browser.version(), events, errors, result: 'passed' };
  if (errors.length) receipt.result = 'failed';
  writeFileSync(join(out, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
  console.log(JSON.stringify(receipt));
  assert.equal(receipt.result, 'passed');
} finally { await browser.close(); }
