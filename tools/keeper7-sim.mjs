// Keeper hold simulation. Plays modelled bodies through the SIM block of a live
// game file (extracted between its markers on every run, never copied).
// usage: SRC=keeper7.html node sim.mjs [player ...]   env: H= FRAC= LEVELS= SEEDS= LAT= FPS= DROP= CHAIN=
import fs from 'fs';
const SRC = process.env.SRC || 'keeper7.html';
const html = fs.readFileSync(SRC, 'utf8');
const a = html.indexOf('/*====== sim.js ======*/'), z = html.indexOf('/*====== endsim ======*/');
if (a < 0 || z < 0) throw new Error('sim markers missing in ' + SRC);
const SIM = new Function(html.slice(a, z) + '\nreturn SIM;')();
const { K, LEVELS, makeWorld, stepWorld, judgeBall, settle, ringBody, mulberry, HAND_T } = SIM;
const HOLDRULE = K.RING_HOLD_S !== undefined;
if (process.env.H) K.RING_HOLD_S = +process.env.H;
if (process.env.FRAC) K.RING_HOLD_FRAC = +process.env.FRAC;
if (process.env.CHAIN) K.CHAIN_S = +process.env.CHAIN;
const H = HOLDRULE ? K.RING_HOLD_S : 0;
const LAT = +(process.env.LAT || 0.2), FPS = +(process.env.FPS || 28), DROP = +(process.env.DROP || 0.04);
const SEEDS = +(process.env.SEEDS || 12);
const LVS = (process.env.LEVELS || '1,2,3,4,5').split(',').map(Number);

// rest pose, body frame (torso units from the standing hip, y up)
const ANK = { L: { bx: -0.30, by: -1.65 }, R: { bx: 0.30, by: -1.65 } };
const REST = { wr: [{ x: -0.40, y: -0.10 }, { x: 0.40, y: -0.10 }], an: [{ x: -0.30, y: -1.65 }, { x: 0.30, y: -1.65 }] };
// limb 0 is the left side of the picture (bx<0), limb 1 the right; both rings and limbs use the same frame

/* Players. read: s from launch to moving; spd: torso/s; aim: sd of where the
   limb settles around the ring centre; leave(b): when the limb leaves, given
   the arrival; late: arrival offset forced (late hold); squat: whether ducks
   are taken; still: never moves; tpose / flail: special bodies. */
const N = (r) => { let u = 0; for (let i = 0; i < 6; i++) u += r(); return u - 3; }; // ~N(0,1)
const P = {
  still: { still: true },
  tpose: { tpose: true },
  flail: { flail: true },
  tap:      { read: 0.45, spd: 2.6, aim: 0.10, squat: 1, early: 0.30, leave: (b, r) => b.arrT + 0.05 + 0.05 * N(r) },
  short:    { read: 0.45, spd: 2.6, aim: 0.10, squat: 1, early: 0.30, leave: (b, r) => b.arrT + 0.30 + 0.05 * N(r) },
  honest:   { read: 0.45, spd: 2.6, aim: 0.10, squat: 1, early: 0.30, leave: (b, r) => b.arrT + H + 0.20 + 0.05 * Math.abs(N(r)) },
  late15:   { read: 0.45, spd: 2.6, aim: 0.10, squat: 1, late: 0.15, leave: (b, r) => b.arrT + H + 0.20 },
  late30:   { read: 0.45, spd: 2.6, aim: 0.10, squat: 1, late: 0.30, leave: (b, r) => b.arrT + H + 0.20 },
  // a real-ish player: sometimes lazy aim, sometimes impatient, leaves when the ring empties
  real:     { read: 0.50, spd: 2.4, aim: 0.15, squat: 0.95, early: 0.25, impatient: 0.12,
              leave: (b, r) => b.arrT + H + 0.20 + 0.08 * Math.abs(N(r)) },
  tired:    { read: 0.65, spd: 1.8, aim: 0.20, squat: 0.75, early: 0.15, impatient: 0.22,
              leave: (b, r) => b.arrT + H + 0.20 + 0.08 * Math.abs(N(r)) },
  nosquat:  { read: 0.50, spd: 2.4, aim: 0.15, squat: 0, early: 0.25, impatient: 0.12,
              leave: (b, r) => b.arrT + H + 0.20 + 0.08 * Math.abs(N(r)) },
};

