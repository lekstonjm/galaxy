// Planner tutorial (first mission): what a step is, the time line, take-off, and the approach burn.
import { V, clamp, text, wrap, button, panel, widget, toScreen } from './gfx.js';
import { pendingNodes } from './plan.js';

const STEPS = [
  {
    title: 'LE PLAN DE VOL',
    body: "UN PLAN EST UNE SUITE D'ETAPES. CHAQUE ETAPE EST UNE POUSSEE DU MOTEUR : A QUELLE HEURE (T+), " +
      'COMBIEN (ΔV, C\'EST LE CARBURANT) ET DANS QUELLE DIRECTION (ANGLE). ENTRE DEUX ETAPES, LE MODULE VOLE ' +
      'MOTEUR COUPE, TIRE PAR LES PLANETES.',
  },
  {
    title: 'LE TEMPS',
    body: "EN BAS, LA FRISE DU TEMPS. GLISSEZ LE CURSEUR D'APERCU ▮ : LES PLANETES SE PLACENT LA OU ELLES SERONT " +
      "A CET INSTANT. LA CIBLE BOUGE : IL FAUT VISER LA OU ELLE SERA, PAS LA OU ELLE EST.",
    focus: 'tl', done: (P, st) => Math.abs(P.tau - st.tau0) > 4,
  },
  {
    title: 'ETAPE 1 : LE DECOLLAGE',
    body: "RAMENEZ LE CURSEUR PRES DU DEBUT, PUIS TOUCHEZ + AJOUT : UNE ETAPE APPARAIT (◆ SUR LA FRISE, " +
      'LOSANGE ET FLECHE DE POUSSEE SUR LA CARTE).',
    focus: 'add', done: (P) => pendingNodes(P.g.plan).length >= 1,
  },
  {
    title: 'REGLER LA POUSSEE',
    body: 'AUGMENTEZ LE ΔV (» ET « POUR ALLER VITE, − + ET LE CURSEUR POUR AFFINER) ET INCLINEZ L\'ANGLE JUSQU\'A ' +
      'CE QUE LES POINTILLES PASSENT PRES DE LA CIBLE. DECALER L\'HEURE CHANGE AUSSI LA TRAJECTOIRE.',
    focus: 'dv', done: (P) => isFinite(P.landCost),
  },
  {
    title: "L'APPROCHE : L'ETAPE CLE",
    body: "VOUS ATTEIGNEZ LA CIBLE, MAIS BEAUCOUP TROP VITE (VITESSE AU CONTACT, ECRITE PRES DE LA CIBLE). IL FAUT " +
      "UNE 2E ETAPE JUSTE AVANT L'ARRIVEE POUR FREINER : APPUI LONG SUR LES POINTILLES PRES DE LA CIBLE " +
      '(OU CURSEUR + AJOUT).',
    focus: 'arrival', done: (P) => pendingNodes(P.g.plan).length >= 2,
  },
  {
    title: 'FREINER',
    body: "METTEZ L'ANGLE A 180° : LA POUSSEE S'OPPOSE A LA VITESSE ET FREINE. AUGMENTEZ LE ΔV ET DECALEZ L'HEURE " +
      '(« » POUR ALLER VITE) EN REGARDANT LA VITESSE AU CONTACT BAISSER. LE FREINAGE S\'ARRETE SEUL QUAND LE ' +
      'MODULE EST IMMOBILE PAR RAPPORT A LA CIBLE. PLUS IL EST TARDIF, MOINS LA GRAVITE VOUS RE-ACCELERE.',
    focus: 'angle',
    done: (P, st) => {
      const e = P.pred && P.pred.end;
      const v = e && e.k === P.g.world.target ? (e.type === 'land' ? 0 : e.relV) : Infinity;
      if (st.v0 == null) st.v0 = v;
      return v < st.v0 - 5;
    },
  },
  {
    title: 'A VOUS',
    body: "LA FIN DE LA DESCENTE SE FAIT EN VOL. LANCER : LE PILOTE AUTO EXECUTE LES ETAPES PILE A L'HEURE, PUIS " +
      'POSEZ AVEC GAZ PAR PETITES POUSSEES (V.VERT < 7), OU CHOISISSEZ PILOTE : AUTO TOTAL. EN HAUT A DROITE : ' +
      "ΔV DU PLAN + POSE ESTIMEE. MOINS DE ΔV = PLUS D'ETOILES. LE BOUTON ? REJOUE CE TUTO.",
    focus: 'launch',
  },
];

export function startTuto(P) { P.tuto = { i: 0, tau0: P.tau, doneAt: null }; }

