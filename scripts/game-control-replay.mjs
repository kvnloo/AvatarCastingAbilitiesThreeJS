import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright-core');
const url = process.env.GAME_URL ?? 'http://127.0.0.1:5190/';
const out = resolve(process.argv[2] ?? 'game-evidence');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH,
  args: ['--no-sandbox', '--disable-gpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
const receipts = [];
async function post(command, status = 200) {
  const res = await fetch(new URL('/game-control/command', url), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(command)
  });
  const result = await res.json();
  assert.equal(res.status, status, JSON.stringify(result));
  const { image, ...receipt } = result;
  receipts.push({ command: command.command, ...receipt });
  return result;
}
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (message) => {
    if (message.type() === 'error') console.error(message.text());
  });
  let outdated = false;
  page.on('response', (res) => { if (res.status() === 504 && res.statusText() === 'Outdated Optimize Dep') outdated = true; });
  await page.goto(url);
  if (outdated) await page.reload();
  await page.waitForFunction(() => !!window.app, null, { timeout: 60000, polling: 250 }).catch(async (error) => {
    console.error('Game boot:', await page.locator('#loader-status').textContent(), errors);
    throw error;
  });
  await delay(300);
  const preferences = () => page.evaluate(() => ({
    immersive: localStorage.getItem('bending.immersive'),
    audio: JSON.parse(localStorage.getItem('bending.audio'))
  }));
  const defaults = { immersive: 'on', audio: { muted: false, volume: 0.68 } };
  assert.deepEqual(await preferences(), defaults);
  assert.equal(await page.locator('#hud').isVisible(), false);
  assert.equal(await page.evaluate(() => !!document.fullscreenElement), false);
  const cdp = await page.context().newCDPSession(page);
  const frames = [];
  cdp.on('Page.screencastFrame', ({ sessionId, data, metadata }) => {
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    if (metadata.timestamp !== undefined) frames.push({ at: metadata.timestamp, data });
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 78, maxWidth: 960, maxHeight: 540 });
  assert.equal((await post({ command: 'get_state' })).element, 'fire');
  if (process.env.WAIT_FOR_TEK) {
    console.log('READY_FOR_TEK');
    let state;
    for (let i = 0; i < 90; i++) {
      await delay(750);
      state = await post({ command: 'get_state' });
      if (state.element === 'water') break;
    }
    assert.equal(state.element, 'water', 'Tek did not change the game');
    frames.splice(0, Math.max(0, frames.length - 15));
  } else {
    await post({ command: 'set_element', element: 'water' });
  }
  assert.equal((await post({ command: 'get_state' })).element, 'water');
  assert.equal((await post({ command: 'immersive', on: true }, 422)).error, 'user_activation_required');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.fullscreenElement === document.documentElement);
  await page.waitForFunction(() => app.audio.context?.state === 'running' && app.audio.buffers.size === 4);
  assert.ok(Math.abs(await page.evaluate(() => app.audio.master.gain.value) - 0.68) < 0.001);
  assert.equal(await page.locator('#hud').isVisible(), false);
  assert.equal(await page.locator('.lil-gui.root').isVisible(), false);
  assert.equal(await page.locator('#viewport').evaluate((canvas) => getComputedStyle(canvas).cursor), 'none');
  await page.locator('#immersive-hint').waitFor({ state: 'hidden' });
  const shot = await post({ command: 'screenshot' });
  assert.match(shot.image, /^data:image\/jpeg;base64,/);
  assert.ok(shot.width <= 960 && shot.height <= 540);
  writeFileSync(join(out, 'immersive.jpg'), Buffer.from(shot.image.split(',')[1], 'base64'));
  await post({ command: 'say', text: 'Water selected. Cast on my mark.' });
  assert.equal(await page.locator('#game-caption').textContent(), 'Water selected. Cast on my mark.');
  await post({ command: 'cast', move: 'water-push', aim: { x: 0.65, y: 0.15 } });
  assert.ok(await page.evaluate(() => app.audio.voices.size > 0));
  assert.ok((await post({ command: 'get_state' })).activeMoves.some((move) => move.element === 'water' && move.move === 'push'));
  await delay(1600);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.fullscreenElement);
  await page.locator('#hud').waitFor();
  await page.keyboard.press('i');
  await page.waitForFunction(() => document.fullscreenElement === document.documentElement);
  await post({ command: 'immersive', on: false });
  await page.locator('#viewport').dblclick({ position: { x: 460, y: 270 } });
  await page.waitForFunction(() => document.fullscreenElement === document.documentElement);
  await post({ command: 'immersive', on: false });
  await post({ command: 'set_mode', mode: 'force' });
  const hard = await post({ command: 'set_difficulty', level: 'hard' });
  const assist = await post({ command: 'training_wheels', on: true });
  assert.ok(assist.trial.band > hard.trial.band && assist.trial.hold < hard.trial.hold);
  await post({ command: 'camera', preset: 'wide' });
  await post({ command: 'spawn', target: 'center' });
  await delay(1050);
  assert.deepEqual((await post({ command: 'get_state' })).targets, ['center']);
  await post({ command: 'despawn', target: 'center' });
  const { scenes } = await post({ command: 'get_state' });
  assert.equal((await post({ command: 'load_scene', id: scenes[0] })).scene, scenes[0]);
  assert.equal((await post({ command: 'load_scene', id: 'not-a-scene' }, 422)).error, 'unknown_scene');
  await page.locator('#sound-toggle').click();
  await page.locator('#sound-volume').fill('0.37');
  const muted = { immersive: 'off', audio: { muted: true, volume: 0.37 } };
  assert.deepEqual(await preferences(), muted);
  await page.reload();
  await page.waitForFunction(() => !!window.app, null, { timeout: 60000, polling: 250 });
  assert.deepEqual(await preferences(), muted);
  assert.equal(await page.locator('#hud').isVisible(), true);
  await page.locator('#sound-toggle').click();
  await page.keyboard.press('i');
  await page.waitForFunction(() => !!document.fullscreenElement);
  await page.reload();
  await page.waitForFunction(() => !!window.app, null, { timeout: 60000, polling: 250 });
  const restored = await preferences();
  assert.deepEqual(restored, { immersive: 'on', audio: { muted: false, volume: 0.37 } });
  assert.equal(await page.locator('#hud').isVisible(), false);
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => !!document.fullscreenElement && app.audio.context?.state === 'running');
  await page.locator('#immersive-hint').waitFor({ state: 'hidden' });
  await page.screenshot({ path: join(out, 'restart-immersive.jpg'), type: 'jpeg' });
  await delay(350);
  await cdp.send('Page.stopScreencast');
  assert.ok(frames.length >= 12);
  assert.deepEqual(errors, []);
  const list = [];
  for (let i = 0; i < frames.length; i++) {
    const name = `frame-${i}.jpg`;
    writeFileSync(join(out, name), Buffer.from(frames[i].data, 'base64'));
    list.push(`file '${name}'`, `duration ${Math.max(0.033, (frames[i+1]?.at ?? frames[i].at + 0.1) - frames[i].at)}`);
  }
  writeFileSync(join(out, 'frames.txt'), list.join('\n'));
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '1', '-i', join(out, 'frames.txt'),
    '-vf', 'fps=24,pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p', '-c:v', 'libx264', '-movflags', '+faststart', join(out, 'game-control.mp4')]);
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  writeFileSync(join(out, 'browser-receipt.json'), JSON.stringify({ revision, url, chrome: browser.version(), frames: frames.length, preferences: { defaults, muted, restored }, receipts }, null, 2));
  console.log(`PASS ${revision} ${frames.length} frames`);
} finally { await browser.close(); }
