// Brute-force par finder: one impulsive departure burn + capture burn at the best moment.
// Usage: node tools/solve.mjs [levelIndex]
import { World } from '../src/physics.js';
import { LEVELS } from '../src/levels.js';

const HORIZON = +(process.env.HORIZON || 45), BASE = 1 / 30, BOUND = 2200;

function sim(world, s, t, maxT) {
  let best = Infinity, bestT = 0;
  while (t < maxT) {
    const dt = world.adaptiveDt(s, t, BASE);
    const hit = world.step(s, t, dt);
    t += dt;
    const st = world.states(t);
    const c = world.captureInfo(s, st);
    if (c.inside) {
      const cost = Math.max(0, c.relV - c.vesc * 0.97);
      if (cost < best) { best = cost; bestT = t; }
      if (cost === 0) break;
    }
    if (hit >= 0) break;
    if (s.x * s.x + s.y * s.y > BOUND * BOUND) break;
  }
  return { cost: best, t: bestT };
}

function solve(li) {
  const L = LEVELS[li];
  const world = new World(L);
  // Pre-propagate the parking orbit.
  const park = [];
  const step = 0.25;
  for (let k = 0; k <= 60 / step; k++) park.push({ ...world.parkState(k * step), t: k * step });
  const startB = L.start;
  const stab = '';
  function evalP(p) {
    const k = Math.max(0, Math.min(park.length - 1, Math.round(p.w / step)));
    const s0 = { ...park[k] };
    const st = world.states(s0.t);
    const o = 4 * startB;
    const pr = Math.atan2(s0.vy - st[o + 3], s0.vx - st[o + 2]);
    const a = pr + p.a;
    s0.vx += Math.cos(a) * p.dv; s0.vy += Math.sin(a) * p.dv;
    const r = sim(world, s0, s0.t, s0.t + HORIZON);
    return { total: p.dv + r.cost, cap: r.cost, arrive: r.t };
  }
  let best = { total: Infinity };
  let bp = null;
  const rnd = (a, b) => a + Math.random() * (b - a);
  for (let i = 0; i < 2500; i++) {
    const p = { w: rnd(0, 60), a: rnd(-Math.PI, Math.PI), dv: rnd(5, 120) };
    const r = evalP(p);
    if (r.total < best.total) { best = r; bp = p; }
  }
  for (let i = 0; i < 1500; i++) {
    const sc = 1 - i / 1600;
    const p = { w: bp.w + rnd(-3, 3) * sc, a: bp.a + rnd(-0.3, 0.3) * sc, dv: Math.max(1, bp.dv + rnd(-8, 8) * sc) };
    const r = evalP(p);
    if (r.total < best.total) { best = r; bp = p; }
  }
  return { li, name: L.name, ...best, p: bp, stab };
}

const only = process.argv[2];
for (let i = 0; i < LEVELS.length; i++) {
  if (only !== undefined && +only !== i) continue;
  const r = solve(i);
  console.log(`${i} ${r.name.padEnd(14)} total=${r.total.toFixed(1)} cap=${r.cap.toFixed(1)} dv=${r.p.dv.toFixed(1)} wait=${r.p.w.toFixed(1)} ang=${r.p.a.toFixed(2)} arrive=${r.arrive.toFixed(1)} ${r.stab}`);
}
