import Foundation
@testable import MaisonKit

/// 01/11/2026 12:00 à Paris (heure d'hiver).
let noon = Paris.epoch("2026-11-01", minutes: 720)

func fixture<T: Decodable>(_ name: String, as type: T.Type = T.self) throws -> T {
    let url = Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures")!
    return try APIClient.decoder.decode(T.self, from: Data(contentsOf: url))
}

func latest(_ equipment: String, _ metric: String, _ value: Value, display: String? = nil, at: Epoch = noon) -> Latest {
    Latest(equipment: equipment, metric: metric, label: metric, unit: nil, value: value, display: display, at: at, polledAt: at)
}

func equipment(_ id: String, kind: String, available: Bool? = true, firstSeen: Epoch? = 0, label: String? = nil) -> Equipment {
    Equipment(id: id, label: label ?? id, kind: kind, available: available, firstSeen: firstSeen, lastSeen: noon - 600, metrics: [])
}

func point(_ start: Epoch, _ end: Epoch, _ v: Double?, covered: Int? = nil) -> Point {
    Point(start: start, end: end, avg: v, min: v, max: v, last: v, samples: v == nil ? 0 : 1, coveredSeconds: covered ?? end - start)
}

func gap(_ start: Epoch, _ end: Epoch, ongoing: Bool = false) -> Gap {
    Gap(start: start, end: end, durationSeconds: end - start, cause: "provider_error", recovered: false, ongoing: ongoing)
}

func series(_ metric: String, equipment: String = "e", _ points: [Point], gaps: [Gap] = []) -> Series {
    Series(equipment: equipment, metric: metric, label: metric, unit: nil, cumulative: false, bucket: .fiveMinutes, from: 0, to: 0, points: points, gaps: gaps)
}

func energy(_ day: Day, _ category: Int, _ kwh: Double, tariff: String = "peak", cost: Double? = nil) -> EnergyDay {
    EnergyDay(day: day, category: category, tariff: tariff, kwh: kwh, cost: cost)
}

/// Octobre complet à 10 kWh par jour, novembre jusqu'au `days` à 12 kWh.
func twoMonths(days: Int = 5, skipping: Day? = nil) -> [DayTotals] {
    let october = (1...31).map { energy(String(format: "2026-10-%02d", $0), 1, 10) }
    let november = (1...days).map { energy(String(format: "2026-11-%02d", $0), 1, 12) }
    return DayTotals.group((october + november).filter { $0.day != skipping })
}
