// Automatic landing (beginner "full auto" mode): steers and throttles the ship onto the target.
import { gravity, terrainR, wrapPi, THRUST_ACC, LEG_H, TURN_RATE } from './physics.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const _sA = new Float64Array(64), _sB = new Float64Array(64), _acc = [0, 0];

/** One control sub-step of length h: turns g.ship and returns the throttle. */
export function landingControl(g, h) {
  const w = g.world, s = g.ship, k = w.target, b = w.bodies[k], o = 4 * k;
  if (s.landed === k) return 0;
  const st = w.states(g.t, g.st);
  const px = s.x - st[o], py = s.y - st[o + 1];
  const vx = s.vx - st[o + 2], vy = s.vy - st[o + 3];
  // acceleration of the target frame (body on rails), by finite difference
  const e = 0.02, A = w.states(g.t + e, _sA), B = w.states(g.t - e, _sB);
  const afx = (A[o + 2] - B[o + 2]) / (2 * e), afy = (A[o + 3] - B[o + 3]) / (2 * e);
  gravity(w.bodies, st, s.x, s.y, _acc);
  const gx = _acc[0] - afx, gy = _acc[1] - afy, gl = Math.hypot(gx, gy);
  const d = Math.hypot(px, py) || 1, ux = px / d, uy = py / d, tx = -uy, ty = ux;
  const thS = Math.atan2(py, px);
  const alt = d - terrainR(b, thS) - LEG_H;
  const vr = vx * ux + vy * uy, vt = vx * tx + vy * ty;
  const aNet = Math.max(8, THRUST_ACC - gl);
  // landing spot: the preferred site, or a cheaper pad near where the ship will have stopped
  const R = b.r + 10;
  const thStop = thS + (vt * Math.abs(vt)) / (2 * 0.5 * aNet) / R;
  const cost = (th) => Math.abs(wrapPi(th - thStop)) * R + (th === w.siteTheta ? 0 : 25);
  let best = g.autoLandTh ?? w.siteTheta ?? thS;
  for (const c of [w.siteTheta, ...b.terrain.pads.map((q) => q.a)]) if (c != null && cost(c) < cost(best) - 15) best = c;
  g.autoLandTh = best;
  const arc = wrapPi(thS - best) * R;
  const lim = (dist, frac) => Math.sqrt(2 * frac * aNet * Math.max(0, dist));
  // allowed velocity bands (never accelerate towards the ground: the envelope is a speed limit)
  const band = (v, lo, hi) => (v < lo ? lo - v : v > hi ? hi - v : 0);
  const over = Math.abs(arc) < 3;
  const hoverAlt = over ? 0 : clamp(12 + Math.abs(arc) * 0.15, 12, 45);
  let ez;
  if (alt < hoverAlt) ez = Math.min(12, (hoverAlt - alt) * 1.2) - vr; // climb back to the hover height
  else if (over && alt < 25) ez = -Math.min(Math.max(2.5, lim(alt - 2, 0.45)), 2.5 + 0.7 * alt) - vr; // final descent
  else if (!over && alt - hoverAlt < 6) ez = -vr - 0.4 * (alt - hoverAlt); // hold the hover height
  else {
    const vmax = Math.max(4, Math.min(lim(alt - Math.max(hoverAlt, 15), 0.45), 4 + 0.8 * (alt - hoverAlt)));
    ez = band(vr, -vmax, 1);
  }
  // tangential: move towards the spot, no faster than what can still be braked
  const toward = -Math.sign(arc) * vt, dist = Math.abs(arc);
  const tmax = Math.min(lim(dist - 1, 0.35), 0.8 * dist + 0.3, 35), tmin = Math.min(tmax * 0.6, 10);
  const et = -Math.sign(arc) * (dist < 4 || alt < 25 ? tmax * 0.8 - toward : band(toward, tmin, tmax));
  const ex = ux * ez + tx * et, ey = uy * ez + ty * et;
  const err = Math.hypot(ex, ey);
  // bang-bang with hysteresis: coast while the error is small, then brake hard
  const near = alt < 25;
  if (!g.autoBurn && err > (near ? 1.2 : 3 + 0.08 * Math.hypot(vr, vt))) g.autoBurn = true;
  else if (g.autoBurn && err < (near ? 0.3 : 1)) g.autoBurn = false;
  const kp = near ? 2.5 : 6;
  let Tx = (g.autoBurn ? kp * ex : 0) - gx, Ty = (g.autoBurn ? kp * ey : 0) - gy;
  const hover = near || alt < hoverAlt + 5; // close to the ground gravity is always compensated
  if (!g.autoBurn && !hover) { Tx = ex; Ty = ey; } // just pre-orient
  const up = Math.atan2(uy, ux);
  const touchdown = alt < 7 && over;
  if (touchdown) {
    const Tu = Math.max(0, Tx * ux + Ty * uy), Tt = clamp(Tx * tx + Ty * ty, -6, 6);
    Tx = ux * Tu + tx * Tt; Ty = uy * Tu + ty * Tt;
  }
  const Tm = Math.hypot(Tx, Ty);
  let want = Tm > 0.3 ? Math.atan2(Ty, Tx) : up;
  if (alt < 25) want = up + clamp(wrapPi(want - up), -1.1, 1.1);
  if (touchdown) want = up + clamp(wrapPi(want - up), -0.25, 0.25);
  const mt = TURN_RATE * 1.2 * h;
  s.heading += clamp(wrapPi(want - s.heading), -mt, mt);
  if (!g.autoBurn && !hover) return 0;
  const herr = Math.abs(wrapPi(want - s.heading));
  if (herr > 0.5) return 0;
  return clamp(Tm * Math.cos(herr) / THRUST_ACC, 0, 1);
}

