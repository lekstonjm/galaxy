import { World, THRUST_ACC } from './physics.js';
import { LEVELS } from './levels.js';
import { Input } from './input.js';
import { CRT } from './crt.js';
import { Sfx } from './audio.js';

// ---------------------------------------------------------------- persistence
const SAVE_KEY = 'fronde.v1';
const save = (() => {
  const def = { best: {}, settings: { sensitivity: 1, invertThrust: false, invertTurn: false, fx: 0, sound: true } };
  try { const s = JSON.parse(localStorage.getItem(SAVE_KEY)); return { ...def, ...s, settings: { ...def.settings, ...(s && s.settings) } }; }
  catch { return def; }
})();
const persist = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch {} };
const S = save.settings;

// ---------------------------------------------------------------- setup
const glCanvas = document.getElementById('screen');
const scene = document.createElement('canvas');
const ctx = scene.getContext('2d');
let crt = null;
try { crt = new CRT(glCanvas, scene); if (!crt.ok) crt = null; } catch (e) { console.warn('CRT disabled', e); crt = null; }
if (!crt) { glCanvas.replaceWith(scene); scene.id = 'screen'; scene.classList.add('nogl'); }

const input = new Input(S);
const sfx = new Sfx();
sfx.setMuted(!S.sound);

let W = 0, H = 0, DPR = 1, U = 1;
function resize() {
  W = innerWidth; H = innerHeight;
  DPR = Math.min(devicePixelRatio || 1, 2);
  const maxPx = 2.2e6;
  if (W * H * DPR * DPR > maxPx) DPR = Math.sqrt(maxPx / (W * H));
  const pw = Math.round(W * DPR), ph = Math.round(H * DPR);
  scene.width = pw; scene.height = ph;
  if (crt) { glCanvas.width = pw; glCanvas.height = ph; crt.resize(pw, ph); }
  U = Math.max(0.8, Math.min(W, H) / 380);
}
addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------- helpers
const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, k) => a + (b - a) * k;
const font = (px, bold = true) => `${bold ? 'bold ' : ''}${Math.round(px * U)}px "Courier New", ui-monospace, monospace`;

function stars(dv, par) { return dv <= par ? 3 : dv <= par * 2 ? 2 : 1; }

function text(str, x, y, size = 12, align = 'left', alpha = 1, base = 'alphabetic') {
  ctx.font = font(size);
  ctx.textAlign = align;
  ctx.textBaseline = base;
  ctx.globalAlpha = alpha;
  ctx.fillText(str, x, y);
  ctx.globalAlpha = 1;
}

function wrap(str, maxW, size) {
  ctx.font = font(size);
  const words = str.split(' ');
  const lines = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? cur + ' ' + w : w;
    if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t;
  }
  if (cur) lines.push(cur);
  return lines;
}

function vecStar(x, y, r, filled) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5;
    const rr = i % 2 ? r * 0.45 : r;
    ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
  if (filled) { ctx.globalAlpha = 0.85; ctx.fill(); ctx.globalAlpha = 1; }
  ctx.stroke();
}

// ---------------------------------------------------------------- UI buttons (drawn in the vector scene)
let buttons = [];
function button(label, x, y, w, h, onTap, opts = {}) {
  const { size = 13, alpha = 1, active = false } = opts;
  ctx.globalAlpha = alpha;
  ctx.lineWidth = 1.5;
  // chamfered vector frame
  const c = Math.min(8 * U, h / 3);
  ctx.beginPath();
  ctx.moveTo(x + c, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + h - c);
  ctx.lineTo(x + w - c, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + c); ctx.closePath();
  ctx.stroke();
  if (active) { ctx.globalAlpha = 0.18 * alpha; ctx.fill(); }
  ctx.globalAlpha = 1;
  if (label) text(label, x + w / 2, y + h / 2 + 1, size, 'center', alpha, 'middle');
  buttons.push({ x, y, w, h, onTap });
}

// touch pads (fallback when no tilt sensor)
const pads = new Map(); // pointerId -> zone
function padZones() {
  const r = 34 * U, m = 18 * U;
  return [
    { id: 'left', x: m + r, y: H - m - r, r, turn: -1 },
    { id: 'right', x: m + r * 3.4, y: H - m - r, r, turn: 1 },
    { id: 'up', x: W - m - r, y: H - m - r * 3.4, r, thrust: 1 },
    { id: 'down', x: W - m - r, y: H - m - r, r, thrust: -1 },
  ];
}
function padAt(x, y) {
  for (const z of padZones()) if (Math.hypot(x - z.x, y - z.y) < z.r * 1.25) return z;
  return null;
}
function updatePads() {
  let thrust = 0, turn = 0;
  for (const z of pads.values()) { if (z.thrust) thrust = z.thrust; if (z.turn) turn = z.turn; }
  input.touch.thrust = thrust; input.touch.turn = turn;
}
const coarse = matchMedia('(pointer: coarse)');
const showPads = () => state === 'play' && (S.forcePads || (coarse.matches && !input.tiltSeen));

const surface = crt ? glCanvas : scene;
surface.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  sfx.unlock();
  const x = e.clientX, y = e.clientY;
  if (showPads()) {
    const z = padAt(x, y);
    if (z) { pads.set(e.pointerId, z); updatePads(); return; }
  }
  for (let i = buttons.length - 1; i >= 0; i--) {
    const b = buttons[i];
    if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) { sfx.beep(1200, 0.04); b.onTap(); return; }
  }
  if (onBackgroundTap) onBackgroundTap();
});
const endPad = (e) => { if (pads.delete(e.pointerId)) updatePads(); };
surface.addEventListener('pointerup', endPad);
surface.addEventListener('pointercancel', endPad);
surface.addEventListener('pointermove', (e) => {
  if (!pads.has(e.pointerId)) return;
  const z = padAt(e.clientX, e.clientY);
  if (z) pads.set(e.pointerId, z); else pads.delete(e.pointerId);
  updatePads();
});
let onBackgroundTap = null;

addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  sfx.unlock();
  if (state === 'title' && (k === 'enter' || k === ' ')) startFromTitle();
  else if (state === 'play') {
    if (k === 'escape' || k === 'p') pauseGame();
    else if (k === 'r') startLevel(game.li);
    else if (k === 't' || k === 'tab') { e.preventDefault(); cycleWarp(); }
    else if (k === 'c') input.calibrate();
  } else if (state === 'pause' && (k === 'escape' || k === 'p')) state = 'play';
  else if (state === 'brief' && (k === 'enter' || k === ' ')) beginFlight();
  else if (state === 'end') {
    if (k === 'r') startLevel(game.li);
    else if (k === 'enter' || k === ' ') nextOrRetry();
    else if (k === 'escape') state = 'select';
  } else if ((state === 'select' || state === 'settings') && k === 'escape') state = state === 'settings' ? settingsBack : 'title';
});

