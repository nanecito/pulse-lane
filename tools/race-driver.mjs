// race-driver.mjs - drives the REAL race code of a racing-family game (rally*.html, starry*.html)
// through one lap on every level, headless, with a simulated clock and seeded RNG.
//
//   node tools/race-driver.mjs rally5.html rally6.html          # A/B: prints per-level results and "identical: true/false"
//   node tools/race-driver.mjs --cadence 55 --levels 1,2 rally6.html
//
// Options: --cadence N (steps/min, default 48)  --levels 1,2,3,4,5 (default all)  --dir PATH (where the html files are, default repo root)
// Env: CHROME=/path/to/chrome (default /opt/pw-browsers/chromium-1243/chrome-linux64/chrome), PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs
//
// WHAT IT PROVES: two builds agree on finish time, rank and distance, and every level ends after exactly one lap
//   (dist ~ lapM). Use it after any edit that is meant NOT to change the race.
// WHAT IT DOES NOT PROVE: real lap times. The driver holds the truck on the road (playerX = 0), never brakes and
//   never leaves the lane, so it skips mud, fords' squat rule and steering. Not a balance tool (see doc 21 / doc 35).
// HOW IT WORKS: the game lives in a <script type="module">, so nothing is global. For each file it writes a TEMP copy
//   (next to this script's os.tmpdir, never in the repo) with a test hook appended inside the module and the MediaPipe
//   CDN import stubbed. The shipped file is never modified. It asserts the marker strings are present first
//   (build rule: a harness that builds its own object measures a game that does not exist).
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const args = process.argv.slice(2);
const opt = { cadence: 48, levels: [1, 2, 3, 4, 5], dir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..') };
const files = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--cadence') opt.cadence = +args[++i];
  else if (args[i] === '--levels') opt.levels = args[++i].split(',').map(Number);
  else if (args[i] === '--dir') opt.dir = path.resolve(args[++i]);
  else files.push(args[i]);
}
if (!files.length) { console.error('usage: node tools/race-driver.mjs [--cadence N] [--levels 1,2] file.html [file2.html]'); process.exit(2); }

async function loadPlaywright() {
  const tries = [process.env.PLAYWRIGHT_MODULE, 'playwright'].filter(Boolean);
  for (const t of tries) { try { return await import(t); } catch (e) {} }
  const g = execSync('npm root -g').toString().trim() + '/playwright/index.mjs';
  return await import(g);
}
const { chromium } = await loadPlaywright();
const CHROME = process.env.CHROME || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';

const IMPORT = 'import { PoseLandmarker, FilesetResolver } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.12/vision_bundle.mjs";';
const MARKERS = ['function startRace(', 'function update(', 'let LAPS', 'function rankNow', 'LAP_METRES', 'function initAudio', 'builtLevel', IMPORT];
const HOOK = `
window.__t = {
  info: () => ({ LAPS, chosenLaps, BUILD, levels: Object.keys(LEVELS).length }),
  run: (L, cad) => { if (!actx) initAudio(); LEVEL = L; builtLevel = -1; startRace(true);
    const dt = 1 / 30; let n = 0;
    while (state === 'race' && n < 30 * 900) {
      window.__adv(dt * 1000); cadence = cad; steer = 0; playerX = 0;
      legsSeen = true; legsGone = 0; legsWarned = false; srcLost = 0; driveSrc = 'legs';
      update(dt, { brakeAmt: 0 }, performance.now() / 1000); n++;
    }
    return { state, finished: finishTime > 0, t: +finishTime.toFixed(3), rank: rankNow(), LAPS, frames: n,
             dist: +distance.toFixed(1), lapM: +LAP_METRES.toFixed(1) }; }
};
`;

const br = await chromium.launch({ executablePath: CHROME });
const out = {};
for (const f of files) {
  const src = fs.readFileSync(path.join(opt.dir, f), 'utf8');
  for (const m of MARKERS) if (!src.includes(m)) throw new Error(f + ': marker not found: ' + m.slice(0, 50));
  const open = src.indexOf('<script type="module">');
  const close = src.indexOf('</script>', open);
  if (open < 0 || close < 0) throw new Error(f + ': no module script');
  const body = (src.slice(0, close) + HOOK + src.slice(close)).replace(IMPORT, 'const PoseLandmarker={}, FilesetResolver={};');
  const tmp = path.join(os.tmpdir(), 'race-driver_' + f);
  fs.writeFileSync(tmp, body);

  const ctx = await br.newContext({ viewport: { width: 412, height: 860 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e)));
  await page.route('**/*', r => r.request().url().startsWith('file:') ? r.continue() : r.abort());
  await page.addInitScript(() => {
    let s = 12345; Math.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    let T = 1000; performance.now = () => T; window.__adv = ms => { T += ms; };
  });
  await page.goto('file://' + tmp);
  await page.waitForTimeout(600);
  const dom = await page.evaluate(() => ({ lapTiles: document.querySelectorAll('.mode[data-laps]').length, title: document.title }));
  const info = await page.evaluate(() => window.__t.info());
  const res = {};
  for (const L of opt.levels) res[L] = await page.evaluate(([L, c]) => window.__t.run(L, c), [L, opt.cadence]);
  out[f] = { dom, info, res, errs };
  await ctx.close();
  fs.unlinkSync(tmp);
}
await br.close();

for (const f of files) {
  const v = out[f];
  console.log(f, JSON.stringify(v.dom), JSON.stringify(v.info), 'pageerrors:', v.errs.length ? v.errs : 'none');
  for (const [L, r] of Object.entries(v.res)) {
    const one = r.finished && Math.abs(r.dist - r.lapM) < 15;
    console.log('  L' + L, 't=' + r.t, 'rank=' + r.rank, 'dist=' + r.dist, 'lapM=' + r.lapM, one ? 'one lap, ended' : 'DID NOT END AFTER ONE LAP');
  }
}
if (files.length === 2) console.log('identical:', JSON.stringify(out[files[0]].res) === JSON.stringify(out[files[1]].res));
