import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const [url, outArg, mode] = process.argv.slice(2);
const fps = 20;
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
  assert.ok(await run(`(()=>{
    const a=app.dojo.avatar?.model;
    if (!a?.parent?.visible || a===app.character.model) return false;
    let sharesSkin=false;
    a.traverse(m=>{ if(m.isSkinnedMesh && m.geometry===app.character.model.getObjectByName(m.name)?.geometry) sharesSkin=true; });
    return sharesSkin;
  })()`), 'The Dojo must render an independent skeleton with the shipped character skin');
  await run('document.querySelector(".dojo-hud summary").click()');
  await poll(() => run('document.querySelector(".dojo-hud details").open'),4000);
  await shot('dojo-controls.png','png');
  await run(`app.stop(); app.time.tick=()=>1/${fps}`);
  assert.match(await run('document.querySelector("[data-lesson]").value'),/Blade cuts.*0\/3/);
  assert.equal(await run('document.querySelector("[data-action=next]").hidden'),true);
  const chapters={}, marks={};
  const bodyStart = {}, bodyExcursion = {}, bodyTracks = {};
  let maxGripError = 0;
  let frame=0;
  const stateExpression = `(()=>{const d=app.dojo,a=d.avatar;
    const joints=['Head','LeftHand','LeftLeg','RightLeg'].map(name=>a.bones.get(name).getWorldPosition(a.model.position.clone()).toArray()).flat();
    return {time:d.time,message:d.message,success:[...d.success],cuts:d.hits,guards:d.guards,health:d.health,crate:d.crate.mesh.position.toArray(),velocity:d.crate.velocity.toArray(),clip:d.clip?.id,held:d.cast.state?.source,type:d.cast.state?.type,verb:d.cargoEffect?.verb,tracked:!!d.motion,rotation:d.rotation.toArray(),end:d.source.ended,bodyClip:a.clip?.id,gripError:a.gripError,joints};
  })()`;
  for (const [action, limit] of [['replay',17],['tracked',4]]) {
    await run('document.querySelector(".dojo-hud details").open=true');
    await press(`[data-action=${action}]`);
    const rows=[]; chapters[action]=rows;
    for (let i=0;i<limit*fps;i++,frame++) {
      const state=await run(`${mode === 'probe' ? `app.dojo.update(1/${fps})` : 'app.frame()'};${stateExpression}`);
      const {message,clip,held,type,verb}=state;
      const previous=rows.at(-1);
      if (!previous || message!==previous.message || clip!==previous.clip || held!==previous.held || verb!==previous.verb) rows.push({...state,frame});
      const mark=(id) => { marks[id] ??= {frame,seconds:frame/fps}; };
      maxGripError = Math.max(maxGripError,state.gripError);
      if (action==='replay' && state.bodyClip) {
        const id=state.bodyClip;
        bodyStart[id] ??= frame;
        const track = bodyTracks[id] ??= [];
        if (frame === bodyStart[id] + track.length && track.length < 10) {
          track.push(state.joints);
          const delta=Math.hypot(...state.joints.map((v,j)=>v-track[0][j]));
          if (delta>(bodyExcursion[id]?.delta ?? 0)) bodyExcursion[id]={delta,frame};
        }
      }
      if (action==='replay') {
        if (clip) mark(clip);
        if (message==='Blocked') mark('block');
        if (type==='grab') mark(held==='nunchuk' ? 'extension-grab' : 'grab');
        if (verb && ({push:'Force push',pull:'Force pull',throw:'Force throw',drop:'Cargo dropped'})[verb]===message) mark(verb);
        if (message.includes('Nunchuk input lost')) mark('extension-cancel');
      } else if (state.tracked && Math.abs(state.rotation[1])>.2 && !clip) mark('tracked-turn');
      if (mode !== 'probe') {
        await shot(`frame-${String(frame).padStart(4,'0')}.jpg`,'jpeg');
      }
    }
  }
  const results={ engine:await run('navigator.userAgent'), head:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(), fps, frames:frame, chapters, marks, bodyExcursion, maxGripError, errors };
  writeFileSync(join(out,'result.json'),JSON.stringify(results,null,2));
  const lastFrame=chapters.replay.at(-1);
  const bodyMoves=['right','left','overhead','guard','parry','deflect','push','pull','grab','throw','drop'];
  for (const id of bodyMoves) assert.ok(bodyExcursion[id]?.delta>.12,`Missing full-body movement for ${id}`);
  for (const [i,id] of bodyMoves.entries()) for (const other of bodyMoves.slice(i+1)) {
    const a=bodyTracks[id], b=bodyTracks[other];
    const change=(track,k,j)=>track[Math.min(k,track.length-1)][j]-track[0][j];
    const separation=Math.max(...a.map((pose,k)=>Math.hypot(...pose.map((_,j)=>change(a,k,j)-change(b,k,j)))));
    assert.ok(separation>.12,`${id} and ${other} repeat the same body movement`);
  }
  assert.ok(maxGripError<.07,`Saber grip separated by ${maxGripError} world units`);
  for (const id of ['right','left','overhead','guard','parry','deflect','block','push','pull','grab','drop','throw','extension-grab','extension-cancel','tracked-turn']) assert.ok(marks[id],`Missing rendered beat ${id}`);
  for (const id of ['right','left','overhead','guard','parry','deflect','push','pull','drop','throw']) assert.ok(lastFrame.success.includes(id),`Missing outcome ${id}`);
  assert.ok(chapters.replay.find((row) => row.message==='Force push').velocity[2]<0);
  assert.ok(chapters.replay.find((row) => row.message==='Force pull').velocity[2]>0);
  const canceled=chapters.replay.find((row) => row.message.includes('Nunchuk input lost'));
  assert.equal(canceled.held,undefined);
  assert.ok(canceled.velocity[2]===0);
  assert.ok(chapters.replay.filter((row) => row.frame>canceled.frame).every((row) => row.velocity[2]===0 && row.message!=='Force throw'));
  assert.ok(chapters.tracked.some((row) => row.success.includes('tracked-cut')));
  assert.deepEqual(await run('app.dojo.progress'),{});
  await run('document.querySelector(".dojo-hud details").open=true');
  await press('[data-action=mouse]');
  await run('document.querySelector(".dojo-hud details").open=false');
  const step = (n) => run(`for(let i=0;i<${n};i++) app.dojo.update(1/${fps})`);
  for (const letter of ['J','K','L']) {
    const key={code:`Key${letter}`,key:letter.toLowerCase()};
    await cdp('Input.dispatchKeyEvent',{type:'keyDown',...key});
    await step(1);
    await cdp('Input.dispatchKeyEvent',{type:'keyUp',...key});
    await step(13);
  }
  assert.match(await run('document.querySelector("[data-lesson]").value'),/Blade cuts.*3\/3/);
  await press('[data-action=next]');
  await step(1);
  results.nextLesson = await run('document.querySelector("[data-lesson]").value');
  assert.match(results.nextLesson,/Droid defense.*0\/3/);
  assert.equal(await run('JSON.parse(localStorage.getItem("starwars-dojo-v1"))["lesson:cuts:assisted"]'),1);
  await run('document.querySelector(".dojo-hud details").open=true');
  await press('[data-left]');
  await step(1);
  results.leftGrip = await run('({selected:app.dojo.left, bladeX:app.dojo.pose.base.x, error:app.dojo.avatar.gripError})');
  assert.ok(results.leftGrip.selected && results.leftGrip.bladeX < 0 && results.leftGrip.error < .07);
  await run('document.querySelector(".dojo-hud details").open=false');
  await press('.mode-card[data-mode="force"]');
  await run('app.frame()');
  assert.equal(await run('app.force.active && !app.dojo.active'),true);
  await press('.mode-card[data-mode="casting"]');
  assert.equal(await run('!app.force.active && !app.dojo.active'),true);
  assert.deepEqual(errors,[]);
  writeFileSync(join(out,'result.json'),JSON.stringify(results,null,2));
  if (mode !== 'probe') execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-framerate',String(fps),'-i',join(out,'frame-%04d.jpg'),'-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',join(out,'dojo-replay.mp4')]);
  console.log(JSON.stringify({frames:frame,fps,lastFrame,marks,errors}));
} finally {
  if(ws) ws.close();
  if(chrome.exitCode == null) chrome.kill('SIGTERM');
}