// ---------------------------------------------------------------- background starfield
const starfield = Array.from({ length: 140 }, () => ({ x: Math.random(), y: Math.random(), z: 0.2 + Math.random() * 0.8 }));

// ---------------------------------------------------------------- game state
let state = 'title';
let settingsBack = 'select';
let game = null;
let fx = { glitch: 0, flash: 0 };
const WARPS = [1, 2, 4, 8];

function startFromTitle() {
  sfx.unlock();
  input.enableTilt();
  const el = document.documentElement;
  if (matchMedia('(pointer: coarse)').matches && el.requestFullscreen && !document.fullscreenElement) {
    el.requestFullscreen().then(() => screen.orientation?.lock?.('landscape').catch(() => {})).catch(() => {});
  }
  state = 'select';
  fx.glitch = 0.6;
}

function unlocked(i) { return i === 0 || save.best[i - 1] != null || save.best[i] != null; }

function startLevel(li) {
  const L = LEVELS[li];
  const world = new World(L);
  const ship = world.initialShip();
  // level bounds for the camera and the "lost in space" test
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const st = world.states(0);
  world.bodies.forEach((b, k) => {
    let rx = st[4 * k], ry = st[4 * k + 1], reach = b.r;
    if (b.orbit) { const o = b.orbit; const c = typeof o.center === 'number' ? [st[4 * o.center], st[4 * o.center + 1]] : o.center; rx = c[0]; ry = c[1]; reach = o.radius + b.r + (typeof o.center === 'number' && world.bodies[o.center].orbit ? world.bodies[o.center].orbit.radius : 0); }
    minX = Math.min(minX, rx - reach); maxX = Math.max(maxX, rx + reach);
    minY = Math.min(minY, ry - reach); maxY = Math.max(maxY, ry + reach);
  });
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  game = {
    li, L, world, ship,
    t: 0, parked: true, headingOffset: 0,
    fuel: L.fuel, used: 0,
    warp: 1, capHold: 0,
    trail: [], trailTimer: 0,
    pred: null, predTimer: 0,
    bounds: { cx, cy, w: maxX - minX, h: maxY - minY, lost: Math.max(maxX - minX, maxY - minY) * 0.5 + 900 },
    cam: { x: cx, y: cy, s: Math.min(W / (maxX - minX + 100), H / (maxY - minY + 100)) },
    thrustVis: 0, result: null, endTimer: 0, msgTime: 0,
  };
  state = 'brief';
}

let calibTimer = 0;
function beginFlight() {
  state = 'calib';
  calibTimer = 1.4;
}

function pauseGame() { if (state === 'play') state = 'pause'; }

function cycleWarp() {
  const i = WARPS.indexOf(game.warp);
  game.warp = WARPS[(i + 1) % WARPS.length];
  fx.glitch = Math.max(fx.glitch, 0.25);
}

function nextOrRetry() {
  if (game.result.ok && game.li + 1 < LEVELS.length) startLevel(game.li + 1);
  else startLevel(game.li);
}

function endLevel(ok, reason) {
  if (game.result) return;
  const dv = game.used;
  game.result = { ok, reason, dv, stars: ok ? stars(dv, game.L.par) : 0, record: false };
  if (ok) {
    const prev = save.best[game.li];
    if (prev == null || dv < prev) { save.best[game.li] = Math.round(dv * 10) / 10; game.result.record = prev != null; persist(); }
    sfx.win(); fx.flash = 0.6;
  } else {
    sfx.crash(); sfx.lose(); fx.glitch = 1;
  }
  sfx.engine(0);
  game.endTimer = 0;
}

// ---------------------------------------------------------------- simulation
function updateGame(dt) {
  const g = game;
  input.update();
  const w = g.world;
  let thrust = g.result ? 0 : input.thrust;
  const turn = g.result ? 0 : input.turn;
  if (g.fuel - g.used <= 0) thrust = 0;
  if (thrust !== 0 && g.warp > 1) g.warp = 1; // burns always happen at real time

  // rotation in real time
  if (g.parked) g.headingOffset += turn * 2.6 * dt;
  else g.ship.heading += turn * 2.6 * dt;

  if (thrust !== 0 && g.parked) {
    // release from the parking orbit
    const p = w.parkState(g.t);
    g.ship = { ...p, heading: p.heading + g.headingOffset };
    g.parked = false;
  }

  let gdt = Math.min(dt, 1 / 20) * (g.result ? 0.35 : g.warp);
  if (g.parked) {
    g.t += gdt;
    const p = w.parkState(g.t);
    g.ship = { ...p, heading: p.heading + g.headingOffset };
  } else if (!g.result || g.result.ok) {
    const s = g.ship;
    while (gdt > 1e-6) {
      const h = Math.min(gdt, w.adaptiveDt(s, g.t, 1 / 120));
      let ax = 0, ay = 0;
      if (thrust !== 0) {
        const remaining = g.fuel - g.used;
        let a = THRUST_ACC * thrust;
        if (Math.abs(a) * h > remaining) a = Math.sign(a) * remaining / h;
        ax = Math.cos(s.heading) * a; ay = Math.sin(s.heading) * a;
        g.used += Math.abs(a) * h;
      }
      const hit = w.step(s, g.t, h, ax, ay);
      g.t += h; gdt -= h;
      if (g.result) continue;
      if (hit >= 0) {
        const st = w.st0, o = 4 * hit;
        const rv = Math.hypot(s.vx - st[o + 2], s.vy - st[o + 3]);
        // push back onto the surface
        const dx = s.x - st[o], dy = s.y - st[o + 1], d = Math.hypot(dx, dy) || 1;
        s.x = st[o] + dx / d * w.bodies[hit].r; s.y = st[o + 1] + dy / d * w.bodies[hit].r;
        s.vx = st[o + 2]; s.vy = st[o + 3];
        if (hit === w.target && rv < 14) endLevel(true, 'ATTERRISSAGE EN DOUCEUR');
        else endLevel(false, `IMPACT SUR ${w.bodies[hit].name}  ${rv.toFixed(0)} U/S`);
        g.crashAt = { x: s.x, y: s.y, body: hit };
        break;
      }
      const c = w.captureInfo(s, w.st0);
      if (c.captured) { g.capHold += h; if (g.capHold > 2.5) { endLevel(true, 'ORBITE DE CAPTURE ETABLIE'); } }
      else g.capHold = 0;
      if (Math.hypot(s.x - g.bounds.cx, s.y - g.bounds.cy) > g.bounds.lost) { endLevel(false, 'PERDU DANS LE VIDE'); break; }
    }
  }
  if (g.result && !g.result.ok) thrust = 0;
  g.thrust = thrust;
  g.thrustVis = lerp(g.thrustVis, thrust, Math.min(1, dt * 12));
  sfx.engine(thrust);

  // trail
  g.trailTimer -= dt;
  if (!g.parked && g.trailTimer <= 0 && !(g.result && !g.result.ok)) {
    g.trailTimer = 0.05;
    g.trail.push(g.ship.x, g.ship.y);
    if (g.trail.length > 1600) g.trail.splice(0, 2);
  }

  // trajectory prediction (a few times per second is plenty)
  g.predTimer -= dt;
  if (!g.result && g.predTimer <= 0) { g.predTimer = thrust !== 0 ? 0.03 : 0.1; g.pred = predict(g); }
  if (g.result) g.endTimer += dt;
}