function run(pname, level, seed) {
  const pl = P[pname], r = mulberry(seed * 7919 + 13), w = makeWorld(seed, null, level);
  const balls = [], samples = [];
  // per limb plan: list of segments {from, to, t0, t1} in capture (wall) time
  const plan = { wr: [[], []], an: [[], []] };
  const busyUntil = { wr: [0, 0], an: [0, 0] };
  const pos = { wr: REST.wr.map(p => ({ ...p })), an: REST.an.map(p => ({ ...p })) };
  const duckPlan = [];
  let holdLimbS = 0;
  const dt = 1 / FPS; let t = 0, latestT = -1;
  const S = w.L.S;
  const pending = [], inflight = [];
  while (t < S + 4) {
    t += dt;
    if (t < S) stepWorld(w, dt, {});
    for (const e of w.events) if (e.k === 'launch') {
      const b = e.b;
      if (b.kind === 'duck' || b.kind === 'hold') { b.at = { x: 0, y: 1.6 }; }
      else { const rb = ringBody(b.tid, ANK, null);
        const jx = b.kind === 'hand' ? (b.jit[0] * 2 - 1) * K.JIT : 0, jy = b.kind === 'hand' ? (b.jit[1] * 2 - 1) * K.JIT : 0;
        b.at = { x: rb.bx + jx, y: rb.by + jy }; }
      b.ar = 1; b.scale = 1; b.side = b.at.x < 0 ? 0 : 1;
      balls.push(b); pending.push(b); planBall(b);
    }
    w.events.length = 0;
    // capture a frame at wall time t; its sample is stamped t + (LAT - 0.2)
    if (r() > DROP) {
      const s = { t: t + (LAT - 0.2), wr: [0, 1].map(i => limbAt('wr', i, t)), an: [0, 1].map(i => limbAt('an', i, t)), sq: squatAt(t) };
      for (const k of ['wr', 'an']) for (let i = 0; i < 2; i++) if (s[k][i] && r() < 0.03) s[k][i] = null;
      if (process.env.ANKMISS) s.an = [null, null];
      inflight.push({ s, avail: t + LAT });
    }
    while (inflight.length && inflight[0].avail <= t + 1e-9) { const q = inflight.shift(); samples.push(q.s); latestT = q.s.t; }
    // judge at display time = t (frames return at t + LAT; judging uses what has arrived)
    for (const b of balls) {
      if (b.state !== 'air') continue;
      const lt = latestT;
      const force = t > b.arrT + (b.kind === 'hold' ? K.HOLD_S : (HOLDRULE && b.kind !== 'duck' ? H : K.POST_S)) + LAT + 1.2;
      const res = judgeBall(b, samples, lt, force);
      if (!res) continue;
      settle(w, b, res);
    }
  }
  for (const q of inflight) samples.push(q.s);
  for (const b of balls) if (b.state === 'air') settle(w, b, judgeBall(b, samples, latestT, true));
  return { T: w.tally, score: w.score, best: w.best, holdS: holdLimbS, n: balls.length };

  function planBall(b) {
    if (pl.still) return;
    if (pl.tpose || pl.flail) return;
    if (b.kind === 'duck' || b.kind === 'hold') {
      if (r() < pl.squat) duckPlan.push({ t0: b.arrT - 0.35, t1: b.arrT + (b.kind === 'hold' ? K.HOLD_S + 0.2 : 0.35) });
      return;
    }
    const k = b.kind === 'foot' ? 'an' : 'wr';
    let i = b.side;
    // hands: if the same-side hand is still holding past when it would have to leave, try the other hand
    const target = { x: b.at.x + pl.aim * N(r) * 0.6, y: b.at.y + pl.aim * N(r) * 0.6 };
    const want0 = b.launchT + pl.read;
    const arriveBy = pl.late !== undefined ? b.arrT + pl.late : b.arrT - (pl.early || 0.25);
    const travel = (from) => Math.hypot(target.x - from.x, target.y - from.y) / pl.spd + 0.12;
    if (k === 'wr') {
      const latest = [0, 1].map(j => arriveBy - travel(lastPos(k, j)));
      if (busyUntil[k][i] > latest[i] && busyUntil[k][1 - i] <= latest[1 - i]) i = 1 - i;
    }
    // the limb leaves its current job no later than it must to make this one
    const from = lastPos(k, i);
    const tt = travel(from);
    let start = Math.max(want0, arriveBy - tt);
    const segs = plan[k][i];
    if (segs.length) {
      const last = segs[segs.length - 1];
      if (last.t1 > start) { // still holding the previous ring: cut it short
        if (last.t1 > (last.arrT||0) && start < last.arrT + H) CUT.n++;
        last.t1 = Math.max(last.t0 + 0.01, start);
      }
      start = Math.max(start, last.t1);
    }
    const tArr = start + tt;
    let leave = pl.leave(b, r);
    if (pl.impatient && r() < pl.impatient) leave = b.arrT + r() * H;  // let go early
    leave = Math.max(leave, tArr + 0.05);
    segs.push({ from, to: target, t0: start, ta: tArr, t1: leave, arrT: b.arrT, kind: b.kind });
    if (tArr > b.arrT + 0.15) CUT.late++;
    busyUntil[k][i] = leave;
    holdLimbS += Math.max(0, Math.min(leave, b.arrT + H) - Math.max(tArr, b.arrT));
  }
  function lastPos(k, i) { const s = plan[k][i]; return s.length ? s[s.length - 1].to : REST[k][i]; }
  function limbAt(k, i, tw) {
    const jit = k === 'wr' ? 0.05 : 0.04;
    let p;
    if (pl.still) p = REST[k][i];
    else if (pl.tpose) p = k === 'wr' ? { x: i ? 1.50 : -1.50, y: 1.0 } : REST[k][i];
    else if (pl.flail) {
      const ph = tw * (k === 'wr' ? 2.3 : 1.1) + i * 1.7;
      p = k === 'wr' ? { x: (i ? 1 : -1) * (0.9 + 0.6 * Math.sin(ph)), y: 0.7 + 0.9 * Math.cos(ph * 1.3) }
                     : { x: (i ? 1 : -1) * (0.6 + 0.5 * Math.abs(Math.sin(ph))), y: -1.62 };
    } else {
      p = REST[k][i];
      for (const s of plan[k][i]) {
        if (tw < s.t0) break;
        if (tw < s.ta) { const u = (tw - s.t0) / (s.ta - s.t0); p = { x: s.from.x + (s.to.x - s.from.x) * u, y: s.from.y + (s.to.y - s.from.y) * u }; break; }
        if (tw <= s.t1) { p = s.to; break; }
        // after leaving: drift back toward rest over 0.4 s
        const u = Math.min(1, (tw - s.t1) / 0.4); p = { x: s.to.x + (REST[k][i].x - s.to.x) * u, y: s.to.y + (REST[k][i].y - s.to.y) * u };
      }
    }
    return { x: p.x + jit * N(r) * 0.5, y: p.y + jit * N(r) * 0.5 };
  }
  function squatAt(tw) {
    if (pl.flail) return 0.5 + 0.5 * Math.sin(tw * 0.9);
    for (const d of duckPlan) if (tw >= d.t0 && tw <= d.t1) return 0.85;
    return 0.05;
  }
}

