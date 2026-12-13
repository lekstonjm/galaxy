import { World, THRUST_ACC, TURN_RATE, GROUND_TILT, LEG_H, terrainSlope, terrainR, padAt, wrapPi, gravity } from './physics.js';
import { LEVELS } from './levels.js';
import { Input } from './input.js';
import { CRT } from './crt.js';
import { Sfx } from './audio.js';
import { simulatePlan, nodeFrame, frameDir, dominantBody, pathAt, dvLeft, landingCost, searchPlan, brakeDone } from './plan.js';
import { Planner } from './editor.js';
import { landingControl } from './autoland.js';
import {
  V, TAU, clamp, lerp, fmtT, text, wrap, button, panel, widget, ui, uiBeginFrame, attachUI, setClickSound, setTickSound,
  vecStar, makeCam, toScreen, drawShip, shipPx, drawSystem, drawPath, drawFlybys, drawPathEnd, drawSite, siteGap,
} from './gfx.js';

// ---------------------------------------------------------------- persistence
const SAVE_KEY = 'fronde.v2';
const save = (() => {
  const def = { best: {}, settings: { control: 'touch', autoCut: true, pilotMode: 'plan', sensitivity: 1, invertThrust: false, invertTurn: false, fx: 0, sound: true } };
  try { const s = JSON.parse(localStorage.getItem(SAVE_KEY)); return { ...def, ...s, settings: { ...def.settings, ...(s && s.settings) } }; }
  catch { return def; }
})();
const persist = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch {} };
const S = save.settings;

// ---------------------------------------------------------------- setup
const glCanvas = document.getElementById('screen');
const scene = document.createElement('canvas');
const ctx = scene.getContext('2d');
V.ctx = ctx;
let crt = null;
try { crt = new CRT(glCanvas, scene); if (!crt.ok) crt = null; } catch (e) { console.warn('CRT disabled', e); crt = null; }
if (!crt) { glCanvas.replaceWith(scene); scene.id = 'screen'; scene.classList.add('nogl'); }

const input = new Input(S);
const sfx = new Sfx();
sfx.setMuted(!S.sound);
setClickSound(() => sfx.select());
setTickSound(() => sfx.tick());

let DPR = 1;
function resize() {
  V.W = innerWidth; V.H = innerHeight;
  DPR = Math.min(devicePixelRatio || 1, 2);
  const maxPx = 2.2e6;
  if (V.W * V.H * DPR * DPR > maxPx) DPR = Math.sqrt(maxPx / (V.W * V.H));
  const pw = Math.round(V.W * DPR), ph = Math.round(V.H * DPR);
  scene.width = pw; scene.height = ph;
  if (crt) { glCanvas.width = pw; glCanvas.height = ph; crt.resize(pw, ph); }
  V.U = Math.max(0.8, Math.min(V.W, V.H) / 380);
}
addEventListener('resize', resize);
resize();

const surface = crt ? glCanvas : scene;
attachUI(surface);
ui.onAnyDown = () => sfx.unlock();
// touches are mapped through the same barrel distortion as the CRT shader, so what you see is what you hit
ui.mapPoint = (x, y) => {
  const amt = crt ? [1, 0.55, 0][S.fx] : 0;
  if (!amt) return [x, y];
  const cx = x / V.W * 2 - 1, cy = y / V.H * 2 - 1, r2 = cx * cx + cy * cy;
  const k = 1 + amt * (0.035 * r2 + 0.02 * r2 * r2);
  return [(cx * k + 1) / 2 * V.W, (cy * k + 1) / 2 * V.H];
};

// ---------------------------------------------------------------- state
let state = 'title';
let settingsBack = 'select';
let game = null;
let planner = null;
const fx = { glitch: 0, flash: 0 };
const WARPS = [1, 2, 4, 8];
const SAS = [['libre', 'LIBRE'], ['pro', 'PRO'], ['retro', 'RETRO'], ['vert', 'VERT'], ['plan', 'PLAN']];
const CAMS = [['auto', 'AUTO'], ['proche', 'PROCHE'], ['large', 'LARGE']];
const starfield = Array.from({ length: 140 }, () => ({ x: Math.random(), y: Math.random(), z: 0.2 + Math.random() * 0.8 }));
const stars = (dv, par) => (dv <= par ? 3 : dv <= par * 1.6 ? 2 : 1);
const unlocked = (i) => i === 0 || save.best[i - 1] != null || save.best[i] != null;

function startFromTitle() {
  sfx.unlock();
  if (S.control === 'tilt') input.enableTilt();
  const el = document.documentElement;
  if (matchMedia('(pointer: coarse)').matches && el.requestFullscreen && !document.fullscreenElement) {
    el.requestFullscreen().then(() => screen.orientation?.lock?.('landscape').catch(() => {})).catch(() => {});
  }
  state = 'select';
  fx.glitch = 0.6;
}

function startLevel(li) {
  const L = LEVELS[li];
  const world = new World(L);
  world.siteTheta = world.bodies[L.target].terrain.pads[0].a;
  game = {
    li, L, world, ship: world.initialShip(),
    t: 0, plan: [], fuel: L.fuel, used: 0,
    warp: 1, sas: 'plan', auto: S.pilotMode !== 'manual', autoFull: S.pilotMode === 'full', autoPhase: 'plan', autoThr: 0, camMode: 'auto', cam: makeCam(), camInit: false,
    trail: [], trailTimer: 0, live: null, liveTimer: 0, planPred: null,
    thrustVis: 0, throttle: 0, result: null, endTimer: 0, landTimer: 0,
    toast: null, lastBeep: -1, st: new Float64Array(world.bodies.length * 4),
  };
  input.throttle = 0;
  state = 'brief';
}

function openPlanner(inFlight) {
  planner = new Planner(game, {
    inFlight,
    onSearchDone: () => sfx.chatter(0.7),
    onNodeAdded: () => { sfx.select(); fx.glitch = Math.max(fx.glitch, 0.15); },
    tuto: !inFlight && game.li === 0 && !save.tutoDone,
    onTutoDone: () => { save.tutoDone = true; persist(); sfx.chatter(0.5); },
    onTutoStep: () => { sfx.transition(); },
    onAutoChange: (mode) => { S.pilotMode = mode; persist(); game.auto = mode !== 'manual'; game.autoFull = mode === 'full'; game.autoThr = 0; },
    onLaunch: (pred) => {
      game.planPred = pred;
      planner = null;
      if (!inFlight && S.control === 'tilt') { state = 'calib'; calibTimer = 1.3; }
      else state = 'play';
      fx.glitch = 0.4;
    },
    onMenu: () => { if (inFlight) { planner = null; state = 'pause'; } else abortMission(); },
  });
  state = 'plan';
  sfx.engine(0);
}

let calibTimer = 0;
let abortArmed = 0, selectMsg = null;
function abortMission() {
  sfx.engine(0);
  planner = null;
  state = 'select';
  selectMsg = { msg: `MISSION ${game.li + 1} ANNULEE`, until: clock + 2.5 };
  sfx.lose();
}
/** Two-step cancel button: first tap arms it, second tap (within 3 s) confirms. */
function abortButton(x, y, w, h, size = 11) {
  const armed = clock < abortArmed;
  button(armed ? 'CONFIRMER ?' : 'ANNULER LA MISSION', x, y, w, h, () => {
    if (clock < abortArmed) abortMission(); else { abortArmed = clock + 3; sfx.denied(); }
  }, { size, active: armed, alpha: armed ? 0.8 + 0.2 * Math.sin(clock * 12) : 1 });
}