/** Ballistic prediction: dotted path, flyby ghosts with speed gain, end marker. */
function predict(g) {
  const w = g.world;
  if (g.parked) return null;
  const s = { x: g.ship.x, y: g.ship.y, vx: g.ship.vx, vy: g.ship.vy };
  let t = g.t;
  const pts = [s.x, s.y], times = [t];
  const nb = w.bodies.length;
  const st0 = w.states(t);
  // bodies we are already close to at t0 (e.g. the one we are leaving) are not flybys
  const fly = w.bodies.map((b, k) => ({ inside: false, vIn: 0, minD: Infinity, minT: 0, gx: 0, gy: 0, px: 0, py: 0,
    done: Math.hypot(s.x - st0[4 * k], s.y - st0[4 * k + 1]) < b.r * 5 }));
  const out = [];
  let end = null;
  const tEnd = t + 70;
  let steps = 0;
  while (t < tEnd && steps < 5000) {
    const h = w.adaptiveDt(s, t, 1 / 15);
    const hit = w.step(s, t, h);
    t += h; steps++;
    pts.push(s.x, s.y); times.push(t);
    const st = w.st0;
    for (let k = 0; k < nb; k++) {
      const f = fly[k];
      if (f.done) continue;
      const b = w.bodies[k];
      const dx = s.x - st[4 * k], dy = s.y - st[4 * k + 1];
      const d = Math.hypot(dx, dy);
      const R = b.r * 5;
      if (d < R) {
        if (!f.inside) { f.inside = true; f.vIn = Math.hypot(s.vx, s.vy); }
        if (d < f.minD) { f.minD = d; f.minT = t; f.gx = st[4 * k]; f.gy = st[4 * k + 1]; f.px = s.x; f.py = s.y; }
      } else if (f.inside) {
        f.inside = false; f.done = true;
        out.push({ k, gain: Math.hypot(s.vx, s.vy) - f.vIn, ...f });
      }
    }
    if (hit >= 0) { end = { type: hit === w.target ? 'land' : 'hit', x: s.x, y: s.y, t, k: hit }; break; }
    const c = w.captureInfo(s, st);
    if (c.captured) { end = { type: 'capture', x: s.x, y: s.y, t }; break; }
    if (Math.hypot(s.x - g.bounds.cx, s.y - g.bounds.cy) > g.bounds.lost) { end = { type: 'lost', x: s.x, y: s.y, t }; break; }
  }
  for (let k = 0; k < nb; k++) {
    const f = fly[k];
    if (f.inside && !f.done) out.push({ k, gain: Math.hypot(s.vx, s.vy) - f.vIn, ...f, open: true });
  }
  return { pts, times, fly: out, end };
}

// ---------------------------------------------------------------- camera
function updateCamera(dt, instant = false) {
  const g = game, w = g.world;
  const st = w.states(g.t);
  const tk = 4 * w.target;
  const pts = [[g.ship.x, g.ship.y], [st[tk] - w.captureR, st[tk + 1] - w.captureR], [st[tk] + w.captureR, st[tk + 1] + w.captureR]];
  if (g.parked) { const sk = 4 * g.L.start; const r = (g.L.startAlt || 60) + 30; pts.push([st[sk] - r, st[sk + 1] - r], [st[sk] + r, st[sk + 1] + r]); }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  const pad = 70;
  const hudTop = 52 * U, hudBot = 64 * U;
  const availH = H - hudTop - hudBot;
  let s = Math.min(W * 0.86 / (maxX - minX + pad), availH * 0.9 / (maxY - minY + pad));
  s = clamp(s, 0.12, 1.6);
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const k = instant ? 1 : Math.min(1, dt * 1.6);
  g.cam.s = Math.exp(lerp(Math.log(g.cam.s), Math.log(s), k));
  g.cam.x = lerp(g.cam.x, cx, k);
  g.cam.y = lerp(g.cam.y, cy, k);
  g.cam.oy = (hudTop - hudBot) / 2;
}

const toScreen = (x, y) => [(x - game.cam.x) * game.cam.s + W / 2, (y - game.cam.y) * game.cam.s + H / 2 + game.cam.oy];

// ---------------------------------------------------------------- drawing: world
function drawStarfield(px = 0, py = 0) {
  ctx.fillStyle = '#fff';
  for (const s of starfield) {
    const x = ((s.x * W - px * s.z * 0.05) % W + W) % W;
    const y = ((s.y * H - py * s.z * 0.05) % H + H) % H;
    ctx.globalAlpha = 0.15 + 0.3 * s.z;
    ctx.fillRect(x, y, 1.2, 1.2);
  }
  ctx.globalAlpha = 1;
}

const rockShapes = new Map();
function rockShape(b) {
  if (!rockShapes.has(b)) {
    const n = 11, arr = [];
    let seed = b.i * 97 + 13;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < n; i++) arr.push(0.78 + rnd() * 0.3);
    rockShapes.set(b, arr);
  }
  return rockShapes.get(b);
}

