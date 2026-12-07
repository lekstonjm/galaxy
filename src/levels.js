// Level data. Units: world units, seconds. g = surface gravity (mass = g·r²).
// fuel = Δv budget of the tank. par = Δv for 3 stars (found with tools/solve.mjs).
// Bodies are listed parents-first (an orbit's center must come before it).

export const LEVELS = [
  {
    name: 'DECOLLAGE',
    hint: 'Penchez en avant pour accélérer dans le sens du module, puis freinez près de la cible.',
    bodies: [
      { name: 'ORIGINE', r: 40, g: 30, pos: [-320, 0] },
      { name: 'CIBLE', r: 34, g: 30, pos: [320, 0], rings: 1 },
    ],
    start: 0, target: 1, startAlt: 75, startAngle: -Math.PI / 2, startDir: 1,
    fuel: 60, par: 14,
  },
  {
    name: 'CONTOURNEMENT',
    hint: 'La géante bloque le passage : laissez sa gravité courber votre trajectoire.',
    bodies: [
      { name: 'ORIGINE', r: 34, g: 30, pos: [-420, 40] },
      { name: 'GEANTE', r: 90, g: 26, pos: [0, 0], rings: 2 },
      { name: 'CIBLE', r: 30, g: 30, pos: [430, -30] },
    ],
    start: 0, target: 2, startAlt: 62, startAngle: Math.PI / 2, startDir: 1,
    fuel: 90, par: 31,
  },
  {
    name: 'LUNE RAPIDE',
    hint: 'Passez DERRIERE la lune en mouvement pour lui voler de la vitesse.',
    bodies: [
      { name: 'ORIGINE', r: 36, g: 30, pos: [-360, 220] },
      { name: 'PIVOT', r: 50, g: 30, pos: [0, 0] },
      { name: 'LUNE', r: 20, g: 34, orbit: { center: 1, radius: 170, period: 26, phase: Math.PI, dir: -1 } },
      { name: 'CIBLE', r: 30, g: 30, pos: [420, -300] },
    ],
    start: 0, target: 3, startAlt: 66, startAngle: -Math.PI / 2, startDir: 1,
    fuel: 60, par: 14,
  },
  {
    name: 'TRANSFERT',
    hint: 'Autour du soleil, accélérez dans le sens de l\'orbite pour monter vers la planète extérieure.',
    bodies: [
      { name: 'SOLEIL', kind: 'star', r: 50, g: 36, pos: [0, 0] },
      { name: 'ORIGINE', r: 24, g: 44, orbit: { center: 0, radius: 220, phase: 0 } },
      { name: 'CIBLE', r: 26, g: 44, orbit: { center: 0, radius: 460, phase: 1.9 } },
    ],
    start: 1, target: 2, startAlt: 36, startAngle: 0, startDir: 1,
    fuel: 50, par: 9,
  },
  {
    name: 'ASSISTANCE',
    hint: 'Frôlez la géante juste derrière elle : l\'effet de fronde paye le voyage.',
    bodies: [
      { name: 'SOLEIL', kind: 'star', r: 46, g: 36, pos: [0, 0] },
      { name: 'ORIGINE', r: 22, g: 44, orbit: { center: 0, radius: 190, phase: 0.6 } },
      { name: 'GEANTE', r: 46, g: 40, orbit: { center: 0, radius: 380, phase: 1.6 }, rings: 2 },
      { name: 'CIBLE', r: 24, g: 44, orbit: { center: 0, radius: 640, phase: 2.9 } },
    ],
    start: 1, target: 3, startAlt: 33, startAngle: 0, startDir: 1,
    fuel: 55, par: 12,
  },
  {
    name: 'CHAMP',
    hint: 'Un champ de planétoïdes : chaque rocher est une petite fronde.',
    bodies: [
      { name: 'ORIGINE', r: 34, g: 30, pos: [-480, 260] },
      { name: 'A1', kind: 'rock', r: 22, g: 30, pos: [-220, 80] },
      { name: 'A2', kind: 'rock', r: 30, g: 30, pos: [-60, 260] },
      { name: 'A3', kind: 'rock', r: 18, g: 34, pos: [40, -40] },
      { name: 'A4', kind: 'rock', r: 26, g: 30, pos: [220, 160] },
      { name: 'A5', kind: 'rock', r: 20, g: 30, pos: [-200, -220] },
      { name: 'A6', kind: 'rock', r: 24, g: 30, pos: [260, -200] },
      { name: 'CIBLE', r: 30, g: 30, pos: [500, -300] },
    ],
    start: 0, target: 7, startAlt: 64, startAngle: Math.PI, startDir: 1,
    fuel: 70, par: 18,
  },
  {
    name: 'BINAIRE',
    hint: 'Deux étoiles valsent : leur danse peut vous propulser très loin.',
    bodies: [
      { name: 'B1', kind: 'star', r: 34, g: 60, orbit: { center: [0, 0], radius: 90, period: 22, phase: 0 } },
      { name: 'B2', kind: 'star', r: 34, g: 60, orbit: { center: [0, 0], radius: 90, period: 22, phase: Math.PI } },
      { name: 'ORIGINE', r: 28, g: 30, pos: [-460, 0] },
      { name: 'CIBLE', r: 28, g: 30, pos: [470, 120] },
    ],
    start: 2, target: 3, startAlt: 56, startAngle: -Math.PI / 2, startDir: 1,
    fuel: 65, par: 16,
  },
  {
    name: 'GRAND TOUR',
    hint: 'Deux frondes successives. Patience : le bon alignement vaut tout le carburant du monde.',
    bodies: [
      { name: 'SOLEIL', kind: 'star', r: 44, g: 36, pos: [0, 0] },
      { name: 'ORIGINE', r: 20, g: 44, orbit: { center: 0, radius: 170, phase: 0 } },
      { name: 'VENUS', r: 28, g: 40, orbit: { center: 0, radius: 310, phase: 1.1 } },
      { name: 'GEANTE', r: 44, g: 40, orbit: { center: 0, radius: 500, phase: 2.6 }, rings: 2 },
      { name: 'LUNE', r: 12, g: 30, orbit: { center: 3, radius: 100, period: 16, phase: 0 } },
      { name: 'CIBLE', r: 22, g: 44, orbit: { center: 0, radius: 760, phase: 4.2 } },
    ],
    start: 1, target: 5, startAlt: 30, startAngle: 0, startDir: 1,
    fuel: 60, par: 17,
  },
];
