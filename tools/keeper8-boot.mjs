// Boot + render keeper8 (copy of keeper7-boot.mjs; FILE= and MARK= to run it on keeper7) from the tap: fake camera, stub pose tracker driven by a
// scripted body that plays the balls the real page throws. Built from the live file.
// usage: node boot.mjs <scenario> [outdir]   scenarios: fresh | returning | l5 | tap
let PW; try { PW = await import('playwright'); } catch (e) { PW = await import((await import('child_process')).execSync('npm root -g').toString().trim() + '/playwright/index.mjs'); }
const { chromium } = PW;
import fs from 'fs';
const SC = process.argv[2] || 'returning', OUT = process.argv[3] || 'shots';
const FILE = process.env.FILE || 'keeper8.html';
let html = fs.readFileSync(FILE, 'utf8');
/* BENCH=1: a hook inside the module that runs the play frame's exact draw calls n times and forces the
   raster with getImageData, so the cost is measured in one go rather than by real-time frame counting.
   (Harness copy only; the shipped file is not modified.) */
if (process.env.BENCH) {
  const grade = html.includes('function drawGrade(') ? 'drawGrade(f);' : "ctx.fillStyle = 'rgba(8,19,15,.30)'; ctx.fillRect(f.dx, f.dy, f.dw, f.dh);";
  const hook = `\nwindow.__bench = (n) => { const f = videoFit(); const gt = gtNow(performance.now()); const t0 = performance.now();
    for (let i = 0; i < n; i++) { drawPitch(f); drawMirror(0.8); ${grade} duckOn = false; drawGoal(f, obs); drawBalls(f, gt); drawBody(f, obs, 0.95); drawHud(f, gt); drawFlash(); ctx.getImageData(0, 0, 1, 1); }
    return (performance.now() - t0) / n; };
  window.__parts = (n) => { const f = videoFit(); const gt = gtNow(performance.now()); const out = {};
    const P = { pitch: () => drawPitch(f), mirror: () => drawMirror(0.8), grade: () => { ${grade} }, goal: () => drawGoal(f, obs),
      balls: () => drawBalls(f, gt), body: () => drawBody(f, obs, 0.95), hud: () => drawHud(f, gt) };
    for (const k in P) { ctx.getImageData(0, 0, 1, 1); const t0 = performance.now(); for (let i = 0; i < n; i++) { P[k](); ctx.getImageData(0, 0, 1, 1); } out[k] = +((performance.now() - t0) / n).toFixed(2); }
    return out; };\n`;
  const end = html.indexOf('</script>', html.indexOf('<script type="module">'));
  html = html.slice(0, end) + hook + html.slice(end);
}
for (const m of ['RING_HOLD_S', 'TEACH_HOLD', process.env.MARK || "BUILD = 'keeper-8'", 'whistle(blasts)']) if (!html.includes(m)) throw new Error('marker missing: ' + m);
fs.mkdirSync(OUT, { recursive: true });
const VW = +(process.env.VW || 904), VH = +(process.env.VH || 406), ROUND = +(process.env.ROUND || 30);

const STUB = `export const FilesetResolver = { forVisionTasks: async () => ({}) };
export const PoseLandmarker = { createFromOptions: async () => ({ detectForVideo: (v, now) => ({ landmarks: window.__stubPose && !window.__hide ? [window.__stubPose(now)] : [] }) }) };`;

const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome',
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required']
    .concat(process.env.FAKEVID ? ['--use-file-for-fake-video-capture=' + process.env.FAKEVID] : []) });   // FAKEVID=room.y4m: a room instead of the test pattern