function drawBody(b, x, y, t, s, isTarget, isStart) {
  const r = b.r * s;
  ctx.lineWidth = 1.6;
  if (b.kind === 'rock') {
    const sh = rockShape(b);
    ctx.beginPath();
    sh.forEach((k, i) => { const a = i / sh.length * TAU + t * b.spin * 0.3; ctx.lineTo(x + Math.cos(a) * r * k, y + Math.sin(a) * r * k); });
    ctx.closePath(); ctx.stroke();
    ctx.globalAlpha = 0.4;
    ctx.beginPath();
    const a0 = t * b.spin * 0.3;
    ctx.arc(x + Math.cos(a0 + 1) * r * 0.35, y + Math.sin(a0 + 1) * r * 0.35, r * 0.18, 0, TAU);
    ctx.stroke(); ctx.globalAlpha = 1;
    return;
  }
  ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
  if (b.kind === 'star') {
    ctx.globalAlpha = 0.55;
    ctx.beginPath(); ctx.arc(x, y, r * 0.7, 0, TAU); ctx.stroke();
    const n = 16;
    for (let i = 0; i < n; i++) {
      const a = i / n * TAU + t * 0.1;
      const l = 1.15 + 0.25 * (0.5 + 0.5 * Math.sin(t * 3 + i * 1.7));
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * r * 1.08, y + Math.sin(a) * r * 1.08);
      ctx.lineTo(x + Math.cos(a) * r * l, y + Math.sin(a) * r * l);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    return;
  }
  // wireframe globe: rotating meridians + parallels
  ctx.save();
  ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.clip();
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 1.1;
  for (let i = 0; i < 3; i++) {
    const ph = ((t * b.spin * 0.25 + i / 3) % 1) * Math.PI;
    const rx = Math.abs(Math.cos(ph)) * r;
    ctx.beginPath(); ctx.ellipse(x, y, rx + 0.01, r, 0, 0, TAU); ctx.stroke();
  }
  for (const k of [-0.5, 0, 0.5]) {
    const yy = y + k * r, hw = Math.sqrt(1 - k * k) * r;
    ctx.beginPath(); ctx.ellipse(x, yy, hw, hw * 0.18, 0, 0, TAU); ctx.stroke();
  }
  ctx.restore();
  if (b.rings) {
    ctx.globalAlpha = 0.7;
    for (let i = 0; i < b.rings; i++) {
      ctx.beginPath(); ctx.ellipse(x, y, r * (1.5 + i * 0.25), r * (0.38 + i * 0.06), -0.35, 0.05 * Math.PI, 0.95 * Math.PI, true); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  ctx.globalAlpha = 1;
}

function dashedCircle(x, y, r, dash, alpha, rot = 0) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.setLineDash(dash);
  ctx.lineDashOffset = rot;
  ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
  ctx.restore();
}

function drawShip(x, y, a, thrust, scale = 1) {
  const z = 9 * U * scale;
  ctx.save();
  ctx.translate(x, y); ctx.rotate(a);
  ctx.lineWidth = 1.7;
  // capsule body
  ctx.beginPath();
  ctx.moveTo(z * 1.3, 0);
  ctx.lineTo(z * 0.2, -z * 0.7);
  ctx.lineTo(-z * 0.6, -z * 0.6);
  ctx.lineTo(-z * 0.6, z * 0.6);
  ctx.lineTo(z * 0.2, z * 0.7);
  ctx.closePath(); ctx.stroke();
  // legs
  ctx.beginPath();
  ctx.moveTo(-z * 0.4, -z * 0.6); ctx.lineTo(-z * 1.0, -z * 1.05);
  ctx.moveTo(-z * 0.4, z * 0.6); ctx.lineTo(-z * 1.0, z * 1.05);
  ctx.moveTo(-z * 1.2, -z * 1.05); ctx.lineTo(-z * 0.8, -z * 1.05);
  ctx.moveTo(-z * 1.2, z * 1.05); ctx.lineTo(-z * 0.8, z * 1.05);
  ctx.stroke();
  // window
  ctx.beginPath(); ctx.arc(z * 0.25, 0, z * 0.22, 0, TAU); ctx.stroke();
  // main engine flame
  if (thrust > 0.02) {
    const l = z * (0.8 + thrust * 2.2) * (0.8 + Math.random() * 0.4);
    ctx.beginPath();
    ctx.moveTo(-z * 0.6, -z * 0.3); ctx.lineTo(-z * 0.6 - l, (Math.random() - 0.5) * z * 0.3); ctx.lineTo(-z * 0.6, z * 0.3);
    ctx.moveTo(-z * 0.6, -z * 0.12); ctx.lineTo(-z * 0.6 - l * 0.55, 0); ctx.lineTo(-z * 0.6, z * 0.12);
    ctx.stroke();
  } else if (thrust < -0.02) {
    // retro thrusters on the nose
    const l = z * (0.4 + -thrust * 1.3) * (0.8 + Math.random() * 0.4);
    ctx.beginPath();
    ctx.moveTo(z * 0.5, -z * 0.5); ctx.lineTo(z * 0.5 + l, -z * 0.9);
    ctx.moveTo(z * 0.5, z * 0.5); ctx.lineTo(z * 0.5 + l, z * 0.9);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPolyline(pts, from, to, step = 2) {
  ctx.beginPath();
  for (let i = from; i < to; i += step) {
    const [x, y] = toScreen(pts[i], pts[i + 1]);
    if (i === from) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

function drawWorld(time) {
  const g = game, w = g.world, cam = g.cam;
  const st = w.states(g.t);
  drawStarfield(cam.x * cam.s, cam.y * cam.s);
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff';

  // orbits of moving bodies (faint dots)
  w.bodies.forEach((b) => {
    if (!b.orbit) return;
    const o = b.orbit;
    const c = typeof o.center === 'number' ? [st[4 * o.center], st[4 * o.center + 1]] : o.center;
    const [x, y] = toScreen(c[0], c[1]);
    dashedCircle(x, y, o.radius * cam.s, [1, 7], 0.25);
  });

  // trail
  if (g.trail.length > 4) {
    ctx.globalAlpha = 0.35; ctx.lineWidth = 1;
    drawPolyline([...g.trail, g.ship.x, g.ship.y], 0, g.trail.length + 2);
    ctx.globalAlpha = 1;
  }

  // parking orbit
  if (g.parked) {
    const sk = 4 * g.L.start;
    const [x, y] = toScreen(st[sk], st[sk + 1]);
    dashedCircle(x, y, (g.L.startAlt || 60) * cam.s, [3, 6], 0.55, -time * 20);
  }

  // prediction: the "slingshot lines"
  const p = g.pred;
  if (p && p.pts.length > 4) {
    ctx.save();
    ctx.setLineDash([2.5, 6]);
    ctx.lineDashOffset = -time * 14;
    ctx.lineWidth = 1.5;
    const n = p.pts.length;
    const chunks = 6;
    for (let c = 0; c < chunks; c++) {
      const a = Math.floor(c * n / chunks / 2) * 2, b = Math.min(n, Math.floor((c + 1) * n / chunks / 2) * 2 + 2);
      ctx.globalAlpha = 0.95 - c * 0.12;
      drawPolyline(p.pts, a, b, 2);
    }
    ctx.restore();
    // flyby ghosts: where the body will be when we pass it, and the speed gained
    ctx.lineWidth = 1.2;
    for (const f of p.fly) {
      const b = w.bodies[f.k];
      if (f.minD > b.r * 5) continue;
      const [gx, gy] = toScreen(f.gx, f.gy);
      const [px, py] = toScreen(f.px, f.py);
      if (b.orbit) dashedCircle(gx, gy, b.r * cam.s, [4, 4], 0.6, time * 10);
      // periapsis tick
      ctx.globalAlpha = 0.9;
      ctx.beginPath(); ctx.arc(px, py, 3, 0, TAU); ctx.stroke();
      if (b.orbit && Math.abs(f.gain) > 0.4 && !f.open) {
        const label = `FRONDE ${f.gain > 0 ? '+' : ''}${f.gain.toFixed(1)}`;
        const dx = px - gx, dy = py - gy, d = Math.hypot(dx, dy) || 1;
        text(label, px + dx / d * 16, py + dy / d * 16 + 4, 10, dx >= 0 ? 'left' : 'right', 0.95);
      }
      ctx.globalAlpha = 1;
    }
    if (p.end) {
      const [x, y] = toScreen(p.end.x, p.end.y);
      ctx.globalAlpha = 0.95; ctx.lineWidth = 1.6;
      if (p.end.type === 'hit') {
        const z = 7;
        ctx.beginPath(); ctx.moveTo(x - z, y - z); ctx.lineTo(x + z, y + z); ctx.moveTo(x + z, y - z); ctx.lineTo(x - z, y + z); ctx.stroke();
        text(`IMPACT T-${(p.end.t - g.t).toFixed(0)}S`, x + 10, y - 10, 10, 'left', 0.9);
      } else if (p.end.type === 'capture' || p.end.type === 'land') {
        ctx.beginPath(); ctx.arc(x, y, 7, 0, TAU); ctx.stroke();
        ctx.beginPath(); ctx.arc(x, y, 2, 0, TAU); ctx.stroke();
        text(`CAPTURE T-${(p.end.t - g.t).toFixed(0)}S`, x + 10, y - 10, 10, 'left', 0.9);
      }
      ctx.globalAlpha = 1;
    }
  }

  // bodies
  w.bodies.forEach((b, k) => {
    const [x, y] = toScreen(st[4 * k], st[4 * k + 1]);
    const isT = k === w.target, isS = k === g.L.start;
    drawBody(b, x, y, time, cam.s, isT, isS);
    if (isT) {
      const cr = w.captureR * cam.s;
      dashedCircle(x, y, cr, [6, 6], 0.7, time * 8);
      // corner brackets
      const q = cr + 6, l = 8;
      ctx.lineWidth = 1.5; ctx.beginPath();
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        ctx.moveTo(x + sx * q, y + sy * (q - l)); ctx.lineTo(x + sx * q, y + sy * q); ctx.lineTo(x + sx * (q - l), y + sy * q);
      }
      ctx.stroke();
      text('CIBLE', x, y - q - 6, 10, 'center', 0.9);
      if (g.capHold > 0) text(`CAPTURE ${(g.capHold / 2.5 * 100).toFixed(0)}%`, x, y + q + 14, 10, 'center', 0.5 + 0.5 * Math.sin(time * 12));
    } else if (b.kind !== 'rock' && b.r * cam.s > 6) {
      text(b.name, x, y + b.r * cam.s + 13, 9, 'center', 0.5);
    }
  });

  // ship
  if (!(g.result && !g.result.ok)) {
    const [x, y] = toScreen(g.ship.x, g.ship.y);
    drawShip(x, y, g.ship.heading, g.thrustVis);
    // heading tick when parked
    if (g.parked) {
      ctx.globalAlpha = 0.5 + 0.5 * Math.sin(time * 5);
      const a = g.ship.heading;
      ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * 18 * U, y + Math.sin(a) * 18 * U); ctx.lineTo(x + Math.cos(a) * 30 * U, y + Math.sin(a) * 30 * U); ctx.stroke();
      ctx.globalAlpha = 1;
    }
  } else if (g.crashAt) {
    drawExplosion(g, time);
  }

  // off-screen arrow to the target
  {
    const tk = 4 * w.target;
    const [x, y] = toScreen(st[tk], st[tk + 1]);
    const m = 26;
    if (x < m || x > W - m || y < 52 * U || y > H - 64 * U) {
      const cx = W / 2, cy = H / 2, a = Math.atan2(y - cy, x - cx);
      const ex = clamp(x, m, W - m), ey = clamp(y, 56 * U, H - 70 * U);
      ctx.save(); ctx.translate(ex, ey); ctx.rotate(a);
      ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(8, 0); ctx.lineTo(-6, -6); ctx.lineTo(-3, 0); ctx.lineTo(-6, 6); ctx.closePath(); ctx.stroke();
      ctx.restore();
    }
  }
}

function drawExplosion(g, time) {
  const [x, y] = toScreen(g.crashAt.x, g.crashAt.y);
  const k = Math.min(1, g.endTimer / 1.2);
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 14; i++) {
    const a = i * 2.39996 + 0.3;
    const r0 = k * 40 * U * (0.5 + (i % 3) * 0.3), r1 = r0 + 6 * U;
    ctx.globalAlpha = 1 - k * 0.8;
    ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0); ctx.lineTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1); ctx.stroke();
  }
  ctx.globalAlpha = 1 - k;
  ctx.beginPath(); ctx.arc(x, y, k * 26 * U, 0, TAU); ctx.stroke();
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------- drawing: HUD
function drawHUD(time) {
  const g = game, w = g.world;
  const m = 12 * U;
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff'; ctx.lineWidth = 1.4;

  text(`NIV ${g.li + 1}  ${g.L.name}`, m, m + 12 * U, 12);
  const tt = Math.floor(g.t);
  text(`T+${String(Math.floor(tt / 60)).padStart(2, '0')}:${String(tt % 60).padStart(2, '0')}`, m, m + 27 * U, 10, 'left', 0.7);

  // fuel gauge with par marker
  const gw = Math.min(260 * U, W * 0.4), gx = W / 2 - gw / 2, gy = m + 2 * U, gh = 10 * U;
  const left = Math.max(0, g.fuel - g.used);
  ctx.strokeRect(gx, gy, gw, gh);
  ctx.globalAlpha = 0.8;
  ctx.fillRect(gx + 2, gy + 2, Math.max(0, (gw - 4) * left / g.fuel), gh - 4);
  ctx.globalAlpha = 1;
  const parX = gx + gw * (1 - g.L.par / g.fuel);
  ctx.beginPath(); ctx.moveTo(parX, gy - 4 * U); ctx.lineTo(parX, gy + gh + 4 * U); ctx.stroke();
  text(`ΔV ${g.used.toFixed(1)}  PAR ${g.L.par}`, W / 2, gy + gh + 14 * U, 10, 'center', g.used > g.L.par ? 0.55 + 0.4 * Math.sin(time * 8) : 0.85);
  if (left <= 0) text('RESERVOIR VIDE', W / 2, gy + gh + 28 * U, 11, 'center', 0.6 + 0.4 * Math.sin(time * 10));

  // top-right buttons
  const bs = 34 * U;
  button('II', W - m - bs, m, bs, bs, pauseGame, { size: 13 });
  button(`X${g.warp}`, W - m - bs * 2 - 8 * U, m, bs, bs, cycleWarp, { size: 11, active: g.warp > 1 });
  if (input.tiltSeen) button('CAL', W - m - bs * 3 - 16 * U, m, bs, bs, () => { input.calibrate(); fx.glitch = 0.3; }, { size: 10 });

  // telemetry
  const st = w.states(g.t);
  const c = w.captureInfo(g.ship, st);
  const tY = H - m;
  if (!showPads()) {
    text(`DIST ${c.d.toFixed(0)}`, W - m, tY - 28 * U, 10, 'right', 0.75);
    text(`V.REL ${c.relV.toFixed(1)}`, W - m, tY - 14 * U, 10, 'right', 0.75);
    text(`V.CAPT ${c.vesc.toFixed(1)}`, W - m, tY, 10, 'right', c.relV < c.vesc ? 1 : 0.5);
  } else {
    text(`DIST ${c.d.toFixed(0)}  V.REL ${c.relV.toFixed(1)} / ${c.vesc.toFixed(1)}`, W / 2, tY, 9, 'center', 0.7);
  }

  // tilt indicator / throttle
  if (input.tiltSeen) {
    const r = 26 * U, cx = m + r, cy = H - m - r;
    const tv = input.tiltVector();
    ctx.globalAlpha = 0.7;
    ctx.strokeRect(cx - r, cy - r, 2 * r, 2 * r);
    ctx.globalAlpha = 0.35;
    ctx.strokeRect(cx - r * 0.12, cy - r * 0.18, r * 0.24, r * 0.36);
    ctx.beginPath(); ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy); ctx.moveTo(cx, cy - r); ctx.lineTo(cx, cy + r); ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.beginPath(); ctx.arc(cx + tv.r * r, cy - tv.p * r, 4, 0, TAU); ctx.stroke();
    text('▲', cx, cy - r - 4, 8, 'center', 0.5);
    // throttle bar
    const bx = cx + r + 10 * U;
    ctx.strokeRect(bx, cy - r, 6 * U, 2 * r);
    const th = g.thrust;
    ctx.fillRect(bx, th > 0 ? cy - th * r : cy, 6 * U, Math.abs(th) * r);
  } else if (showPads()) {
    for (const z of padZones()) {
      const on = [...pads.values()].includes(z);
      ctx.globalAlpha = on ? 1 : 0.55;
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(z.x, z.y, z.r, 0, TAU); ctx.stroke();
      const a = z.id === 'left' ? Math.PI : z.id === 'right' ? 0 : z.id === 'up' ? -Math.PI / 2 : Math.PI / 2;
      ctx.save(); ctx.translate(z.x, z.y); ctx.rotate(a);
      const q = z.r * 0.4;
      ctx.beginPath(); ctx.moveTo(q, 0); ctx.lineTo(-q * 0.6, -q * 0.8); ctx.lineTo(-q * 0.6, q * 0.8); ctx.closePath(); ctx.stroke();
      ctx.restore();
      ctx.globalAlpha = 1;
    }
    text('POUSSEE', padZones()[2].x, padZones()[2].y - padZones()[2].r - 6, 8, 'center', 0.5);
  }

  // contextual messages
  if (g.parked && !g.result) {
    const msg = input.tiltSeen ? 'PENCHEZ EN AVANT POUR ALLUMER LE MOTEUR' : (matchMedia('(pointer: coarse)').matches ? 'POUSSEE ▲ POUR PARTIR' : '↑ POUSSEE  ↓ FREIN  ← → ROTATION');
    text('ORBITE DE PARKING', W / 2, H * 0.72, 12, 'center', 0.6 + 0.4 * Math.sin(time * 4));
    text(msg, W / 2, H * 0.72 + 16 * U, 10, 'center', 0.8);
  }
}

