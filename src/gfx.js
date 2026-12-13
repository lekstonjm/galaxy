// Vector drawing helpers + a tiny immediate-mode pointer UI, shared by the planner and the flight view.
import { terrainR, LEG_H } from './physics.js';

export const TAU = Math.PI * 2;
export const V = { ctx: null, W: 0, H: 0, U: 1 };
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, k) => a + (b - a) * k;
export const font = (px) => `bold ${Math.round(px * V.U)}px "Courier New", ui-monospace, monospace`;
export const fmtT = (t) => { const s = Math.max(0, Math.floor(t)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

// ------------------------------------------------------------------ pointer UI
// Widgets are re-registered every frame: { x, y, w, h, down(p), move(p), up(p) }.
// A pointer that goes down on a widget is captured by it until released.
// mapPoint: optional (x, y) -> [x, y] transform from screen to scene coordinates (CRT distortion).
export const ui = { widgets: [], caps: new Map(), background: null, wheel: null, onAnyDown: null, mapPoint: null };

export function uiBeginFrame() { ui.widgets = []; ui.background = null; ui.wheel = null; }

export function widget(w) { ui.widgets.push(w); return w; }

export function attachUI(el) {
  const pt = (e) => {
    const [x, y] = ui.mapPoint ? ui.mapPoint(e.clientX, e.clientY) : [e.clientX, e.clientY];
    return { x, y, id: e.pointerId };
  };
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    ui.onAnyDown && ui.onAnyDown();
    const p = pt(e);
    try { el.setPointerCapture(e.pointerId); } catch {}
    for (let i = ui.widgets.length - 1; i >= 0; i--) {
      const w = ui.widgets[i];
      const pad = w.pad || 0;
      if (p.x >= w.x - pad && p.x <= w.x + w.w + pad && p.y >= w.y - pad && p.y <= w.y + w.h + pad) {
        ui.caps.set(p.id, w); w.down && w.down(p); return;
      }
    }
    if (ui.background) { ui.caps.set(p.id, ui.background); ui.background.down && ui.background.down(p); }
  });
  el.addEventListener('pointermove', (e) => { const w = ui.caps.get(e.pointerId); if (w && w.move) w.move(pt(e)); });
  const end = (e) => { const w = ui.caps.get(e.pointerId); ui.caps.delete(e.pointerId); if (w && w.up) w.up(pt(e)); };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (!ui.wheel) return;
    const [x, y] = ui.mapPoint ? ui.mapPoint(e.clientX, e.clientY) : [e.clientX, e.clientY];
    ui.wheel({ deltaY: e.deltaY, clientX: x, clientY: y });
  }, { passive: false });
}

// ------------------------------------------------------------------ text & frames
export function text(str, x, y, size = 12, align = 'left', alpha = 1, base = 'alphabetic') {
  const c = V.ctx;
  c.font = font(size); c.textAlign = align; c.textBaseline = base;
  c.globalAlpha = alpha; c.fillText(str, x, y); c.globalAlpha = 1;
}

