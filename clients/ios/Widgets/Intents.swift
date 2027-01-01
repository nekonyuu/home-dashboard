import AppIntents
import CoreLocation
import MaisonKit

// Réglages d'un widget (appui long › Modifier le widget).

enum HeatingViewOption: String, AppEnum {
    case room, dhw, consumption

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Vue"
    static let caseDisplayRepresentations: [HeatingViewOption: DisplayRepresentation] = [.room: "Séjour", .dhw: "Eau chaude", .consumption: "Consommation"]

    var focus: HeatingFocus { HeatingFocus(rawValue: rawValue)! }
}

struct HeatingIntent: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Chauffage"
    static let description = IntentDescription("Ce que le widget montre en grand.")

    @Parameter(title: "Vue", default: .room) var view: HeatingViewOption
}

enum WeatherViewOption: String, AppEnum {
    case automatic, rain, hours, days, air

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Vue"
    static let caseDisplayRepresentations: [WeatherViewOption: DisplayRepresentation] = [
        .automatic: "Automatique", .rain: "Pluie dans l'heure", .hours: "Prochaines heures", .days: "Prochains jours", .air: "Air intérieur",
    ]

    var focus: WeatherFocus { WeatherFocus(rawValue: rawValue)! }
}

enum PlaceOption: String, AppEnum {
    case home, here, town

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Lieu"
    static let caseDisplayRepresentations: [PlaceOption: DisplayRepresentation] = [.home: "Maison", .here: "Ma position", .town: "Une commune"]
}

struct WeatherIntent: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Météo & air"
    static let description = IntentDescription("La vue et le lieu des prévisions.")

    @Parameter(title: "Vue", default: .automatic) var view: WeatherViewOption
    @Parameter(title: "Lieu", default: .home) var place: PlaceOption
    @Parameter(title: "Commune (code postal)") var town: Town?

    static var parameterSummary: some ParameterSummary {
        When(\WeatherIntent.$place, .equalTo, .town) {
            Summary {
                \.$view
                \.$place
                \.$town
            }
        } otherwise: {
            Summary {
                \.$view
                \.$place
            }
        }
    }

    /// Nom affiché et coordonnées (`nil` : la maison, que le serveur connaît). Sans position ni commune : la maison, et on le dit.
    func resolvePlace() async -> (WidgetPlace, Coordinates?) {
        switch place {
        case .home: return (WidgetPlace(), nil)
        case .town: return town.map { (WidgetPlace(name: $0.name), $0.coordinates) } ?? (WidgetPlace(), nil)
        case .here:
            guard let here = await WidgetLocator.current() else { return (WidgetPlace(fallback: true), nil) }
            return (WidgetPlace(name: "Ici"), here.rounded)
        }
    }
}

/// Commune choisie pour un widget. L'identifiant contient tout : aucun appel pour la relire.
struct Town: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Commune"
    static let defaultQuery = TownQuery()

    var id: String
    var name: String
    var coordinates: Coordinates

    init(name: String, at c: Coordinates) {
        self.name = name
        coordinates = c.rounded
        id = "\(coordinates.latitude);\(coordinates.longitude);\(name)"
    }

    init?(id: String) {
        let p = id.split(separator: ";", maxSplits: 2).map(String.init)
        guard p.count == 3, let latitude = Double(p[0]), let longitude = Double(p[1]) else { return nil }
        self.init(name: p[2], at: Coordinates(latitude: latitude, longitude: longitude))
    }

    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}

struct TownQuery: EntityStringQuery {
    func entities(for identifiers: [String]) async throws -> [Town] { identifiers.compactMap(Town.init(id:)) }

    /// Un code postal, ou des coordonnées (« 48,85;2,35 »).
    func entities(matching text: String) async throws -> [Town] {
        let text = text.trimmingCharacters(in: .whitespaces)
        if let fixed = Coordinates(text: text) { return [Town(name: "Lieu fixe", at: fixed)] }
        guard FoundPlace.isPostalCode(text) else { return [] }
        let found = try await APIClient(configuration: ServerSettings.load().configuration).searchPlaces(postalCode: text)
        return found.map { Town(name: $0.name, at: $0.coordinates) }
    }

    func suggestedEntities() async throws -> [Town] { [] }
}

enum WidgetLocator {
    /// Position approximative du téléphone ; l'autorisation se donne dans l'app (page Météo, « Ma position »).
    static func current() async -> Coordinates? {
        guard CLLocationManager().isAuthorizedForWidgetUpdates else { return nil }
        return await withTaskGroup(of: Coordinates?.self) { group in
            group.addTask {
                do {
                    for try await update in CLLocationUpdate.liveUpdates() {
                        if let c = update.location?.coordinate { return Coordinates(latitude: c.latitude, longitude: c.longitude) }
                        if update.authorizationDenied || update.authorizationDeniedGlobally { return nil }
                    }
                } catch {}
                return nil
            }
            // iOS n'accorde que quelques secondes à un widget
            group.addTask {
                try? await Task.sleep(for: .seconds(8))
                return nil
            }
            defer { group.cancelAll() }
            return await group.next() ?? nil
        }
    }
}