// ---------------------------------------------------------------- screens
function panel(x, y, w, h) {
  ctx.globalAlpha = 0.92;
  ctx.fillStyle = '#000';
  ctx.fillRect(x, y, w, h);
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#fff';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x, y, w, h);
  ctx.globalAlpha = 0.4;
  ctx.strokeRect(x + 4, y + 4, w - 8, h - 8);
  ctx.globalAlpha = 1;
}

function drawTitle(time) {
  drawStarfield(time * 30, 0);
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff';
  // animated slingshot vignette
  const cx = W / 2, cy = H * 0.42, R = Math.min(W, H) * 0.22;
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(cx, cy, R * 0.28, 0, TAU); ctx.stroke();
  ctx.save(); ctx.setLineDash([2, 6]); ctx.lineDashOffset = -time * 20; ctx.globalAlpha = 0.7;
  ctx.beginPath();
  for (let i = -60; i <= 60; i++) {
    const th = i / 60 * 2.3;
    const r = R * 0.55 / (1 + 0.9 * Math.cos(th)) * 1.9;
    const x = cx + Math.cos(th + 0.6) * r, y = cy + Math.sin(th + 0.6) * r;
    if (i === -60) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke(); ctx.restore();
  const th = ((time * 0.6) % 4.6) - 2.3;
  const r = R * 0.55 / (1 + 0.9 * Math.cos(th)) * 1.9;
  drawShip(cx + Math.cos(th + 0.6) * r, cy + Math.sin(th + 0.6) * r, th + 0.6 + Math.PI / 2 + 0.4, 0.5, 1);

  ctx.font = font(54);
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.lineWidth = 1.6;
  ctx.strokeText('FRONDE', W / 2, H * 0.2);
  text('PILOTAGE GRAVITATIONNEL', W / 2, H * 0.2 + 22 * U, 11, 'center', 0.8);
  text('— TOUCHER POUR DEMARRER —', W / 2, H * 0.82, 13, 'center', 0.5 + 0.5 * Math.sin(time * 4));
  text('TELEPHONE INCLINE = PILOTE • CLAVIER: FLECHES', W / 2, H * 0.82 + 20 * U, 9, 'center', 0.5);
  onBackgroundTap = startFromTitle;
  button('', 0, 0, W, H, startFromTitle, { alpha: 0 });
}

function drawSelect(time) {
  drawStarfield(time * 10, 0);
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff';
  text('SELECTION DE MISSION', W / 2, 34 * U, 16, 'center');
  const n = LEVELS.length;
  const cols = W > H ? 4 : 2;
  const rows = Math.ceil(n / cols);
  const gap = 12 * U;
  const top = 56 * U, bottom = 64 * U;
  const cw = Math.min(170 * U, (W - gap * (cols + 1)) / cols);
  const ch = Math.min(110 * U, (H - top - bottom - gap * (rows - 1)) / rows);
  const x0 = (W - (cw * cols + gap * (cols - 1))) / 2;
  LEVELS.forEach((L, i) => {
    const x = x0 + (i % cols) * (cw + gap), y = top + Math.floor(i / cols) * (ch + gap);
    const open = unlocked(i);
    const best = save.best[i];
    button('', x, y, cw, ch, () => { if (open) startLevel(i); else { fx.glitch = 0.4; sfx.beep(110, 0.15, 'sawtooth'); } }, { alpha: open ? 1 : 0.35 });
    ctx.globalAlpha = open ? 1 : 0.35;
    text(String(i + 1).padStart(2, '0'), x + 10 * U, y + 22 * U, 18, 'left', open ? 1 : 0.35);
    text(L.name, x + 10 * U, y + 40 * U, 10, 'left', open ? 0.9 : 0.35);
    if (!open) text('VERROUILLE', x + 10 * U, y + ch - 12 * U, 9, 'left', 0.35);
    else {
      const ns = best != null ? stars(best, L.par) : 0;
      for (let k = 0; k < 3; k++) vecStar(x + 16 * U + k * 18 * U, y + ch - 18 * U, 6 * U, k < ns);
      if (best != null) text(`ΔV ${best}`, x + cw - 10 * U, y + ch - 13 * U, 9, 'right', 0.7);
    }
    ctx.globalAlpha = 1;
  });
  const bw = 120 * U, bh = 32 * U;
  button('REGLAGES', W / 2 - bw - 6 * U, H - bh - 16 * U, bw, bh, () => { settingsBack = 'select'; state = 'settings'; });
  button('TITRE', W / 2 + 6 * U, H - bh - 16 * U, bw, bh, () => { state = 'title'; });
}

function drawSettings(time) {
  ctx.globalAlpha = 0.9; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
  drawStarfield(time * 6, 0);
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff';
  text('REGLAGES', W / 2, 40 * U, 16, 'center');
  const rows = [
    ['SENSIBILITE', ['DOUCE', 'NORMALE', 'VIVE'][S.sensitivity], () => { S.sensitivity = (S.sensitivity + 1) % 3; }],
    ['INVERSER POUSSEE', S.invertThrust ? 'OUI' : 'NON', () => { S.invertThrust = !S.invertThrust; }],
    ['INVERSER ROTATION', S.invertTurn ? 'OUI' : 'NON', () => { S.invertTurn = !S.invertTurn; }],
    ['EFFET ECRAN', ['FORT', 'LEGER', 'AUCUN'][S.fx], () => { S.fx = (S.fx + 1) % 3; fx.glitch = 0.5; }],
    ['SON', S.sound ? 'OUI' : 'NON', () => { S.sound = !S.sound; sfx.setMuted(!S.sound); }],
    ['COMMANDES TACTILES', S.forcePads ? 'TOUJOURS' : 'AUTO', () => { S.forcePads = !S.forcePads; }],
  ];
  const rh = Math.min(40 * U, (H - 150 * U) / rows.length);
  const w = Math.min(420 * U, W - 40 * U), x = (W - w) / 2;
  rows.forEach(([label, val, fn], i) => {
    const y = 60 * U + i * rh;
    text(label, x, y + rh / 2 + 4, 11, 'left', 0.85);
    button(val, x + w - 130 * U, y + 4, 130 * U, rh - 8, () => { fn(); persist(); }, { size: 11 });
  });
  const bh = 32 * U;
  button('RETOUR', W / 2 - 70 * U, H - bh - 16 * U, 140 * U, bh, () => { state = settingsBack; });
  if (input.tiltSeen) {
    const tv = input.tiltVector();
    text(`INCLINAISON  AV/AR ${tv.p.toFixed(2)}  G/D ${tv.r.toFixed(2)}`, W / 2, H - bh - 26 * U, 9, 'center', 0.6);
  }
}

function drawBrief(time) {
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff';
  const w = Math.min(460 * U, W - 30 * U), h = Math.min(300 * U, H - 30 * U);
  const x = (W - w) / 2, y = (H - h) / 2;
  panel(x, y, w, h);
  const L = game.L;
  text(`MISSION ${game.li + 1}`, x + 16 * U, y + 28 * U, 11, 'left', 0.7);
  text(L.name, x + 16 * U, y + 50 * U, 18);
  let yy = y + 74 * U;
  for (const line of wrap(L.hint, w - 32 * U, 11)) { text(line, x + 16 * U, yy, 11, 'left', 0.9); yy += 15 * U; }
  yy += 6 * U;
  text(`RESERVOIR ΔV ${L.fuel}   PAR ★★★ ≤ ${L.par}`, x + 16 * U, yy, 10, 'left', 0.75); yy += 15 * U;
  text('OBJECTIF: ENTRER DANS LE CERCLE CIBLE ASSEZ LENT', x + 16 * U, yy, 9, 'left', 0.6); yy += 13 * U;
  text('POUR Y ETRE CAPTURE (V.REL < V.CAPT) 2,5 S.', x + 16 * U, yy, 9, 'left', 0.6); yy += 13 * U;
  if (input.tiltSeen) text('TENEZ LE TELEPHONE EN POSITION NEUTRE PUIS PRET.', x + 16 * U, yy, 9, 'left', 0.85 + 0.15 * Math.sin(time * 5));
  const bh = 34 * U, bw = (w - 48 * U) / 2;
  button('PRET', x + 16 * U, y + h - bh - 14 * U, bw, bh, beginFlight, { size: 13 });
  button('NIVEAUX', x + w - bw - 16 * U, y + h - bh - 14 * U, bw, bh, () => { state = 'select'; }, { size: 11 });
}

function drawPause() {
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff';
  const w = Math.min(280 * U, W - 30 * U), items = [
    ['REPRENDRE', () => { state = 'play'; }],
    ['RECALIBRER', () => { state = 'calib'; calibTimer = 1.2; }],
    ['RECOMMENCER', () => startLevel(game.li)],
    ['REGLAGES', () => { settingsBack = 'pause'; state = 'settings'; }],
    ['NIVEAUX', () => { state = 'select'; sfx.engine(0); }],
  ];
  const bh = 34 * U, gap = 8 * U;
  const h = items.length * (bh + gap) + 50 * U;
  const x = (W - w) / 2, y = (H - h) / 2;
  panel(x, y, w, h);
  text('PAUSE', W / 2, y + 28 * U, 14, 'center');
  items.forEach(([l, fn], i) => button(l, x + 16 * U, y + 42 * U + i * (bh + gap), w - 32 * U, bh, fn, { size: 11 }));
}

function drawEnd(time) {
  const g = game, r = g.result;
  if (g.endTimer < 1.1) return;
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff';
  const w = Math.min(380 * U, W - 30 * U), h = Math.min(230 * U, H - 30 * U);
  const x = (W - w) / 2, y = (H - h) / 2;
  panel(x, y, w, h);
  text(r.ok ? 'MISSION REUSSIE' : 'ECHEC', W / 2, y + 32 * U, 18, 'center');
  text(r.reason, W / 2, y + 52 * U, 10, 'center', 0.75);
  if (r.ok) {
    for (let k = 0; k < 3; k++) vecStar(W / 2 + (k - 1) * 34 * U, y + 84 * U, 12 * U, k < r.stars);
    text(`ΔV UTILISE ${r.dv.toFixed(1)}   PAR ${g.L.par}`, W / 2, y + 116 * U, 11, 'center', 0.9);
    const best = save.best[g.li];
    text(r.record ? 'NOUVEAU RECORD !' : `RECORD ΔV ${best}`, W / 2, y + 132 * U, 10, 'center', r.record ? 0.6 + 0.4 * Math.sin(time * 8) : 0.6);
  } else {
    text(`ΔV UTILISE ${r.dv.toFixed(1)}`, W / 2, y + 90 * U, 11, 'center', 0.8);
  }
  const bh = 34 * U, n = 3, gap = 8 * U, bw = (w - 32 * U - gap * (n - 1)) / n;
  const hasNext = r.ok && g.li + 1 < LEVELS.length;
  const items = [
    ['REJOUER', () => startLevel(g.li)],
    [hasNext ? 'SUIVANT' : 'NIVEAUX', hasNext ? () => startLevel(g.li + 1) : () => { state = 'select'; }],
    ['MENU', () => { state = 'select'; }],
  ];
  items.forEach(([l, fn], i) => button(l, x + 16 * U + i * (bw + gap), y + h - bh - 14 * U, bw, bh, fn, { size: 10 }));
}

// ---------------------------------------------------------------- main loop
let last = performance.now(), clock = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  clock += dt;
  buttons = [];
  onBackgroundTap = null;

  if (state === 'play' || state === 'calib' || state === 'end') {
    if (state === 'calib') {
      calibTimer -= dt;
      if (calibTimer <= 0) { input.calibrate(); state = 'play'; fx.glitch = 0.35; sfx.beep(660, 0.08); sfx.beep(990, 0.1, 'square', 0.15, 0.09); }
    }
    if (state === 'play') {
      updateGame(dt);
      if (game.result && game.endTimer > 0) state = 'end';
    } else if (state === 'end') updateGame(dt);
  }

  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff';
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';

  const inGame = ['play', 'pause', 'calib', 'end', 'brief'].includes(state) || (state === 'settings' && settingsBack === 'pause');
  if (inGame && game) {
    updateCamera(dt, state === 'brief');
    drawWorld(clock);
    if (state !== 'brief' && !(state === 'settings')) drawHUD(clock);
  }
  if (state === 'title') drawTitle(clock);
  else if (state === 'select') drawSelect(clock);
  else if (state === 'settings') drawSettings(clock);
  else if (state === 'brief') drawBrief(clock);
  else if (state === 'pause') { buttons = []; drawPause(); }
  else if (state === 'calib') {
    text('CALIBRATION', W / 2, H / 2 - 10 * U, 16, 'center', 0.6 + 0.4 * Math.sin(clock * 14));
    text('GARDEZ LA POSITION NEUTRE', W / 2, H / 2 + 12 * U, 10, 'center', 0.8);
  } else if (state === 'end') { buttons = []; drawEnd(clock); }

  fx.glitch = Math.max(0, fx.glitch - dt * 1.2);
  fx.flash = Math.max(0, fx.flash - dt * 2);
  if (crt) {
    const amt = [1, 0.55, 0][S.fx];
    crt.render({ time: clock, dt, amount: amt, glitch: fx.glitch * (S.fx < 2 ? 1 : 0), flash: fx.flash * 0.5, persistence: S.fx === 2 ? 0 : 0.78 });
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// pause when hidden
document.addEventListener('visibilitychange', () => { if (document.hidden) { pauseGame(); sfx.engine(0); } });

// expose for debugging / automated tests
window.__fronde = { get state() { return state; }, get game() { return game; }, startLevel, input, setState: (s) => { state = s; } };

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
