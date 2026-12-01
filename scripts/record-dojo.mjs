import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const [url, outArg, mode] = process.argv.slice(2);
const fps = mode === 'probe' ? 30 : 15;
const frameCount = Math.ceil(13.84 * fps);
if (!url || !outArg) throw new Error('Usage: node scripts/record-dojo.mjs <local app URL> <new output folder>');
const out = resolve(outArg);
mkdirSync(out, { recursive:true });
const chrome = spawn(process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new','--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-first-run',
  '--disable-background-networking','--disable-dev-shm-usage','--autoplay-policy=no-user-gesture-required',
  '--remote-debugging-port=0',`--user-data-dir=${join(out,'chrome')}`,'about:blank'
], { stdio:['ignore','ignore','pipe'] });
let stderr = '';
chrome.stderr.on('data',(v) => { stderr = (stderr+v).slice(-12000); });
const poll = async (fn, timeout = 30000) => {
  const end = Date.now()+timeout;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch {}
    if (chrome.exitCode != null) throw new Error(stderr);
    await wait(100);
  }
  throw new Error(`Timed out: ${fn}`);
};
let ws;
try {
  const port = await poll(() => readFileSync(join(out,'chrome','DevToolsActivePort'),'utf8').split('\n')[0]);
  const [tab] = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((res,rej) => { ws.onopen=res; ws.onerror=rej; });
  let seq=0;
  const pending=new Map(), errors=[];
  ws.onmessage = ({data}) => {
    const msg=JSON.parse(data);
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args.map((arg) => arg.description ?? arg.value));
    if (!pending.has(msg.id)) return;
    const {resolve,reject,timeout}=pending.get(msg.id); pending.delete(msg.id); clearTimeout(timeout);
    if(msg.error) reject(new Error(JSON.stringify(msg.error))); else resolve(msg.result);
  };
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++seq;
    const timeout=setTimeout(()=>{ pending.delete(id); reject(new Error(`CDP ${method} timeout`)); },12000);
    pending.set(id,{resolve,reject,timeout}); ws.send(JSON.stringify({id,method,params}));
  });
  const run=async (expression) => {
    const result=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  const shot=async (filename,format) => {
    const {data}=await cdp('Page.captureScreenshot',{format,quality:format==='jpeg'?85:undefined,fromSurface:true});
    writeFileSync(join(out,filename),Buffer.from(data,'base64'));
  };
  const press=async (selector) => {
    const {hit,...pt}=await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});const r=e.getBoundingClientRect();const x=r.x+r.width/2,y=r.y+r.height/2;return {x,y,hit:e.contains(document.elementFromPoint(x,y))}})()`);
    assert.ok(hit,`Control ${selector} is obscured at ${JSON.stringify(pt)}`);
    await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',...pt});
    await cdp('Input.dispatchMouseEvent',{type:'mousePressed',...pt,button:'left',clickCount:1});
    await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',...pt,button:'left',clickCount:1});
  };
  await cdp('Runtime.enable'); await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride',{ width:960,height:540,deviceScaleFactor:1,mobile:false });
  await cdp('Page.navigate',{url});
  await poll(() => run('Boolean(window.app)'),60000);
  await shot('entry.png','png');
  await press('.mode-card[data-mode="dojo"]');
  await poll(() => run('app.dojo.active'),4000);
  await run('document.querySelector(".dojo-hud summary").click()');
  await poll(() => run('document.querySelector(".dojo-hud details").open'),4000);
  await shot('dojo-controls.png','png');
  await run('document.querySelector("[data-action=replay]").click()');
  await poll(() => run('app.dojo.profile === "replay"'),4000);
  await run(`app.stop(); app.time.tick=()=>1/${fps}`);
  const log=[], marks={};
  let last='';
  const stateExpression = `(()=>{const d=app.dojo;return {time:d.time,message:d.message,success:[...d.success],cuts:d.hits,guards:d.guards,health:d.health,crate:d.crate.mesh.position.toArray(),end:d.source.ended}})()`;
  const replayFrame=async () => run(`${mode === 'probe' ? 'app.dojo.update(1/30)' : 'app.frame()'};${stateExpression}`);
  for (let i=0;i<frameCount;i++) {
    const state=await replayFrame();
    if (state.message !== last) { log.push(state); last=state.message; }
    if (/Force |Bolt returned|Parry|Blocked/.test(state.message)) marks[state.message] ??= i;
    if (mode !== 'probe') {
      await shot(`frame-${String(i).padStart(4,'0')}.jpg`,'jpeg');
      if ([19,91,135,186].includes(i)) await shot(`dojo-${i}.png`,'png');
    }
  }
  const results={ engine:await run('navigator.userAgent'), head:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(), log, marks, errors };
  writeFileSync(join(out,'result.json'),JSON.stringify(results,null,2));
  if (mode !== 'probe') execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-framerate',String(fps),'-i',join(out,'frame-%04d.jpg'),'-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',join(out,'dojo-replay.mp4')]);
  const lastFrame=log.at(-1);
  assert.ok(lastFrame.cuts > 0);
  for (const id of ['deflect','push','pull','throw']) assert.ok(lastFrame.success.includes(id),`missing ${id}: ${JSON.stringify(lastFrame)}`);
  await press('.mode-card[data-mode="force"]');
  await run('app.frame()');
  assert.equal(await run('app.force.active && !app.dojo.active'),true);
  await press('.mode-card[data-mode="casting"]');
  assert.equal(await run('!app.force.active && !app.dojo.active'),true);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({frames:frameCount,fps,lastFrame,marks,errors}));
} finally {
  if(ws) ws.close();
  if(chrome.exitCode == null) chrome.kill('SIGTERM');
}