export function wrap(str, maxW, size) {
  const c = V.ctx;
  c.font = font(size);
  const lines = []; let cur = '';
  for (const w of str.split(' ')) {
    const t = cur ? cur + ' ' + w : w;
    if (c.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t;
  }
  if (cur) lines.push(cur);
  return lines;
}

function chamfer(x, y, w, h) {
  const c = V.ctx, k = Math.min(8 * V.U, h / 3);
  c.beginPath();
  c.moveTo(x + k, y); c.lineTo(x + w, y); c.lineTo(x + w, y + h - k);
  c.lineTo(x + w - k, y + h); c.lineTo(x, y + h); c.lineTo(x, y + k); c.closePath();
}

let clickSound = null, tickSound = null;
export function setClickSound(fn) { clickSound = fn; }
export function setTickSound(fn) { tickSound = fn; }

export function button(label, x, y, w, h, onTap, opts = {}) {
  const c = V.ctx;
  const { size = 12, alpha = 1, active = false, frame = true } = opts;
  if (frame) {
    c.globalAlpha = alpha; c.lineWidth = 1.5;
    chamfer(x, y, w, h); c.stroke();
    if (active) { c.globalAlpha = 0.22 * alpha; c.fill(); }
    c.globalAlpha = 1;
  }
  if (label) text(label, x + w / 2, y + h / 2 + 1, size, 'center', alpha, 'middle');
  widget({ x, y, w, h, pad: 6 * V.U, down: () => { clickSound && clickSound(); onTap(); } });
}

export function panel(x, y, w, h, alpha = 0.9) {
  const c = V.ctx;
  c.globalAlpha = alpha; c.fillStyle = '#000'; c.fillRect(x, y, w, h);
  c.globalAlpha = 1; c.fillStyle = '#fff'; c.lineWidth = 1.5;
  c.strokeRect(x, y, w, h);
  c.globalAlpha = 0.35; c.strokeRect(x + 4, y + 4, w - 8, h - 8); c.globalAlpha = 1;
}

/**
 * Jog slider: drag left/right to change the value by `perPx` per pixel (fine control),
 * plus −/+ buttons stepping by `step`.
 */
export function jog(label, valueStr, x, y, w, h, frac, onDelta, perPx, step, big) {
  const c = V.ctx, U = V.U;
  const bw = h;
  text(label, x, y - 4 * U, 9, 'left', 0.7);
  text(valueStr, x + w, y - 4 * U, 11, 'right', 1);
  // optional coarse buttons (« ») outside the fine ones (− +)
  if (big) {
    const bb = h * 1.15;
    button('«', x, y, bb, h, () => onDelta(-big.step), { size: 13 });
    button('»', x + w - bb, y, bb, h, () => onDelta(big.step), { size: 13 });
    if (big.label) text(big.label, x + w / 2, y + h + 9 * U, 7, 'center', 0.4);
    x += bb + 4 * U; w -= 2 * (bb + 4 * U);
  }
  button('−', x, y, bw, h, () => onDelta(-step), { size: 14 });
  button('+', x + w - bw, y, bw, h, () => onDelta(step), { size: 14 });
  const tx = x + bw + 6 * U, tw = w - 2 * bw - 12 * U;
  c.lineWidth = 1.2;
  c.globalAlpha = 0.6; c.strokeRect(tx, y + h * 0.3, tw, h * 0.4); c.globalAlpha = 1;
  if (frac != null) c.fillRect(tx, y + h * 0.3, tw * clamp(frac, 0, 1), h * 0.4);
  // ridges to suggest dragging
  c.globalAlpha = 0.3;
  c.beginPath();
  for (let i = 1; i < 12; i++) { const xx = tx + tw * i / 12; c.moveTo(xx, y + h * 0.15); c.lineTo(xx, y + h * 0.3); }
  c.stroke(); c.globalAlpha = 1;
  let lastX = 0;
  widget({
    x: tx, y, w: tw, h,
    down: (p) => { lastX = p.x; },
    move: (p) => { const d = p.x - lastX; lastX = p.x; if (d) { onDelta(d * perPx); tickSound && tickSound(); } },
  });
}

export function vecStar(x, y, r, filled) {
  const c = V.ctx;
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r;
    c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  c.closePath();
  if (filled) { c.globalAlpha = 0.85; c.fill(); c.globalAlpha = 1; }
  c.stroke();
}

export function dashedCircle(x, y, r, dash, alpha, off = 0) {
  const c = V.ctx;
  c.save(); c.globalAlpha = alpha; c.setLineDash(dash); c.lineDashOffset = off; c.lineWidth = 1.2;
  c.beginPath(); c.arc(x, y, Math.max(0.5, r), 0, TAU); c.stroke(); c.restore();
}

// ------------------------------------------------------------------ camera
export function makeCam() { return { x: 0, y: 0, s: 1, rot: 0, oy: 0, ox: 0 }; }

export function toScreen(cam, x, y) {
  const dx = x - cam.x, dy = y - cam.y;
  const c = Math.cos(cam.rot), s = Math.sin(cam.rot);
  return [(dx * c - dy * s) * cam.s + V.W / 2 + (cam.ox || 0), (dx * s + dy * c) * cam.s + V.H / 2 + cam.oy];
}

export function fromScreen(cam, sx, sy) {
  const rx = (sx - V.W / 2 - (cam.ox || 0)) / cam.s, ry = (sy - V.H / 2 - cam.oy) / cam.s;
  const c = Math.cos(-cam.rot), s = Math.sin(-cam.rot);
  return [rx * c - ry * s + cam.x, rx * s + ry * c + cam.y];
}

// ------------------------------------------------------------------ world objects
export function drawShip(x, y, a, thrust, z) {
  const c = V.ctx;
  c.save(); c.translate(x, y); c.rotate(a); c.lineWidth = 1.7;
  // lander: nose along +x, legs and engine at -x
  c.beginPath();
  c.moveTo(z * 1.2, 0); c.lineTo(z * 0.35, -z * 0.62); c.lineTo(-z * 0.45, -z * 0.55);
  c.lineTo(-z * 0.45, z * 0.55); c.lineTo(z * 0.35, z * 0.62); c.closePath(); c.stroke();
  c.beginPath();
  c.moveTo(-z * 0.3, -z * 0.55); c.lineTo(-z * 1.0, -z * 0.95);
  c.moveTo(-z * 0.3, z * 0.55); c.lineTo(-z * 1.0, z * 0.95);
  c.moveTo(-z * 1.0, -z * 1.2); c.lineTo(-z * 1.0, -z * 0.7);
  c.moveTo(-z * 1.0, z * 1.2); c.lineTo(-z * 1.0, z * 0.7);
  c.moveTo(-z * 0.45, -z * 0.22); c.lineTo(-z * 0.75, -z * 0.3); c.lineTo(-z * 0.75, z * 0.3); c.lineTo(-z * 0.45, z * 0.22);
  c.stroke();
  c.beginPath(); c.arc(z * 0.35, 0, z * 0.2, 0, TAU); c.stroke();
  if (thrust > 0.02) {
    const l = z * (0.6 + thrust * 2.4) * (0.8 + Math.random() * 0.4);
    c.beginPath();
    c.moveTo(-z * 0.75, -z * 0.25); c.lineTo(-z * 0.75 - l, (Math.random() - 0.5) * z * 0.3); c.lineTo(-z * 0.75, z * 0.25);
    c.moveTo(-z * 0.75, -z * 0.1); c.lineTo(-z * 0.75 - l * 0.55, 0); c.lineTo(-z * 0.75, z * 0.1);
    c.stroke();
  }
  c.restore();
}

/** Ship drawing size in px: real size when zoomed in, a minimum readable size otherwise. */
export const shipPx = (cam) => Math.max(LEG_H * 0.95 * cam.s, 8 * V.U);

export function drawBody(b, x, y, cam, time, bx, by) {
  const c = V.ctx;
  const rs = b.r * cam.s;
  c.lineWidth = 1.6;
  if (rs < 0.8) { c.fillRect(x - 1, y - 1, 2, 2); return; }
  if (b.kind === 'star') {
    c.beginPath(); c.arc(x, y, rs, 0, TAU); c.stroke();
    c.globalAlpha = 0.55;
    c.beginPath(); c.arc(x, y, rs * 0.7, 0, TAU); c.stroke();
    for (let i = 0; i < 16; i++) {
      const a = i / 16 * TAU + time * 0.1, l = 1.15 + 0.25 * (0.5 + 0.5 * Math.sin(time * 3 + i * 1.7));
      c.beginPath(); c.moveTo(x + Math.cos(a) * rs * 1.08, y + Math.sin(a) * rs * 1.08); c.lineTo(x + Math.cos(a) * rs * l, y + Math.sin(a) * rs * l); c.stroke();
    }
    c.globalAlpha = 1;
    return;
  }
  const T = b.terrain;
  // terrain outline (in world space so the camera rotation applies)
  const step = rs > 600 ? 1 : rs > 150 ? 2 : rs > 50 ? 4 : 8;
  c.beginPath();
  for (let j = 0; j <= T.N; j += step) {
    const th = (j % T.N) / T.N * TAU, R = T.R[j % T.N];
    const [sx, sy] = toScreen(cam, bx + Math.cos(th) * R, by + Math.sin(th) * R);
    if (j === 0) c.moveTo(sx, sy); else c.lineTo(sx, sy);
  }
  c.closePath(); c.stroke();
  // inner wireframe (static parallels/meridians)
  if (rs > 6) {
    c.save();
    c.beginPath(); c.arc(x, y, rs * 0.9, 0, TAU); c.clip();
    c.globalAlpha = b.kind === 'rock' ? 0.2 : 0.3; c.lineWidth = 1;
    const rot = cam.rot;
    for (const k of [-0.6, 0, 0.6]) {
      const hw = Math.sqrt(1 - k * k) * rs * 0.9;
      c.beginPath(); c.ellipse(x - Math.sin(rot) * k * rs * 0.9, y + Math.cos(rot) * k * rs * 0.9, hw, hw * 0.16, rot, 0, TAU); c.stroke();
    }
    c.beginPath(); c.ellipse(x, y, rs * 0.38, rs * 0.9, rot, 0, TAU); c.stroke();
    c.restore();
  }
  // pads
  c.lineWidth = 2.6;
  for (const p of T.pads) {
    const R = terrainR(b, p.a) + 0.25;
    const a0 = p.a - p.half, a1 = p.a + p.half;
    const [x0, y0] = toScreen(cam, bx + Math.cos(a0) * R, by + Math.sin(a0) * R);
    const [x1, y1] = toScreen(cam, bx + Math.cos(a1) * R, by + Math.sin(a1) * R);
    c.globalAlpha = 0.95;
    c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
    if (rs > 120) {
      // beacons
      const blink = 0.4 + 0.6 * (Math.sin(time * 4 + p.a * 5) > 0);
      c.lineWidth = 1.2; c.globalAlpha = blink;
      for (const [xx, yy, a] of [[x0, y0, a0], [x1, y1, a1]]) {
        const nx = Math.cos(a + cam.rot), ny = Math.sin(a + cam.rot), l = Math.min(14, 1.8 * cam.s);
        c.beginPath(); c.moveTo(xx, yy); c.lineTo(xx + nx * l, yy + ny * l); c.stroke();
        c.beginPath(); c.arc(xx + nx * l, yy + ny * l, 2, 0, TAU); c.stroke();
      }
      c.lineWidth = 2.6;
    }
    c.globalAlpha = 1;
    if (rs > 300) {
      const [lx, ly] = toScreen(cam, bx + Math.cos(p.a) * (R + 5), by + Math.sin(p.a) * (R + 5));
      text('PISTE', lx, ly, 8, 'center', 0.6, 'middle');
    }
  }
  if (b.rings && rs < 300) {
    c.lineWidth = 1.2; c.globalAlpha = 0.65;
    for (let i = 0; i < b.rings; i++) {
      c.beginPath(); c.ellipse(x, y, rs * (1.55 + i * 0.25), rs * (0.36 + i * 0.06), -0.35 + cam.rot, 0.06 * Math.PI, 0.94 * Math.PI, true); c.stroke();
    }
    c.globalAlpha = 1;
  }
}

/** Bodies, their orbits and the target marker at time t. */
export function drawSystem(world, t, cam, time, opts = {}) {
  const c = V.ctx;
  const st = world.states(t, new Float64Array(world.bodies.length * 4));
  world.bodies.forEach((b) => {
    if (!b.orbit) return;
    const o = b.orbit;
    const ctr = typeof o.center === 'number' ? [st[4 * o.center], st[4 * o.center + 1]] : o.center;
    const [x, y] = toScreen(cam, ctr[0], ctr[1]);
    dashedCircle(x, y, o.radius * cam.s, [1, 7], 0.22);
  });
  world.bodies.forEach((b, k) => {
    const bx = st[4 * k], by = st[4 * k + 1];
    const [x, y] = toScreen(cam, bx, by);
    const rs = b.rMax * cam.s;
    if (x + rs * 1.8 < -50 || x - rs * 1.8 > V.W + 50 || y + rs * 1.8 < -50 || y - rs * 1.8 > V.H + 50) return;
    drawBody(b, x, y, cam, time, bx, by);
    if (k === world.target && !opts.hideTarget) {
      const q = Math.max(b.rMax * cam.s + 10, 18), l = 8;
      c.lineWidth = 1.5; c.beginPath();
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        c.moveTo(x + sx * q, y + sy * (q - l)); c.lineTo(x + sx * q, y + sy * q); c.lineTo(x + sx * (q - l), y + sy * q);
      }
      c.stroke();
      if (q < V.H * 0.4) text('CIBLE', x, y - q - 6, 10, 'center', 0.9);
    } else if (b.kind !== 'rock' && b.r * cam.s > 6 && b.r * cam.s < V.H * 0.4) {
      text(opts.labelStart && k === world.level.start ? 'ORIGINE' : b.name, x, y + b.rMax * cam.s + 13, 9, 'center', 0.5);
    }
  });
  return st;
}

