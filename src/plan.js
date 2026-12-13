// Flight plan: time-stamped burns, and the predictor that flies them.
// A node = { t, dv, angle, dvDone, status, frame, ref }.
//  - angle is relative to a reference direction ("frame") fixed when the burn starts:
//      'radial'   : local vertical of the reference body (used on the ground / when slow)
//      'prograde' : velocity relative to the reference body
//  - positive angles turn clockwise on screen.
import { THRUST_ACC, TURN_RATE, GROUND_TILT, terrainSlope, padAt, wrapPi } from './physics.js';

export function dominantBody(world, st, x, y) {
  let best = 0, bestA = -1;
  for (let k = 0; k < world.bodies.length; k++) {
    const o = 4 * k;
    const d2 = (st[o] - x) ** 2 + (st[o + 1] - y) ** 2;
    const a = world.bodies[k].mass / d2;
    if (a > bestA) { bestA = a; best = k; }
  }
  return best;
}

export function nodeFrame(world, st, s) {
  if (s.landed >= 0) return { ref: s.landed, frame: 'radial' };
  const ref = dominantBody(world, st, s.x, s.y), o = 4 * ref;
  const rv = Math.hypot(s.vx - st[o + 2], s.vy - st[o + 3]);
  return { ref, frame: rv < 6 ? 'radial' : 'prograde' };
}

export function frameDir(st, s, frame, ref) {
  const o = 4 * ref;
  if (frame === 'radial') return Math.atan2(s.y - st[o + 1], s.x - st[o]);
  return Math.atan2(s.vy - st[o + 3], s.vx - st[o + 2]);
}

/**
 * A braking step (≈180° from the velocity) ends by itself once the relative speed is ~0:
 * pushing further would reverse the motion and "retro" would then point the other way.
 */
export function brakeDone(st, s, n) {
  if (n.frame !== 'prograde' || Math.abs(wrapPi(n.angle - Math.PI)) > 0.6) return false;
  const o = 4 * n.ref;
  return Math.hypot(s.vx - st[o + 2], s.vy - st[o + 3]) < 1.2;
}

export const pendingNodes = (plan) => plan.filter((n) => n.status === 'pending' || n.status === 'active');
export const dvLeft = (n) => Math.max(0, n.dv - (n.dvDone || 0));

/**
 * Fly the ship from state s0 at time t0 through the given nodes (full throttle burns),
 * then coast. Returns the path, burn marks, flybys, closest approach to the target and the end.
 * Writes node.frame / node.ref (the reference decided at burn start) into the nodes.
 */
