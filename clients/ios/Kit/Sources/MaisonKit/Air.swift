// Station Netatmo : modules, qualité de l'air et humidité.
import Foundation

public enum AirLevel: Int, Sendable, Comparable {
    case good, fair, poor

    /// CO₂ (ppm) : sain jusqu'à 800, à aérer jusqu'à 1 500, confiné au-delà.
    public init?(co2: Double?) {
        guard let co2 else { return nil }
        self = co2 <= 800 ? .good : co2 <= 1500 ? .fair : .poor
    }

    public static func < (a: AirLevel, b: AirLevel) -> Bool { a.rawValue < b.rawValue }

    public var label: String { ["Air sain", "À aérer", "Air confiné"][rawValue] }
    public var tone: Tone { [.good, .warning, .critical][rawValue] }
}

public struct WeatherModule: Sendable, Identifiable {
    /// Au-delà, une mesure n'est plus « d'à l'instant » (la station publie toutes les ~10 min).
    public static let staleAfter = 45 * 60

    public var id: String
    public var label: String
    public var outdoor: Bool
    public var offline: Bool
    /// Rang de découverte : stable, il fixe la couleur du module.
    public var rank: Int
    public var temperature, humidity, co2, noise, pressure, battery: Double?
    public var measuredAt: Epoch?

    /// Modules dans l'ordre de découverte : une sonde ajoutée plus tard ne change pas la couleur des autres.
    public static func all(_ equipment: [Equipment], _ index: LatestIndex) -> [WeatherModule] {
        equipment.filter { Kind.weather.contains($0.kind) }
            .sorted { ($0.firstSeen ?? .max, $0.id) < ($1.firstSeen ?? .max, $1.id) }
            .enumerated()
            .map { rank, e in
                let get = { (m: String) in index[e.id, m] }
                return WeatherModule(
                    id: e.id, label: e.label, outdoor: e.kind == "weather_outdoor", offline: e.isOffline, rank: rank,
                    temperature: get("temperature")?.number, humidity: get("humidity")?.number, co2: get("co2")?.number,
                    noise: get("noise")?.number, pressure: get("pressure")?.number, battery: get("battery")?.number,
                    measuredAt: ["temperature", "humidity", "co2", "noise", "pressure"].compactMap { get($0)?.at }.max()
                )
            }
    }

    public var air: AirLevel? { outdoor || offline ? nil : AirLevel(co2: co2) }

    /// Remarque d'hygrométrie, seulement hors de la zone de confort (40 à 60 %).
    public var humidityNote: String? {
        guard !outdoor, let humidity else { return nil }
        return humidity < 40 ? "air sec" : humidity > 60 ? "humide" : nil
    }

    public func isStale(now: Epoch) -> Bool { measuredAt.map { now - $0 > Self.staleAfter } ?? true }
}

extension Sequence where Element == WeatherModule {
    public var worstAir: AirLevel? { compactMap(\.air).max() }

    /// Première sonde extérieure qui a une température récente ; sinon la prévision reprend la main.
    public func liveOutdoor(now: Epoch) -> WeatherModule? {
        first { $0.outdoor && !$0.offline && $0.temperature != nil && !$0.isStale(now: now) }
    }

    /// « Il fait 6,6° dehors. 3 pièces à aérer. »
    public var airSentence: String {
        let live = filter { !$0.offline }
        var parts: [String] = []
        if let t = live.first(where: { $0.outdoor && $0.temperature != nil })?.temperature { parts.append("Il fait \(Format.degrees(t)) dehors.") }
        let aired = live.filter { $0.air != nil }
        let bad = aired.filter { $0.air != .good }
        if !aired.isEmpty {
            parts.append(bad.isEmpty ? "L'air est sain partout." : bad.count == 1 ? "\(bad[0].label) est à aérer." : "\(bad.count) pièces à aérer.")
        }
        let off = filter(\.offline)
        if !off.isEmpty { parts.append(off.count == 1 ? "\(off[0].label) est hors ligne." : "\(off.count) sondes hors ligne.") }
        return parts.isEmpty ? "En attente des premières mesures de la station." : parts.joined(separator: " ")
    }
}