/** Dotted predicted path; burn segments drawn solid. */
export function drawPath(cam, pred, { dash = [2.5, 6], alpha = 0.95, time = 0, fade = true, width = 1.5 } = {}) {
  const c = V.ctx;
  const p = pred.pts, n = p.length;
  if (n < 4) return;
  c.save();
  c.lineWidth = width;
  c.setLineDash(dash); c.lineDashOffset = -time * 14;
  const chunks = 6;
  for (let k = 0; k < chunks; k++) {
    const a = Math.floor(k * n / chunks / 2) * 2, b = Math.min(n, Math.floor((k + 1) * n / chunks / 2) * 2 + 2);
    c.globalAlpha = fade ? alpha * (1 - k * 0.12) : alpha;
    c.beginPath();
    for (let i = a; i < b; i += 2) { const [x, y] = toScreen(cam, p[i], p[i + 1]); if (i === a) c.moveTo(x, y); else c.lineTo(x, y); }
    c.stroke();
  }
  // burns: solid
  c.setLineDash([]); c.lineWidth = width + 1.2; c.globalAlpha = alpha;
  const B = pred.burning;
  c.beginPath();
  let on = false;
  for (let i = 1; i < B.length; i++) {
    if (B[i]) {
      const [x0, y0] = toScreen(cam, p[2 * i - 2], p[2 * i - 1]);
      const [x1, y1] = toScreen(cam, p[2 * i], p[2 * i + 1]);
      if (!on) c.moveTo(x0, y0);
      c.lineTo(x1, y1); on = true;
    } else on = false;
  }
  c.stroke();
  c.restore();
}

