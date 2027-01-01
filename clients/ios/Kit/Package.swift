// swift-tools-version: 6.2
// Cœur de l'app iOS, sans interface : contrat de l'API, client HTTP et calculs purs (portage de clients/web/src/lib).
// `swift test` l'exécute sur le Mac, sans simulateur.
import PackageDescription

let package = Package(
    name: "MaisonKit",
    platforms: [.iOS("26.0"), .macOS("26.0")],
    products: [.library(name: "MaisonKit", targets: ["MaisonKit"])],
    targets: [
        .target(name: "MaisonKit"),
        .testTarget(name: "MaisonKitTests", dependencies: ["MaisonKit"], resources: [.copy("Fixtures")]),
    ],
    swiftLanguageModes: [.v6]
)
