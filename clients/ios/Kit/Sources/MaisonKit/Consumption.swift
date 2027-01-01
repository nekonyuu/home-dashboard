// Consommation du jour, heure par heure et par poste. Même règle que `clients/web/src/lib/consumption.ts`.
import Foundation

public struct DayConsumption: Sendable {
    public struct Hour: Sendable, Equatable {
        public var interval: Interval
        public var kwh: Double
    }

    public struct Lane: Sendable, Identifiable {
        public enum Source: Sendable, Equatable {
            case heating, dhw
            /// Rang parmi toutes les prises : donne une couleur stable.
            case plug(rank: Int)
        }

        public var id: String
        public var label: String
        public var source: Source
        public var hours: [Hour]
        /// Relevés trop espacés : de l'énergie a été consommée, mais ni son heure ni sa quantité ne sont connues ici.
        public var unknown: [Interval]
        /// Énergie connue, y compris celle d'une prise qui n'a pas pu être placée dans une heure.
        public var kwh: Double

        public var peak: Double { hours.map(\.kwh).max() ?? 0 }
        /// « ≥ » : il manque l'énergie des relevés trop espacés.
        public var total: String { (unknown.isEmpty ? "" : "≥ ") + Format.smallKwh(kwh) }
    }

    public var lanes: [Lane]
    public var kwh: Double { lanes.reduce(0) { $0 + $1.kwh } }
    /// Il manque de l'énergie : le total est un minimum.
    public var partial: Bool { lanes.contains { !$0.unknown.isEmpty } }

    /// Chauffage et eau chaude depuis leurs compteurs, prises depuis le leur ; une prise qui n'a rien consommé n'a pas de ligne.
    public init(day: Day, power: PowerDay?, plugHours: [PlugEnergyHours], equipment: [Equipment], assignments: [Assignment]) {
        let slots = stride(from: Paris.epoch(day), to: Paris.epoch(Paris.shift(day, by: 1)), by: 3600).map { Interval($0, $0 + 3600) }
        var lanes: [Lane] = []
        for (key, label, source) in [("heating", "Chauffage", Lane.Source.heating), ("dhw", "Eau chaude", .dhw)] {
            guard let intervals = power?.series.first(where: { $0.key == key })?.intervals, !intervals.isEmpty else { continue }
            let hours = slots.map { s in
                Hour(interval: s, kwh: intervals.reduce(0) { $0 + ($1.watts ?? 0) * Double(max(0, min($1.end, s.end) - max($1.start, s.start))) / 3_600_000 })
            }
            let unknown = intervals.filter { $0.watts == nil }.map { Interval($0.start, $0.end) }
            lanes.append(Lane(id: key, label: label, source: source, hours: hours, unknown: unknown, kwh: hours.reduce(0) { $0 + $1.kwh }))
        }
        for (rank, plug) in Plugs.all(equipment).enumerated() {
            guard let data = plugHours.first(where: { $0.plugId == plug.id }) else { continue }
            let kwh = data.hoursKwh.reduce(0, +) + data.unassignedKwh
            guard kwh > 0 else { continue }
            var seen = Set<Int>()
            let hours = slots.map { s in
                // à l'heure d'hiver, 2 h existe deux fois : l'énergie n'est comptée qu'une
                let h = Paris.hour(s.start)
                let first = seen.insert(h).inserted
                return Hour(interval: s, kwh: first && data.hoursKwh.indices.contains(h) ? data.hoursKwh[h] : 0)
            }
            lanes.append(Lane(id: plug.id, label: Plugs.name(plug, equipment, assignments), source: .plug(rank: rank), hours: hours, unknown: [], kwh: kwh))
        }
        self.lanes = lanes
    }
}