export function drawFlybys(cam, pred, world, time) {
  const c = V.ctx;
  c.lineWidth = 1.2;
  for (const f of pred.fly) {
    const b = world.bodies[f.k];
    if (f.minD > b.r * 5) continue;
    const [gx, gy] = toScreen(cam, f.gx, f.gy);
    const [px, py] = toScreen(cam, f.px, f.py);
    if (b.orbit) dashedCircle(gx, gy, b.r * cam.s, [4, 4], 0.6, time * 10);
    c.globalAlpha = 0.9;
    c.beginPath(); c.arc(px, py, 3, 0, TAU); c.stroke();
    if (b.orbit && Math.abs(f.gain) > 0.4 && !f.open) {
      const dx = px - gx, dy = py - gy, d = Math.hypot(dx, dy) || 1;
      text(`FRONDE ${f.gain > 0 ? '+' : ''}${f.gain.toFixed(1)}`, px + dx / d * 16, py + dy / d * 16 + 4, 10, dx >= 0 ? 'left' : 'right', 0.95);
    }
    c.globalAlpha = 1;
  }
}

/** End-of-prediction marker with landing-site info. Returns a short status string. */
export function drawPathEnd(cam, pred, world, tNow, labels = true) {
  const c = V.ctx, e = pred.end;
  if (!e) return null;
  const [x, y] = toScreen(cam, e.x, e.y);
  const dt = `T-${Math.max(0, e.t - tNow).toFixed(0)}S`;
  c.lineWidth = 1.6; c.globalAlpha = 0.95;
  let msg;
  if (e.type === 'impact' || e.type === 'target') {
    const z = 7;
    c.beginPath(); c.moveTo(x - z, y - z); c.lineTo(x + z, y + z); c.moveTo(x + z, y - z); c.lineTo(x - z, y + z); c.stroke();
    const site = e.star ? 'ETOILE' : `${e.pad >= 0 ? 'PISTE' : 'HORS PISTE'} PENTE ${(e.slope * 57.3).toFixed(0)}°`;
    msg = e.type === 'target' ? `CONTACT CIBLE ${dt} ${e.relV.toFixed(0)} U/S` : `IMPACT ${world.bodies[e.k].name} ${dt}`;
    if (labels) text(msg, x + 10, y - 10, 10, 'left', 0.9);
    if (labels && e.type === 'target') text(site + siteGapLabel(world, e), x + 10, y + 4, 9, 'left', 0.7);
  } else if (e.type === 'land') {
    c.beginPath(); c.arc(x, y, 7, 0, TAU); c.stroke();
    c.beginPath(); c.arc(x, y, 2, 0, TAU); c.stroke();
    msg = `POSE ${dt}${e.k === world.target ? siteGapLabel(world, e) : ''}`;
    if (labels) text(msg, x + 10, y - 10, 10, 'left', 0.9);
  } else if (e.type === 'lost') {
    msg = 'PERDU DANS LE VIDE';
    text(msg, x + 10, y - 10, 10, 'left', 0.7);
  }
  c.globalAlpha = 1;
  return msg;
}

