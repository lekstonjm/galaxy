# FRONDE — pilotage gravitationnel

Jeu physique PWA : pilotez un petit module spatial d'une planète à une autre dans un champ de
planétoïdes 2D en dépensant le **moins de Δv (carburant) possible**, en exploitant l'effet de fronde
(assistance gravitationnelle) des corps en mouvement.

## Jouer

Servir le dossier en HTTP (le service worker exige http(s)) :

```sh
npm run serve        # python3 -m http.server 8080
```

puis ouvrir `http://localhost:8080`. Sur mobile, « Ajouter à l'écran d'accueil » installe le jeu
(plein écran, paysage, hors-ligne). Le capteur d'orientation exige HTTPS sur téléphone
(GitHub Pages, Netlify… ou un tunnel).

## Commandes (3C)

| Action | Téléphone (inclinaison) | Clavier | Tactile (sans gyroscope) |
|---|---|---|---|
| Accélérer dans le sens du module | pencher **en avant** | ↑ / W / Z | ▲ |
| Freiner (rétro-poussée) | pencher **en arrière** | ↓ / S | ▼ |
| Tourner | incliner / tourner le téléphone à gauche / droite | ← → | ◄ ► |
| Poussée fine | (réponse progressive) | Maj + flèche | |
| Recalibrer la position neutre | bouton CAL | C | |
| Accélérer le temps ×1/×2/×4/×8 | bouton X1 | T | |
| Pause / Recommencer | bouton II | Échap / R | |

La position neutre est capturée au moment de « PRÊT » : tenez le téléphone comme vous voulez.
La direction est calculée à partir du vecteur gravité (pas des angles d'Euler) : elle fonctionne
téléphone à plat, incliné ou tenu comme un volant, en portrait comme en paysage. Les axes peuvent
être inversés et la sensibilité réglée dans RÉGLAGES.

## Règles

- Le module démarre sur une **orbite de parking verrouillée** : le temps s'écoule (les planètes
  tournent) jusqu'au premier allumage moteur. Choisir le bon moment de départ, c'est la clé.
- **Lignes de fronde** : la trajectoire balistique prédite est affichée en pointillés (70 s). Pour
  chaque survol, un fantôme pointillé montre où sera la planète au moment du passage, avec le gain
  de vitesse obtenu (`FRONDE +4.2`). La fin de trajectoire indique `IMPACT` ou `CAPTURE`.
- **Victoire** : rester 2,5 s dans le cercle cible en étant gravitationnellement lié à la planète
  (V.REL < V.CAPT), ou s'y poser doucement.
- **Étoiles** : ★★★ si Δv ≤ par, ★★ si ≤ 2×par, ★ sinon.

## Direction artistique

Tout est dessiné en lignes vectorielles blanches dans un canvas 2D, puis passé dans un shader
WebGL (`src/crt.js`) : persistance du phosphore, teinte verte P1, glow, bavure horizontale des
lignes, barre de synchro verticale qui défile, lignes de balayage, grain épais, scintillement de
rafraîchissement, bandes de glitch, distorsion en barillet et vignetage. Intensité réglable
(FORT / LÉGER / AUCUN).

## Code

```
index.html, manifest.webmanifest, sw.js   PWA (hors-ligne, installable)
src/physics.js   gravité n-corps, corps sur rails (orbites képlériennes), intégrateur Verlet adaptatif
src/levels.js    8 missions
src/input.js     inclinaison / clavier / tactile
src/crt.js       post-traitement WebGL
src/audio.js     sons synthétisés (WebAudio)
src/main.js      boucle de jeu, caméra, prédiction, HUD, menus
tools/solve.mjs  solveur brute-force : trouve le Δv minimal de chaque niveau (sert à fixer le par)
tools/icons.mjs  génère les icônes PNG à partir de icons/icon.svg
```

`npm run solve` (ou `node tools/solve.mjs 3`) recalcule le Δv minimal d'un niveau après modification.
Pensez à incrémenter `VERSION` dans `sw.js` à chaque publication.
