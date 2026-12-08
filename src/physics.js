// Pure physics shared by the game, the flight planner and the solver (tools/solve.mjs).
// Bodies ride analytic orbits ("on rails"); the ship is a point mass with a thruster.
// Planets and rocks carry a procedural terrain (radius as a function of angle) with flat pads.

export const G = 1;
export const THRUST_ACC = 70;   // u/s² at full throttle
export const LEG_H = 1.6;       // height of the ship's centre above the ground when landed
export const TURN_RATE = 2.4;   // rad/s (manual); hold modes turn at 1.2×
export const GROUND_TILT = 0.25; // max lean while standing on the ground (rad)
export const PAD_W = 10;        // landing pad width (world units)
const TAU = Math.PI * 2;

function rng(seed) {
  let s = Math.abs(Math.floor(seed)) % 2147483647 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}
const smooth = (e0, e1, x) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
const wrapPi = (a) => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };

function makeTerrain(def, i, extraPads) {
  const r = def.r;
  const N = Math.max(160, Math.min(900, Math.round(TAU * r / 1.0)));
  const rnd = rng(1000 + i * 7919 + Math.round(r * 13));
  const rough = def.rough ?? (def.kind === 'rock' ? 0.08 : 0.04);
  const h = new Float64Array(N);
  const comps = [];
  let norm = 0;
  for (let k = 2; k <= 40; k++) { const a = 1 / Math.pow(k, 1.05); comps.push([k, a, rnd() * TAU]); norm += a; }
  for (let j = 0; j < N; j++) {
    const th = j / N * TAU;
    let v = 0;
    for (const [k, a, p] of comps) v += a * Math.sin(k * th + p);
    h[j] = r * rough * 2.6 * v / norm;
  }
  // craters
  const nc = 2 + Math.floor(rnd() * 4);
  for (let c = 0; c < nc; c++) {
    const ca = rnd() * TAU, w = (3 + rnd() * 6) / r, depth = r * rough * (0.5 + rnd() * 0.7);
    for (let j = 0; j < N; j++) {
      const f = Math.abs(wrapPi(j / N * TAU - ca)) / w;
      if (f < 1) h[j] += depth * (f * f - 1);
      h[j] += depth * 0.35 * Math.exp(-(((f - 1) / 0.3) ** 2));
    }
  }
  // pads: explicit angles + extra (start site) + random ones
  const pads = [...(def.pads || []), ...extraPads];
  const nRand = def.padCount ?? (def.kind === 'rock' ? 1 : 2);
  for (let p = 0; p < nRand; p++) {
    for (let tries = 0; tries < 20; tries++) {
      const a = rnd() * TAU;
      if (pads.every((q) => Math.abs(wrapPi(q - a)) > 0.9)) { pads.push(a); break; }
    }
  }
  const half = (PAD_W / 2) / r;
  const padInfo = [];
  for (const a of pads) {
    const jc = Math.round(((a % TAU + TAU) % TAU) / TAU * N) % N;
    // pad height = local mean so it sits naturally in the landscape
    let base = 0, cnt = 0;
    for (let j = 0; j < N; j++) if (Math.abs(wrapPi(j / N * TAU - a)) < half * 1.5) { base += h[j]; cnt++; }
    base = cnt ? base / cnt : h[jc];
    for (let j = 0; j < N; j++) {
      const d = Math.abs(wrapPi(j / N * TAU - a));
      const k = 1 - smooth(half, half * 3, d);
      h[j] = h[j] * (1 - k) + base * k;
    }
    padInfo.push({ a, half });
  }
  const R = new Float64Array(N);
  let rMax = 0;
  for (let j = 0; j < N; j++) { R[j] = r + Math.max(-r * 0.12, h[j]); rMax = Math.max(rMax, R[j]); }
  return { N, R, pads: padInfo, rMax };
}

export function prepareBodies(defs, extraPads = {}) {
  const bodies = defs.map((d, i) => {
    const b = {
      i,
      name: d.name || `P${i}`,
      kind: d.kind || 'planet',
      r: d.r,
      mass: G * (d.g ?? 26) * d.r * d.r,
      pos: d.pos || null,
      orbit: d.orbit || null,
      omega: 0,
      rings: d.rings || 0,
      terrain: null,
      rMax: d.r,
    };
    if (b.kind !== 'star') {
      b.terrain = makeTerrain(d, i, extraPads[i] || []);
      b.rMax = b.terrain.rMax;
    }
    return b;
  });
  for (const b of bodies) {
    if (!b.orbit) continue;
    const o = b.orbit, dir = o.dir ?? 1;
    if (o.period) b.omega = dir * TAU / o.period;
    else {
      const cm = typeof o.center === 'number' ? bodies[o.center].mass : (o.centerMass ?? 0);
      b.omega = dir * Math.sqrt(G * cm / (o.radius ** 3));
    }
  }
  return bodies;
}

