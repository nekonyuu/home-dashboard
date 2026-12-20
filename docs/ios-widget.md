# Widget iOS (Scriptable)

Un PWA ne peut pas fournir de widget iOS (WidgetKit exige une app native). Le widget passe par **Scriptable**
(gratuit, App Store) : un script JS lit l'API du dashboard et dessine le widget. Rien à installer côté serveur.

Contenu : **Intérieur** (moyenne des modules intérieurs de la station Netatmo, avec humidité moyenne et CO₂ le plus élevé ; thermostat de la PAC si la station
n'est pas connectée), **Extérieur** (module extérieur Netatmo + humidité, sinon sonde de la PAC), **Chauffe** (en cours / au repos / arrêt, consigne, mode de consigne ou dérogation, ECS en chauffe),
**Conso** (dernier jour publié par Atlantic, chauffage + ECS).
Couleurs et thèmes clair/sombre repris de `frontend/src/ds/tokens.css`.

## Installation
1. Installer **Scriptable** sur l'iPhone.
2. Ouvrir Scriptable, `+` (nouveau script), coller le contenu de `widgets/scriptable/maison.js`, le nommer « Maison ».
3. Vérifier `BASE_URL` en haut du script (`http://nas:8080` par défaut). `THEME` : `"auto"` (suit l'iPhone), `"dark"` ou `"light"`.
4. Écran d'accueil : appui long, `+`, **Scriptable**, format **moyen** (ou petit : intérieur + extérieur seulement),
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
