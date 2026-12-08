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
