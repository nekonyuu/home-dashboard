# Widgets iPhone, iPad et Mac

Fournis par l'app Maison (`clients/ios`, extension WidgetKit `MaisonWidgets`). Deux widgets, en **petit**, **moyen**, **grand** et sur
l'**écran verrouillé** (rond, rectangle, ligne au-dessus de l'heure ; iOS y impose sa teinte). Style « plein cadre » : pas de cartes, un
dégradé qui dit la situation, texte blanc, grands chiffres fins. Ils remplacent les anciens scripts Scriptable, avec le même rendu.

Ajouter : écran d'accueil, appui long, *Modifier › Ajouter un widget*, **Maison**. Choisir la vue : appui long sur le widget, *Modifier le widget*.
Sur Mac : clic droit sur le bureau, *Modifier les widgets*, **Maison** (l'app doit avoir été ouverte une fois) ; pas de format d'écran verrouillé.

## Chauffage
| Vue | Contenu |
|---|---|
| Séjour (défaut) | température, état (Chauffe en cours / Au repos / Dérogation en cours / Absence probable / À l'arrêt), consigne ; en moyen, aussi eau chaude, dehors et conso |
| Eau chaude | le ballon en grand (« En chauffe » quand la vanne 3 voies est sur l'ECS), le séjour en ligne |
| Consommation | le dernier jour publié par Atlantic et les **7 jours** en barres (chauffage plein, eau chaude en transparence ; jour sans donnée = vide) |

Le grand format ajoute les 7 jours sous le séjour. Fond orange quand ça chauffe, ardoise au repos, bleu-vert pour le ballon au repos.
Séjour = moyenne des modules intérieurs de la station Netatmo, sinon thermostat de la PAC. Un toucher ouvre Chauffage, Eau chaude ou Énergie.

## Météo & air
| Vue | Contenu |
|---|---|
| Automatique (défaut) | le **graphique de pluie** quand elle arrive ou tombe, sinon les **jours** |
| Pluie dans l'heure | toujours la pluie (hauteur = intensité, durée réelle de chaque tranche, tranche manquante = vide) |
| Prochaines heures | les 6 prochaines échéances (heure, ciel, température prévue ; lune la nuit) |
| Prochains jours | aujourd'hui et les 3 jours suivants, maxi et mini |
| Air intérieur | une ligne par pièce, la plus chargée en CO₂ en tête ; fond vert (≤ 800 ppm), ambre (≤ 1 500) ou rouge |

Ces vues s'appliquent au moyen format (Air intérieur à tous les formats) ; le petit montre la température et la pluie, le grand montre pluie,
heures et jours. « Dehors » est le module extérieur Netatmo. La ligne du bas nomme la pièce la plus chargée en CO₂. Un toucher ouvre Météo ou Air.

### Lieu des prévisions
| Lieu | Prévisions |
|---|---|
| Maison (défaut) | le lieu choisi dans Réglages ; sans lieu choisi, le widget le dit |
| Ma position | la position du téléphone ; titre « Ici » |
| Une commune | cherchée par code postal, ou des coordonnées tapées telles quelles (`48,85;2,35`) ; titre = le nom de la commune, ou « Lieu fixe » |

La position est arrondie à ~1 km avant l'envoi au dashboard et n'est ni stockée ni journalisée. L'autorisation se donne dans l'app (page Météo,
« Ma position ») ; sans elle, le widget retombe sur la maison et l'écrit (« Position indisponible : lieu de la maison »), jamais de lieu inventé.
Hors de la maison, la température devient la **prévision** Météo-France de l'heure en cours (libellée « prévu ») ; sans prévision, « — », jamais
la température du jardin. L'air intérieur reste celui de la maison. Hors de France, Météo-France ne calcule pas la pluie : « pas de prévision ».

## Fonctionnement
- Adresses et identifiants du serveur : ceux de l'app (Réglages › Serveur), partagés par l'App Group `group.com.nekonyuu.maison` (réglages et
  trousseau ; sur Mac, groupe de trousseau `com.nekonyuu.maison`). L'adresse de la maison est essayée d'abord, puis l'adresse HTTPS si elle est renseignée.
- Rafraîchissement demandé toutes les 5 min (cadence de l'API) ; iOS espace souvent plus. L'app relance aussi les widgets quand on la quitte.
- Une donnée absente s'affiche « — » ; le dashboard injoignable affiche un message d'erreur, jamais de valeur ancienne.
- Code : calculs et textes dans `Kit/Sources/MaisonKit/Widgets.swift` (testés par `WidgetTests`), dessin dans `Shared/`, lecture et réglages dans
  `Widgets/`. Toutes les variantes d'un coup, en Debug : argument de lancement `-widgetGallery chauffage` (voir `App/WidgetGallery.swift`).

## Si un widget affiche une erreur
- Ouvrir l'app : si elle ne joint pas le serveur non plus, corriger l'adresse dans Réglages › Serveur (l'IP du NAS si `nas` n'est pas résolu).
- *Réglages d'iOS › Confidentialité et sécurité › Réseau local* : activer **Maison**.
- Hors du Wi-Fi maison, il faut l'adresse HTTPS ou un VPN. L'API n'a **aucune authentification** : ne pas l'exposer telle quelle sur Internet.

## Absence
Atlantic ne signale pas l'absence par un mode (le mode reste « Programmé », sans dérogation) : la consigne tombe simplement bien sous celle
du programme (10 °C observés contre 19 à 21 °C). Le widget affiche « Absence probable » quand la consigne est inférieure d'au moins 3 °C à celle que
le programme prévoit à cet instant, hors dérogation. C'est une déduction, pas une information du fournisseur.