/**
 * Automatic landing (beginner mode): velocity-tracking controller in the target's frame.
 * Far from the site it flies to a waypoint above the surface (moving along the arc toward the site),
 * then descends vertically over the site and touches down upright. Returns the throttle for this sub-step.
 */
function disengageAuto(msg, toLanding = false) {
  const g = game;
  g.auto = false;
  g.autoThr = 0;
  g.autoSearch = null;
  if (toLanding) { g.sas = 'retro'; sfx.chatter(0.5); } else sfx.denied();
  toast(msg, 3);
}
function engageAuto() {
  const g = game;
  g.auto = true; g.autoThr = 0; g.sas = 'plan';
  if (!currentNode(g)) { g.autoFull = true; toast('ALUNISSAGE AUTOMATIQUE ENGAGE'); return; }
  toast('PILOTE AUTO ENGAGE');
}

function pauseGame() { if (state === 'play') { state = 'pause'; sfx.engine(0); } }
function cycleWarp() { const i = WARPS.indexOf(game.warp); game.warp = WARPS[(i + 1) % WARPS.length]; fx.glitch = Math.max(fx.glitch, 0.2); }
function cycleCam() { const i = CAMS.findIndex((c) => c[0] === game.camMode); game.camMode = CAMS[(i + 1) % CAMS.length][0]; }
function toast(msg, dur = 2.5) { game.toast = { msg, until: clock + dur }; }

function endLevel(ok, reason) {
  const g = game;
  if (g.result) return;
  g.result = { ok, reason, dv: g.used, stars: ok ? stars(g.used, g.L.par) : 0, record: false };
  if (ok) {
    const prev = save.best[g.li];
    if (prev == null || g.used < prev) { save.best[g.li] = Math.round(g.used * 10) / 10; g.result.record = prev != null; persist(); }
    sfx.win(); fx.flash = 0.6;
  } else { sfx.crash(); sfx.lose(); fx.glitch = 1; }
  sfx.engine(0);
  input.throttle = 0;
}

addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  sfx.unlock();
  if (state === 'title' && (k === 'enter' || k === ' ')) startFromTitle();
  else if (state === 'play') {
    if (k === 'escape' || k === 'p') pauseGame();
    else if (k === 'r') startLevel(game.li);
    else if (k === 't') cycleWarp();
    else if (k === 'v') cycleCam();
    else if (k === 'm' || k === 'tab') { e.preventDefault(); openPlanner(true); }
    else if (k >= '1' && k <= '5') game.sas = SAS[+k - 1][0];
    else if (k === 'c') input.calibrate();
  } else if (state === 'pause' && (k === 'escape' || k === 'p')) state = 'play';
  else if (state === 'brief' && (k === 'enter' || k === ' ')) openPlanner(false);
  else if (state === 'end') {
    if (k === 'r') startLevel(game.li);
    else if (k === 'escape') state = 'select';
  } else if ((state === 'select' || state === 'settings') && k === 'escape') state = state === 'settings' ? settingsBack : 'title';
});

// ---------------------------------------------------------------- flight simulation
/** Marks a plan step as finished, remembering where and when (shown greyed in the planner). */
function finishNode(n, status = 'done') {
  n.status = status; n.doneX = game.ship.x; n.doneY = game.ship.y; n.doneT = game.t;
}
function currentNode(g) { return g.plan.find((n) => n.status === 'pending' || n.status === 'active') || null; }

function sasHeading(g, st) {
  const s = g.ship, w = g.world;
  const ref = s.landed >= 0 ? s.landed : dominantBody(w, st, s.x, s.y);
  const o = 4 * ref;
  switch (g.sas) {
    case 'pro': case 'retro': {
      const vx = s.vx - st[o + 2], vy = s.vy - st[o + 3];
      const up = Math.atan2(s.y - st[o + 1], s.x - st[o]);
      const near = w.nearest(s, st);
      const low = near.k === ref && near.alt < 80;
      const v = Math.hypot(vx, vy);
      // slow: the velocity direction is meaningless and flips -> hold vertical near the ground, else hold
      if (v < 4) return low ? up : null;
      let h = Math.atan2(vy, vx) + (g.sas === 'retro' ? Math.PI : 0);
      // near the ground never point the nose more than 70° away from the local vertical
      if (low) h = up + clamp(wrapPi(h - up), -1.22, 1.22);
      return h;
    }
    case 'vert': return Math.atan2(s.y - st[o + 1], s.x - st[o]);
    case 'plan': {
      const n = currentNode(g);
      if (!n || n.t - g.t > 25) return null;
      if (n.frame == null) Object.assign(n, nodeFrame(w, st, s));
      return frameDir(st, s, n.frame, n.ref) + n.angle;
    }
    default: return null;
  }
}

