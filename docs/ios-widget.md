# Widget iOS (Scriptable)

Un PWA ne peut pas fournir de widget iOS (WidgetKit exige une app native). Les widgets passent par **Scriptable**
(gratuit, App Store) : un script JS lit l'API du dashboard et dessine le widget. Rien à installer côté serveur.

Deux widgets, qui partagent une petite bibliothèque. Couleurs et thèmes clair/sombre repris de `frontend/src/ds/tokens.css`.

## Chauffage (`chauffage.js`)
Format **moyen**, calqué sur la tablette murale `/tablette` : deux cadrans de 270° dessinés comme le `Gauge` du design system
(arc, repère de consigne, valeur et consigne au centre), puis une carte à droite.
- **Séjour** : cadran 10–26 °C (la tablette part de 14 °C ; on descend à 10 pour qu'une consigne d'absence reste lisible). Valeur = moyenne des modules
  intérieurs de la station Netatmo, sinon thermostat de la PAC ; consigne en repère. Dessous : état du chauffage (Chauffe en cours / Au repos /
  Dérogation en cours / Absence probable / À l'arrêt).
- **Eau chaude** : cadran 30–60 °C, température et consigne du ballon, « En chauffe » quand la vanne 3 voies est sur l'ECS.
- **Dehors** (température seule) et **Conso** (dernier jour publié par Atlantic, chauffage + ECS, barre de répartition).
Format **petit** : le cadran Séjour, l'état du chauffage et la température dehors. Un toucher ouvre `/chauffage`.

## Météo & air (`meteo.js`)
Format **moyen**, trois cartes ; format **petit** : la carte Pluie seule. Un toucher ouvre `/meteo`.
- **Pluie · 1 h** : « Sec », « 12 min » (délai avant la pluie, avec son intensité et l'heure) ou « En cours », puis les tranches des prochaines
  minutes en barres (hauteur = intensité, durée réelle de chaque tranche : 5 min puis 10 min ; une tranche manquante reste vide).
  Source : Météo-France (« pluie dans l'heure »), via `GET /api/forecast`.
- **3 jours** : aujourd'hui, demain, après-demain avec symbole du temps, mini et maxi.
- **Dehors et air intérieur** : température et humidité dehors (module extérieur Netatmo), puis la pièce la plus chargée en CO₂
  (« Air sain » ≤ 800 ppm, « À aérer » ≤ 1 500, « Air confiné » au-delà), avec CO₂ et humidité moyenne.
Tant que le lieu de la maison n'est pas choisi dans Réglages (et sans paramètre `tel` ou `lat;lon`), la carte Pluie l'indique et le reste fonctionne.

### Lieu des prévisions
Par défaut, la pluie et les 3 jours sont ceux de la maison : le lieu choisi dans **Réglages › Lieu de la maison** du dashboard (position du navigateur ou code postal). Sans lieu choisi, la carte Pluie le dit. Le **paramètre du widget**
(appui long sur le widget › *Modifier le widget* › *Parameter*) permet de changer de lieu, widget par widget :

| Paramètre | Lieu |
|---|---|
| vide, ou `maison` | la maison (lieu des Réglages du dashboard) |
| `tel` | la position du téléphone (`Location.current()`, précision 3 km) ; titre « Pluie · Ici » |
| `48,85;2,35` | des coordonnées fixes (latitude;longitude) ; titre « Pluie · Lieu fixe » |

On peut donc avoir un widget « maison » et un widget « tel » côte à côte. La position est arrondie à ~1 km par le serveur et n'est ni stockée
ni journalisée (cache mémoire de 8 lieux au plus). Pour `tel`, Scriptable doit avoir l'autorisation de localisation
(*Réglages › Scriptable › Position › **Lorsque l'app est active** suffit pour lancer le script, mais pour le widget en arrière-plan choisir **Toujours***) ;
sans autorisation ni signal, le widget retombe sur la maison et l'écrit (« Position indisponible : lieu de la maison »), jamais de lieu inventé.
Hors de France, Météo-France ne calcule pas la pluie : la carte dit « pas de prévision ici ». L'air intérieur reste celui de la station Netatmo de la maison (carte « Air · maison »). La température « Dehors · Ici » devient la **prévision** Météo-France de l'heure en cours sur place (libellée « prévu », sans humidité) et non plus la station ; sans prévision, elle reste « — », jamais la température du jardin.

## Installation
Le plus simple : dans le dashboard, **Réglages › Widgets iPhone** (ouvrir la page **depuis l'iPhone** si possible). Le bouton *Copier l'installeur* copie le
script `Installer.js` avec l'adresse du dashboard déjà renseignée (modifiable, avec un avertissement si elle désigne `localhost`). Il reste à le coller
dans un nouveau script Scriptable nommé `Installer` et à le lancer. Les étapes ci-dessous sont les mêmes, à la main.

Le dashboard sert lui-même les fichiers des widgets (`/widgets/…`) : l'**installeur** les télécharge et les place dans Scriptable.
1. Installer **Scriptable** sur l'iPhone.
2. Créer **un seul** script (`+`) nommé `Installer` et y coller le contenu de `widgets/scriptable/Installer.js`. En haut, régler `BASE_URL`
   (adresse du dashboard joignable depuis l'iPhone, `http://nas:8080` par défaut).
3. Lancer `Installer` (toucher le script). Il télécharge `maison-lib`, `Chauffage` et `Meteo`, les écrit dans le dossier Scriptable et affiche ce qu'il a fait.
4. Écran d'accueil : appui long, `+`, **Scriptable**, format **moyen** (ou petit), puis appui sur le widget, *Script* = « Chauffage » ou « Meteo ».
5. **Mise à jour** : relancer `Installer` (après un déploiement du dashboard). Les trois scripts sont remplacés ; votre `THEME` (`"auto"`, `"dark"`, `"light"`,
   en haut de `maison-lib`) est conservé, et `BASE_URL` est celui de l'installeur. Il n'écrit rien si un téléchargement échoue (« tout ou rien »).
L'installeur lui-même ne se met pas à jour : il ne change presque jamais. Les fichiers servis sont ceux de l'image Docker : un dashboard déployé avant cette
fonction répond sans eux, et l'installeur le dit (« réponse inattendue ») sans rien écraser.

Installation à la main (sans installeur) : créer trois scripts aux noms **exacts** `maison-lib`, `Chauffage`, `Meteo`, avec le contenu de `maison-lib.js`,
`chauffage.js` et `meteo.js` ; les widgets chargent la bibliothèque par `importModule("maison-lib")`.

Tests de la logique et de l'installeur (hors iPhone) : `node --test widgets/scriptable/maison-lib.test.js`.

## Limites
- Le widget tourne sur l'iPhone : il faut joindre `nas:8080` depuis là où on le regarde. Hors du Wi-Fi maison, il faut un VPN
  (Tailscale par exemple) ; la position du téléphone est envoyée au dashboard seulement avec le paramètre `tel`. **Ne pas exposer l'API telle quelle sur Internet** (aucune authentification).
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
