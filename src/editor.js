// Flight-plan editor: scrub time to see where everything will be, place time-stamped burns,
// see the whole predicted trajectory (slingshots, arrival, landing site), then launch.
import { THRUST_ACC } from './physics.js';
import { simulatePlan, pendingNodes, dvLeft, pathAt, landingCost, searchPlan } from './plan.js';
import {
  V, TAU, clamp, fmtT, text, wrap, button, jog, panel, widget, ui, makeCam, toScreen, fromScreen,
  drawSystem, drawPath, drawFlybys, drawPathEnd, drawShip, shipPx, drawSite, siteGap,
} from './gfx.js';
import { terrainR } from './physics.js';
import { drawTuto, startTuto } from './tuto.js';

const DEG = Math.PI / 180;
const isPending = (n) => n.status === 'pending' || n.status === 'active';

export class Planner {
  /** game: { world, ship, t, plan, L, fuel, used }  — inFlight: editing during the mission. */
  constructor(game, { inFlight, onLaunch, onMenu, onAutoChange, onSearchDone, onNodeAdded, tuto, onTutoDone, onTutoStep }) {
    this.g = game;
    this.inFlight = inFlight;
    this.onLaunch = onLaunch;
    this.onMenu = onMenu;
    this.onAutoChange = onAutoChange;
    this.onSearchDone = onSearchDone;
    this.onNodeAdded = onNodeAdded;
    this.onTutoDone = onTutoDone;
    this.onTutoStep = onTutoStep;
    this.rects = {};
    this.tuto = null;
    this.tau = game.t;
    this.cam = makeCam();
    this.dirty = true;
    this.pred = null;
    this.ptrs = new Map();
    this.camFit = 'all';
    if (tuto) startTuto(this); // the tutorial has the player create the first step
    else if (!inFlight && game.plan.length === 0) this.addDefaultLaunch();
    this.sel = pendingNodes(game.plan)[0] || null;
    this.recompute();
    this.fit('all', true);
  }

  get tMin() { return this.g.t; }

  /** Cycle the landing site through the target's pads and zoom on it. */
  nextSite() {
    const w = this.g.world, pads = w.bodies[w.target].terrain.pads;
    const i = pads.findIndex((p) => Math.abs(p.a - w.siteTheta) < 1e-6);
    w.siteTheta = pads[(i + 1) % pads.length].a;
    this.fit('target');
  }

  siteName() {
    const w = this.g.world, pads = w.bodies[w.target].terrain.pads;
    const i = pads.findIndex((p) => Math.abs(p.a - w.siteTheta) < 1e-6);
    return i >= 0 ? `PISTE ${i + 1}` : 'SITE LIBRE';
  }

  addDefaultLaunch() {
    const w = this.g.world, L = this.g.L;
    const b = w.bodies[L.start];
    const vOrb = Math.sqrt(b.mass / b.r);
    // lean toward the target
    const st = w.states(0);
    const site = L.startSite ?? -Math.PI / 2;
    const tx = st[4 * w.target] - st[4 * L.start], ty = st[4 * w.target + 1] - st[4 * L.start + 1];
    const cross = Math.cos(site) * ty - Math.sin(site) * tx;
    this.g.plan.push({ t: 3, dv: Math.round(vOrb * 1.75), angle: Math.sign(cross || 1) * 50 * DEG, dvDone: 0, status: 'pending' });
  }

  /** Start the automatic plan search (spread over frames). */
  startSearch() {
    const g = this.g;
    this.search = searchPlan(g.world, g.ship, g.t);
    this.searchProgress = 0;
  }

  stepSearch() {
    if (!this.search) return;
    const t0 = performance.now();
    while (performance.now() - t0 < 22) {
      const r = this.search.next();
      if (r.done) {
        this.search = null;
        const g = this.g;
        if (!r.value) { this.searchMsg = 'AUCUNE SOLUTION TROUVEE'; return; }
        // replace the pending maneuvers by the computed ones
        for (const n of pendingNodes(g.plan)) g.plan.splice(g.plan.indexOf(n), 1);
        g.plan.push(...r.value.nodes);
        this.sel = r.value.nodes[0];
        this.tau = this.sel.t;
        this.dirty = true;
        this.searchMsg = `PLAN CALCULE — ΔV ESTIME ${r.value.cost.toFixed(0)}`;
        this.onSearchDone && this.onSearchDone();
        return;
      }
      this.searchProgress = r.value;
    }
  }

  recompute() {
    const g = this.g;
    const nodes = pendingNodes(g.plan);
    this.pred = simulatePlan(g.world, g.ship, g.t, nodes, { horizon: 110, base: 1 / 60, maxSteps: 40000 });
    this.dvPlan = nodes.reduce((a, n) => a + dvLeft(n), 0);
    this.landCost = landingCost(this.pred, g.world);
    this.dirty = false;
  }

