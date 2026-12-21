# Widget iOS (Scriptable)

Un PWA ne peut pas fournir de widget iOS (WidgetKit exige une app native). Les widgets passent par **Scriptable**
(gratuit, App Store) : un script JS lit l'API du dashboard et dessine le widget. Rien à installer côté serveur.

Deux widgets, qui partagent une petite bibliothèque. Style « plein cadre » : pas de cartes, un dégradé qui dit la situation, texte blanc,
grands chiffres fins. Chaque widget existe en **petit**, **moyen**, **grand** et sur l'**écran verrouillé** (rond, rectangle, ligne au-dessus de
l'heure ; iOS y impose sa teinte). La vue se choisit par le **paramètre du widget** (appui long › *Modifier le widget* › *Parameter*).

## Chauffage (`chauffage.js`)
| Paramètre | Vue |
|---|---|
| vide | le **séjour** : température, état (Chauffe en cours / Au repos / Dérogation en cours / Absence probable / À l'arrêt), consigne ; en moyen, aussi eau chaude, dehors et conso |
| `ecs` | l'**eau chaude** en grand (« En chauffe » quand la vanne 3 voies est sur l'ECS), le séjour en ligne |
| `conso` | le dernier jour publié par Atlantic et les **7 jours** en barres (chauffage plein, eau chaude en transparence ; jour sans donnée = vide) |

Le grand format ajoute les 7 jours sous le séjour. Fond orange quand ça chauffe, ardoise au repos, bleu-vert pour le ballon au repos.
Séjour = moyenne des modules intérieurs de la station Netatmo, sinon thermostat de la PAC. Un toucher ouvre `/chauffage`, `/ecs` ou `/energie`.

## Météo & air (`meteo.js`)
| Paramètre | Vue |
|---|---|
| vide | automatique : le **graphique de pluie** quand elle arrive ou tombe, sinon les **jours** |
| `pluie` | toujours la pluie dans l'heure (hauteur = intensité, durée réelle de chaque tranche, tranche manquante = vide) |
| `heures` | les 6 prochaines échéances (heure, ciel, température prévue ; lune la nuit) |
| `jours` | aujourd'hui et les 3 jours suivants, maxi et mini |
| `air` | **air intérieur** : une ligne par pièce, la plus chargée en CO₂ en tête ; fond vert (≤ 800 ppm), ambre (≤ 1 500) ou rouge |

Ces vues s'appliquent au moyen format (`air` à tous les formats) ; le petit montre la température et la pluie, le grand montre pluie, heures et jours.
La température « Dehors » est le module extérieur Netatmo. La ligne du bas nomme la pièce la plus chargée en CO₂. Un toucher ouvre `/meteo` (`/air`).
Source : Météo-France, via `GET /api/forecast`. Tant que le lieu de la maison n'est pas choisi dans Réglages (et sans `tel` ni `lat;lon`),
le widget le dit et le reste fonctionne.

### Lieu des prévisions
Par défaut, la pluie et les prévisions sont celles de la maison : le lieu choisi dans **Réglages › Lieu de la maison** du dashboard (position du navigateur ou code postal). Sans lieu choisi, le widget le dit. Le même **paramètre** permet de
changer de lieu, widget par widget, seul ou avec une vue (`tel jours`, `48,85;2,35 heures`) :

| Paramètre | Lieu |
|---|---|
| vide, ou `maison` | la maison (lieu des Réglages du dashboard) |
| `tel` | la position du téléphone (`Location.current()`, précision 3 km) ; titre « Ici » |
| `48,85;2,35` | des coordonnées fixes (latitude;longitude) ; titre « Lieu fixe » |

On peut donc avoir un widget « maison » et un widget « tel » côte à côte. La position est arrondie à ~1 km par le serveur et n'est ni stockée
ni journalisée (cache mémoire de 8 lieux au plus). Pour `tel`, Scriptable doit avoir l'autorisation de localisation
(*Réglages › Scriptable › Position › **Lorsque l'app est active** suffit pour lancer le script, mais pour le widget en arrière-plan choisir **Toujours***) ;
sans autorisation ni signal, le widget retombe sur la maison et l'écrit (« Position indisponible : lieu de la maison »), jamais de lieu inventé.
Hors de France, Météo-France ne calcule pas la pluie : le widget dit « pas de prévision ». L'air intérieur reste celui de la station Netatmo de la maison (les pièces gardent leur nom). La température devient la **prévision** Météo-France de l'heure en cours sur place (libellée « prévu », sans humidité) et non plus la station ; sans prévision, elle reste « — », jamais la température du jardin.

## Installation
Le plus simple : dans le dashboard, **Réglages › Widgets iPhone** (ouvrir la page **depuis l'iPhone** si possible). Le bouton *Copier l'installeur* copie le
script `Installer.js` avec l'adresse du dashboard déjà renseignée (modifiable, avec un avertissement si elle désigne `localhost`). Il reste à le coller
dans un nouveau script Scriptable nommé `Installer` et à le lancer. Les étapes ci-dessous sont les mêmes, à la main.

Le dashboard sert lui-même les fichiers des widgets (`/widgets/…`) : l'**installeur** les télécharge et les place dans Scriptable.
1. Installer **Scriptable** sur l'iPhone.
2. Créer **un seul** script (`+`) nommé `Installer` et y coller le contenu de `widgets/scriptable/Installer.js`. En haut, régler `BASE_URL`
   (adresse du dashboard joignable depuis l'iPhone, `http://nas:8080` par défaut).
3. Lancer `Installer` (toucher le script). Il télécharge `maison-lib`, `Chauffage` et `Meteo`, les écrit dans le dossier Scriptable et affiche ce qu'il a fait.
4. Écran d'accueil : appui long, `+`, **Scriptable**, petit, moyen ou grand, puis appui sur le widget, *Script* = « Chauffage » ou « Meteo » (et *Parameter* au besoin). Écran verrouillé : appui long sur l'écran, *Personnaliser*, ajouter un widget Scriptable.
5. **Mise à jour** : relancer `Installer` (après un déploiement du dashboard). Les trois scripts sont remplacés ; votre `THEME` (`"auto"`, `"dark"`, `"light"`,
   en haut de `maison-lib`) est conservé, et `BASE_URL` est celui de l'installeur. Il n'écrit rien si un téléchargement échoue (« tout ou rien »).
L'installeur lui-même ne se met pas à jour : il ne change presque jamais. Les fichiers servis sont ceux de l'image Docker : un dashboard déployé avant cette
fonction répond sans eux, et l'installeur le dit (« réponse inattendue ») sans rien écraser.

Installation à la main (sans installeur) : créer trois scripts aux noms **exacts** `maison-lib`, `Chauffage`, `Meteo`, avec le contenu de `maison-lib.js`,
`chauffage.js` et `meteo.js` ; les widgets chargent la bibliothèque par `importModule("maison-lib")`.

Tests de la logique et de l'installeur (hors iPhone) : `node --test widgets/scriptable/maison-lib.test.js` (exécute aussi chaque format et chaque vue sur un faux Scriptable ;
la mise en page, elle, se vérifie sur l'iPhone).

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