function updateFlight(dt) {
  const g = game, w = g.world, s = g.ship;
  input.update(dt);
  // autopilot: flies the planned burns exactly; any manual input hands control back
  if (g.auto) {
    if (Math.abs(input.turn) > 0.02 || input.throttle > 0) disengageAuto('PILOTE AUTO DESENGAGE');
    else if (currentNode(g)) { g.autoPhase = 'plan'; g.sas = 'plan'; }
    else if (g.autoFull) {
      const stP = w.states(g.t, g.st), r = w.relToTarget(s, stP), tb = w.bodies[w.target];
      // same criterion as the plan search: close in, or at closest approach within 8 radii
      const leaving = g.autoPrevD != null && r.d > g.autoPrevD && r.d < tb.r * 8;
      g.autoPrevD = r.d;
      const phase = g.autoPhase === 'land' || s.landed === w.target || leaving || r.d < Math.max(w.captureR * 1.6, tb.r * 5) ? 'land' : 'wait';
      if (phase === 'land' && g.autoPhase !== 'land') { toast('ALUNISSAGE AUTOMATIQUE'); sfx.chatter(0.5); }
      g.autoPhase = phase;
      // closed loop: flybys are chaotic, so if the live prediction no longer reaches the target, re-plan
      if (phase === 'wait' && !g.autoSearch && g.live && g.t > (g.autoFixT ?? -1)) {
        const e = g.live.end;
        if (!isFinite(landingCost(g.live, w)) || (e && (e.type === 'impact' || e.type === 'lost'))) {
          g.autoSearch = searchPlan(w, { ...s }, g.t, { iters: 700 });
          g.autoFixT = g.t + 4;
          toast('CORRECTION DE TRAJECTOIRE...', 3); sfx.chatter(0.4);
        }
      }
    } else disengageAuto(g.plan.length ? "PLAN EXECUTE — A VOUS POUR L'ALUNISSAGE" : 'PILOTE AUTO: AUCUN PLAN', true);
  }
  if (g.auto && g.autoSearch) {
    const t0 = performance.now();
    let r;
    do r = g.autoSearch.next(); while (!r.done && performance.now() - t0 < 20);
    if (!r.done) { sfx.engine(0); return; } // time stays frozen while the correction is computed
    g.autoSearch = null;
    if (r.value) {
      for (const n of r.value.nodes) g.plan.push(n);
      g.autoPhase = 'plan'; g.sas = 'plan';
      toast(`CORRECTION : ${r.value.nodes.reduce((a, n) => a + n.dv, 0).toFixed(1)} ΔV`, 3);
    } else toast('PAS DE CORRECTION TROUVEE', 3);
  }
  let throttle = g.result ? 0 : input.throttle;
  if (g.cutUntilRelease) { if (input.throttle === 0) g.cutUntilRelease = false; else throttle = 0; }
  if (g.fuel - g.used <= 0.001) throttle = 0;
  if (throttle > 0 && g.warp > 1 && !g.auto) g.warp = 1;
  const st = w.states(g.t, g.st);

  // attitude: manual input overrides the hold mode
  if (!g.result || g.result.ok) {
    const autoBurning = g.auto && ((currentNode(g) && g.t >= currentNode(g).t) || g.autoPhase === 'land');
    if (Math.abs(input.turn) > 0.02) s.heading += input.turn * TURN_RATE * dt;
    else if (!autoBurning) {
      const h = sasHeading(g, st);
      if (h != null) s.heading += clamp(wrapPi(h - s.heading), -TURN_RATE * 1.2 * dt, TURN_RATE * 1.2 * dt);
    }
    if (s.landed >= 0) s.heading = s.theta + clamp(wrapPi(s.heading - s.theta), -GROUND_TILT, GROUND_TILT);
  }

  // node bookkeeping, countdown, warp safety
  const cur = currentNode(g);
  if (cur) {
    const left = cur.t - g.t;
    if (cur.status === 'pending' && g.warp > 1 && left < 3 + g.warp * 0.8 && left > -1) { g.warp = 1; toast(`MANOEUVRE ${g.plan.indexOf(cur) + 1} IMMINENTE`); }
    const sec = Math.ceil(left);
    if (cur.status === 'pending' && sec <= 3 && sec >= 0 && sec !== g.lastBeep) { g.lastBeep = sec; sfx.countdown(sec === 0); }
    if (cur.status === 'pending' && left < -12) { finishNode(cur, 'missed'); toast('MANOEUVRE MANQUEE — REPLANIFIEZ (PLAN)', 3.5); fx.glitch = 0.3; }
    if (cur.status === 'active' && g.t > cur.t + cur.dv / THRUST_ACC + 20) finishNode(cur);
  }
  if (g.auto && g.autoPhase === 'land') g.warp = 1;
  if (g.warp > 1 && s.landed < 0) {
    const n = w.nearest(s, st);
    if (n.alt < 30 && n.vr < 0) { g.warp = 1; toast('PROXIMITE DU SOL'); }
  }

  let gdt = Math.min(dt, 1 / 20) * g.warp;
  if (g.result && !g.result.ok) gdt = 0;
  let autoBurned = false;
  while (gdt > 1e-6) {
    let h = Math.min(gdt, w.adaptiveDt(s, g.t, 1 / 120));
    let thr = throttle;
    if (g.auto) thr = 0;
    if (g.auto && !cur && g.autoPhase === 'land' && !g.result) {
      h = Math.min(h, 1 / 60);
      thr = landingControl(g, h);
    } else if (g.auto && cur && cur.status !== 'done' && !g.result) {
      // start exactly at the planned time, full throttle, attitude updated every sub-step (like the predictor)
      if (g.t < cur.t) { h = Math.min(h, cur.t - g.t + 1e-7); thr = 0; }
      else {
        thr = 1;
        const stA = w.states(g.t, g.st);
        if (cur.frame == null) Object.assign(cur, nodeFrame(w, stA, s));
        if (brakeDone(stA, s, cur)) {
          finishNode(cur); sfx.nodeDone(); toast(`MANOEUVRE ${g.plan.indexOf(cur) + 1} : ARRET RELATIF ATTEINT`);
          continue;
        }
        const target = frameDir(stA, s, cur.frame, cur.ref) + cur.angle;
        const mt = TURN_RATE * 1.2 * h;
        s.heading += clamp(wrapPi(target - s.heading), -mt, mt);
        if (s.landed >= 0) s.heading = s.theta + clamp(wrapPi(s.heading - s.theta), -GROUND_TILT, GROUND_TILT);
        h = Math.min(h, 1 / 60);
      }
    }
    const remaining = g.fuel - g.used;
    if (THRUST_ACC * thr * h > remaining) thr = remaining / (THRUST_ACC * h);
    // automatic engine cut-off at the end of a planned burn (precise execution of the plan)
    const inNode = cur && cur.status !== 'done' && g.t >= cur.t - 2;
    if (inNode && (S.autoCut || g.auto) && thr > 0) {
      const need = cur.dv - (cur.dvDone || 0);
      if (THRUST_ACC * thr * h > need) thr = Math.max(0, need / (THRUST_ACC * h));
    }
    const c = w.step(s, g.t, h, thr);
    const dv = THRUST_ACC * thr * h;
    g.used += dv;
    if (g.auto && dv > 0) { autoBurned = true; g.autoLastThr = thr; }
    if (inNode && dv > 0) {
      cur.status = 'active';
      cur.dvDone = (cur.dvDone || 0) + dv;
      if (cur.dvDone >= cur.dv - (S.autoCut || g.auto ? 0.01 : 0.3)) {
        finishNode(cur); sfx.nodeDone();
        if (g.auto) toast(`MANOEUVRE ${g.plan.indexOf(cur) + 1} EXECUTEE`);
        else if (S.autoCut) { throttle = 0; g.cutUntilRelease = true; toast(`MANOEUVRE ${g.plan.indexOf(cur) + 1} OK — COUPURE AUTO`); }
        else toast(`MANOEUVRE ${g.plan.indexOf(cur) + 1} OK — COUPEZ LES GAZ`);
      } else if (!g.auto && S.autoCut && brakeDone(w.states(g.t + h, g.st), s, cur)) {
        finishNode(cur); sfx.nodeDone(); throttle = 0; g.cutUntilRelease = true;
        toast(`MANOEUVRE ${g.plan.indexOf(cur) + 1} : ARRET RELATIF — COUPURE AUTO`);
      }
    }
    g.t += h; gdt -= h;
    if (c && !g.result) { if (onContact(c)) break; }
    if (!g.result && w.isLost(s)) { endLevel(false, 'PERDU DANS LE VIDE'); break; }
  }
  if (g.auto) { throttle = autoBurned ? Math.max(0.05, g.autoLastThr || 1) : 0; g.autoThr = throttle; }
  // landed on the target, engine off -> mission complete
  if (!g.result && s.landed === w.target && throttle === 0) {
    g.landTimer += dt;
    if (g.landTimer > 1.5) {
      const gap = siteGap(w, s.theta);
      const where = gap != null && Math.abs(gap) < 5 ? 'POSE SUR LE SITE' : `POSE A ${Math.abs(gap).toFixed(0)} U DU SITE`;
      endLevel(true, `${where}${padAt(w.bodies[w.target], s.theta) >= 0 ? ' — PISTE' : ''}`);
    }
  } else g.landTimer = 0;

  g.throttle = throttle;
  g.thrustVis = lerp(g.thrustVis, throttle, Math.min(1, dt * 12));
  sfx.engine(throttle);

  g.trailTimer -= dt;
  if (s.landed < 0 && g.trailTimer <= 0 && !(g.result && !g.result.ok)) {
    g.trailTimer = 0.05;
    g.trail.push(s.x, s.y);
    if (g.trail.length > 2400) g.trail.splice(0, 2);
  }
  g.liveTimer -= dt;
  if (!g.result && g.liveTimer <= 0) {
    g.liveTimer = throttle > 0 ? 0.04 : 0.12;
    g.live = s.landed >= 0 ? null : simulatePlan(w, s, g.t, [], { horizon: 70, base: 1 / 30, maxSteps: 9000 });
  }
  if (g.result) g.endTimer += dt;
}

