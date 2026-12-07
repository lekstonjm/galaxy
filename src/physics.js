// Pure physics: on-rails bodies + a point-mass ship. Shared by the game and the solver (tools/solve.mjs).

export const G = 1;
export const THRUST_ACC = 12;      // u/s² at full throttle
export const SIM_DT = 1 / 240;     // in-game fixed step

export function prepareBodies(defs) {
  return defs.map((d, i) => {
    const b = {
      i,
      name: d.name || `P${i}`,
      kind: d.kind || 'planet',
      r: d.r,
      mass: G * (d.g ?? 30) * d.r * d.r,
      pos: d.pos || null,
      orbit: d.orbit || null,
      omega: 0,
      spin: d.spin ?? (0.2 + (i * 0.37) % 0.5),
      rings: d.rings || 0,
    };
    return b;
  }).map((b, _, arr) => {
    if (b.orbit) {
      const o = b.orbit;
      const dir = o.dir ?? 1;
      if (o.period) b.omega = dir * 2 * Math.PI / o.period;
      else {
        const cm = typeof o.center === 'number' ? arr[o.center].mass : (o.centerMass ?? 0);
        b.omega = dir * Math.sqrt(G * cm / (o.radius ** 3));
      }
    }
    return b;
  });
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

/** Gravity acceleration at (x,y). Writes into acc[0..1]; returns index of a body hit, or -1. */
export function gravity(bodies, st, x, y, acc) {
  let ax = 0, ay = 0, hit = -1;
  for (let k = 0; k < bodies.length; k++) {
    const o = 4 * k;
    const dx = st[o] - x, dy = st[o + 1] - y;
    const d2 = dx * dx + dy * dy;
    const r = bodies[k].r;
    if (d2 < r * r) hit = k;
    const d2s = Math.max(d2, r * r * 0.25);
    const inv = bodies[k].mass / (d2s * Math.sqrt(d2s));
    ax += dx * inv; ay += dy * inv;
  }
  acc[0] = ax; acc[1] = ay;
  return hit;
}

/**
 * A world bundles bodies + scratch buffers. step() advances a ship {x,y,vx,vy} by dt with
 * an extra acceleration (thrust) using velocity-Verlet. Returns hit body index or -1.
 */
export class World {
  constructor(level) {
    this.level = level;
    this.bodies = prepareBodies(level.bodies);
    this.st0 = new Float64Array(this.bodies.length * 4);
    this.st1 = new Float64Array(this.bodies.length * 4);
    this.acc = [0, 0];
    this.target = level.target;
    this.captureR = level.captureR ?? this.bodies[level.target].r * 3.2;
  }
  states(t, out = this.st0) { return bodyStates(this.bodies, t, out); }

  step(s, t, dt, tax = 0, tay = 0) {
    const acc = this.acc;
    bodyStates(this.bodies, t, this.st0);
    gravity(this.bodies, this.st0, s.x, s.y, acc);
    s.vx += (acc[0] + tax) * dt * 0.5;
    s.vy += (acc[1] + tay) * dt * 0.5;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    bodyStates(this.bodies, t + dt, this.st0);
    const hit = gravity(this.bodies, this.st0, s.x, s.y, acc);
    s.vx += (acc[0] + tax) * dt * 0.5;
    s.vy += (acc[1] + tay) * dt * 0.5;
    return hit;
  }

  /** Step size adapted to proximity: small near bodies, larger in open space. */
  adaptiveDt(s, t, base) {
    const st = this.states(t, this.st1);
    let m = Infinity;
    for (let k = 0; k < this.bodies.length; k++) {
      const dx = st[4 * k] - s.x, dy = st[4 * k + 1] - s.y;
      const d = Math.sqrt(dx * dx + dy * dy) - this.bodies[k].r;
      m = Math.min(m, d / Math.max(this.bodies[k].r, 1));
    }
    if (m < 0.6) return base / 6;
    if (m < 2) return base / 3;
    if (m < 5) return base / 1.5;
    return base;
  }

  /** Capture test: inside capture radius and gravitationally bound to the target. */
  captureInfo(s, st) {
    const k = this.target, o = 4 * k;
    const dx = s.x - st[o], dy = s.y - st[o + 1];
    const d = Math.sqrt(dx * dx + dy * dy);
    const rvx = s.vx - st[o + 2], rvy = s.vy - st[o + 3];
    const v2 = rvx * rvx + rvy * rvy;
    const energy = 0.5 * v2 - this.bodies[k].mass / d;
    const vesc = Math.sqrt(2 * this.bodies[k].mass / d);
    return { d, relV: Math.sqrt(v2), vesc, energy, inside: d < this.captureR, captured: d < this.captureR && energy < 0 };
  }

  /**
   * Parking orbit: the ship rides a locked circular orbit around the start body until the
   * first burn releases it to full physics. Returns ship state at time t.
   */
  parkState(t) {
    const L = this.level;
    const st = this.states(t, this.st1);
    const k = L.start, o = 4 * k;
    const b = this.bodies[k];
    const alt = L.startAlt ?? b.r * 1.8;
    const dir = L.startDir ?? 1;
    const v = Math.sqrt(b.mass / alt);
    const ang = (L.startAngle ?? -Math.PI / 2) + dir * (v / alt) * t;
    const s = {
      x: st[o] + Math.cos(ang) * alt,
      y: st[o + 1] + Math.sin(ang) * alt,
      vx: st[o + 2] - Math.sin(ang) * v * dir,
      vy: st[o + 3] + Math.cos(ang) * v * dir,
    };
    s.heading = Math.atan2(s.vy - st[o + 3], s.vx - st[o + 2]);
    return s;
  }

  initialShip() { return this.parkState(0); }
}
