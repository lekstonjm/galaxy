// Par finder: random search over 1- or 2-burn flight plans from the launch pad,
// scored as planned Δv + estimated landing Δv on the target.
// Usage: node tools/solve.mjs [levelIndex]
import { World } from '../src/physics.js';
import { LEVELS } from '../src/levels.js';
import { simulatePlan, landingCost } from '../src/plan.js';

const rnd = (a, b) => a + Math.random() * (b - a);

function solve(li, iters = 2500) {
  const L = LEVELS[li];
  const world = new World(L);
  const s0 = world.initialShip();
  const sb = world.bodies[L.start];
  const vOrb = Math.sqrt(sb.mass / sb.r);
  const evalP = (p) => {
    const nodes = [{ t: p.t1, dv: p.dv1, angle: p.a1, dvDone: 0 }];
    if (p.dv2 > 0.5) nodes.push({ t: p.t1 + p.dt2, dv: p.dv2, angle: p.a2, dvDone: 0 });
    const pred = simulatePlan(world, s0, 0, nodes, { horizon: 70, base: 1 / 12, maxSteps: 6000 });
    const land = landingCost(pred, world);
    return { total: p.dv1 + (p.dv2 > 0.5 ? p.dv2 : 0) + land, land, pred };
  };
  let best = { total: Infinity }, bp = null;
  for (let i = 0; i < iters; i++) {
    const two = Math.random() < 0.5;
    const p = { t1: rnd(0, 45), a1: rnd(-1.3, 1.3), dv1: rnd(0.7, 2.2) * vOrb, dt2: rnd(2, 50), a2: rnd(-Math.PI, Math.PI), dv2: two ? rnd(1, 40) : 0 };
    const r = evalP(p);
    if (r.total < best.total) { best = r; bp = p; }
  }
  for (let i = 0; i < iters * 0.6; i++) {
    const k = 1 - i / (iters * 0.65);
    const p = {
      t1: Math.max(0, bp.t1 + rnd(-3, 3) * k), a1: bp.a1 + rnd(-0.2, 0.2) * k, dv1: Math.max(1, bp.dv1 + rnd(-6, 6) * k),
      dt2: Math.max(0.5, bp.dt2 + rnd(-4, 4) * k), a2: bp.a2 + rnd(-0.3, 0.3) * k, dv2: bp.dv2 > 0.5 ? Math.max(0, bp.dv2 + rnd(-4, 4) * k) : 0,
    };
    const r = evalP(p);
    if (r.total < best.total) { best = r; bp = p; }
  }
  return { li, name: L.name, best, p: bp, vOrb };
}

const only = process.argv[2];
for (let i = 0; i < LEVELS.length; i++) {
  if (only !== undefined && +only !== i) continue;
  const r = solve(i);
  const p = r.p;
  console.log(`${i} ${r.name.padEnd(14)} total=${r.best.total.toFixed(1)} land=${r.best.land.toFixed(1)} vOrb=${r.vOrb.toFixed(0)} ` +
    `b1 t=${p.t1.toFixed(1)} a=${(p.a1 * 57.3).toFixed(0)}° dv=${p.dv1.toFixed(1)}` +
    (p.dv2 > 0.5 ? ` | b2 t=+${p.dt2.toFixed(1)} a=${(p.a2 * 57.3).toFixed(0)}° dv=${p.dv2.toFixed(1)}` : '') +
    ` end=${r.best.pred.end ? r.best.pred.end.type : 'none'} T=${r.best.pred.closest.t.toFixed(0)}s`);
}