  layout() {
    const { W, H, U } = V;
    if (W >= H) {
      const pw = Math.min(240 * U, W * 0.38);
      return { portrait: false, map: { x: 0, y: 0, w: W - pw, h: H }, panel: { x: W - pw, y: 0, w: pw, h: H }, tl: { x: 14 * U, y: H - 30 * U, w: W - pw - 28 * U } };
    }
    const ph = Math.min(360 * U, H * 0.5);
    return { portrait: true, map: { x: 0, y: 0, w: W, h: H - ph }, panel: { x: 0, y: H - ph, w: W, h: ph }, tl: { x: 14 * U, y: H - ph - 30 * U, w: W - 28 * U } };
  }

  fit(what, instant = false) {
    const g = this.g, w = g.world, lay = this.layout();
    this.camFit = what;
    let box;
    if (what === 'all') { const b = w.bounds; box = [b.minX, b.minY, b.maxX, b.maxY]; }
    else {
      const k = what === 'target' ? w.target : g.L.start;
      const st = w.states(what === 'target' && this.pred && this.pred.end ? this.pred.end.t : this.tau);
      if (what === 'target' && this.pred && this.pred.end) this.tau = this.pred.end.t;
      const b = w.bodies[k], r = b.rMax * 1.35;
      box = [st[4 * k] - r, st[4 * k + 1] - r, st[4 * k] + r, st[4 * k + 1] + r];
      this.follow = k;
    }
    if (what === 'all') this.follow = -1;
    const s = Math.min(lay.map.w * 0.92 / (box[2] - box[0]), (lay.map.h - 50 * V.U) * 0.92 / (box[3] - box[1]));
    if (what === 'all') this.allScale = s;
    this.camTarget = { x: (box[0] + box[2]) / 2, y: (box[1] + box[3]) / 2, s };
    if (instant) Object.assign(this.cam, this.camTarget);
  }

  timelineMax() {
    const p = this.pred;
    const end = p ? Math.max(p.tEnd, p.end ? p.end.t : 0) : 0;
    return Math.max(120, Math.ceil((Math.max(end, this.tMin + 40) + 15) / 30) * 30);
  }

  // ---------------------------------------------------------------- editing
  nodeIndex() { return pendingNodes(this.g.plan).indexOf(this.sel); }
  selectRel(d) {
    const list = [...this.g.plan].sort((a, b) => a.t - b.t);
    if (!list.length) return;
    const i = list.indexOf(this.sel);
    this.sel = list[(i + d + list.length) % list.length];
    this.tau = Math.max(this.sel.t, this.tMin);
  }
  addNode(at) {
    const t = at != null ? Math.max(at, this.tMin + 0.05) : Math.max(this.tau, this.tMin + 1);
    const n = { t: at != null ? Math.round(t * 100) / 100 : Math.round(t * 2) / 2, dv: 10, angle: 0, dvDone: 0, status: 'pending' };
    this.tau = n.t; this.flash = 1;
    this.g.plan.push(n);
    this.sel = n; this.dirty = true;
  }
  deleteNode() {
    if (!this.sel || !isPending(this.sel)) return;
    const i = this.g.plan.indexOf(this.sel);
    if (i >= 0) this.g.plan.splice(i, 1);
    this.sel = pendingNodes(this.g.plan)[0] || null; this.dirty = true;
  }
  edit(fn) { if (this.sel && isPending(this.sel)) { fn(this.sel); this.dirty = true; } }

  /** What a step is doing right now, in words: done / missed / burning / in N s / planned at T+. */
  nodeStatus(n) {
    const g = this.g;
    if (n.status === 'done') return { txt: `FAITE — ΔV DEPENSE ${(n.dvDone || n.dv).toFixed(1)}`, past: true };
    if (n.status === 'missed') return { txt: 'MANQUEE — NON EXECUTEE', past: true };
    if (n.status === 'active') return { txt: `POUSSEE EN COURS — RESTE ΔV ${dvLeft(n).toFixed(1)}`, now: true };
    if (!this.inFlight) return { txt: `PREVUE A T+${fmtT(n.t)} — MOTEUR COUPE AVANT ET APRES` };
    const left = n.t - g.t;
    return { txt: left > 0 ? `A VENIR — DANS ${left.toFixed(left < 10 ? 1 : 0)} S` : 'IMMINENTE' };
  }

