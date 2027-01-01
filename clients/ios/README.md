# Maison, l'app iPhone, iPad et Mac

Mêmes pages que le dashboard web. Onglets en bas sur iPhone ; sur iPad et Mac, toutes les pages dans une barre en haut
(Historique, Système et Réglages dans le menu « … »), sans barre latérale. Lecture de l'API du serveur de la maison, sans
dépendance tierce. iOS 26 ou macOS 26 minimum. Un seul code : une cible par produit, compilée pour iOS et pour macOS.

## Installer l'app

Il faut Xcode 26 ou plus récent et [mise](https://mise.jdx.dev) (ou XcodeGen installé autrement).

```sh
cd clients/ios
cp Config/Signing.local.xcconfig.example Config/Signing.local.xcconfig   # y mettre son identifiant d'équipe Apple
mise x xcodegen@2.46.0 -- xcodegen                                       # crée Maison.xcodeproj (hors git)
open Maison.xcodeproj                                                    # choisir l'iPhone, puis Run
```

Ensuite, sans ouvrir Xcode, depuis n'importe quel dossier du dépôt :

```sh
mise run deploy:ios              # compile, installe et ouvre l'app sur « Luna »
mise run deploy:ios "Mon iPad"   # ou sur un autre appareil appairé
mise run deploy:mac              # compile, installe dans /Applications et ouvre l'app sur ce Mac
```

Sur Mac : ⌘1 à ⌘9 ouvrent les pages, ⌘, les réglages, ⌘R relève tout de suite.

Le mode développeur doit être actif sur l'iPhone ou l'iPad (Réglages → Confidentialité et sécurité).

Relancer `xcodegen` après l'ajout d'un fichier ou un changement de `project.yml`. Avec un compte Apple gratuit, l'app
signée expire au bout de 7 jours.

## Adresses du serveur

Réglages → Serveur :

- **à la maison** : `http://nas:8080` par défaut. Si le nom `nas` n'est pas résolu par la box, mettre l'adresse IP ;
- **à l'extérieur** : une adresse `https://…`, vide par défaut.

L'adresse de la maison est essayée en premier (2 s) ; l'autre prend le relais. Le choix est refait à chaque changement de
réseau. iOS demande l'accès au réseau local au premier lancement : il est indispensable pour joindre le NAS.

L'API n'a **aucune authentification** : l'adresse HTTPS doit être protégée par le reverse proxy. L'app sait envoyer un
identifiant et un mot de passe HTTP Basic, gardés dans le trousseau et transmis à cette seule adresse.

## Widgets

« Chauffage » et « Météo & air », pour l'écran d'accueil, l'écran verrouillé et le Mac (bureau, centre de notifications) : vues, lieux et dépannage dans
`docs/ios-widget.md`. Ils utilisent les adresses réglées dans l'app, par l'App Group `group.com.nekonyuu.maison` que Xcode
enregistre sur le compte Apple à la première signature (`deploy:ios` l'autorise à le faire).

## Organisation

- `Kit/` (`MaisonKit`) : modèles de l'API, client HTTP, calculs et textes, sans interface. Portage de
  `clients/web/src/lib` : une règle qui change d'un côté change de l'autre.
- `App/Model/` : état partagé (`HouseStore`), chargements (`Query`), réglages du serveur, navigation.
- `App/DesignSystem/`, `App/Charts/` : couleurs, composants, scène de la maison, frise, graphiques (Swift Charts).
- `App/Screens/` : une page par fichier. La disposition dépend de la largeur de la fenêtre (`PageSize` : téléphone, moyen,
  large) ; `Columns` et `BalancedGrid` (`PageLayout.swift`) remplissent la place.
- `Shared/Platform.swift` : ce qui diffère entre iOS et macOS ; les écrans n'ont pas de `#if`.
- `Widgets/` : extension des widgets (lecture du serveur, réglages) ; `Shared/` : leur dessin et les réglages du serveur,
  compilés dans l'app et dans l'extension.
- `UITests/` : visite de toutes les pages, avec captures.

Restent sur le web : la tablette murale et la vitrine du design system.

## Vérifier

```sh
(cd Kit && swift test)                     # calculs et décodage, sans simulateur

# visite de toutes les pages sur des données de démo
(cd ../../backend && uv run python scripts/demo_server.py --port 8765)   # dans un autre terminal
scripts/tour.sh "iPhone 18 Pro" dark       # captures dans build/captures/
scripts/tour.sh "iPad Pro 11-inch (M5)" light
ORIENTATION=landscape scripts/tour.sh "iPad Pro 11-inch (M5)" light
```

Pour lancer l'app sur la démo depuis Xcode, ajouter l'argument `-localURL http://127.0.0.1:8765` au schéma.
