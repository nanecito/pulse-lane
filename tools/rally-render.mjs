// rally-render.mjs - renders a rally*.html race at chosen scenes and times render() per frame.
//
//   node tools/rally-render.mjs rally10.html outdir            # screenshots + frame time
//   node tools/rally-render.mjs --throttle 4 rally11.html out   # CPU slowed 4x (phone-ish) for the timing
//
// Scenes: a straight on level 1, the start line, a bend's braking zone and its entry, a climb on level 3,
// a ford's stripes and the water on level 4. Each scene: the real startRace(), then position is set so the
// feature is a few segments ahead, the real update() is run for 1.5 s (so the bend sign fades in and the
// rivals spread), then the real render(). Drawing only: it proves nothing about the race (race-driver does that).
// Same temp-copy hook pattern as race-driver.mjs: the shipped file is never modified.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const args = process.argv.slice(2);
let throttle = 1, dpr = 2;
const pos = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--throttle') throttle = +args[++i];
  else if (args[i] === '--dpr') dpr = +args[++i];
  else pos.push(args[i]);
}
const [file, outDir] = pos;
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
fs.mkdirSync(outDir, { recursive: true });
let PW; try { PW = await import('playwright'); } catch (e) { PW = await import((await import('child_process')).execSync('npm root -g').toString().trim() + '/playwright/index.mjs'); }
const { chromium } = PW;

const IMPORT = 'import { PoseLandmarker, FilesetResolver } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.12/vision_bundle.mjs";';
const MARKERS = ['function startRace(', 'function update(', 'function render(', 'function roadFeel(', IMPORT];
const HOOK = `
window.__r = {
  scene: (L, kind, ahead, frac) => {
    if (!actx) initAudio(); LEVEL = L; builtLevel = -1; startRace(true);
    let s = null;
    const N = segments.length;
    const find = f => { for (let i = 40; i < N; i++) if (f(segments[i], segments[i-1])) return segments[i]; return null; };
    if (kind === 'start') s = segments[0];
    else if (kind === 'straight') s = find((a,b) => !a.corner && !a.climb && !a.fordZone && !a.ford && i0(a) );
    else if (kind === 'brake') s = find((a,b) => a.corner && a.cPhase === 'brake' && !(b.corner && b.cPhase === 'brake'));
    else if (kind === 'bend') s = find((a,b) => a.corner && a.cPhase === 'in' && !(b.corner && b.cPhase === 'in'));
    else if (kind === 'climb') s = find((a,b) => a.climb && !b.climb);
    else if (kind === 'fordzone') s = find((a,b) => a.fordZone && !b.fordZone);
    else if (kind === 'ford') s = find((a,b) => a.ford && !b.ford);
    function i0(a){ return a.index > 120; }
    if (!s) return { err: 'no ' + kind };
    const startZ = Math.max(0, (s.index - ahead) * segmentLength - playerZ);
    // run the real race up to that point quickly, then 1.5 s of real update at a set pace
    const dt = 1/30;
    position = startZ; distance = startZ / MPU;
    cars.forEach((c, i) => { c.dist = distance + 14 + i*11; });
    speed = maxSpeed * frac;
    for (let n = 0; n < 45; n++) { window.__adv(dt*1000); cadence = 60; steer = 0; legsSeen = true; legsGone = 0; srcLost = 0; driveSrc='legs';
      update(dt, { brakeAmt: 0 }, performance.now()/1000); speed = maxSpeed*frac; renderDt = dt; roadFeel(dt); shake = 0; hitTimer = 1; render(); }
    document.querySelectorAll('body > *').forEach(e => { if (e.id !== 'view' && e.id !== 'hud') e.style.visibility = 'hidden'; }); ui.hud.hidden = false;
    return { seg: s.index, pos: position, kind };
  },
  time: (n) => {
    const t0 = window.__realNow(); for (let i = 0; i < n; i++) { window.__adv(16.7); renderDt = 1/60; roadFeel(1/60); render(); }
    return (window.__realNow() - t0) / n;
  }
};
`;
const src = fs.readFileSync(path.join(dir, file), 'utf8');
for (const m of MARKERS) if (!src.includes(m)) throw new Error(file + ': marker not found: ' + m.slice(0, 50));
const open = src.indexOf('<script type="module">');
const close = src.indexOf('</script>', open);
const body = (src.slice(0, close) + HOOK + src.slice(close)).replace(IMPORT, 'const PoseLandmarker={}, FilesetResolver={};');
const tmp = path.join(os.tmpdir(), 'rally-render_' + file);
fs.writeFileSync(tmp, body);

const br = await chromium.launch();
const ctx = await br.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: dpr });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', e => errs.push(String(e)));
await page.route('**/*', r => r.request().url().startsWith('file:') ? r.continue() : r.abort());
await page.addInitScript(() => {
  const real = performance.now.bind(performance); window.__realNow = real;
  let s = 12345; Math.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  let T = 1000; performance.now = () => T; window.__adv = ms => { T += ms; };
  window.speechSynthesis && Object.defineProperty(window, 'speechSynthesis', { value: { speak(){}, cancel(){}, getVoices(){ return []; }, speaking:false } });
});
await page.goto('file://' + tmp);
await page.waitForTimeout(500);
const scenes = [
  ['L1_start', 1, 'start', -6, 0.0],
  ['L1_straight', 1, 'straight', 20, 0.75],
  ['L2_brake', 2, 'brake', 14, 0.75],
  ['L2_bend', 2, 'bend', 2, 0.6],
  ['L3_climb', 3, 'climb', 10, 0.6],
  ['L4_fordzone', 4, 'fordzone', 12, 0.6],
  ['L4_ford', 4, 'ford', 14, 0.35],
];
const res = {};
for (const [name, L, kind, ahead, frac] of scenes) {
  res[name] = await page.evaluate(([L, k, a, f]) => window.__r.scene(L, k, a, f), [L, kind, ahead, frac]);
  await page.screenshot({ path: path.join(outDir, name + '.png') });
}
// timing, on the level-2 straight-ish scene
await page.evaluate(() => window.__r.scene(2, 'brake', 30, 0.8));
const cdp = await ctx.newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
await page.evaluate(() => window.__r.time(30));
const ms = [];
for (let k = 0; k < 3; k++) ms.push(await page.evaluate(() => window.__r.time(120)));
console.log(JSON.stringify({ file, throttle, dpr, renderMs: ms.map(v => +v.toFixed(2)), scenes: res, errs }));
await br.close();
fs.unlinkSync(tmp);
