// Accès aux dernières valeurs et statuts communs.
import Foundation

/// Statut affiché : toujours une icône et un libellé, jamais la couleur seule.
public enum Tone: Sendable, Equatable { case good, info, warning, critical, neutral }

/// Dernières valeurs indexées par équipement et mesure.
public struct LatestIndex: Sendable {
    public let rows: [Latest]
    private let byKey: [String: Latest]

    public init(_ rows: [Latest] = []) {
        self.rows = rows
        byKey = Dictionary(rows.map { ("\($0.equipment)/\($0.metric)", $0) }, uniquingKeysWith: { a, _ in a })
    }

    public subscript(equipment: String, metric: String) -> Latest? { byKey["\(equipment)/\(metric)"] }

    /// Première valeur d'une mesure, quel que soit l'équipement (ex. room_1, room_2).
    public func first(_ metric: String) -> Latest? { rows.first { $0.metric == metric } }

    public func number(_ metric: String) -> Double? { first(metric)?.number }
    public func bool(_ metric: String) -> Bool? { first(metric)?.bool }

    /// Instant du changement le plus récent.
    public var newest: Epoch? { rows.map(\.at).max() }
}

public enum Kind {
    public static let appliances = ["washer", "dishwasher", "fridge"]
    public static let weather = ["weather_indoor", "weather_outdoor"]
    public static let plug = "smart_plug"

    /// Installation Atlantic : ni électroménager, ni station météo, ni prise.
    public static func isAtlantic(_ kind: String) -> Bool { !appliances.contains(kind) && !weather.contains(kind) && kind != plug }
}

// MARK: - État du système

public struct SystemProblem: Sendable, Equatable {
    public var tone: Tone
    public var title: String
    public var detail: String

    public init(tone: Tone, title: String, detail: String) {
        self.tone = tone
        self.title = title
        self.detail = detail
    }
}

public enum SystemState {
    /// État de l'installation Atlantic et de la collecte. L'électroménager, la station et les prises n'alertent jamais.
    public static func problem(health: Health, equipment: [Equipment], newest: Epoch?, now: Epoch) -> SystemProblem? {
        if health.poller.stoppedReason == "credentials" {
            return .init(tone: .critical, title: "Collecte arrêtée : identifiants Cozytouch refusés.", detail: "Corrigez le fichier .env puis redémarrez le conteneur.")
        }
        let ongoing = health.recentGaps.first(where: \.ongoing)
        if health.poller.stale || ongoing != nil {
            var detail = health.poller.lastSuccess.map { "Dernière collecte réussie \(Format.age(now - $0))" } ?? "Aucune collecte réussie"
            if let ongoing { detail += " · \(Format.gapCause(ongoing.cause).lowercased()) depuis \(Format.duration(ongoing.durationSeconds))" }
            return .init(tone: .warning, title: "Cloud Atlantic indisponible.", detail: detail + ". La collecte reprendra automatiquement.")
        }
        let quiet = Set(equipment.filter { !Kind.isAtlantic($0.kind) }.map(\.id))
        let off = health.equipment.filter { $0.available == false && !quiet.contains($0.id) }.map(\.id)
        if !off.isEmpty { return .init(tone: .warning, title: "Équipement injoignable :", detail: off.joined(separator: ", ") + ".") }
        if let newest, now - newest > 6 * 3600 {
            return .init(tone: .warning, title: "Données anciennes :", detail: "aucune valeur nouvelle depuis \(Format.duration(now - newest)).")
        }
        return nil
    }

    public static func sentence(problem: SystemProblem?, lastSuccess: Epoch?, now: Epoch) -> String {
        if let problem { return "\(problem.title) \(problem.detail)" }
        guard let lastSuccess else { return "En attente de la première collecte." }
        return "Tout fonctionne. Dernière collecte \(Format.age(now - lastSuccess))."
    }
}
