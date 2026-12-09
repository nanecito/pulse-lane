// starry-boot.mjs - boots a starry*.html from the Start tap with a fake camera and a stub pose tracker
// (a standing figure marching in place, hands at the wheel), presses the always-enabled Go override,
// lets the real frame loop race for a while, screenshots, and reports page errors.
//   node tools/starry-boot.mjs file.html OUTDIR
import fs from 'fs'; import { execSync } from 'child_process';
const { chromium } = await import(execSync('npm root -g').toString().trim() + '/playwright/index.mjs');
const [FILE, OUT] = process.argv.slice(2);
const html = fs.readFileSync(FILE, 'utf8');
fs.mkdirSync(OUT, { recursive: true });
const STUB = `export const FilesetResolver = { forVisionTasks: async () => ({}) };
export const PoseLandmarker = { createFromOptions: async () => ({ detectForVideo: (v, now) => ({ landmarks: [window.__pose(now)] }) }) };`;
const br = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await br.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2, permissions: ['camera'] });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
await page.route('**/*', r => {
  const u = r.request().url();
  if (u.startsWith('http://localhost:8124/game.html')) return r.fulfill({ body: html, contentType: 'text/html' });
  if (u.includes('@mediapipe/tasks-vision')) return r.fulfill({ body: STUB, contentType: 'application/javascript' });
  if (u.includes('recorder.json')) return r.fulfill({ body: '{}', contentType: 'application/json' });
  return r.abort();
});
await page.addInitScript(() => {
  Object.defineProperty(window, 'speechSynthesis', { value: { speak() {}, cancel() {}, speaking: false, getVoices: () => [] }, configurable: true });
  window.__pose = (now) => {
    const t = now / 1000, lift = (k) => Math.max(0, Math.sin(t * Math.PI * 1.6 + k * Math.PI)) * 0.06;
    const P = { 0: [0.5, 0.22], 11: [0.43, 0.32], 12: [0.57, 0.32], 13: [0.40, 0.42], 14: [0.60, 0.42], 15: [0.44, 0.40], 16: [0.56, 0.40],
      23: [0.46, 0.55], 24: [0.54, 0.55], 25: [0.46, 0.72 - lift(0)], 26: [0.54, 0.72 - lift(1)], 27: [0.46, 0.88 - lift(0)], 28: [0.54, 0.88 - lift(1)] };
    const out = []; for (let j = 0; j < 33; j++) { const p = P[j]; out.push(p ? { x: p[0], y: p[1], z: 0, visibility: 0.95 } : { x: 0.5, y: 0.3, z: 0, visibility: 0.9 }); }
    return out;
  };
});
await page.goto('http://localhost:8124/game.html'); await page.waitForTimeout(700);
await page.screenshot({ path: OUT + '/boot-00-title.png' });
await page.click('#bStart'); await page.waitForTimeout(3500);
await page.screenshot({ path: OUT + '/boot-01-calibrate.png' });
await page.evaluate(() => document.getElementById('bGo').click());
await page.waitForTimeout(9000);
await page.screenshot({ path: OUT + '/boot-02-race.png' });
const hud = await page.evaluate(() => ({ hud: !document.getElementById('hud').hidden, kmh: document.querySelector('.spd') && document.querySelector('.spd').textContent.trim().slice(0, 12) }));
console.log(JSON.stringify(hud), 'errors:', errors.length ? errors : 'none');
await br.close();
