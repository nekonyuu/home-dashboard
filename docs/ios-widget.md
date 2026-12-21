# Widget iOS (Scriptable)

Un PWA ne peut pas fournir de widget iOS (WidgetKit exige une app native). Le widget passe par **Scriptable**
(gratuit, App Store) : un script JS lit l'API du dashboard et dessine le widget. Rien à installer côté serveur.

Disposition (format **moyen**), calquée sur la tablette murale `/tablette` : deux cadrans de 270° dessinés comme le `Gauge` du design system
(arc, repère de consigne, valeur et consigne au centre), puis une carte à droite.
- **Séjour** : cadran 10–26 °C (la tablette part de 14 °C ; on descend à 10 pour qu'une consigne d'absence reste lisible). Valeur = moyenne des modules
  intérieurs de la station Netatmo, sinon thermostat de la PAC ; consigne en repère. Dessous : état du chauffage (Chauffe en cours / Au repos /
  Dérogation en cours / Absence probable / À l'arrêt) et « humidité · CO₂ » (CO₂ en orange au-delà de 800 ppm, rouge au-delà de 1 500).
- **Eau chaude** : cadran 30–60 °C, température et consigne du ballon, « En chauffe » quand la vanne 3 voies est sur l'ECS.
- **Dehors** (module extérieur Netatmo + humidité, sinon sonde de la PAC) et **Conso** (dernier jour publié par Atlantic, chauffage + ECS, barre de répartition).
Format **petit** : le cadran Séjour, l'état du chauffage et la température dehors.
Couleurs et thèmes clair/sombre repris de `frontend/src/ds/tokens.css`.

## Installation
1. Installer **Scriptable** sur l'iPhone.
2. Ouvrir Scriptable, `+` (nouveau script), coller le contenu de `widgets/scriptable/maison.js`, le nommer « Maison ».
3. Vérifier `BASE_URL` en haut du script (`http://nas:8080` par défaut). `THEME` : `"auto"` (suit l'iPhone), `"dark"` ou `"light"`.
4. Écran d'accueil : appui long, `+`, **Scriptable**, format **moyen** (ou petit : séjour + dehors),
   puis appui sur le widget, *Script* = « Maison ». *When Interacting* = *Open URL* ouvre le dashboard au toucher.

## Limites
- Le widget tourne sur l'iPhone : il faut joindre `nas:8080` depuis là où on le regarde. Hors du Wi-Fi maison, il faut un VPN
  (Tailscale par exemple). **Ne pas exposer l'API telle quelle sur Internet** (aucune authentification).
- iOS décide de la fréquence de rafraîchissement ; le script demande 5 min (cadence de l'API), iOS espace souvent plus.
- Une donnée absente s'affiche « — » ; le dashboard injoignable affiche un message d'erreur, jamais de valeur ancienne.

## Si le widget affiche « timeout »
- *Réglages › Confidentialité et sécurité › Réseau local* : activer **Scriptable** (sinon les requêtes vers le LAN expirent sans message).
- Remplacer `nas` par l'IP du NAS (ou `nas.local`) dans `BASE_URL` : Safari et Scriptable ne résolvent pas toujours le nom de la même façon.
- Hors du Wi-Fi maison, le NAS n'est joignable que par VPN.

## Absence
Atlantic ne signale pas l'absence par un mode (le mode reste « Programmé », sans dérogation) : la consigne tombe simplement bien sous celle
du programme (10 °C observés contre 19 à 21 °C). Le widget affiche « Absence probable » quand la consigne est inférieure d'au moins 3 °C à celle que
le programme prévoit à cet instant, hors dérogation. C'est une déduction, pas une information du fournisseur.