  // ---------------------------------------------------------------- input on the map
  mapHandlers(lay) {
    const self = this;
    ui.background = {
      down(p) {
        self.ptrs.set(p.id, { x: p.x, y: p.y, x0: p.x, y0: p.y, t0: performance.now(), hit: self.pathHit(p.x, p.y) });
        self.pinch = null;
      },
      move(p) {
        const q = self.ptrs.get(p.id); if (!q) return;
        const cam = self.cam;
        if (self.ptrs.size >= 2) {
          q.x = p.x; q.y = p.y;
          const [a, b] = [...self.ptrs.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
          if (self.pinch) {
            const [wx, wy] = fromScreen(cam, self.pinch.mx, self.pinch.my);
            cam.s = clamp(cam.s * d / self.pinch.d, 0.05, 40);
            const [wx2, wy2] = fromScreen(cam, mx, my);
            cam.x += wx - wx2; cam.y += wy - wy2;
          }
          self.pinch = { d, mx, my };
        } else {
          cam.x -= (p.x - q.x) / cam.s; cam.y -= (p.y - q.y) / cam.s;
          q.x = p.x; q.y = p.y;
        }
        self.camTarget = null; self.follow = -1;
      },
      up(p) {
        const q = self.ptrs.get(p.id);
        self.ptrs.delete(p.id); self.pinch = null;
        if (q && !q.used && Math.hypot(p.x - q.x0, p.y - q.y0) < 8) self.tapMap(p.x, p.y, q.hit);
      },
    };
    ui.wheel = (e) => {
      const cam = this.cam;
      const [wx, wy] = fromScreen(cam, e.clientX, e.clientY);
      cam.s = clamp(cam.s * Math.exp(-e.deltaY * 0.0015), 0.05, 40);
      const [wx2, wy2] = fromScreen(cam, e.clientX, e.clientY);
      cam.x += wx - wx2; cam.y += wy - wy2;
      this.camTarget = null; this.follow = -1;
    };
  }

  /** Nearest point of the predicted path (after now) under the finger: { t, x, y } in screen px, or null. */
  pathHit(x, y) {
    const p = this.pred;
    if (!p) return null;
    let best = null, bd = 18 * V.U;
    for (let i = 0; i < p.times.length; i++) {
      if (p.times[i] < this.tMin + 0.05) continue;
      const [sx, sy] = toScreen(this.cam, p.pts[2 * i], p.pts[2 * i + 1]);
      const d = Math.hypot(sx - x, sy - y);
      if (d < bd) { bd = d; best = { t: p.times[i], x: sx, y: sy }; }
    }
    return best;
  }

  tapMap(x, y, hit) {
    if (!this.pred) return;
    let best = null, bd = 26 * V.U;
    for (const m of this.pred.marks) {
      const [sx, sy] = toScreen(this.cam, m.x, m.y);
      const d = Math.hypot(sx - x, sy - y);
      if (d < bd) { bd = d; best = m.n; }
    }
    if (best) { this.sel = best; this.tau = Math.max(best.t, this.tMin); return; }
    if (hit) { this.tau = hit.t; return; } // tap on the trajectory: preview that moment
    // tap on the target's ground: choose the landing site (snaps to a nearby pad)
    const w = this.g.world, k = w.target, b = w.bodies[k];
    const st = w.states(this.tau, new Float64Array(w.bodies.length * 4));
    const [wx, wy] = fromScreen(this.cam, x, y);
    const dx = wx - st[4 * k], dy = wy - st[4 * k + 1];
    const th = Math.atan2(dy, dx);
    if (Math.abs(Math.hypot(dx, dy) - terrainR(b, th)) < 14 / this.cam.s + 2) {
      const pad = b.terrain.pads.find((p) => Math.abs(Math.atan2(Math.sin(th - p.a), Math.cos(th - p.a))) < p.half * 2.5);
      w.siteTheta = pad ? pad.a : th;
    }
  }

  // ---------------------------------------------------------------- drawing
  draw(time, dt) {
    const g = this.g, w = g.world, { W, H, U } = V, c = V.ctx;
    this.stepSearch();
    if (this.dirty) this.recompute();
    const lay = this.layout();
    const cam = this.cam;
    cam.ox = (lay.map.x + lay.map.w / 2) - W / 2;
    cam.oy = (lay.map.y + lay.map.h / 2) - H / 2 - 12 * U;
    cam.rot = 0;
    if (this.follow >= 0 && this.camTarget) {
      const st = w.states(this.tau);
      this.camTarget.x = st[4 * this.follow]; this.camTarget.y = st[4 * this.follow + 1];
    }
    if (this.camTarget) {
      const k = Math.min(1, dt * 5);
      cam.x += (this.camTarget.x - cam.x) * k; cam.y += (this.camTarget.y - cam.y) * k;
      cam.s = Math.exp(Math.log(cam.s) + (Math.log(this.camTarget.s) - Math.log(cam.s)) * k);
    }
    this.mapHandlers(lay);
    // long press on the trajectory: new maneuver at that point
    let press = null;
    if (this.ptrs.size === 1) {
      const q = [...this.ptrs.values()][0];
      if (q.hit && !q.used && Math.hypot(q.x - q.x0, q.y - q.y0) < 8) {
        const k = (performance.now() - q.t0) / 550;
        if (k >= 1) { q.used = true; this.addNode(q.hit.t); this.onNodeAdded && this.onNodeAdded(); }
        else if (k > 0.15) press = { x: q.hit.x, y: q.hit.y, k: (k - 0.15) / 0.85 };
      }
    }
    this.flash = Math.max(0, (this.flash || 0) - dt * 2);

    // ---- map
    c.strokeStyle = '#fff'; c.fillStyle = '#fff';
    drawSystem(w, this.tau, cam, time);
    const p = this.pred;
    drawPath(cam, p, { time });
    drawFlybys(cam, p, w, time);
    {
      const st = w.states(this.tau, new Float64Array(w.bodies.length * 4));
      drawSite(cam, w, st[4 * w.target], st[4 * w.target + 1], time, w.bodies[w.target].r * cam.s > 4);
    }
    const endMsg = drawPathEnd(cam, p, w, this.tau);
    // steps already flown (in flight): greyed, where they happened
    for (const n of g.plan) {
      if (isPending(n) || n.doneX == null) continue;
      const [x, y] = toScreen(cam, n.doneX, n.doneY), sel = n === this.sel;
      c.globalAlpha = sel ? 0.75 : 0.35; c.lineWidth = 1;
      c.setLineDash([2, 3]);
      c.beginPath(); c.moveTo(x, y - 5); c.lineTo(x + 5, y); c.lineTo(x, y + 5); c.lineTo(x - 5, y); c.closePath(); c.stroke();
      c.setLineDash([]);
      text(`${g.plan.indexOf(n) + 1}${n.status === 'done' ? ' FAITE' : ' MANQUEE'}`, x + 8, y - 8, 9, 'left', sel ? 0.8 : 0.45);
      c.globalAlpha = 1;
    }
    // burn nodes: diamond + thrust arrow
    for (const m of p.marks) {
      const [x, y] = toScreen(cam, m.x, m.y);
      const sel = m.n === this.sel;
      const idx = g.plan.indexOf(m.n) + 1;
      c.lineWidth = sel ? 2 : 1.3;
      c.globalAlpha = sel ? 1 : 0.75;
      const z = sel ? 7 : 5;
      c.beginPath(); c.moveTo(x, y - z); c.lineTo(x + z, y); c.lineTo(x, y + z); c.lineTo(x - z, y); c.closePath(); c.stroke();
      const L = clamp(dvLeft(m.n) * 0.7, 14, 60) * U;
      const ax = x + Math.cos(m.heading) * L, ay = y + Math.sin(m.heading) * L;
      c.beginPath(); c.moveTo(x, y); c.lineTo(ax, ay);
      c.moveTo(ax, ay); c.lineTo(ax - Math.cos(m.heading - 0.4) * 7, ay - Math.sin(m.heading - 0.4) * 7);
      c.moveTo(ax, ay); c.lineTo(ax - Math.cos(m.heading + 0.4) * 7, ay - Math.sin(m.heading + 0.4) * 7);
      c.stroke();
      text(`${idx}`, x - 10, y - 8, 10, 'right', sel ? 1 : 0.7);
      c.globalAlpha = 1;
      if (sel) {
        // reference direction (vertical or velocity), the thrust arrow and the angle between them
        const ref = m.heading - m.n.angle, R = 64 * U;
        c.setLineDash([4 * U, 4 * U]); c.globalAlpha = 0.55; c.lineWidth = 1.2;
        c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(ref) * R, y + Math.sin(ref) * R); c.stroke();
        c.setLineDash([]);
        text(m.n.frame === 'prograde' ? 'VITESSE' : 'VERTICALE', x + Math.cos(ref) * (R + 12 * U), y + Math.sin(ref) * (R + 12 * U), 8, 'center', 0.6, 'middle');
        if (Math.abs(m.n.angle) > 0.02) {
          c.beginPath(); c.arc(x, y, 24 * U, ref, m.heading, m.n.angle < 0); c.stroke();
        }
        c.globalAlpha = 1; c.lineWidth = 2.4;
        const ax2 = x + Math.cos(m.heading) * R, ay2 = y + Math.sin(m.heading) * R, hw = 10 * U;
        c.beginPath(); c.moveTo(x, y); c.lineTo(ax2, ay2);
        c.moveTo(ax2, ay2); c.lineTo(ax2 - Math.cos(m.heading - 0.45) * hw, ay2 - Math.sin(m.heading - 0.45) * hw);
        c.moveTo(ax2, ay2); c.lineTo(ax2 - Math.cos(m.heading + 0.45) * hw, ay2 - Math.sin(m.heading + 0.45) * hw);
        c.stroke(); c.lineWidth = 1.3;
        const deg = Math.round(m.n.angle / DEG);
        text(`POUSSEE ${deg > 0 ? '+' : ''}${deg}°  ΔV ${m.n.dv.toFixed(1)}`, ax2 + Math.cos(m.heading) * 14 * U, ay2 + Math.sin(m.heading) * 14 * U + 4 * U, 9, 'center', 0.95);
      }
    }
    if (press) {
      c.lineWidth = 2;
      c.beginPath(); c.arc(press.x, press.y, 16 * U, -Math.PI / 2, -Math.PI / 2 + TAU * press.k); c.stroke();
      text('+ MANOEUVRE', press.x, press.y - 22 * U, 9, 'center', 0.9);
    }
    // ship at the preview time
    {
      const at = this.tau <= g.t ? { x: g.ship.x, y: g.ship.y } : pathAt(p, this.tau);
      if (at) {
        const [x, y] = toScreen(cam, at.x, at.y);
        let a = g.ship.heading;
        const i = p.times.findIndex((tt) => tt >= this.tau);
        if (i > 0 && this.tau > g.t) a = Math.atan2(p.pts[2 * i + 1] - p.pts[2 * i - 1], p.pts[2 * i] - p.pts[2 * i - 2]);
        drawShip(x, y, a, 0, shipPx(cam));
      }
    }
    // header on the map
    text('PLAN DE VOL', lay.map.x + 14 * U, 22 * U, 14, 'left');
    text(`APERCU T+${fmtT(this.tau)}`, lay.map.x + 14 * U, 38 * U, 10, 'left', 0.8);
    if (endMsg) text(endMsg, lay.map.x + 14 * U, 52 * U, 9, 'left', 0.6);
    if (this.searchMsg) text(this.searchMsg, lay.map.x + 14 * U, 80 * U, 9, 'left', 0.85);
    {
      const e = p.end;
      const gap = e && e.k === w.target ? siteGap(w, e.th) : null;
      text(`SITE: ${this.siteName()}${gap == null ? '' : Math.abs(gap) < 5 ? ' — DANS LE MILLE' : ` — ECART ${Math.abs(gap).toFixed(0)} U`}`,
        lay.map.x + 14 * U, 66 * U, 9, 'left', gap != null && Math.abs(gap) < 5 ? 1 : 0.7);
      const noNode = !pendingNodes(g.plan).length;
      const hasPath = p.times.length > 4;
      const hint = noNode ? (hasPath ? 'AJOUTER UNE MANOEUVRE : PLACEZ LE CURSEUR ▼ PUIS + AJOUT, OU APPUI LONG SUR LA TRAJECTOIRE'
        : 'PREMIERE MANOEUVRE (DECOLLAGE) : PLACEZ LE CURSEUR ▼ A L\'HEURE VOULUE PUIS + AJOUT')
        : 'APPUI LONG SUR LA TRAJECTOIRE = NOUVELLE MANOEUVRE  •  TOUCHER LA TRAJECTOIRE = APERCU A CET INSTANT';
      const hl = wrap(hint, lay.map.w - 28 * U, 8);
      if (!this.tuto) hl.forEach((l, i) => text(l, lay.map.x + 14 * U, lay.tl.y - 48 * U - (hl.length - i) * 11 * U, 8, 'left', noNode ? 0.55 + 0.35 * Math.sin(time * 4) : 0.45));
      text('TOUCHEZ LE SOL DE LA CIBLE POUR CHOISIR LE SITE', lay.map.x + 14 * U, lay.tl.y - 48 * U, 8, 'left', 0.4);
      if (this.inFlight) {
        // what the ship is doing now: the plan's values only apply during the burns
        const act = g.plan.find((n) => n.status === 'active');
        const nxt = g.plan.filter((n) => n.status === 'pending').sort((a, b) => a.t - b.t)[0];
        const now = act ? `MAINTENANT : POUSSEE ${g.plan.indexOf(act) + 1} EN COURS`
          : g.ship.landed >= 0 ? 'MAINTENANT : POSE, MOTEUR COUPE' : 'MAINTENANT : MOTEUR COUPE — VOL BALISTIQUE (AUCUN ΔV DEPENSE)';
        const then = !act && nxt ? `  •  ETAPE ${g.plan.indexOf(nxt) + 1} DANS ${Math.max(0, nxt.t - g.t).toFixed(0)} S` : '';
        const sl = wrap(now + then, lay.map.w - 28 * U, 9), sy = lay.tl.y - 48 * U - (this.tuto ? 0 : hl.length + 1) * 11 * U - 6 * U;
        sl.forEach((l, i) => text(l, lay.map.x + 14 * U, sy - (sl.length - 1 - i) * 12 * U, 9, 'left', act ? 0.7 + 0.3 * Math.sin(time * 8) : 0.95));
      }
    }
    // view buttons
    const bw = 58 * U, bh = 26 * U, bx = lay.map.x + lay.map.w - 4 * (bw + 6 * U) - 8 * U;
    button('SITE ►', bx + 3 * (bw + 6 * U), 10 * U, bw, bh, () => this.nextSite(), { size: 9 });
    button('TOUT', bx, 10 * U, bw, bh, () => this.fit('all'), { size: 9, active: this.camFit === 'all' && this.camTarget });
    button('ORIGINE', bx + bw + 6 * U, 10 * U, bw, bh, () => this.fit('start'), { size: 9 });
    button('CIBLE', bx + 2 * (bw + 6 * U), 10 * U, bw, bh, () => this.fit('target'), { size: 9 });

    button('?', lay.map.x + lay.map.w - 36 * U, 10 * U + bh + 6 * U, 28 * U, bh, () => (this.tuto ? (this.tuto = null) : startTuto(this)), { size: 11, active: !!this.tuto });

    this.drawTimeline(lay.tl, time);
    this.drawPanel(lay.panel, time);
    drawTuto(this, lay, time);
  }