/** Signed distance along the surface between a contact point and the chosen landing site. */
export function siteGap(world, th) {
  if (world.siteTheta == null) return null;
  const b = world.bodies[world.target];
  let d = th - world.siteTheta;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  return d * terrainR(b, world.siteTheta);
}
function siteGapLabel(world, e) {
  const g = siteGap(world, e.th);
  if (g == null) return '';
  return Math.abs(g) < 5 ? '  SUR LE SITE' : `  SITE A ${Math.abs(g).toFixed(0)} U`;
}

/** Landing-site marker on the target surface (flag + chevron), at body position (bx, by). */
export function drawSite(cam, world, bx, by, time, label = true) {
  if (world.siteTheta == null) return;
  const c = V.ctx;
  const b = world.bodies[world.target], th = world.siteTheta;
  const R = terrainR(b, th);
  const [gx, gy] = toScreen(cam, bx + Math.cos(th) * R, by + Math.sin(th) * R);
  const a = th + cam.rot;                       // outward direction on screen
  const nx = Math.cos(a), ny = Math.sin(a);
  const L = Math.max(16, Math.min(40, 4 * cam.s)) * V.U;
  const blink = 0.6 + 0.4 * Math.sin(time * 5);
  c.lineWidth = 1.6; c.globalAlpha = blink;
  c.beginPath(); c.moveTo(gx, gy); c.lineTo(gx + nx * L, gy + ny * L); c.stroke();
  // flag
  const tx = -ny, ty = nx;
  c.beginPath();
  c.moveTo(gx + nx * L, gy + ny * L);
  c.lineTo(gx + nx * (L - 4) + tx * 8, gy + ny * (L - 4) + ty * 8);
  c.lineTo(gx + nx * (L - 8), gy + ny * (L - 8));
  c.stroke();
  // chevron pointing down to the ground
  const k = L + 6;
  c.beginPath();
  c.moveTo(gx + nx * (k + 6) + tx * 5, gy + ny * (k + 6) + ty * 5);
  c.lineTo(gx + nx * k, gy + ny * k);
  c.lineTo(gx + nx * (k + 6) - tx * 5, gy + ny * (k + 6) - ty * 5);
  c.stroke();
  c.globalAlpha = 1;
  if (label) text('SITE', gx + nx * (k + 16), gy + ny * (k + 16) + 3, 9, 'center', 0.9);
}