/** Ground contact: soft & upright & flat -> landed, otherwise crash. Returns true if the step loop must stop. */
function onContact(c) {
  const g = game, w = g.world, s = g.ship, b = w.bodies[c.k];
  const relV = Math.hypot(c.rvx, c.rvy);
  const tilt = Math.abs(wrapPi(s.heading - c.th));
  const slope = terrainSlope(b, c.th);
  if (b.kind === 'star') { crash(`DESINTEGRE PAR ${b.name}`, s); return true; }
  if (relV <= 7 && tilt < 0.42 && slope < 0.3) {
    w.placeLanded(s, c.k, c.th, g.t);
    s.heading = c.th;
    sfx.touchdown(relV > 3.5);
    if (relV > 1.5) fx.glitch = Math.max(fx.glitch, relV / 20);
    if (c.k === w.target) toast(padAt(b, c.th) >= 0 ? 'CONTACT — SUR LA PISTE' : 'CONTACT', 2);
    return false;
  }
  const why = relV > 7 ? `TROP RAPIDE ${relV.toFixed(1)} U/S` : tilt >= 0.42 ? `MAUVAISE ASSIETTE ${(tilt * 57.3).toFixed(0)}°` : `PENTE TROP FORTE ${(slope * 57.3).toFixed(0)}°`;
  crash(`CRASH SUR ${b.name} — ${why}`, s);
  return true;
}
function crash(reason, s) { game.crashAt = { x: s.x, y: s.y }; endLevel(false, reason); }

// ---------------------------------------------------------------- flight camera
function updateCamera(dt, instant) {
  const g = game, w = g.world, s = g.ship, cam = g.cam, { W, H, U } = V;
  const st = w.states(g.t, g.st);
  const near = w.nearest(s, st);
  const hudTop = 46 * U, hudBot = 90 * U;
  const availH = H - hudTop - hudBot, availW = W - 140 * U;
  cam.oy = (hudTop - hudBot) / 2; cam.ox = 0;
  // far framing: ship + target (+ whole level in LARGE)
  let box;
  if (g.camMode === 'large') { const b = w.bounds; box = [b.minX, b.minY, b.maxX, b.maxY]; }
  else {
    const tk = 4 * w.target, r = w.captureR;
    box = [Math.min(s.x, st[tk] - r), Math.min(s.y, st[tk + 1] - r), Math.max(s.x, st[tk] + r), Math.max(s.y, st[tk + 1] + r)];
  }
  const farS = clamp(Math.min(availW / (box[2] - box[0] + 60), availH / (box[3] - box[1] + 60)), 0.05, 3);
  const farX = (box[0] + box[2]) / 2, farY = (box[1] + box[3]) / 2;
  // close framing: ground below, local vertical up
  const vis = clamp(near.alt * 2.4 + 26, 30, 500);
  const closeS = availH / vis;
  const off = Math.min(near.alt, vis * 0.5) * 0.45;
  const closeX = s.x - near.nx * off, closeY = s.y - near.ny * off;
  const closeRot = -(near.th + Math.PI / 2);
  const b = w.bodies[near.k];
  let k;
  if (g.camMode === 'large') k = 0;
  else if (g.camMode === 'proche') k = 1;
  else { const a0 = 25, a1 = Math.max(70, b.r * 2.2); k = 1 - clamp((near.alt - a0) / (a1 - a0), 0, 1); k = k * k * (3 - 2 * k); }
  if (b.kind === 'star') k = 0;
  const ts = Math.exp(lerp(Math.log(farS), Math.log(Math.max(closeS, farS)), k));
  const tx = lerp(farX, closeX, k), ty = lerp(farY, closeY, k);
  const trot = k > 0.02 ? closeRot * 1 : 0;
  const f = instant ? 1 : Math.min(1, dt * 3);
  cam.s = Math.exp(lerp(Math.log(cam.s), Math.log(ts), f));
  cam.x = lerp(cam.x, tx, f); cam.y = lerp(cam.y, ty, f);
  const rotTarget = k > 0.02 ? trot : 0;
  const rotW = instant ? 1 : Math.min(1, dt * 2.5) * (k > 0.02 ? 1 : 0.6);
  cam.rot += wrapPi(rotTarget - cam.rot) * rotW;
  return { near, st };
}

// ---------------------------------------------------------------- drawing: flight
function drawStarfield(px = 0, py = 0) {
  const { W, H } = V;
  ctx.fillStyle = '#fff';
  for (const s of starfield) {
    const x = ((s.x * W - px * s.z * 0.05) % W + W) % W;
    const y = ((s.y * H - py * s.z * 0.05) % H + H) % H;
    ctx.globalAlpha = 0.12 + 0.28 * s.z;
    ctx.fillRect(x, y, 1.2, 1.2);
  }
  ctx.globalAlpha = 1;
}

