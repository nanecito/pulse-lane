// starry-render.mjs - renders the REAL race of a starry*.html at fixed points and times render().
//   node tools/starry-render.mjs OUTDIR file.html [--throttle 4] [--dpr 2]
// Drives update() with a simulated clock (steer 0, cadence 55) until each shot's condition, then runs
// render() 60 times (so fades settle) and screenshots. Timing: render() x150 at the same point, CPU throttled.
import fs from 'fs'; import os from 'os'; import path from 'path';
const { chromium } = await import('/home/claude/.npm-global/lib/node_modules/playwright/index.mjs');
const [outDir, file, ...rest] = process.argv.slice(2);
let throttle = 4, dpr = 2;
for (let i = 0; i < rest.length; i++) { if (rest[i] === '--throttle') throttle = +rest[++i]; if (rest[i] === '--dpr') dpr = +rest[++i]; }
const IMPORT = 'import { PoseLandmarker, FilesetResolver } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.12/vision_bundle.mjs";';
const HOOK = `
window.__r = {
  go: (L, kind, extra) => {
    if (!actx) initAudio(); LEVEL = L; builtLevel = -1; startRace(true);
    document.querySelectorAll('.overlay,.ov,[id^=o]').forEach(e=>{ if(e.id!=='view') e.hidden=true; });
    const dt = 1/60; let n = 0, hit = -1;
    const cond = () => { const s = findSeg(position+playerZ);
      const ahead = k => findSeg(position+playerZ+k*segmentLength);
      if (kind==='straight') return n > 60*8;
      if (kind==='brake') return n > 60*3 && s.corner && s.cPhase==='brake';
      if (kind==='bend') return n > 60*3 && s.corner && s.cPhase==='in';
      if (kind==='climb') return ahead(10).climb;
      if (kind==='ford') return ahead(25).ford;
      return false; };
    while (state === 'race' && n < 60*600) {
      window.__adv(dt*1000); cadence = 55; steer = 0; playerX = 0;
      legsSeen = true; legsGone = 0; legsWarned = false; srcLost = 0; driveSrc = 'legs';
      update(dt, { brakeAmt: 0 }, performance.now()/1000); n++;
      if (hit < 0 && cond()) hit = n;
      if (hit >= 0 && n - hit >= extra*60) break;
    }
    renderDt = 1/60;
    for (let i = 0; i < 60; i++) { window.__adv(16.7); render(); }
    return { n, hit, pos: Math.round(position), seg: findSeg(position+playerZ).index };
  },
  time: (N) => { const ts=[]; for (let i=0;i<N;i++){ window.__adv(16.7); const a=performance.__real(); render(); ctx.getImageData(W>>1,H>>1,1,1); ts.push(performance.__real()-a); }
    ts.sort((a,b)=>a-b); const avg = ts.reduce((a,b)=>a+b,0)/N; return { avg:+avg.toFixed(2), p50: ts[N>>1], p90: ts[Math.floor(N*0.9)], max: ts[N-1] }; }
};
`;
const src = fs.readFileSync(file, 'utf8');
for (const m of ['function render(', 'function update(', 'function startRace(', IMPORT]) if (!src.includes(m)) throw new Error('marker missing ' + m.slice(0,40));
const open = src.indexOf('<script type="module">'), close = src.indexOf('</script>', open);
const tmp = path.join(os.tmpdir(), 'sr_' + path.basename(file));
fs.writeFileSync(tmp, (src.slice(0, close) + HOOK + src.slice(close)).replace(IMPORT, 'const PoseLandmarker={}, FilesetResolver={};'));
const br = await chromium.launch();
const ctx = await br.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: dpr });
const page = await ctx.newPage();
const errs = []; page.on('pageerror', e => errs.push(String(e)));
await page.route('**/*', r => r.request().url().startsWith('file:') ? r.continue() : r.abort());
await page.addInitScript(() => { let s = 12345; Math.random = () => { s = (s*1664525+1013904223)>>>0; return s/4294967296; };
  const rn = performance.now.bind(performance); performance.__real = rn; let T = 1000; performance.now = () => T; window.__adv = ms => { T += ms; }; });
await page.goto('file://' + tmp); await page.waitForTimeout(800);
const shots = process.env.QUICK ? [[1,'brake',0.6]] : [[1,'straight',0],[1,'brake',0.6],[1,'bend',1.0],[3,'climb',0],[4,'ford',0],[5,'bend',0.5]];
fs.mkdirSync(outDir, { recursive: true });
const cdp = await ctx.newCDPSession(page);
const timing = {};
for (const [L, k, e] of shots) {
  const r = await page.evaluate(([L,k,e]) => window.__r.go(L,k,e), [L,k,e]);
  await page.screenshot({ path: path.join(outDir, `L${L}-${k}.png`) });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
  timing[`L${L}-${k}`] = await page.evaluate(() => window.__r.time(150));
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  console.log(`L${L}-${k}`, JSON.stringify(r), JSON.stringify(timing[`L${L}-${k}`]));
}
const avg = Object.values(timing).reduce((a,t)=>a+t.avg,0)/shots.length;
console.log('mean render ms @' + throttle + 'x:', avg.toFixed(2), 'pageerrors:', errs.length ? errs : 'none');
await br.close(); fs.unlinkSync(tmp);