  drawTimeline(tl, time) {
    const c = V.ctx, U = V.U, g = this.g, p = this.pred;
    const tmax = this.timelineMax();
    const X = (t) => tl.x + clamp(t / tmax, 0, 1) * tl.w;
    const T = (x) => clamp((x - tl.x) / tl.w, 0, 1) * tmax;
    c.globalAlpha = 0.85; c.fillStyle = '#000'; c.fillRect(tl.x - 8 * U, tl.y - 40 * U, tl.w + 16 * U, 64 * U); c.globalAlpha = 1; c.fillStyle = '#fff';
    c.lineWidth = 1.2;
    c.beginPath(); c.moveTo(tl.x, tl.y); c.lineTo(tl.x + tl.w, tl.y); c.stroke();
    for (let t = 0; t <= tmax; t += 10) {
      const x = X(t), big = t % 30 === 0;
      c.globalAlpha = big ? 0.8 : 0.4;
      c.beginPath(); c.moveTo(x, tl.y); c.lineTo(x, tl.y + (big ? 7 : 4) * U); c.stroke();
      if (big) text(fmtT(t), x, tl.y + 17 * U, 8, 'center', 0.6);
    }
    c.globalAlpha = 1;
    // past (in flight)
    if (g.t > 0) { c.globalAlpha = 0.3; c.fillRect(tl.x, tl.y - 2, X(g.t) - tl.x, 4); c.globalAlpha = 1; }
    // arrival marker
    const arr = p.end ? p.end.t : p.closest.d < g.world.captureR * 2 ? p.closest.t : null;
    if (arr != null) {
      const x = X(arr);
      c.beginPath(); c.arc(x, tl.y, 4, 0, TAU); c.stroke();
      text('ARRIVEE', x, tl.y - 21 * U, 8, 'center', 0.7);
    }
    // legend: two kinds of handles
    text('◆ MANOEUVRE : GLISSER = CHANGER SON HEURE      ▮ CURSEUR D\'APERCU : GLISSER = VOIR UN AUTRE INSTANT', tl.x, tl.y - 31 * U, 7, 'left', 0.55);
    // steps already flown: small greyed marks
    for (const n of g.plan) {
      if (isPending(n)) continue;
      const x = X(n.t), y = tl.y - 13 * U, sel = n === this.sel;
      c.globalAlpha = sel ? 0.8 : 0.35; c.lineWidth = 1;
      c.beginPath(); c.moveTo(x, y - 4 * U); c.lineTo(x + 4 * U, y); c.lineTo(x, y + 4 * U); c.lineTo(x - 4 * U, y); c.closePath(); c.stroke();
      text(`${g.plan.indexOf(n) + 1}${n.status === 'done' ? ' OK' : ' X'}`, x, y - 7 * U, 7, 'center', sel ? 0.8 : 0.45);
      c.globalAlpha = 1;
    }
    // nodes: diamonds in the upper lane, burn duration on the line
    const nodes = pendingNodes(g.plan);
    for (const n of nodes) {
      const x = X(n.t), sel = n === this.sel, y = tl.y - 13 * U, z = (sel ? 7 : 6) * U;
      c.globalAlpha = sel ? 1 : 0.75; c.lineWidth = sel ? 2 : 1.3;
      c.beginPath(); c.moveTo(x, y - z); c.lineTo(x + z, y); c.lineTo(x, y + z); c.lineTo(x - z, y); c.closePath();
      if (sel) { c.fill(); c.stroke(); } else c.stroke();
      c.beginPath(); c.moveTo(x, y + z); c.lineTo(x, tl.y); c.stroke();
      const dur = dvLeft(n) / THRUST_ACC;
      c.fillRect(x, tl.y - 1.5, Math.max(2, X(n.t + dur) - x), 3);
      const lbl = `${g.plan.indexOf(n) + 1}`;
      if (sel) { c.fillStyle = '#000'; text(lbl, x, y + 3 * U, 8, 'center', 1); c.fillStyle = '#fff'; c.globalAlpha = 1; text('◄ ►', x, y - z - 3 * U, 7, 'center', 0.6 + 0.3 * Math.sin(time * 5)); }
      else text(lbl, x, y + 3 * U, 8, 'center', 0.8);
      c.globalAlpha = 1;
    }
    // preview cursor: full-height line with a handle under the time line
    const xc = X(this.tau);
    c.lineWidth = 1.5;
    c.setLineDash([3 * U, 3 * U]); c.globalAlpha = 0.8;
    c.beginPath(); c.moveTo(xc, tl.y - 22 * U); c.lineTo(xc, tl.y + 4 * U); c.stroke();
    c.setLineDash([]); c.globalAlpha = 1;
    {
      const hw = 40 * U, hh = 15 * U, hx = clamp(xc - hw / 2, tl.x - 8 * U, tl.x + tl.w + 8 * U - hw), hy = tl.y + 5 * U;
      c.fillStyle = '#000'; c.fillRect(hx, hy, hw, hh); c.fillStyle = '#fff';
      c.lineWidth = 1.6; c.strokeRect(hx, hy, hw, hh);
      c.globalAlpha = 0.35; c.fillRect(hx, hy, hw, hh); c.globalAlpha = 1;
      text(fmtT(this.tau), hx + hw / 2, hy + hh / 2 + 1, 8, 'center', 1, 'middle');
      text('◄', hx - 6 * U, hy + hh / 2 + 1, 8, 'center', 0.5, 'middle');
      text('►', hx + hw + 6 * U, hy + hh / 2 + 1, 8, 'center', 0.5, 'middle');
    }
    // interaction
    let drag = null, lastX = 0;
    widget({
      x: tl.x - 8 * U, y: tl.y - 24 * U, w: tl.w + 16 * U, h: 48 * U,
      down: (pt) => {
        lastX = pt.x;
        drag = null;
        for (const n of nodes) if (Math.abs(X(n.t) - pt.x) < 13 * U && pt.y < tl.y + 2 * U) { drag = n; this.sel = n; break; }
        if (!drag) this.tau = Math.max(0, T(pt.x));
        else this.tau = Math.max(drag.t, this.tMin);
      },
      move: (pt) => {
        if (drag) {
          drag.t = clamp(drag.t + (pt.x - lastX) * tmax / tl.w, this.tMin, tmax);
          this.tau = drag.t; this.dirty = true;
        } else this.tau = Math.max(0, T(pt.x));
        lastX = pt.x;
      },
    });
  }