function drawFlightWorld(time, near, st) {
  const g = game, w = g.world, cam = g.cam, s = g.ship, U = V.U;
  drawStarfield(cam.x * cam.s * Math.cos(cam.rot), cam.y * cam.s);
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff';
  const low = near.alt < 80 && s.landed < 0 || s.landed >= 0;
  drawSystem(w, g.t, cam, time, { hideTarget: near.k === w.target && low });
  drawSite(cam, w, st[4 * w.target], st[4 * w.target + 1], time, w.bodies[w.target].r * cam.s > 4);

  // flight plan (dim) and where you should be on it now
  if (g.planPred) {
    drawPath(cam, g.planPred, { dash: [9, 7], alpha: 0.3, fade: false, width: 1.1 });
    const at = pathAt(g.planPred, g.t);
    if (at && !at.after && s.landed < 0) {
      const [x, y] = toScreen(cam, at.x, at.y);
      ctx.globalAlpha = 0.6; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.rect(x - 4, y - 4, 8, 8); ctx.stroke();
      text('PLAN', x + 7, y - 6, 8, 'left', 0.5);
      ctx.globalAlpha = 1;
    }
  }
  // trail
  if (g.trail.length > 4) {
    ctx.globalAlpha = 0.35; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < g.trail.length; i += 2) { const [x, y] = toScreen(cam, g.trail[i], g.trail[i + 1]); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
    const [x, y] = toScreen(cam, s.x, s.y); ctx.lineTo(x, y);
    ctx.stroke(); ctx.globalAlpha = 1;
  }
  // live ballistic prediction: the slingshot lines
  if (g.live && !g.result) {
    drawPath(cam, g.live, { time });
    drawFlybys(cam, g.live, w, time);
    drawPathEnd(cam, g.live, w, g.t, !low);
  }
  // ground radar line
  if (near.alt < 90 && s.landed < 0 && !g.result) {
    const b = w.bodies[near.k];
    if (b.kind !== 'star') {
      const o = 4 * near.k;
      const gx = st[o] + near.nx * (near.d - near.alt - LEG_H), gy = st[o + 1] + near.ny * (near.d - near.alt - LEG_H);
      const [x0, y0] = toScreen(cam, s.x, s.y), [x1, y1] = toScreen(cam, gx, gy);
      ctx.save(); ctx.setLineDash([2, 5]); ctx.globalAlpha = 0.5; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); ctx.restore();
      ctx.beginPath(); ctx.moveTo(x1 - 6, y1); ctx.lineTo(x1 + 6, y1); ctx.globalAlpha = 0.8; ctx.stroke(); ctx.globalAlpha = 1;
    }
  }
  // ship + attitude markers
  if (!(g.result && !g.result.ok)) {
    const [x, y] = toScreen(cam, s.x, s.y);
    const a = s.heading + cam.rot;
    drawShip(x, y, a, g.thrustVis, shipPx(cam));
    const R = Math.max(shipPx(cam) * 2.2, 26 * U);
    const mark = (ang, kind, alpha = 0.8) => {
      const mx = x + Math.cos(ang + cam.rot) * R, my = y + Math.sin(ang + cam.rot) * R;
      ctx.globalAlpha = alpha; ctx.lineWidth = 1.3;
      ctx.beginPath();
      if (kind === 'pro') { ctx.arc(mx, my, 4, 0, TAU); ctx.moveTo(mx + 1, my); ctx.arc(mx, my, 1, 0, TAU); }
      else if (kind === 'retro') { ctx.arc(mx, my, 4, 0, TAU); ctx.moveTo(mx - 3, my - 3); ctx.lineTo(mx + 3, my + 3); ctx.moveTo(mx + 3, my - 3); ctx.lineTo(mx - 3, my + 3); }
      else if (kind === 'plan') { ctx.moveTo(mx, my - 6); ctx.lineTo(mx + 6, my); ctx.lineTo(mx, my + 6); ctx.lineTo(mx - 6, my); ctx.closePath(); }
      else { ctx.moveTo(x + Math.cos(ang + cam.rot) * (R - 5), y + Math.sin(ang + cam.rot) * (R - 5)); ctx.lineTo(mx, my); }
      ctx.stroke(); ctx.globalAlpha = 1;
    };
    if (!g.result) {
      const ref = s.landed >= 0 ? s.landed : dominantBody(w, st, s.x, s.y), o = 4 * ref;
      const vx = s.vx - st[o + 2], vy = s.vy - st[o + 3];
      if (Math.hypot(vx, vy) > 0.5) { const pa = Math.atan2(vy, vx); mark(pa, 'pro', 0.6); mark(pa + Math.PI, 'retro', 0.45); }
      const n = currentNode(g);
      if (n && n.t - g.t < 25) {
        const h = sasHeading({ ...g, sas: 'plan' }, st);
        if (h != null) mark(h, 'plan', 0.6 + 0.4 * Math.sin(time * 8));
      }
      // heading tick
      ctx.globalAlpha = 0.9; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * (R - 8), y + Math.sin(a) * (R - 8)); ctx.lineTo(x + Math.cos(a) * (R + 4), y + Math.sin(a) * (R + 4)); ctx.stroke();
      ctx.globalAlpha = 1;
    }
  } else if (g.crashAt) {
    const [x, y] = toScreen(cam, g.crashAt.x, g.crashAt.y);
    const k = Math.min(1, g.endTimer / 1.2);
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 14; i++) {
      const aa = i * 2.39996 + 0.3, r0 = k * 40 * U * (0.5 + (i % 3) * 0.3), r1 = r0 + 6 * U;
      ctx.globalAlpha = 1 - k * 0.8;
      ctx.beginPath(); ctx.moveTo(x + Math.cos(aa) * r0, y + Math.sin(aa) * r0); ctx.lineTo(x + Math.cos(aa) * r1, y + Math.sin(aa) * r1); ctx.stroke();
    }
    ctx.globalAlpha = 1 - k; ctx.beginPath(); ctx.arc(x, y, k * 26 * U, 0, TAU); ctx.stroke(); ctx.globalAlpha = 1;
  }
  // target off-screen arrow
  {
    const tk = 4 * w.target;
    const [x, y] = toScreen(cam, st[tk], st[tk + 1]);
    const m = 30, { W, H } = V;
    if (!low && (x < m || x > W - m || y < 50 * U || y > H - 96 * U)) {
      const a = Math.atan2(y - H / 2, x - W / 2);
      const ex = clamp(x, m + 40 * U, W - m - 70 * U), ey = clamp(y, 56 * U, H - 110 * U);
      ctx.save(); ctx.translate(ex, ey); ctx.rotate(a);
      ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(9, 0); ctx.lineTo(-6, -6); ctx.lineTo(-3, 0); ctx.lineTo(-6, 6); ctx.closePath(); ctx.stroke();
      ctx.restore();
      text('CIBLE', ex, ey + 16, 8, 'center', 0.6);
    }
  }
}

