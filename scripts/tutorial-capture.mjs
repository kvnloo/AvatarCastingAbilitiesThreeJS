import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const executablePath = process.env.CHROME;
const playwright = process.env.PLAYWRIGHT_PATH;
if (!executablePath || !playwright) throw new Error('Set CHROME and PLAYWRIGHT_PATH to your Chrome binary and playwright-core entry file.');
const { chromium } = await import(pathToFileURL(playwright));
const dist = resolve('dist');
const out = resolve(process.argv[2] ?? 'tutorial-evidence');
await mkdir(out, { recursive:true });
const origin = 'http://127.0.0.1:5180';
const mime = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.json':'application/json', '.png':'image/png', '.wav':'audio/wav', '.hdr':'application/octet-stream', '.fbx':'application/octet-stream' };
const browser = await chromium.launch({ executablePath, headless:true, args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
async function context(options) {
  const ctx = await browser.newContext(options);
  await ctx.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/oura/readiness') return route.fulfill({ json:null });
    const path = resolve(dist, `.${decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)}`);
    if (!path.startsWith(dist + sep)) return route.abort();
    try {
      return await route.fulfill({ contentType:mime[extname(path)] ?? 'application/octet-stream', body:await readFile(path) });
    } catch { return route.fulfill({ status:404 }); }
  });
  return ctx;
}
async function boot(ctx) {
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(origin);
  await page.waitForFunction(() => !!window.app, null, { timeout:60000 });
  return { page, errors };
}
const get = (p, key) => p.locator(`[data-t="${key}"]`);
try {
  const desktop = await context({ viewport:{width:1280,height:800}, recordVideo:{dir:out,size:{width:1280,height:800}} });
  const { page, errors } = await boot(desktop);
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'Tutorial',exact:true}).click();
  await get(page,'codex-button').click();
  await page.getByText('Push and Pull ·', { exact:false }).click();
  assert.ok(await page.getByRole('link',{name:/The Waterbending Scroll/}).isVisible());
  assert.match(await get(page,'count').textContent(), /82 moves/);
  await page.screenshot({path:`${out}/tutorial-codex.png`});
  await page.waitForTimeout(1600);
  await get(page,'codex-button').click();
  await get(page,'assist').uncheck();
  await get(page,'precision').focus();
  await page.keyboard.press('End');
  assert.equal(await get(page,'precision-value').textContent(),'100 / 100');
  assert.match(await get(page,'thresholds').textContent(), /±9\.0°/);
  await get(page,'assist').check();
  await get(page,'focus').check();
  await get(page,'focus-level').focus();
  await page.keyboard.press('End');
  await get(page,'sim').click();
  await page.getByText('Bank the required focus before starting the form.').waitFor();
  await get(page,'boost').click();
  await page.getByText('Banked focus 100 / 100 for this rep').waitFor();
  await get(page,'focus-level').focus();
  await page.keyboard.press('Home');
  for (let i = 0; i < 11; i++) await page.keyboard.press('ArrowRight');
  await get(page,'sim').focus();
  await page.evaluate(() => document.activeElement.blur());
  await page.getByText(/Snap hint:/).waitFor();
  await page.screenshot({path:`${out}/tutorial-feedback.png`});
  await page.getByText(/Simulated mastered/).waitFor({timeout:45000});
  await page.screenshot({path:`${out}/tutorial-mastered.png`});
  await page.waitForTimeout(1900);
  const state = await page.evaluate(() => ({ mode:app._mode, mentorBones:app.tutorial.mentor.bones?.length, progress: JSON.parse(localStorage.getItem('bending.tutorial.progress.v1')) }));
  assert.equal(state.mode,'tutorial');
  assert.equal(state.mentorBones,8);
  assert.deepEqual(state.progress, {'sim:water-push-pull':3});
  await get(page,'exit').click();
  await page.getByRole('button',{name:'Tutorial',exact:true}).click();
  assert.match(await get(page,'reps').textContent(), /Assisted 0/);
  await get(page,'sim').click();
  assert.match(await get(page,'reps').textContent(), /Simulated mastered/);
  await page.reload();
  await page.waitForFunction(() => !!window.app);
  await page.getByRole('button',{name:'Tutorial',exact:true}).click();
  await get(page,'sim').click();
  assert.match(await get(page,'reps').textContent(), /Simulated mastered/);
  assert.deepEqual(errors, []);
  const clip = page.video();
  await desktop.close();
  await clip.saveAs(`${out}/tutorial-walkthrough.webm`);

  const phone = await context({viewport:{width:390,height:844}, isMobile:true, hasTouch:true, deviceScaleFactor:2});
  const mobile = await boot(phone);
  await mobile.page.locator('#touch-tutorial').tap();
  await get(mobile.page,'element').selectOption('earth');
  assert.equal(await get(mobile.page,'name').textContent(),'Horse Stance');
  assert.equal(await mobile.page.evaluate(() => document.querySelector('.bending-tutorial').scrollWidth),390);
  await mobile.page.screenshot({path:`${out}/tutorial-phone.png`});
  assert.deepEqual(mobile.errors,[]);
  await phone.close();
  console.log(JSON.stringify({ desktop:state, phone:'390px touch entry, Earth lesson, no horizontal overflow', assets:'local dist routed in browser; no second listener' }));
} finally { await browser.close(); }