  drawPanel(pa, time) {
    const { U } = V, g = this.g;
    panel(pa.x, pa.y, pa.w, pa.h, 0.92);
    const x = pa.x + 12 * U, w = pa.w - 24 * U;
    let y = pa.y + 22 * U;
    const total = this.dvPlan + (isFinite(this.landCost) ? this.landCost : 0);
    text(this.inFlight ? `ΔV A VENIR ${this.dvPlan.toFixed(0)}` : `ΔV PLAN ${this.dvPlan.toFixed(0)}`, x, y, 11, 'left');
    text(`RESERVOIR ${Math.max(0, g.fuel - g.used).toFixed(0)}`, x + w, y, 9, 'right', 0.7);
    y += 15 * U;
    text(isFinite(this.landCost) ? `+ POSE ≈${this.landCost.toFixed(0)} = ${total.toFixed(0)}` : '+ POSE ? CIBLE MANQUEE', x, y, 9, 'left', isFinite(this.landCost) ? 0.8 : 0.5 + 0.4 * Math.sin(time * 6));
    text(`PAR ${g.L.par}`, x + w, y, 9, 'right', 0.7);
    y += 12 * U;

    const nodes = pendingNodes(g.plan).sort((a, b) => a.t - b.t);
    const n = this.sel;
    // slider sensitivity follows the map zoom: zoom in for fine adjustments
    const zf = clamp((this.allScale || this.cam.s) / this.cam.s, 0.005, 1.5);
    const rowH = 24 * U;
    // node selector
    button('◄', x, y, rowH * 1.3, rowH, () => this.selectRel(-1), { size: 11 });
    button('►', x + w - rowH * 1.3, y, rowH * 1.3, rowH, () => this.selectRel(1), { size: 11 });
    text(n ? `MANOEUVRE ${g.plan.indexOf(n) + 1}/${g.plan.length}` : 'AUCUNE MANOEUVRE', x + w / 2, y + rowH / 2 + 1, 10, 'center', 1, 'middle');
    if (n) {
      const ns = this.nodeStatus(n);
      text(ns.txt, x + w / 2, y + rowH + 10 * U, 8, 'center', ns.now ? 0.7 + 0.3 * Math.sin(time * 8) : ns.past ? 0.5 : 0.8);
      y += 12 * U;
    }
    y += rowH + 22 * U;
    if (n && !isPending(n)) {
      // a step already flown: its values, read-only
      const deg = Math.round(n.angle / DEG);
      text(`HEURE  T+${fmtT(n.t)}`, x, y + 4 * U, 10, 'left', 0.45);
      text(`ΔV PREVU ${n.dv.toFixed(1)}   ANGLE ${deg > 0 ? '+' : ''}${deg}°`, x, y + 20 * U, 10, 'left', 0.45);
      text('ETAPE TERMINEE : SES VALEURS NE S\'APPLIQUENT PLUS', x, y + 38 * U, 8, 'left', 0.4);
      y += 56 * U;
    } else if (n) {
      const tmax = this.timelineMax();
      if (zf < 0.9) text(`REGLAGE FIN ×${(1 / zf).toFixed(0)} (ZOOM)`, x + w / 2, y - 6 * U, 8, 'center', 0.6);
      jog('HEURE', `T+${fmtT(n.t)}.${String(Math.floor((n.t % 1) * 100)).padStart(2, '0')}`, x, y, w, rowH, n.t / tmax,
        (d) => this.edit((q) => { q.t = clamp(Math.round((q.t + d) * 1000) / 1000, this.tMin, tmax); this.tau = q.t; }), 0.08 * zf, 0.5 * zf, { step: 5 });
      this.rects.time = { x, y: y - 16 * U, w, h: rowH + 16 * U };
      y += rowH + 22 * U;
      jog('ΔV', `${n.dv.toFixed(zf < 0.3 ? 2 : 1)}  ${(n.dv / THRUST_ACC).toFixed(2)}S`, x, y, w, rowH, n.dv / g.fuel,
        (d) => this.edit((q) => { q.dv = clamp(Math.round((q.dv + d) * 1000) / 1000, Math.max(0, q.dvDone || 0), g.fuel); }), 0.12 * zf, 1 * zf, { step: 5 });
      this.rects.dv = { x, y: y - 16 * U, w, h: rowH + 16 * U };
      y += rowH + 22 * U;
      const deg = (n.angle / DEG).toFixed(zf < 0.3 ? 2 : zf < 0.9 ? 1 : 0);
      const ref = n.frame === 'prograde' ? 'PROGRADE' : 'VERTICALE';
      jog(`ANGLE / ${ref}`, `${+deg > 0 ? '+' : ''}${deg}°`, x, y, w, rowH, (n.angle + Math.PI) / TAU,
        (d) => this.edit((q) => { let a = q.angle + d * DEG; a = ((a + Math.PI) % TAU + TAU) % TAU - Math.PI; q.angle = Math.round(a / DEG * 100) / 100 * DEG; }), 0.6 * zf, 5 * zf, { step: 15 });
      this.rects.angle = { x, y: y - 16 * U, w, h: rowH * 1.85 + 22 * U };
      y += rowH + 6 * U;
      const qb = (w - 18 * U) / 4;
      [[0, '0°'], [-90, '-90°'], [90, '+90°'], [180, '180°']].forEach(([a, l], i) =>
        button(l, x + i * (qb + 6 * U), y, qb, rowH * 0.85, () => this.edit((q) => { q.angle = a * DEG; }), { size: 9, active: Math.round(n.angle / DEG) === a || (a === 180 && Math.round(n.angle / DEG) === -180) }));
      y += rowH + 8 * U;
    }
    const hb = (w - 12 * U) / 3;
    this.rects.add = { x, y, w: hb, h: rowH };
    button('+ AJOUT', x, y, hb, rowH, () => this.addNode(), { size: 8, active: !nodes.length && Math.sin(time * 5) > 0 || this.flash > 0.5 });
    button('SUPPR.', x + hb + 6 * U, y, hb, rowH, () => this.deleteNode(), { size: 8, alpha: n && isPending(n) ? 1 : 0.4 });
    if (this.search) {
      const k = this.searchProgress || 0;
      const bx = x + 2 * (hb + 6 * U);
      button(`CALCUL ${Math.round(k * 100)}%`, bx, y, hb, rowH, () => { this.search = null; }, { size: 8, active: true });
      V.ctx.globalAlpha = 0.35; V.ctx.fillRect(bx, y + rowH - 4 * U, hb * k, 3 * U); V.ctx.globalAlpha = 1;
    } else button('CALCUL AUTO', x + 2 * (hb + 6 * U), y, hb, rowH, () => this.startSearch(), { size: 8 });
    y += rowH + 8 * U;
    const mode = !g.auto ? 'manual' : g.autoFull ? 'full' : 'plan';
    const label = { manual: 'PILOTE : MANUEL', plan: 'PILOTE : AUTO PLAN, POSE MANUELLE', full: 'PILOTE : AUTO TOTAL (DEBUTANT)' }[mode];
    const nextMode = { manual: 'plan', plan: 'full', full: 'manual' }[mode];
    button(label, x, y, w, rowH, () => this.onAutoChange && this.onAutoChange(nextMode), { size: 8, active: g.auto });
    // bottom: launch / menu
    const bh = 34 * U, by = pa.y + pa.h - bh - 12 * U;
    this.rects.launch = { x, y: by, w: w * 0.64, h: bh };
    button(this.inFlight ? 'REPRENDRE ▶' : 'LANCER ▶', x, by, w * 0.64, bh, () => this.onLaunch(this.pred), { size: 13 });
    button(this.inFlight ? 'RETOUR' : 'ANNULER', x + w * 0.68, by, w * 0.32, bh, () => this.onMenu(), { size: 10 });
  }
}