/** Draws the tutorial box and the highlight; returns nothing. P: the Planner, lay: its layout. */
export function drawTuto(P, lay, time) {
  const st = P.tuto;
  if (!st) return;
  const { U } = V, c = V.ctx;
  const step = STEPS[st.i];
  const ok = step.done ? step.done(P, st) : false;
  if (ok && st.doneAt == null) st.doneAt = time;
  if (st.doneAt != null && time - st.doneAt > 1.4) next(P);

  // highlight what to touch
  let r = null;
  if (step.focus === 'tl') r = { x: lay.tl.x - 8 * U, y: lay.tl.y - 24 * U, w: lay.tl.w + 16 * U, h: 48 * U };
  else if (step.focus === 'launch') r = P.rects.launch;
  else if (step.focus) r = P.rects[step.focus];
  c.lineWidth = 2.5;
  const pulse = 0.5 + 0.5 * Math.sin(time * 6);
  if (r) { c.globalAlpha = 0.4 + 0.6 * pulse; c.strokeRect(r.x - 4 * U, r.y - 4 * U, r.w + 8 * U, r.h + 8 * U); c.globalAlpha = 1; }
  if (step.focus === 'arrival' && P.pred) {
    const e = P.pred.end, q = e && e.x != null ? e : P.pred.closest;
    const [x, y] = toScreen(P.cam, q.x, q.y);
    c.globalAlpha = 0.4 + 0.6 * pulse;
    c.beginPath(); c.arc(x, y, (22 + 8 * pulse) * U, 0, Math.PI * 2); c.stroke(); c.globalAlpha = 1;
  }

  // the box: at the top or the bottom of the map, wherever it hides less of the trajectory
  const m = lay.map, w = Math.min(m.w - 24 * U, 400 * U), x = m.x + (m.w - w) / 2;
  const lines = wrap(step.body, w - 24 * U, 9);
  const h = 44 * U + lines.length * 12 * U + 34 * U;
  const yTop = m.y + 92 * U, yBot = Math.max(yTop, lay.tl.y - 48 * U - h);
  const cover = (yy) => {
    let n = 0;
    const p = P.pred;
    if (p) {
      for (let i = 0; i < p.times.length; i += 4) {
        const [sx, sy] = toScreen(P.cam, p.pts[2 * i], p.pts[2 * i + 1]);
        if (sx > x && sx < x + w && sy > yy && sy < yy + h) n++;
      }
      const e = p.end && p.end.x != null ? p.end : p.closest;
      const [ax, ay] = toScreen(P.cam, e.x, e.y);
      if (ax > x - 30 * U && ax < x + w + 30 * U && ay > yy - 30 * U && ay < yy + h + 30 * U) n += 1000;
    }
    return n;
  };
  if (st.place == null || st.placeAt == null || time - st.placeAt > 1.5) {
    // re-evaluated now and then, with a bias to stay put (no flicker)
    const top = cover(yTop), bot = cover(yBot);
    st.place = st.place == null ? (top <= bot ? 'top' : 'bot') : st.place === 'top' ? (top > bot + 20 ? 'bot' : 'top') : (bot > top + 20 ? 'top' : 'bot');
    st.placeAt = time;
  }
  const y = step.focus === 'tl' ? yTop : st.place === 'top' ? yTop : yBot;
  panel(x, y, w, h, 0.94);
  widget({ x, y, w, h, down() {}, move() {}, up() {} }); // keep the map still under the box
  text(`TUTO ${st.i + 1}/${STEPS.length} — ${step.title}`, x + 12 * U, y + 20 * U, 11, 'left', 1);
  lines.forEach((l, i) => text(l, x + 12 * U, y + 40 * U + i * 12 * U, 9, 'left', 0.9));
  const by = y + h - 30 * U, bh = 22 * U;
  if (ok) text('BRAVO !', x + 12 * U, by + bh / 2 + 1, 10, 'left', 0.6 + 0.4 * pulse, 'middle');
  const last = st.i === STEPS.length - 1;
  button(last ? 'TERMINER' : 'SUIVANT ►', x + w - 112 * U, by, 100 * U, bh, () => next(P), { size: 9, active: ok || !step.done || last });
  if (!last) button('PASSER LE TUTO', x + w - 226 * U, by, 106 * U, bh, () => end(P), { size: 8 });
}

function next(P) {
  const st = P.tuto;
  if (st.i >= STEPS.length - 1) return end(P);
  st.i++; st.doneAt = null; st.tau0 = P.tau; st.v0 = null;
  P.onTutoStep && P.onTutoStep();
}
function end(P) { P.tuto = null; P.onTutoDone && P.onTutoDone(); }