// ---------------------------------------------------------------- HUD and controls
function drawHUD(time, near, st) {
  const g = game, w = g.world, s = g.ship, { W, H, U } = V;
  const m = 12 * U;
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff'; ctx.lineWidth = 1.4;

  // top-right buttons: when they don't leave room for the title and the gauge (portrait),
  // they get their own row and everything else moves below
  const bs = 32 * U, gap = 6 * U;
  const rowW = bs * (1 + 1.6 + 1.9 + 1.2 + 1.5) + 4 * gap + (S.control === 'tilt' ? bs + gap : 0);
  const narrow = W - m - rowW < W / 2 + Math.min(240 * U, W * 0.34) / 2 + gap;
  const top = narrow ? m + bs + 8 * U : m;

  text(`NIV ${g.li + 1} ${g.L.name}`, m, top + 11 * U, 11);
  text(`T+${fmtT(g.t)}${g.warp > 1 ? `  ▶▶ X${g.warp}` : ''}`, m, top + 26 * U, 10, 'left', 0.75);

  // fuel gauge with par marker (on the right under the buttons in narrow layout)
  const gw = narrow ? Math.min(200 * U, W * 0.42) : Math.min(240 * U, W * 0.34);
  const gx = narrow ? W - m - gw : W / 2 - gw / 2, gy = top, gh = 9 * U;
  const left = Math.max(0, g.fuel - g.used);
  ctx.strokeRect(gx, gy, gw, gh);
  ctx.globalAlpha = 0.8; ctx.fillRect(gx + 2, gy + 2, Math.max(0, (gw - 4) * left / g.fuel), gh - 4); ctx.globalAlpha = 1;
  const parX = gx + gw * (1 - g.L.par / g.fuel);
  ctx.beginPath(); ctx.moveTo(parX, gy - 3 * U); ctx.lineTo(parX, gy + gh + 3 * U); ctx.stroke();
  text(`ΔV ${g.used.toFixed(1)} / PAR ${g.L.par}`, gx + gw / 2, gy + gh + 12 * U, 9, 'center', g.used > g.L.par ? 0.55 + 0.4 * Math.sin(time * 8) : 0.85);

  // guidance for the next maneuver
  const n = currentNode(g);
  let gl = null, ga = 0.9;
  if (n) {
    const idx = g.plan.indexOf(n) + 1, left2 = n.t - g.t;
    if (g.auto) { gl = n.status === 'active' || left2 <= 0 ? `PILOTE AUTO — POUSSEE ${idx}  RESTE ΔV ${dvLeft(n).toFixed(1)}` : `PILOTE AUTO — MANOEUVRE ${idx} DANS ${left2.toFixed(left2 < 10 ? 1 : 0)}S  ΔV ${n.dv.toFixed(1)}`; }
    else if (n.status === 'active') { gl = `MANOEUVRE ${idx} — POUSSEZ ! RESTE ΔV ${dvLeft(n).toFixed(1)}`; ga = 0.75 + 0.25 * Math.sin(time * 10); }
    else if (left2 > 0) gl = `MANOEUVRE ${idx} DANS ${left2.toFixed(left2 < 10 ? 1 : 0)}S  ΔV ${n.dv.toFixed(1)}  ${g.sas === 'plan' ? '◇ AUTO' : '◇ VISEZ LE LOSANGE'}`;
    else { gl = `MANOEUVRE ${idx} : ALLUMEZ !  ΔV ${n.dv.toFixed(1)}`; ga = 0.6 + 0.4 * Math.sin(time * 12); }
  } else if (g.auto && g.autoPhase === 'wait') gl = "PILOTE AUTO — APPROCHE, ALUNISSAGE AUTO A L'ARRIVEE";
  else if (g.auto && g.autoPhase === 'land') gl = `PILOTE AUTO — ALUNISSAGE SUR LE SITE  ALT ${Math.max(0, near.alt).toFixed(0)}`;
  else if (g.plan.length) gl = s.landed === w.target ? 'COUPEZ LES GAZ' : 'PLAN TERMINE — POSEZ-VOUS SUR LA CIBLE';
  const glY = narrow ? top + 44 * U : gy + gh + 27 * U;
  const glLines = gl ? wrap(gl, W - 2 * m, 10) : [];
  glLines.forEach((l, i) => text(l, W / 2, glY + i * 13 * U, 10, 'center', ga));
  if (n && n.status === 'active') {
    const bw = narrow ? Math.min(240 * U, W - 2 * m) : gw, bx0 = W / 2 - bw / 2, by = glY + (glLines.length - 1) * 13 * U + 6 * U;
    ctx.strokeRect(bx0, by, bw, 5 * U);
    ctx.fillRect(bx0, by, bw * clamp((n.dvDone || 0) / n.dv, 0, 1), 5 * U);
  }
  if (g.toast && clock < g.toast.until) text(g.toast.msg, W / 2, H * 0.3, 12, 'center', 0.7 + 0.3 * Math.sin(time * 10));
  if (left <= 0) text('RESERVOIR VIDE', W / 2, H * 0.3 + 18 * U, 12, 'center', 0.6 + 0.4 * Math.sin(time * 10));

  let bx = W - m - bs;
  button('II', bx, m, bs, bs, pauseGame, { size: 12 }); bx -= bs * 1.6 + gap;
  button('PLAN', bx, m, bs * 1.6, bs, () => openPlanner(true), { size: 9 }); bx -= bs * 1.9 + gap;
  button(`VUE ${CAMS.find((c) => c[0] === g.camMode)[1]}`, bx, m, bs * 1.9, bs, cycleCam, { size: 8 }); bx -= bs * 1.2 + gap;
  button(`X${g.warp}`, bx, m, bs * 1.2, bs, cycleWarp, { size: 10, active: g.warp > 1 }); bx -= bs * 1.5 + gap;
  button('AUTO', bx, m, bs * 1.5, bs, () => (g.auto ? disengageAuto('PILOTE AUTO COUPE') : engageAuto()), { size: 9, active: g.auto });
  if (S.control === 'tilt') { bx -= bs + gap; button('CAL', bx, m, bs, bs, () => { input.calibrate(); fx.glitch = 0.3; }, { size: 9 }); }

  // telemetry: landing data near the ground, navigation data otherwise
  const b = w.bodies[near.k];
  const tx = W / 2, ty = H - 62 * U;
  if ((near.alt < 160 || s.landed >= 0) && b.kind !== 'star') {
    const tilt = Math.abs(wrapPi(s.heading - near.th)) * 57.3;
    const slope = terrainSlope(b, near.th) * 57.3;
    const pad = padAt(b, near.th) >= 0;
    const vr = near.vr, vt = near.vt;
    const speed = Math.hypot(vr, vt);
    const warn = (bad) => (bad ? 0.5 + 0.5 * Math.sin(time * 14) : 0.9);
    const lx = m, ly = (narrow ? top + 64 * U : 60 * U), lh = 14 * U;
    text(`${b.name}`, lx, ly, 10, 'left', 0.9);
    text(`ALT    ${Math.max(0, near.alt).toFixed(1)}`, lx, ly + lh, 10, 'left', 0.9);
    text(`V.VERT ${vr.toFixed(1)}`, lx, ly + 2 * lh, 10, 'left', warn(vr < -7 && near.alt < 30));
    text(`V.HOR  ${vt.toFixed(1)}`, lx, ly + 3 * lh, 10, 'left', warn(Math.abs(vt) > 5 && near.alt < 30));
    text(`ASSIET ${tilt.toFixed(0)}°`, lx, ly + 4 * lh, 10, 'left', warn(tilt > 24 && near.alt < 30));
    text(`PENTE  ${slope.toFixed(0)}° ${pad ? '▣PISTE' : ''}`, lx, ly + 5 * lh, 10, 'left', warn(slope > 17 && near.alt < 30));
    text('POSE: V<7 ASS<24° PENTE<17°', lx, ly + 6 * lh, 8, 'left', 0.45);
    if (speed > 7 && near.alt < 40 && vr < 0) text('TROP RAPIDE', W / 2, H * 0.3 + 36 * U, 12, 'center', 0.5 + 0.5 * Math.sin(time * 14));
  } else {
    const r = w.relToTarget(s, st);
    text(`CIBLE ${r.d.toFixed(0)}   V.REL ${r.relV.toFixed(1)}`, tx, ty, 10, 'center', 0.75);
  }

  drawControls(time);
}

function drawControls(time) {
  const g = game, { W, H, U } = V;
  const m = 14 * U;
  // throttle (gaz): one big hold-to-thrust button — pressed = full thrust, released = engine off
  const R = Math.min(52 * U, H * 0.16), cx = W - m - R, cy = H - m - R;
  const on = g.throttle > 0;
  ctx.lineWidth = 1.8;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.stroke();
  ctx.globalAlpha = 0.4; ctx.beginPath(); ctx.arc(cx, cy, R - 6 * U, 0, TAU); ctx.stroke(); ctx.globalAlpha = 1;
  if (on) { ctx.globalAlpha = 0.25 + 0.1 * Math.sin(time * 40); ctx.beginPath(); ctx.arc(cx, cy, R - 6 * U, 0, TAU); ctx.fill(); ctx.globalAlpha = 1; }
  // flame glyph
  ctx.beginPath();
  ctx.moveTo(cx - R * 0.28, cy - R * 0.25); ctx.lineTo(cx + R * 0.28, cy - R * 0.25);
  ctx.moveTo(cx - R * 0.2, cy - R * 0.25); ctx.lineTo(cx, cy + R * (on ? 0.45 : 0.25)); ctx.lineTo(cx + R * 0.2, cy - R * 0.25);
  ctx.stroke();
  text(g.auto ? 'GAZ (AUTO)' : 'GAZ', cx, cy - R - 8 * U, 9, 'center', 0.7);
  text(on ? 'POUSSEE' : 'MAINTENIR', cx, cy + R * 0.72, 8, 'center', on ? 1 : 0.5);
  if (S.control !== 'tilt') {
    widget({
      x: cx - R - 10 * U, y: cy - R - 10 * U, w: 2 * R + 20 * U, h: 2 * R + 20 * U,
      down: () => { input.touchHold = true; },
      up: () => { input.touchHold = false; },
    });
  }

  // attitude (assiette): spring-back stick + hold modes
  const sw = Math.min(190 * U, Math.max(W * 0.3, W - 2 * m - 2 * R - 24 * U)), sh = 44 * U, sx = m, sy = H - m - sh;
  if (S.control !== 'tilt') {
    ctx.strokeRect(sx, sy, sw, sh);
    ctx.globalAlpha = 0.35;
    ctx.beginPath(); ctx.moveTo(sx + sw / 2, sy + 6); ctx.lineTo(sx + sw / 2, sy + sh - 6); ctx.stroke();
    text('◄', sx + 14 * U, sy + sh / 2 + 1, 12, 'center', 0.4, 'middle');
    text('►', sx + sw - 14 * U, sy + sh / 2 + 1, 12, 'center', 0.4, 'middle');
    ctx.globalAlpha = 1;
    const kx = sx + sw / 2 + input.turn * (sw / 2 - 18 * U);
    ctx.beginPath(); ctx.arc(kx, sy + sh / 2, 15 * U, 0, TAU); ctx.stroke();
    ctx.beginPath(); ctx.arc(kx, sy + sh / 2, 4 * U, 0, TAU); ctx.stroke();
    text('ASSIETTE', sx, sy - 44 * U, 9, 'left', 0.7);
    let x0 = 0;
    const setTurn = (p) => { input.touchTurn = clamp((p.x - x0) / (sw / 2 - 18 * U), -1, 1); };
    widget({
      x: sx, y: sy - 4 * U, w: sw, h: sh + 8 * U,
      down: (p) => { x0 = p.x; input.touchTurn = 0; },
      move: setTurn,
      up: () => { input.touchTurn = 0; },
    });
  }
  // SAS hold modes
  const bw = (sw - 4 * 4 * U) / 5, by = sy - 38 * U;
  SAS.forEach(([id, label], i) => button(label, sx + i * (bw + 4 * U), by, bw, 30 * U, () => { g.sas = id; }, { size: 7.5, active: g.sas === id }));
}