const ctx = await browser.newContext({ viewport: { width: VW, height: VH }, permissions: ['camera'] });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
await page.route('**/*', r => {
  const u = r.request().url();
  if (u.startsWith('http://localhost:8123/keeper7.html')) return r.fulfill({ body: html, contentType: 'text/html' });
  if (u.includes('recorder.json')) return r.fulfill({ body: '{}', contentType: 'application/json' });
  if (u.includes('@mediapipe/tasks-vision')) return r.fulfill({ body: STUB, contentType: 'application/javascript' });
  return r.abort();
});
await page.addInitScript(({ SC }) => {
  window.__rafN = 0; const _raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = cb => _raf(ts => { window.__rafN++; cb(ts); });
  window.__said = [];
  Object.defineProperty(window, 'speechSynthesis', { value: { speak(u) { window.__said.push(u.text); }, cancel() {}, speaking: false }, configurable: true });
  try { localStorage.clear(); } catch (e) {}
  if (SC === 'returning') { localStorage.setItem('kpOpen', '2'); localStorage.setItem('kpTaught', '1'); localStorage.setItem('kpLevel', '2'); }
  if (SC === 'l5') { localStorage.setItem('kpOpen', '5'); localStorage.setItem('kpTaught', '1'); localStorage.setItem('kpLevel', '5'); }
  if (SC === 'tap') { localStorage.setItem('kpOpen', '2'); localStorage.setItem('kpTaught', '1'); localStorage.setItem('kp7Hold', '1'); localStorage.setItem('kpLevel', '2'); }
  // the scripted body, in the game's mirrored frame (x right, y down); raw x = 1 - x
  const AR = 640 / 480, SCL = 0.17, HX = 0.5, HY0 = 0.56;
  const mode = (SC === 'tap' || SC === 'freshtap') ? 'tap' : 'honest';
  let n = 0;
  window.__stubPose = function (now) {
    const kp = window.__kp, pk = kp && kp.peek ? kp.peek() : null;
    const gt = pk ? pk.gt : 0;
    let drop = 0; const limbs = { wr: [null, null], an: [null, null] };
    if (pk && (pk.state === 'teach' || pk.state === 'play' || pk.state === 'count')) {
      for (const b of pk.balls) {
        if (!b.at) continue;
        if (b.kind === 'duck' || b.kind === 'hold') {
          if (gt > b.arrT - 0.45 && gt < b.arrT + (b.kind === 'hold' ? 1.8 : 0.4)) drop = 1; continue; }
        if (b.id % 4 === 3 && !b.id.toString().startsWith('10')) continue;          // misses every 4th ball in play
        const leave = mode === 'tap' ? b.arrT + 0.05 : b.arrT + 0.95;
        if (gt > b.launchT + 0.5 && gt < leave) {
          const k = b.kind === 'foot' ? 'an' : 'wr', i = b.at.x < HX ? 0 : 1;
          const u = Math.min(1, (gt - b.launchT - 0.5) / 0.5);
          const rest = bodyPt(i ? 0.40 : -0.40, k === 'wr' ? -0.10 : -1.65, 0);
          limbs[k][i] = { x: rest.x + (b.at.x - rest.x) * u, y: rest.y + (b.at.y - rest.y) * u };
        }
      }
    }
    const sq = drop ? 0.26 * 0.95 : 0;
    function bodyPt(bx, by, d) { return { x: HX + bx * SCL / AR, y: HY0 - by * SCL + d * SCL }; }
    const P = (bx, by, moves) => bodyPt(bx, by, moves ? sq : 0);
    const pts = {
      0: P(0, 1.45, 1), 7: P(-0.12, 1.42, 1), 8: P(0.12, 1.42, 1),
      11: P(-0.32, 1.0, 1), 12: P(0.32, 1.0, 1), 13: P(-0.42, 0.45, 1), 14: P(0.42, 0.45, 1),
      15: limbs.wr[0] || P(-0.40, -0.10, 1), 16: limbs.wr[1] || P(0.40, -0.10, 1),
      23: P(-0.18, 0, 1), 24: P(0.18, 0, 1), 25: P(-0.22, -0.82, 0), 26: P(0.22, -0.82, 0),
      27: limbs.an[0] || P(-0.30, -1.65, 0), 28: limbs.an[1] || P(0.30, -1.65, 0),
    };
    // a little tracker jitter
    n++;
    const out = [];
    for (let j = 0; j < 33; j++) { const p = pts[j];
      if (!p) { out.push({ x: 0.5, y: 0.5, z: 0, visibility: 0 }); continue; }
      const jx = Math.sin(n * 1.7 + j) * 0.0004, jy = Math.cos(n * 1.3 + j) * 0.0004;
      // mirrored: game x = 1 - raw x; A (left of screen) is landmark 11/15/23/27
      out.push({ x: 1 - (p.x + jx), y: p.y + jy, z: 0, visibility: 0.95 }); }
    return out;
  };
}, { SC });

