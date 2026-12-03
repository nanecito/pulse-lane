// climb-sim.mjs - how hard do the hills bite? Runs the REAL race code of a rally build with a lane-locked, never-braking
// driver at a fixed flat cadence, and a chosen cadence ON climbs, for candidate climbK values. Prints per level and push:
// share of top speed held on climbs, finish time, rank.
//   node tools/climb-sim.mjs rally8.html          (edit the `plan` and `pushes` arrays below for other candidates)
// plan rows are [level, climbK, addClimbsToLevel2?]; pushes are [label, flat steps/min, steps/min on climbs].
// DOES NOT PROVE: rank effects (driver never leaves the lane, skips mud), real senior pace. Written for doc 43.
// Env: CHROME, PLAYWRIGHT_MODULE as in race-driver.mjs. Temp copy goes to os.tmpdir(); the shipped file is never modified.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execSync } from 'child_process';
async function loadPW(){ for (const t of [process.env.PLAYWRIGHT_MODULE,'playwright'].filter(Boolean)) { try { return await import(t); } catch(e){} } return await import(execSync('npm root -g').toString().trim()+'/playwright/index.mjs'); }
const { chromium } = await loadPW();
const FILE = process.argv[2] || 'rally8.html';
const src = fs.readFileSync(path.resolve(path.dirname(new URL(import.meta.url).pathname),'..',FILE),'utf8');
const IMPORT='import { PoseLandmarker, FilesetResolver } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.12/vision_bundle.mjs";';
for (const m of ['function startRace(','function update(','LEVELS','function findSeg','function rankNow',IMPORT]) if(!src.includes(m)) throw new Error('marker '+m);
const close = src.indexOf('</script>', src.indexOf('<script type="module">'));
const HOOK = `
window.__s = { run:(L,K,flat,climb,tag2)=>{ if(!actx) initAudio();
  if(L===2){ const sp=LEVELS[2].__orig||(LEVELS[2].__orig=JSON.parse(JSON.stringify(LEVELS[2].spec)));
    LEVELS[2].spec = sp.map((r,i)=>{ const a=r.slice(0,4); if(tag2 && [6,9,13,17].includes(i)) a.push('c'); return a; }); }
  if(K) LEVELS[L].climbK=K; else delete LEVELS[L].climbK;
  LEVEL=L; builtLevel=-1; startRace(true);
  const dt=1/30; let n=0, cT=0, cS=0;
  while(state==='race' && n<30*900){
    const ps=findSeg(position+playerZ); const cl=!!ps.climb;
    window.__adv(dt*1000); cadence=cl?climb:flat; steer=0; playerX=0; legsSeen=true; legsGone=0; legsWarned=false; srcLost=0; driveSrc='legs';
    update(dt,{brakeAmt:0},performance.now()/1000); n++;
    if(cl){cT++;cS+=speed/maxSpeed;}
  }
  return { t:+finishTime.toFixed(1), rank:rankNow(), climbSpeed:cT?+(cS/cT).toFixed(2):null, climbSec:+(cT/30).toFixed(0) }; } };
`;
const body=(src.slice(0,close)+HOOK+src.slice(close)).replace(IMPORT,'const PoseLandmarker={}, FilesetResolver={};');
fs.writeFileSync(path.join(os.tmpdir(),'climb-sim_'+FILE), body);
const br=await chromium.launch({executablePath:process.env.CHROME||'/opt/pw-browsers/chromium-1243/chrome-linux64/chrome'});
const p=await (await br.newContext({viewport:{width:412,height:860}})).newPage();
const errs=[]; p.on('pageerror',e=>errs.push(String(e)));
await p.route('**/*', r=>r.request().url().startsWith('file:')?r.continue():r.abort());
await p.addInitScript(()=>{ let s=12345; Math.random=()=>{ s=(s*1664525+1013904223)>>>0; return s/4294967296; }; let T=1000; performance.now=()=>T; window.__adv=ms=>{T+=ms;}; });
await p.goto('file://'+path.join(os.tmpdir(),'climb-sim_'+FILE)); await p.waitForTimeout(600);
const plan=[[2,null,0],[2,1.5,1],[3,1.5,0],[3,1.8,0],[4,1.5,0],[4,1.8,0],[4,2.1,0],[5,1.7,0],[5,2.1,0],[5,2.4,0]];
const pushes=[['flat on climbs',80,80],['+20% (96)',80,96],['+35% (108)',80,108],['+50% (120)',80,120]];
for(const [L,K,t2] of plan){ const row=[]; for(const [n,f,c] of pushes){ const r=await p.evaluate(([L,K,f,c,t2])=>window.__s.run(L,K,f,c,t2),[L,K,f,c,!!t2]); row.push(`${n}: ${r.climbSpeed==null?'-':r.climbSpeed} t${r.t}s r${r.rank}`); }
  console.log(`L${L} K=${K??'none'}${t2?' (climbs added)':''} | climb sec ${(await p.evaluate(([L,K,t2])=>window.__s.run(L,K,80,80,!!t2).climbSec,[L,K,t2]))} | `+row.join(' | ')); }
console.log('errs',errs.length?errs:'none'); await br.close();