// ---------------------------------------------------------------- menus
function drawTitle(time) {
  const { W, H, U } = V;
  drawStarfield(time * 30, 0);
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff';
  const cx = W / 2, cy = H * 0.45, R = Math.min(W, H) * 0.22;
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(cx, cy, R * 0.28, 0, TAU); ctx.stroke();
  ctx.save(); ctx.setLineDash([2, 6]); ctx.lineDashOffset = -time * 20; ctx.globalAlpha = 0.7;
  ctx.beginPath();
  for (let i = -60; i <= 60; i++) {
    const th = i / 60 * 2.3, r = R * 0.55 / (1 + 0.9 * Math.cos(th)) * 1.9;
    const x = cx + Math.cos(th + 0.6) * r, y = cy + Math.sin(th + 0.6) * r;
    if (i === -60) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke(); ctx.restore();
  const th = ((time * 0.6) % 4.6) - 2.3, r = R * 0.55 / (1 + 0.9 * Math.cos(th)) * 1.9;
  drawShip(cx + Math.cos(th + 0.6) * r, cy + Math.sin(th + 0.6) * r, th + 0.6 + Math.PI / 2 + 0.4, 0.5, 9 * U);
  ctx.font = `bold ${Math.round(54 * U)}px "Courier New", monospace`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.lineWidth = 1.6;
  ctx.strokeText('FRONDE', W / 2, H * 0.2);
  text('PILOTAGE GRAVITATIONNEL', W / 2, H * 0.2 + 22 * U, 11, 'center', 0.8);
  text('— TOUCHER POUR DEMARRER —', W / 2, H * 0.84, 13, 'center', 0.5 + 0.5 * Math.sin(time * 4));
  text('PLANIFIEZ • DECOLLEZ • FRONDEZ • POSEZ-VOUS', W / 2, H * 0.84 + 20 * U, 9, 'center', 0.5);
  button('', 0, 0, W, H, startFromTitle, { frame: false });
}

function drawSelect(time) {
  const { W, H, U } = V;
  drawStarfield(time * 10, 0);
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff';
  text('SELECTION DE MISSION', W / 2, 34 * U, 16, 'center');
  if (selectMsg && clock < selectMsg.until) text(selectMsg.msg, W / 2, H - 58 * U, 11, 'center', 0.6 + 0.4 * Math.sin(clock * 10));
  const n = LEVELS.length, cols = W > H ? 4 : 2, rows = Math.ceil(n / cols);
  const gap = 12 * U, top = 56 * U, bottom = 64 * U;
  const cw = Math.min(170 * U, (W - gap * (cols + 1)) / cols);
  const ch = Math.min(110 * U, (H - top - bottom - gap * (rows - 1)) / rows);
  const x0 = (W - (cw * cols + gap * (cols - 1))) / 2;
  LEVELS.forEach((L, i) => {
    const x = x0 + (i % cols) * (cw + gap), y = top + Math.floor(i / cols) * (ch + gap);
    const open = unlocked(i), best = save.best[i];
    button('', x, y, cw, ch, () => { if (open) startLevel(i); else { fx.glitch = 0.4; sfx.denied(); } }, { alpha: open ? 1 : 0.35 });
    text(String(i + 1).padStart(2, '0'), x + 10 * U, y + 22 * U, 18, 'left', open ? 1 : 0.35);
    text(L.name, x + 10 * U, y + 40 * U, 10, 'left', open ? 0.9 : 0.35);
    if (!open) text('VERROUILLE', x + 10 * U, y + ch - 12 * U, 9, 'left', 0.35);
    else {
      const ns = best != null ? stars(best, L.par) : 0;
      for (let k = 0; k < 3; k++) vecStar(x + 16 * U + k * 18 * U, y + ch - 18 * U, 6 * U, k < ns);
      if (best != null) text(`ΔV ${best}`, x + cw - 10 * U, y + ch - 13 * U, 9, 'right', 0.7);
    }
  });
  const bw = 120 * U, bh = 32 * U;
  button('REGLAGES', W / 2 - bw - 6 * U, H - bh - 16 * U, bw, bh, () => { settingsBack = 'select'; state = 'settings'; });
  button('TITRE', W / 2 + 6 * U, H - bh - 16 * U, bw, bh, () => { state = 'title'; });
}

function drawSettings(time) {
  const { W, H, U } = V;
  ctx.globalAlpha = 0.92; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
  drawStarfield(time * 6, 0);
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff';
  text('REGLAGES', W / 2, 36 * U, 16, 'center');
  const tilt = S.control === 'tilt';
  const rows = [
    ['COMMANDES', tilt ? 'INCLINAISON' : 'TACTILE', () => { S.control = tilt ? 'touch' : 'tilt'; if (!tilt) input.enableTilt(); }],
    ...(tilt ? [
      ['SENSIBILITE', ['DOUCE', 'NORMALE', 'VIVE'][S.sensitivity], () => { S.sensitivity = (S.sensitivity + 1) % 3; }],
      ['INVERSER POUSSEE', S.invertThrust ? 'OUI' : 'NON', () => { S.invertThrust = !S.invertThrust; }],
      ['INVERSER ROTATION', S.invertTurn ? 'OUI' : 'NON', () => { S.invertTurn = !S.invertTurn; }],
    ] : []),
    ['COUPURE AUTO EN FIN DE MANOEUVRE', S.autoCut ? 'OUI' : 'NON', () => { S.autoCut = !S.autoCut; }],
    ['EFFET ECRAN', ['FORT', 'LEGER', 'AUCUN'][S.fx], () => { S.fx = (S.fx + 1) % 3; fx.glitch = 0.5; }],
    ['SON', S.sound ? 'OUI' : 'NON', () => { S.sound = !S.sound; sfx.setMuted(!S.sound); }],
  ];
  const rh = Math.min(40 * U, (H - 150 * U) / rows.length);
  const w = Math.min(420 * U, W - 40 * U), x = (W - w) / 2;
  rows.forEach(([label, val, fn], i) => {
    const y = 56 * U + i * rh;
    text(label, x, y + rh / 2 + 4, 11, 'left', 0.85);
    button(val, x + w - 150 * U, y + 4, 150 * U, rh - 8, () => { fn(); persist(); }, { size: 11 });
  });
  const bh = 32 * U;
  button('RETOUR', W / 2 - 70 * U, H - bh - 16 * U, 140 * U, bh, () => { state = settingsBack; });
  text('CLAVIER: ↑ OU ESPACE (MAINTENIR) GAZ  ←→ ASSIETTE  1-5 MODES  T TEMPS  V VUE  M PLAN', W / 2, H - bh - 28 * U, 8, 'center', 0.5);
}

function drawBrief(time) {
  const { W, H, U } = V;
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff';
  const w = Math.min(480 * U, W - 30 * U), h = Math.min(300 * U, H - 30 * U);
  const x = (W - w) / 2, y = (H - h) / 2;
  panel(x, y, w, h);
  const L = game.L;
  text(`MISSION ${game.li + 1}`, x + 16 * U, y + 26 * U, 11, 'left', 0.7);
  text(L.name, x + 16 * U, y + 48 * U, 18);
  let yy = y + 72 * U;
  for (const line of wrap(L.hint, w - 32 * U, 11)) { text(line, x + 16 * U, yy, 11, 'left', 0.9); yy += 15 * U; }
  yy += 6 * U;
  text(`RESERVOIR ΔV ${L.fuel}   ★★★ SI ΔV ≤ ${L.par}`, x + 16 * U, yy, 10, 'left', 0.8); yy += 16 * U;
  for (const l of [
    '1. PLAN DE VOL : FAITES DEFILER LE TEMPS, PLACEZ VOS POUSSEES.',
    '2. VOL MANUEL : GAZ A DROITE, ASSIETTE A GAUCHE, MODE PLAN ◇.',
    '3. POSE SUR LA CIBLE : LENT, DROIT, SUR UN TERRAIN PLAT.',
  ]) { text(l, x + 16 * U, yy, 9, 'left', 0.65); yy += 13 * U; }
  const bh = 34 * U, bw = (w - 48 * U) / 2;
  button('PLANIFIER ▶', x + 16 * U, y + h - bh - 14 * U, bw, bh, () => openPlanner(false), { size: 13 });
  button('ANNULER', x + w - bw - 16 * U, y + h - bh - 14 * U, bw, bh, abortMission, { size: 11 });
}

function drawPause() {
  const { W, H, U } = V;
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff';
  const items = [
    ['REPRENDRE', () => { state = 'play'; }],
    ['PLAN DE VOL', () => openPlanner(true)],
    ['RECOMMENCER', () => startLevel(game.li)],
    ['REGLAGES', () => { settingsBack = 'pause'; state = 'settings'; }],
    [null, null],
  ];
  const w = Math.min(280 * U, W - 30 * U), bh = 32 * U, gap = 7 * U;
  const h = items.length * (bh + gap) + 48 * U;
  const x = (W - w) / 2, y = (H - h) / 2;
  panel(x, y, w, h);
  text('PAUSE', W / 2, y + 26 * U, 14, 'center');
  items.forEach(([l, fn], i) => {
    const by = y + 40 * U + i * (bh + gap);
    if (l) button(l, x + 16 * U, by, w - 32 * U, bh, fn, { size: 11 });
    else abortButton(x + 16 * U, by, w - 32 * U, bh);
  });
}

function drawEnd(time) {
  const g = game, r = g.result, { W, H, U } = V;
  if (g.endTimer < 1.1) return;
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff';
  const w = Math.min(400 * U, W - 30 * U), h = Math.min(230 * U, H - 30 * U);
  const x = (W - w) / 2, y = (H - h) / 2;
  panel(x, y, w, h);
  text(r.ok ? 'MISSION REUSSIE' : 'ECHEC', W / 2, y + 32 * U, 18, 'center');
  text(r.reason, W / 2, y + 52 * U, 10, 'center', 0.75);
  if (r.ok) {
    for (let k = 0; k < 3; k++) vecStar(W / 2 + (k - 1) * 34 * U, y + 84 * U, 12 * U, k < r.stars);
    text(`ΔV UTILISE ${r.dv.toFixed(1)}   PAR ${g.L.par}   T+${fmtT(g.t)}`, W / 2, y + 116 * U, 11, 'center', 0.9);
    text(r.record ? 'NOUVEAU RECORD !' : `RECORD ΔV ${save.best[g.li]}`, W / 2, y + 132 * U, 10, 'center', r.record ? 0.6 + 0.4 * Math.sin(time * 8) : 0.6);
  } else text(`ΔV UTILISE ${r.dv.toFixed(1)}`, W / 2, y + 90 * U, 11, 'center', 0.8);
  const bh = 34 * U, gap = 8 * U, bw = (w - 32 * U - gap * 2) / 3;
  const hasNext = r.ok && g.li + 1 < LEVELS.length;
  [
    ['REJOUER', () => startLevel(g.li)],
    [hasNext ? 'SUIVANT' : 'NIVEAUX', hasNext ? () => startLevel(g.li + 1) : () => { state = 'select'; }],
    ['MENU', () => { state = 'select'; }],
  ].forEach(([l, fn], i) => button(l, x + 16 * U + i * (bw + gap), y + h - bh - 14 * U, bw, bh, fn, { size: 10 }));
}

// ---------------------------------------------------------------- main loop
let last = performance.now(), clock = 0, prevState = state;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now; clock += dt;
  uiBeginFrame();
  const { W, H, U } = V;
  if (state !== prevState) {
    if (!(prevState === 'play' && state === 'end')) sfx.transition();
    fx.glitch = Math.max(fx.glitch, 0.45);
    if (state === 'brief' || state === 'plan' || (state === 'end')) sfx.chatter(state === 'plan' ? 0.5 : 0.9);
    sfx.ambience(state === 'play' || state === 'calib' ? 0.45 : state === 'plan' ? 0.75 : 1);
    prevState = state;
  }

  if (state === 'calib') {
    calibTimer -= dt;
    if (calibTimer <= 0) { input.calibrate(); state = 'play'; fx.glitch = 0.35; sfx.select(); }
  }
  if (state === 'play') { updateFlight(dt); if (game.result && game.endTimer > 0) state = 'end'; }
  else if (state === 'end') updateFlight(dt);

  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff';
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';

  const flightView = ['play', 'pause', 'calib', 'end', 'brief'].includes(state) || (state === 'settings' && settingsBack === 'pause');
  if (flightView && game) {
    const { near, st } = updateCamera(dt, !game.camInit);
    game.camInit = true;
    drawFlightWorld(clock, near, st);
    if (state === 'play' || state === 'calib') drawHUD(clock, near, st);
  }
  if (state === 'title') drawTitle(clock);
  else if (state === 'select') drawSelect(clock);
  else if (state === 'settings') { uiBeginFrame(); drawSettings(clock); }
  else if (state === 'brief') drawBrief(clock);
  else if (state === 'plan' && planner) planner.draw(clock, dt);
  else if (state === 'pause') { uiBeginFrame(); drawPause(); }
  else if (state === 'calib') {
    text('CALIBRATION', W / 2, H / 2 - 10 * U, 16, 'center', 0.6 + 0.4 * Math.sin(clock * 14));
    text("TENEZ LE TELEPHONE EN POSITION NEUTRE", W / 2, H / 2 + 12 * U, 10, 'center', 0.8);
  } else if (state === 'end') { uiBeginFrame(); drawEnd(clock); }

  fx.glitch = Math.max(0, fx.glitch - dt * 1.2);
  fx.flash = Math.max(0, fx.flash - dt * 2);
  if (crt) {
    const amt = [1, 0.55, 0][S.fx];
    crt.render({ time: clock, dt, amount: amt, glitch: S.fx < 2 ? fx.glitch : 0, flash: fx.flash * 0.5, persistence: S.fx === 2 ? 0 : 0.78 });
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

document.addEventListener('visibilitychange', () => { if (document.hidden) { pauseGame(); sfx.engine(0); } });

// debugging / automated tests
window.__fronde = {
  get state() { return state; }, get game() { return game; }, get planner() { return planner; },
  startLevel, openPlanner, input, setState: (s) => { state = s; },
};

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