export function terrainR(b, th) {
  const T = b.terrain;
  if (!T) return b.r;
  let u = th / TAU; u -= Math.floor(u);
  const f = u * T.N, j = Math.floor(f), a = f - j;
  return T.R[j % T.N] * (1 - a) + T.R[(j + 1) % T.N] * a;
}

/** Ground slope (radians, absolute) around angle th, measured over the ship's footprint. */
export function terrainSlope(b, th) {
  if (!b.terrain) return 0;
  const R = terrainR(b, th);
  const d = 1.4 / R;
  return Math.abs(Math.atan((terrainR(b, th + d) - terrainR(b, th - d)) / (2 * d * R)));
}

export function padAt(b, th) {
  if (!b.terrain) return -1;
  return b.terrain.pads.findIndex((p) => Math.abs(wrapPi(th - p.a)) < p.half);
}

/** Fill state arrays (x,y,vx,vy per body) for time t. Bodies must be ordered parents first. */
export function bodyStates(bodies, t, out) {
  for (let k = 0; k < bodies.length; k++) {
    const b = bodies[k];
    const o = 4 * k;
    if (!b.orbit) {
      out[o] = b.pos[0]; out[o + 1] = b.pos[1]; out[o + 2] = 0; out[o + 3] = 0;
      continue;
    }
    const orb = b.orbit;
    let cx, cy, cvx, cvy;
    if (typeof orb.center === 'number') {
      const c = 4 * orb.center;
      cx = out[c]; cy = out[c + 1]; cvx = out[c + 2]; cvy = out[c + 3];
    } else {
      cx = orb.center[0]; cy = orb.center[1]; cvx = 0; cvy = 0;
    }
    const a = orb.phase + b.omega * t;
    const ca = Math.cos(a), sa = Math.sin(a);
    out[o] = cx + orb.radius * ca;
    out[o + 1] = cy + orb.radius * sa;
    out[o + 2] = cvx - orb.radius * b.omega * sa;
    out[o + 3] = cvy + orb.radius * b.omega * ca;
  }
  return out;
}

/** Gravity acceleration at (x,y), written into acc[0..1]. */
export function gravity(bodies, st, x, y, acc) {
  let ax = 0, ay = 0;
  for (let k = 0; k < bodies.length; k++) {
    const o = 4 * k;
    const dx = st[o] - x, dy = st[o + 1] - y;
    const r = bodies[k].r;
    const d2 = Math.max(dx * dx + dy * dy, r * r * 0.25);
    const inv = bodies[k].mass / (d2 * Math.sqrt(d2));
    ax += dx * inv; ay += dy * inv;
  }
  acc[0] = ax; acc[1] = ay;
}

export class World {
  constructor(level) {
    this.level = level;
    const extra = { [level.start]: [level.startSite ?? -Math.PI / 2] };
    this.bodies = prepareBodies(level.bodies, extra);
    this.st0 = new Float64Array(this.bodies.length * 4);
    this.st1 = new Float64Array(this.bodies.length * 4);
    this.acc = [0, 0];
    this.target = level.target;
    this.captureR = this.bodies[level.target].r * 3.2;
    this.bounds = this.computeBounds();
  }

  computeBounds() {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const st = this.states(0, this.st1);
    this.bodies.forEach((b, k) => {
      let cx = st[4 * k], cy = st[4 * k + 1], reach = b.rMax;
      if (b.orbit) {
        const o = b.orbit;
        if (typeof o.center === 'number') {
          cx = st[4 * o.center]; cy = st[4 * o.center + 1];
          const parent = this.bodies[o.center];
          if (parent.orbit) { const po = parent.orbit; const pc = typeof po.center === 'number' ? [st[4 * po.center], st[4 * po.center + 1]] : po.center; cx = pc[0]; cy = pc[1]; reach += po.radius; }
        } else { cx = o.center[0]; cy = o.center[1]; }
        reach += o.radius;
      }
      minX = Math.min(minX, cx - reach); maxX = Math.max(maxX, cx + reach);
      minY = Math.min(minY, cy - reach); maxY = Math.max(maxY, cy + reach);
    });
    const w = maxX - minX, h = maxY - minY;
    return { minX, minY, maxX, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, w, h, lost: Math.max(w, h) * 0.5 + 900 };
  }

  states(t, out = this.st0) { return bodyStates(this.bodies, t, out); }

  isLost(s) { return Math.hypot(s.x - this.bounds.cx, s.y - this.bounds.cy) > this.bounds.lost; }

