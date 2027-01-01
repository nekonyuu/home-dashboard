import Foundation

/// Pages de l'app ; un widget ouvre la sienne par son lien (`maison://heating`).
enum Page: String, Hashable, CaseIterable, Identifiable {
    case home, heating, dhw, meteo, energy, air, appliances, history, system, settings

    var id: String { rawValue }

    /// Onglets du téléphone ; les autres pages sont dans « Plus ».
    static let primary: [Page] = [.home, .heating, .dhw, .meteo]
    static let secondary: [Page] = [.energy, .air, .appliances, .history]
    static let utility: [Page] = [.system, .settings]

    /// Onglets affichés. Sur un grand écran, toutes les pages du quotidien en ont un ; le reste est dans le menu de la barre.
    static func tabs(compact: Bool) -> [Page] { compact ? primary : [.home, .heating, .dhw, .energy, .meteo, .air, .appliances] }
    static let menu: [Page] = [.history, .system, .settings]

    var title: String {
        switch self {
        case .home: "Maison"
        case .heating: "Chauffage"
        case .dhw: "Eau chaude"
        case .meteo: "Météo"
        case .energy: "Énergie"
        case .air: "Air"
        case .appliances: "Appareils"
        case .history: "Historique"
        case .system: "Système"
        case .settings: "Réglages"
        }
    }

    var subtitle: String {
        switch self {
        case .energy: "Consommation de la pompe à chaleur et des prises"
        case .air: "Station Netatmo, dehors et dans chaque pièce"
        case .appliances: "Électroménager connecté"
        case .history: "Superposer les mesures"
        case .system: "Collecte et équipements"
        case .settings: "Serveur, prix du kWh, lieu, prises"
        default: ""
        }
    }

    var icon: String {
        switch self {
        case .home: "house"
        case .heating: "flame"
        case .dhw: "drop"
        case .meteo: "cloud.sun"
        case .energy: "bolt"
        case .air: "wind"
        case .appliances: "washer"
        case .history: "chart.xyaxis.line"
        case .system: "gauge.with.dots.needle.50percent"
        case .settings: "gearshape"
        }
    }

    var link: URL { URL(string: "maison://\(rawValue)")! }

    init?(link: URL) {
        guard link.scheme == "maison", let page = Page(rawValue: link.host() ?? "") else { return nil }
        self = page
    }
}