export function simulatePlan(world, s0, t0, nodes, opts = {}) {
  const horizon = opts.horizon ?? 90;
  const base = opts.base ?? 1 / 15;
  const maxSteps = opts.maxSteps ?? 9000;
  const s = { ...s0 };
  let t = t0;

  const list = nodes.filter((n) => dvLeft(n) > 0.05).sort((a, b) => a.t - b.t);
  const sched = [];
  let prevEnd = t0;
  for (const n of list) {
    const start = Math.max(n.t, prevEnd);
    const end = start + dvLeft(n) / THRUST_ACC;
    sched.push({ n, start, end });
    prevEnd = end;
  }
  const tStop = prevEnd + horizon;

  const pts = [s.x, s.y], times = [t], burning = [0];
  const marks = [];
  const nb = world.bodies.length;
  const st0 = world.states(t, world.st1);
  const fly = world.bodies.map((b, k) => ({
    inside: false, vIn: 0, minD: Infinity, minT: 0, gx: 0, gy: 0, px: 0, py: 0,
    done: s.landed === k || Math.hypot(s.x - st0[4 * k], s.y - st0[4 * k + 1]) < b.r * 5,
  }));
  const flyOut = [];
  const tk = 4 * world.target, tb = world.bodies[world.target];
  let closest = { d: Infinity, relV: 0, t: 0, vSurf: Infinity, x: 0, y: 0 };
  let end = null;
  let bi = 0, burn = null, steps = 0;

  while (t < tStop && steps < maxSteps) {
    if (!burn && bi < sched.length && t >= sched[bi].start - 1e-6) {
      burn = sched[bi];
      const st = world.states(t, world.st1);
      const f = nodeFrame(world, st, s);
      burn.n.frame = f.frame; burn.n.ref = f.ref;
      // the pilot pre-aligns in flight; on the ground the ship can only lean a little
      const target = frameDir(st, s, f.frame, f.ref) + burn.n.angle;
      s.heading = s.landed >= 0 ? s.theta + Math.max(-GROUND_TILT, Math.min(GROUND_TILT, wrapPi(target - s.theta))) : target;
      marks.push({ n: burn.n, x: s.x, y: s.y, t, heading: frameDir(st, s, f.frame, f.ref) + burn.n.angle, ex: s.x, ey: s.y });
    }
    let h = world.adaptiveDt(s, t, base);
    if (s.landed >= 0 && !burn) h = Math.max(h, 0.2);
    if (burn) h = Math.min(h, 1 / 60, burn.end - t);
    else if (bi < sched.length) h = Math.min(h, Math.max(1e-4, sched[bi].start - t));
    let thr = 0;
    if (burn && brakeDone(world.states(t, world.st1), s, burn.n)) {
      const m = marks[marks.length - 1]; m.ex = s.x; m.ey = s.y; m.te = t;
      burn = null; bi++;
      continue;
    }
    if (burn) {
      const st = world.states(t, world.st1);
      // attitude follows the burn direction at the hold-mode turn rate (same as in flight)
      const target = frameDir(st, s, burn.n.frame, burn.n.ref) + burn.n.angle;
      const maxTurn = TURN_RATE * 1.2 * h;
      s.heading += Math.max(-maxTurn, Math.min(maxTurn, wrapPi(target - s.heading)));
      if (s.landed >= 0) s.heading = s.theta + Math.max(-GROUND_TILT, Math.min(GROUND_TILT, wrapPi(s.heading - s.theta)));
      thr = 1;
    }
    const c = world.step(s, t, h, thr);
    t += h; steps++;
    if (burn && t >= burn.end - 1e-6) {
      const m = marks[marks.length - 1]; m.ex = s.x; m.ey = s.y; m.te = t;
      burn = null; bi++;
    }
    if (s.landed < 0 || pts.length === 2) { pts.push(s.x, s.y); times.push(t); burning.push(thr); }
    const st = world.st0;
    // flybys
    if (s.landed < 0) {
      for (let k = 0; k < nb; k++) {
        const f = fly[k];
        if (f.done) continue;
        const b = world.bodies[k];
        const dx = s.x - st[4 * k], dy = s.y - st[4 * k + 1];
        const d = Math.hypot(dx, dy);
        if (d < b.r * 5) {
          if (!f.inside) { f.inside = true; f.vIn = Math.hypot(s.vx, s.vy); }
          if (d < f.minD) { f.minD = d; f.minT = t; f.gx = st[4 * k]; f.gy = st[4 * k + 1]; f.px = s.x; f.py = s.y; }
        } else if (f.inside) {
          f.inside = false; f.done = true;
          flyOut.push({ k, gain: Math.hypot(s.vx, s.vy) - f.vIn, ...f });
        }
      }
    }
    // closest approach to the target, with the speed you would hit the surface at from there
    {
      const d = Math.hypot(s.x - st[tk], s.y - st[tk + 1]);
      if (d < closest.d) {
        const relV = Math.hypot(s.vx - st[tk + 2], s.vy - st[tk + 3]);
        const vSurf = Math.sqrt(Math.max(0, relV * relV + 2 * tb.mass * (1 / tb.r - 1 / Math.max(d, tb.r))));
        closest = { d, relV, t, vSurf, x: s.x, y: s.y };
      }
    }
    if (c) {
      const relV = Math.hypot(c.rvx, c.rvy);
      const b = world.bodies[c.k];
      const info = { k: c.k, x: s.x, y: s.y, t, relV, th: c.th, slope: terrainSlope(b, c.th), pad: padAt(b, c.th), star: b.kind === 'star' };
      if (relV < 6 && !info.star) {
        // soft contact: rest on the ground
        world.placeLanded(s, c.k, c.th, t);
        if (c.k === world.target && !burn && bi >= sched.length) { end = { type: 'land', ...info }; break; }
        continue;
      }
      end = { type: c.k === world.target ? 'target' : 'impact', ...info };
      break;
    }
    if (world.isLost(s)) { end = { type: 'lost', x: s.x, y: s.y, t }; break; }
  }
  for (let k = 0; k < nb; k++) {
    const f = fly[k];
    if (f.inside && !f.done) flyOut.push({ k, gain: 0, ...f, open: true });
  }
  return { pts, times, burning, marks, fly: flyOut, end, closest, tEnd: t, landedAt: s.landed };
}

/** Position on a predicted path at time t (linear interpolation). */
export function pathAt(pred, t) {
  const T = pred.times;
  if (!T.length) return null;
  if (t <= T[0]) return { x: pred.pts[0], y: pred.pts[1] };
  if (t >= T[T.length - 1]) return { x: pred.pts[2 * T.length - 2], y: pred.pts[2 * T.length - 1], after: true };
  let lo = 0, hi = T.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m; }
  const a = (t - T[lo]) / ((T[hi] - T[lo]) || 1);
  return { x: pred.pts[2 * lo] + (pred.pts[2 * hi] - pred.pts[2 * lo]) * a, y: pred.pts[2 * lo + 1] + (pred.pts[2 * hi + 1] - pred.pts[2 * lo + 1]) * a };
}

/** Rough Δv estimate to land from a predicted path (for the solver and the planner summary). */
export function landingCost(pred, world) {
  if (pred.end && pred.end.type === 'land') return 0;
  if (pred.end && pred.end.type === 'target') return pred.end.relV * 1.1 + 3;
  if (pred.closest.d < world.bodies[world.target].r * 8) return pred.closest.vSurf * 1.1 + 3;
  return Infinity;
}