  /** Ground contact (terrain + landing legs). Returns contact info or null. */
  contact(s, st) {
    for (let k = 0; k < this.bodies.length; k++) {
      const b = this.bodies[k], o = 4 * k;
      const dx = s.x - st[o], dy = s.y - st[o + 1];
      const lim = b.rMax + LEG_H;
      const d2 = dx * dx + dy * dy;
      if (d2 > lim * lim) continue;
      const d = Math.sqrt(d2) || 1e-6;
      const th = Math.atan2(dy, dx);
      const R = terrainR(b, th);
      if (d < R + LEG_H) return { k, th, d, R, nx: dx / d, ny: dy / d, rvx: s.vx - st[o + 2], rvy: s.vy - st[o + 3] };
    }
    return null;
  }

  /** Put a ship on the ground of body k at angle th, at time t. */
  placeLanded(s, k, th, t) {
    const st = this.states(t, this.st1), o = 4 * k;
    const R = terrainR(this.bodies[k], th) + LEG_H;
    s.x = st[o] + Math.cos(th) * R; s.y = st[o + 1] + Math.sin(th) * R;
    s.vx = st[o + 2]; s.vy = st[o + 3];
    s.landed = k; s.theta = th;
    return s;
  }

  /**
   * Advance the ship by dt with the given throttle (thrust along s.heading).
   * A landed ship rides its body until the thrust beats local gravity.
   * Returns ground-contact info after the step (or null).
   */
  step(s, t, dt, throttle = 0) {
    if (s.landed >= 0) {
      const k = s.landed, b = this.bodies[k];
      this.placeLanded(s, k, s.theta, t);
      let lift = false;
      if (throttle > 0) {
        const R = terrainR(b, s.theta) + LEG_H;
        const up = THRUST_ACC * throttle * Math.cos(s.heading - s.theta);
        lift = up > b.mass / (R * R) * 1.02;
      }
      if (!lift) { this.placeLanded(s, k, s.theta, t + dt); return null; }
      s.landed = -1;
    }
    const acc = this.acc;
    const tax = Math.cos(s.heading) * THRUST_ACC * throttle;
    const tay = Math.sin(s.heading) * THRUST_ACC * throttle;
    bodyStates(this.bodies, t, this.st0);
    gravity(this.bodies, this.st0, s.x, s.y, acc);
    s.vx += (acc[0] + tax) * dt * 0.5;
    s.vy += (acc[1] + tay) * dt * 0.5;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    bodyStates(this.bodies, t + dt, this.st0);
    gravity(this.bodies, this.st0, s.x, s.y, acc);
    s.vx += (acc[0] + tax) * dt * 0.5;
    s.vy += (acc[1] + tay) * dt * 0.5;
    return this.contact(s, this.st0);
  }

  /** Step size adapted to proximity: small near bodies, larger in open space. */
  adaptiveDt(s, t, base) {
    if (s.landed >= 0) return base * 3;
    const st = this.states(t, this.st1);
    let m = Infinity;
    for (let k = 0; k < this.bodies.length; k++) {
      const dx = st[4 * k] - s.x, dy = st[4 * k + 1] - s.y;
      const d = Math.sqrt(dx * dx + dy * dy) - this.bodies[k].rMax;
      m = Math.min(m, d / Math.max(this.bodies[k].r, 1));
    }
    if (m < 0.3) return base / 8;
    if (m < 1) return base / 4;
    if (m < 3) return base / 2;
    return base;
  }

  /** Nearest body surface: { k, alt, th, nx, ny, vr (radial speed), vt (tangential) }. */
  nearest(s, st) {
    let best = null;
    for (let k = 0; k < this.bodies.length; k++) {
      const o = 4 * k, b = this.bodies[k];
      const dx = s.x - st[o], dy = s.y - st[o + 1];
      const d = Math.hypot(dx, dy) || 1e-6;
      const th = Math.atan2(dy, dx);
      const alt = d - terrainR(b, th) - LEG_H;
      if (!best || alt / b.r < best.alt / this.bodies[best.k].r) {
        const nx = dx / d, ny = dy / d;
        const rvx = s.vx - st[o + 2], rvy = s.vy - st[o + 3];
        best = { k, alt, th, d, nx, ny, vr: rvx * nx + rvy * ny, vt: -rvx * ny + rvy * nx };
      }
    }
    return best;
  }

  relToTarget(s, st) {
    const k = this.target, o = 4 * k;
    const d = Math.hypot(s.x - st[o], s.y - st[o + 1]);
    const relV = Math.hypot(s.vx - st[o + 2], s.vy - st[o + 3]);
    return { d, relV, vesc: Math.sqrt(2 * this.bodies[k].mass / d) };
  }

  initialShip() {
    const L = this.level;
    const th = L.startSite ?? -Math.PI / 2;
    const s = { x: 0, y: 0, vx: 0, vy: 0, heading: th, landed: -1, theta: th };
    return this.placeLanded(s, L.start, th, 0);
  }
}

export { wrapPi };
