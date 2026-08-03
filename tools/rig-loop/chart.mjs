// Per-metric score curves from curve.csv: small multiples, accepted best-so-far as a step line,
// rejected candidates as faint dots, the pre-fix code as a dashed reference. Writes HTML + PNG.
//   node tools/rig-loop/chart.mjs OUT.png
import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
const RIG = `${process.env.HOME}/.local/state/dream-loop/rig`;
const out = process.argv[2] ?? `${RIG}/curve.png`;
const rows = (await readFile(`${RIG}/curve.csv`, 'utf8')).trim().split('\n');
const head = rows[0].split(',');
const data = rows.slice(1).map((l) => { const c = l.split(','); return Object.fromEntries(head.map((h, i) => [h, h === 'change' ? c.slice(i).join(',') : Number(c[i])])); });
// The loop restarts its iteration count; make x monotonic.
let off = 0, last = -1;
for (const d of data) { if (d.iter <= last && d.iter === 0) off += last + 1; last = d.iter; d.x = d.iter + off; }
const prefix = JSON.parse(await readFile(`${RIG}/prefix-baseline.json`, 'utf8'));
const METRICS = [['score', 'Composite (all)', ''], ['sink', 'Feet below floor', 'cm', '#4'], ['float', 'Feet above floor', 'cm', '#4'], ['slide', 'Planted-foot slide', 'cm/s', '#4'],
  ['pelvisYaw', 'Pelvis yaw error', '°', '#11'], ['chestYaw', 'Chest yaw error', '°', '#11'], ['knee', 'Knee angle error', '°', '#12'], ['footYaw', 'Toe direction error', '°', '#12'], ['jitter', 'Jitter', 'mm/frame²', '#5']];
const W = 300, H = 170, P = { l: 44, r: 10, t: 34, b: 24 };
const xMax = Math.max(...data.map((d) => d.x), 1);
const panel = ([k, title, unit, spec]) => {
  const acc = data.filter((d) => d.accepted);
  const vals = data.map((d) => d[k]);
  const lo = 0, hi = Math.max(...acc.map((d) => d[k])) * 1.25 || 1;
  const X = (x) => P.l + (x / xMax) * (W - P.l - P.r), Y = (v) => P.t + (1 - (Math.min(v, hi) - lo) / (hi - lo)) * (H - P.t - P.b);
  let path = '', prev = null;
  for (const d of acc) { path += prev === null ? `M${X(d.x)},${Y(d[k])}` : `H${X(d.x)}V${Y(d[k])}`; prev = d; }
  path += `H${X(xMax)}`;
  const first = acc[0][k], now = acc.at(-1)[k];
  const dots = data.filter((d) => !d.accepted).map((d) => `<circle cx="${X(d.x)}" cy="${Y(d[k])}" r="1.2" fill="var(--muted)"/>`).join('');
  const ticks = [0, hi / 2, hi].map((v) => `<text x="${P.l - 6}" y="${Y(v) + 3}" text-anchor="end" class="t2">${hi < 1 ? v.toFixed(2) : v < 10 ? v.toFixed(1) : v.toFixed(0)}</text><line x1="${P.l}" x2="${W - P.r}" y1="${Y(v)}" y2="${Y(v)}" class="grid"/>`).join('');
  const pre = prefix[k === 'score' ? 'score' : 'metrics'][k] ?? prefix.metrics[k];
  const preV = k === 'score' ? prefix.score : prefix.metrics[k];
  return `<svg width="${W}" height="${H}" role="img" aria-label="${title}">
    <text x="${P.l}" y="14" class="t1">${title}${spec ? ` <tspan class="t2">spec ${spec}</tspan>` : ''}</text>
    <text x="${P.l}" y="27" class="t2">pre-fix ${preV.toFixed(1)} → ${first.toFixed(2)} → now ${now.toFixed(2)} ${unit}</text>
    ${ticks}${dots}<path d="${path}" fill="none" stroke="var(--s1)" stroke-width="2"/>
    <circle cx="${X(acc.at(-1).x)}" cy="${Y(now)}" r="4" fill="var(--s1)" stroke="var(--surface)" stroke-width="2"/>
    <text x="${W - P.r}" y="${H - 6}" text-anchor="end" class="t2">iteration ${xMax}</text></svg>`;
};
const html = `<!doctype html><meta charset="utf-8"><style>
:root{--surface:#ffffff;--text:#191919;--text2:#666666;--s1:#257de0;--muted:#c9c9c9;--gridc:#ececec}
body{margin:0;padding:16px;background:var(--surface);color:var(--text);font:12px -apple-system,system-ui,sans-serif}
h1{font-size:16px;margin:0 0 4px}p{margin:0 0 10px;color:var(--text2)}.g{display:grid;grid-template-columns:repeat(3,${W}px);gap:8px}
.t1{font-size:12px;font-weight:600;fill:var(--text)}.t2{font-size:10px;fill:var(--text2)}.grid{stroke:var(--gridc);stroke-width:1}</style>
<h1>Rig critic per metric (lower is better)</h1><p>Blue: accepted best-so-far over the hill climb (36 clip × seed runs each). Grey dots: rejected candidates. Header: pre-fix code → first loop baseline (after the turn/floor/toes fix) → now.</p>
<div class="g">${METRICS.map(panel).join('')}</div>`;
const htmlPath = out.replace(/\.png$/, '.html');
await writeFile(htmlPath, html);
execFileSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--screenshot=${out}`, '--window-size=972,640', `file://${htmlPath}`], { stdio: 'ignore' });
console.log(out);
