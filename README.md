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

## Déroulé d'une mission

1. **Plan de vol** (avant le lancement, et à tout moment en vol via le bouton PLAN) :
   - la **frise du temps** en bas fait défiler l'aperçu : planètes et lunes se placent là où elles
     seront à cet instant, le module aussi (sur la trajectoire prévue) ;
   - chaque **manœuvre** est horodatée (T+), avec un ΔV et un angle. Au sol l'angle se mesure depuis
     la verticale, en vol depuis le prograde (sens de la vitesse par rapport à l'astre dominant) ;
   - **tuto** : à la première mission, un tutoriel guidé explique les étapes (décollage, puis
     l'étape d'approche qui freine avant la cible). Le bouton `?` du plan le rejoue ;
   - **frise** : les losanges ◆ sont les manœuvres (les glisser change leur heure), le curseur ▮
     sous la ligne est l'aperçu (le glisser montre un autre instant) ;
   - **réglages** : `«` `»` font de grands pas (5 s, 5 ΔV, 15°), `−` `+` et le curseur sont fins ;
   - **en vol**, le plan indique l'état de chaque étape (FAITE, A VENIR — DANS 12 S, POUSSEE EN
     COURS) et ce que fait le module maintenant (« MOTEUR COUPE — VOL BALISTIQUE ») : les valeurs
     d'une étape ne s'appliquent que pendant sa poussée. Les étapes passées sont grisées ;
   - **freinage** : une manœuvre à ≈180° (rétrograde) s'arrête d'elle-même quand le module est
     immobile par rapport à l'astre, pour ne jamais repartir en arrière ;
   - **ajouter une manœuvre** : placez le curseur ▼ de la frise à l'heure voulue puis `+ AJOUT`, ou
     faites un **appui long sur la trajectoire** à l'endroit voulu (un anneau se remplit). Toucher
     la trajectoire déplace simplement l'aperçu à cet instant. La manœuvre sélectionnée affiche sa
     direction de référence (VERTICALE ou VITESSE, en tirets), l'angle et la flèche de poussée ;
   - la trajectoire complète est prédite en pointillés (poussées en trait plein) avec les
     **frondes** (`FRONDE +4.2` : vitesse gagnée au passage d'un astre en mouvement), l'arrivée et
     le point de contact sur la cible (piste / hors piste / pente) ;
   - les curseurs (heure, ΔV, angle) s'affinent avec le zoom de la carte : zoomez pour un réglage
     fin (jusqu'au centième) ;
   - TOUT / ORIGINE / CIBLE recadrent la vue ; CIBLE zoome sur la cible à l'heure d'arrivée pour
     repérer les pistes. Glisser = déplacer, pincer / molette = zoomer ;
   - **site d'alunissage** : un drapeau sur la cible. SITE ► passe d'une piste à l'autre, toucher le
     sol de la cible le place ailleurs (il s'aimante aux pistes proches). Le plan indique l'écart
     entre le point d'arrivée prévu et le site ; en vol, le site reste affiché et le bilan dit à
     quelle distance du site vous vous êtes posé.
   - **CALCUL AUTO** : le jeu cherche lui-même un plan (1 ou 2 manœuvres) qui minimise le ΔV total
     (plan + alunissage estimé) en visant le site. Vous pouvez ensuite le retoucher.
2. **Vol** — le bouton PILOTE du plan choisit entre trois modes :
   - **AUTO TOTAL (débutant)** : le pilote automatique exécute le plan, surveille la trajectoire
     (si un survol chaotique la fait dévier, il calcule et exécute une correction) puis pose le
     module tout seul : freinage tardif, vol stationnaire jusqu'à la piste la moins coûteuse (le site
     de préférence), descente verticale. Sans plan, AUTO en vol lance directement l'alunissage auto ;
   - **AUTO PLAN, POSE MANUELLE** (bouton AUTO en vol) : il oriente
     le module, allume pile à l'heure et coupe au ΔV prévu, exactement comme la prédiction. Toucher
     les gaz ou le manche le désengage. Une fois la dernière manœuvre faite, il rend la main pour
     l'alunissage (moteur coupé, mode RETRO) ;
   - **manuel** : le mode d'attitude PLAN ◇ oriente le module, un compte à rebours bipe à T-3, T-2,
     T-1, vous mettez les gaz au top et la **coupure auto** arrête le moteur au ΔV prévu
     (désactivable).
   Le plan reste affiché en tirets longs avec un repère PLAN : là où vous devriez être.
   Les pointillés courts montrent la trajectoire balistique réelle.
3. **Atterrissage à la main** : près du sol la caméra zoome et pivote (le haut = la verticale
   locale). Altitude, vitesses verticale et horizontale, assiette, pente et piste s'affichent à
   gauche. Pour se poser : vitesse < 7, assiette < 24°, pente < 17°. Moteur coupé 1,5 s sur la
   cible = mission réussie.
   Le mode RETRO garde le module près de la verticale à basse altitude (± 70°) et ne se retourne
   plus quand la vitesse s'annule : il garde alors le module droit.

## Commandes

| Action | Tactile | Clavier |
|---|---|---|
| Gaz (appui maintenu = poussée, relâché = moteur coupé) | gros bouton GAZ en bas à droite | ↑ ou Espace maintenu |
| Assiette (rotation) | manche horizontal à gauche (revient au centre) | ← / → |
| Maintien d'attitude | LIBRE · PRO · RETRO · VERT · PLAN | 1 à 5 |
| Accélérer le temps ×1/×2/×4/×8 | bouton X1 (repasse à ×1 avant une manœuvre ou près du sol) | T |
| Vue AUTO / PROCHE / LARGE | bouton VUE | V |
| Plan de vol en vol | bouton PLAN | M |
| Pause / Recommencer | bouton II | Échap / R |
| Annuler la mission | II → ANNULER LA MISSION (deux appuis), ou ANNULER dans le briefing / plan | |

L'inclinaison du téléphone reste disponible dans RÉGLAGES (pencher en avant = gaz, incliner
gauche/droite = rotation).

## Étoiles

★★★ si ΔV ≤ par, ★★ si ≤ 1,6 × par, ★ sinon. Le par vaut environ 1,25 × l'optimum trouvé par le
solveur (`tools/solve.mjs`) + 5.

## Direction artistique

Tout est dessiné en lignes vectorielles blanches dans un canvas 2D, puis passé dans un shader
WebGL (`src/crt.js`) : persistance du phosphore, teinte verte P1, glow, bavure horizontale des
lignes, barre de synchro verticale qui défile, lignes de balayage, grain épais, scintillement de
rafraîchissement, bandes de glitch, distorsion en barillet et vignetage. Les touchers sont
recalculés à travers la même distorsion pour que les boutons répondent là où on les voit. Intensité réglable
(FORT / LÉGER / AUCUN).

## Son

Tout est synthétisé (WebAudio) et passe par un bus « magnétoscope usé » : son assourdi (passe-bas),
pleurage et scintillement (wow & flutter), saturation de bande, souffle et décrochages aléatoires.
En fond, un drone grave en triton : fondamentale en Mi grave, seconde voix (La♯) trois octaves plus
haut. Les changements d'écran jouent un son de bande mal calée, les écrans de mission un bavardage
de terminal, les sélections et les curseurs des clics électroniques étouffés.

## Code

```
index.html, manifest.webmanifest, sw.js   PWA (hors-ligne, installable)
src/physics.js   gravité n-corps, corps sur rails, relief procédural + pistes, contact sol, Verlet adaptatif
src/plan.js      manœuvres horodatées et prédicteur de plan de vol (partagé jeu / éditeur / solveur)
src/editor.js    éditeur de plan de vol (frise du temps, manœuvres, zoom sur les sites)
src/gfx.js       dessin vectoriel, caméra, mini-UI tactile
src/levels.js    8 missions
src/input.js     gaz / assiette (tactile, clavier, inclinaison en option)
src/crt.js       post-traitement WebGL
src/audio.js     sons synthétisés (WebAudio)
src/main.js      boucle de jeu, caméra, prédiction, HUD, menus
tools/solve.mjs  solveur : cherche le plan (1 ou 2 poussées) + pose le moins coûteux de chaque niveau
tools/icons.mjs  génère les icônes PNG à partir de icons/icon.svg
```

`npm run solve` (ou `node tools/solve.mjs 3`) recalcule le Δv minimal d'un niveau après modification.
Pensez à incrémenter `VERSION` dans `sw.js` à chaque publication.