await page.goto('http://localhost:8123/keeper7.html');
await page.waitForTimeout(500);
await page.screenshot({ path: `${OUT}/${SC}-00-title.png` });
await page.evaluate((R) => { for (const L of window.__kp.SIM.LEVELS) L.S = R; }, ROUND);
await page.click('#bStart');
if (process.env.FITSHOT) { await page.evaluate(() => { window.__hide = true; }); await page.waitForTimeout(4000); await page.screenshot({ path: `${OUT}/${SC}-01-fit-nobody.png` }); await page.evaluate(() => { window.__hide = false; }); }
await page.waitForTimeout(3000); console.log('err:', await page.textContent('#errMsg'), 'load:', await page.textContent('#loadMsg'), await page.evaluate(()=>document.getElementById('oStart').hidden));
const t0 = Date.now(); const seen = new Set(); let lastState = '';
const shots = [];
const want = { fit: 0, teach: 0, hold: 0, save: 0, hit: 0, play: 0 };
// TIMING=1: main-thread task time per frame over 6 s of play, CPU slowed by THROTTLE (default 1)
let timed = !process.env.TIMING; const cdp = await ctx.newCDPSession(page); await cdp.send('Performance.enable');
if (process.env.THROTTLE) await cdp.send('Emulation.setCPUThrottlingRate', { rate: +process.env.THROTTLE });
const met = async () => { const m = (await cdp.send('Performance.getMetrics')).metrics; return { task: m.find(x => x.name === 'TaskDuration').value, n: await page.evaluate(() => window.__rafN) }; };
while (Date.now() - t0 < +(process.env.MAXMS||240000)) {
  await page.waitForTimeout(100);
  const pk = await page.evaluate(() => window.__kp.peek());
  if (pk.state !== lastState) { seen.add(pk.state); lastState = pk.state; console.log(((Date.now() - t0) / 1000).toFixed(1) + 's state', pk.state, 'teachI', pk.teachI); }
  if (pk.state === 'fit' && !want.fit && Date.now() - t0 > 1500) { want.fit = 1; await page.screenshot({ path: `${OUT}/${SC}-01-fit.png` }); }
  const holding = pk.balls.find(b => (b.kind === 'hand' || b.kind === 'foot') && b.state === 'air' && pk.gt > b.arrT + 0.25 && pk.gt < b.arrT + 0.5);
  if (holding && pk.state === 'teach' && !want.teach) { want.teach = 1; await page.screenshot({ path: `${OUT}/${SC}-02-teach-hold.png` }); }
  if (holding && pk.state === 'play' && want.hold < 2) { want.hold++; await page.screenshot({ path: `${OUT}/${SC}-03-play-hold${want.hold}.png` }); }
  const before = pk.balls.find(b => (b.kind === 'hand' || b.kind === 'foot') && b.state === 'air' && pk.gt > b.arrT - 0.6 && pk.gt < b.arrT - 0.3);
  if (before && pk.state === 'play' && !want.play) { want.play = 1; await page.screenshot({ path: `${OUT}/${SC}-04-play-incoming.png` }); }
  if (pk.state === 'play' && pk.balls.some(b => b.v === 'block' && b.kind !== 'duck') && !want.save) { want.save = 1; await page.waitForTimeout(250); await page.screenshot({ path: `${OUT}/${SC}-05-save.png` }); }
  if (pk.state === 'play' && pk.balls.some(b => b.v === 'hit') && !want.hit) { want.hit = 1; await page.waitForTimeout(150); await page.screenshot({ path: `${OUT}/${SC}-06-hit.png` }); }
  const ch = pk.balls.find(b => b.chainTo !== undefined && b.state === 'air' && pk.gt > b.arrT + 0.2 && pk.gt < b.arrT + 0.5);
  if (ch && !want.chain) { want.chain = 1; await page.screenshot({ path: `${OUT}/${SC}-08-onetwo.png` }); }
  if (process.env.BENCH && !want.bench && pk.state === 'play' && pk.gt > 4) { want.bench = 1; const r = [];
    for (let k = 0; k < 7; k++) r.push(await page.evaluate(() => window.__bench(40)));
    for (let k = 0; k < 3; k++) console.log('PARTS', JSON.stringify(await page.evaluate(() => window.__parts(30))));
    r.sort((x, y) => x - y); console.log('BENCH ms per drawn frame (median of 7x40):', r[3].toFixed(2), 'all', r.map(v => v.toFixed(1)).join(' ')); }
  if (!timed && pk.state === 'play' && pk.gt > 2) { timed = true; if (process.env.PROFILE) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.start'); }
    const a = await met(); await page.waitForTimeout(6000); const b = await met();
    if (process.env.PROFILE) { const { profile } = await cdp.send('Profiler.stop'); const self = {}; const dt = profile.timeDeltas; const byId = {};
      profile.nodes.forEach(n => byId[n.id] = n); profile.samples.forEach((id, i) => { const n = byId[id]; const k = n.callFrame.functionName || '(' + n.callFrame.url.slice(-20) + ')'; self[k] = (self[k] || 0) + (dt[i] || 0); });
      console.log('PROFILE self ms:', Object.entries(self).sort((x, y) => y[1] - x[1]).slice(0, 14).map(([k, v]) => k + ' ' + (v / 1000).toFixed(0)).join(' | ')); }
    console.log('TIMING ms of main-thread work per frame:', ((b.task - a.task) * 1000 / (b.n - a.n)).toFixed(2), 'frames', b.n - a.n); }
  if (pk.state === 'end') { await page.waitForTimeout(1200); await page.screenshot({ path: `${OUT}/${SC}-07-end.png` }); break; }
}
const res = await page.evaluate(() => ({ pk: window.__kp.peek(), said: window.__said, ls: { ...localStorage },
  verdicts: window.__kp.rec().filter(r => r.k === 'verdict'), audio: window.__kp.audio(),
  hdr: window.__kp.rec().find(r => r.k === 'header'), end: window.__kp.rec().find(r => r.k === 'end') }));
console.log('states', [...seen].join(' > '));
console.log('said:', res.said.join(' | '));
console.log('verdicts:', res.verdicts.map(v => `${v.tid}:${v.v}${v.d != null ? '(' + v.d + ')' : ''}`).join(' '));
console.log('end:', JSON.stringify(res.end && { score: res.end.score, best: res.end.best, tally: res.end.tally, passed: res.end.passed }));
console.log('build', res.hdr && res.hdr.build, 'localStorage', JSON.stringify(res.ls), 'audio', JSON.stringify(res.audio));
console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();
