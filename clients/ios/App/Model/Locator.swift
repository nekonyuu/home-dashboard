import CoreLocation
import MaisonKit

enum LocationError: Error {
    case denied, unavailable

    var message: String {
        switch self {
        case .denied: "Position refusée : autorisez-la dans les réglages de l'appareil, ou choisissez une commune."
        case .unavailable: "Position indisponible pour le moment."
        }
    }
}

enum Locator {
    /// Une position, demandée seulement quand l'utilisateur la choisit ; abandon après 20 s (réponse à l'autorisation comprise).
    static func current() async throws -> Coordinates {
        let manager = CLLocationManager()
        if manager.authorizationStatus == .notDetermined { manager.requestWhenInUseAuthorization() }
        defer { withExtendedLifetime(manager) {} }
        return try await withThrowingTaskGroup(of: Coordinates.self) { group in
            group.addTask {
                for try await update in CLLocationUpdate.liveUpdates() {
                    if update.authorizationDenied || update.authorizationDeniedGlobally { throw LocationError.denied }
                    if let c = update.location?.coordinate { return Coordinates(latitude: c.latitude, longitude: c.longitude) }
                }
                throw LocationError.unavailable
            }
            group.addTask {
                try await Task.sleep(for: .seconds(20))
                throw LocationError.unavailable
            }
            defer { group.cancelAll() }
            return try await group.next()!
        }
    }
}