/**
 * Automatic flight planning (beginner help): random search + local refinement over one- or
 * two-burn plans, scored as planned Δv + estimated landing Δv + distance to the landing site.
 * A generator: yields progress in [0,1] so the caller can spread the work over frames,
 * and returns { nodes, cost } (or null if nothing reaches the target).
 */
export function* searchPlan(world, s0, t0, { iters = 1600 } = {}) {
  const landed = s0.landed >= 0;
  const st = world.states(t0, new Float64Array(world.bodies.length * 4));
  const ref = landed ? s0.landed : dominantBody(world, st, s0.x, s0.y);
  const rb = world.bodies[ref];
  const vOrb = Math.sqrt(rb.mass / rb.r);
  const rnd = (a, b) => a + Math.random() * (b - a);
  const tb = world.bodies[world.target];
  const toNodes = (p) => {
    const n = [{ t: p.t1, dv: p.dv1, angle: p.a1, dvDone: 0, status: 'pending' }];
    if (p.dv2 > 0.5) n.push({ t: p.t1 + p.dt2, dv: p.dv2, angle: p.a2, dvDone: 0, status: 'pending' });
    return n;
  };
  const score = (p, base = 1 / 12) => {
    const pred = simulatePlan(world, s0, t0, toNodes(p), { horizon: 80, base, maxSteps: base < 1 / 20 ? 40000 : 7000 });
    const land = landingCost(pred, world);
    if (!isFinite(land)) return Infinity;
    let gap = 12;
    const e = pred.end;
    if (e && e.k === world.target && world.siteTheta != null) {
      const d = Math.atan2(Math.sin(e.th - world.siteTheta), Math.cos(e.th - world.siteTheta));
      gap = Math.abs(d) * tb.r * 0.12;
    }
    return p.dv1 + (p.dv2 > 0.5 ? p.dv2 : 0) + land + gap;
  };
  const sample = () => ({
    t1: t0 + (landed ? rnd(0.5, 45) : rnd(1, 40)),
    a1: landed ? rnd(-1.3, 1.3) : rnd(-Math.PI, Math.PI),
    dv1: landed ? rnd(0.8, 2.2) * vOrb : rnd(1, 50),
    dt2: rnd(2, 50), a2: rnd(-Math.PI, Math.PI), dv2: Math.random() < 0.4 ? rnd(1, 30) : 0,
  });
  let best = null, bestC = Infinity;
  const top = []; // best coarse candidates, re-checked at flight resolution at the end
  const keep = (p, c) => {
    if (!isFinite(c)) return;
    top.push({ p, c }); top.sort((a, b) => a.c - b.c); if (top.length > 10) top.pop();
  };
  const nRand = Math.round(iters * 0.6);
  for (let i = 0; i < iters; i++) {
    let p;
    if (i < nRand || !best) p = sample();
    else {
      const k = 1 - (i - nRand) / (iters - nRand + 1);
      p = {
        t1: Math.max(t0 + 0.5, best.t1 + rnd(-3, 3) * k), a1: best.a1 + rnd(-0.2, 0.2) * k,
        dv1: Math.max(1, best.dv1 + rnd(-5, 5) * k), dt2: Math.max(0.5, best.dt2 + rnd(-4, 4) * k),
        a2: best.a2 + rnd(-0.3, 0.3) * k, dv2: best.dv2 > 0.5 ? Math.max(0, best.dv2 + rnd(-3, 3) * k) : 0,
      };
    }
    const c = score(p);
    keep(p, c);
    if (c < bestC) { bestC = c; best = p; }
    if (i % 8 === 7) yield 0.9 * i / iters;
  }
  // the coarse step drifts from the real flight: re-score the finalists finely, then polish
  best = null; bestC = Infinity;
  for (let j = 0; j < top.length; j++) {
    const c = score(top[j].p, 1 / 60);
    if (c < bestC) { bestC = c; best = top[j].p; }
    yield 0.9 + 0.05 * j / top.length;
  }
  if (!best) return null;
  for (let i = 0; i < 60; i++) {
    const k = 1 - i / 60;
    const p = {
      ...best, t1: Math.max(t0 + 0.5, best.t1 + rnd(-0.5, 0.5) * k), a1: best.a1 + rnd(-0.03, 0.03) * k,
      dv1: Math.max(1, best.dv1 + rnd(-1, 1) * k), dv2: best.dv2 > 0.5 ? Math.max(0, best.dv2 + rnd(-1, 1) * k) : 0,
    };
    const c = score(p, 1 / 60);
    if (c < bestC) { bestC = c; best = p; }
    if (i % 4 === 3) yield 0.95 + 0.05 * i / 60;
  }
  const nodes = toNodes(best).map((n) => ({ ...n, t: Math.round(n.t * 100) / 100, dv: Math.round(n.dv * 100) / 100, angle: Math.round(n.angle * 1e4) / 1e4 }));
  return { nodes, cost: bestC };
}