const CUT = { n: 0, late: 0 };
const players = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(P);
const out = {};
console.log(`${SRC} hold-rule:${HOLDRULE} H=${H} FRAC=${K.RING_HOLD_FRAC} CHAIN=${K.CHAIN_S} LAT=${LAT} FPS=${FPS} DROP=${DROP} seeds=${SEEDS}`);
const pct = (a) => a[1] ? Math.round(100 * a[0] / a[1]) + '%' : '-';
for (const pn of players) {
  const row = [];
  for (const lv of LVS) {
    const acc = { block: 0, hit: 0, uns: 0, hand: [0, 0], foot: [0, 0], duck: [0, 0], chain: [0, 0], hold: 0, score: 0, n: 0 };
    for (let s = 1; s <= SEEDS; s++) {
      const R = run(pn, lv, s), T = R.T;
      acc.block += T.block; acc.hit += T.hit; acc.uns += T.unscored; acc.score += R.score; acc.hold += R.holdS; acc.n += R.n;
      for (const k of ['hand', 'foot', 'duck', 'chain']) { acc[k][0] += T[k][0]; acc[k][1] += T[k][1]; }
    }
    row.push({ lv, all: pct([acc.block, acc.block + acc.hit]), hand: pct(acc.hand), foot: pct(acc.foot), duck: pct(acc.duck), chain: pct(acc.chain),
      uns: (acc.uns / SEEDS).toFixed(1), score: Math.round(acc.score / SEEDS), holdS: (acc.hold / SEEDS).toFixed(1), balls: (acc.n / SEEDS).toFixed(0) });
  }
  out[pn] = row;
  console.log(pn.padEnd(8), row.map(x => `L${x.lv} ${x.all.padStart(4)} (h${x.hand} f${x.foot} d${x.duck} 12:${x.chain} u${x.uns} hold${x.holdS}s ${x.score})`).join(' | '));
}
if (process.env.CUTS) console.log('holds cut short by the next ball:', CUT.n, ' arrivals forced late:', CUT.late);
if (process.env.JSON) fs.writeFileSync(process.env.JSON, JSON.stringify(out));
