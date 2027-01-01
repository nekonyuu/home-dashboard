// Énergie : totaux, comparaison au mois précédent, degrés-jours, prises et coûts. Rien n'est deviné : une comparaison
// incomplète est absente, une énergie non répartie n'est pas chiffrée.
import Foundation

public struct DayTotals: Sendable, Equatable, Identifiable {
    public var day: Day
    public var heating = 0.0
    public var dhw = 0.0
    public var offPeak = 0.0
    public var total = 0.0
    public var cost: Double?
    public var id: Day { day }

    public static func group(_ rows: [EnergyDay]) -> [DayTotals] {
        var map: [Day: DayTotals] = [:]
        for r in rows {
            var t = map[r.day] ?? DayTotals(day: r.day)
            if r.category == 1 { t.heating += r.kwh }
            if r.category == 2 { t.dhw += r.kwh }
            if r.tariff == "off_peak" { t.offPeak += r.kwh }
            t.total += r.kwh
            if let c = r.cost { t.cost = (t.cost ?? 0) + c }
            map[r.day] = t
        }
        return map.values.sorted { $0.day < $1.day }
    }
}

public struct DayRange: Sendable, Hashable {
    public var from: Day
    public var to: Day

    public init(_ from: Day, _ to: Day) {
        self.from = from
        self.to = to
    }

    public func contains(_ day: Day) -> Bool { from <= day && day <= to }

    /// Même période le mois précédent, ramenée au dernier jour si ce mois est plus court.
    public var previousMonth: DayRange {
        let a = Paris.split(from)
        let (y, m) = a.month == 1 ? (a.year - 1, 12) : (a.year, a.month - 1)
        let last = min(Paris.split(to).day, Paris.daysInMonth(y, m))
        return DayRange(String(format: "%04d-%02d-01", y, m), String(format: "%04d-%02d-%02d", y, m, last))
    }

    /// Nombre de jours civils.
    public var count: Int { Int((Double(Paris.epoch(to) - Paris.epoch(from)) / 86400).rounded()) + 1 }

    /// « du 1er au 27 octobre ».
    public var label: String {
        let a = Paris.split(from), b = Paris.split(to)
        let day = { (d: Int) in d == 1 ? "1er" : "\(d)" }
        let sameMonth = (a.year, a.month) == (b.year, b.month)
        return "du \(day(a.day))\(sameMonth ? "" : " " + Paris.months[a.month - 1]) au \(day(b.day)) \(Paris.months[b.month - 1])"
    }
}

public enum EnergyPeriod: String, CaseIterable, Sendable {
    case month, days31, year

    public var label: String {
        switch self {
        case .month: "Mois"
        case .days31: "31 jours"
        case .year: "1 an"
        }
    }

    /// Jours de la période qui finit à `today`.
    public func range(endingOn today: Day) -> DayRange {
        switch self {
        case .month: DayRange(today.prefix(7) + "-01", today)
        case .days31: DayRange(Paris.shift(today, by: -30), today)
        case .year: DayRange(Paris.shift(today, by: -364), today)
        }
    }
}

public struct PeriodTotal: Sendable, Equatable {
    public var range: DayRange
    public var days: Int
    public var kwh, heating, dhw, offPeak: Double
    public var cost: Double?

    public init(_ totals: [DayTotals], _ range: DayRange) {
        let rows = totals.filter { range.contains($0.day) }
        self.range = range
        days = rows.count
        kwh = rows.reduce(0) { $0 + $1.total }
        heating = rows.reduce(0) { $0 + $1.heating }
        dhw = rows.reduce(0) { $0 + $1.dhw }
        offPeak = rows.reduce(0) { $0 + $1.offPeak }
        let costs = rows.compactMap(\.cost)
        cost = costs.isEmpty ? nil : costs.reduce(0, +)
    }
}

/// Mois en cours jusqu'au dernier jour publié, et même période du mois précédent si elle est complète.
public struct MonthComparison: Sendable, Equatable {
    public var current: PeriodTotal
    public var previous: PeriodTotal?
    /// 0,18 = +18 %.
    public var change: Double?

    public init?(_ totals: [DayTotals]) {
        guard let last = totals.last?.day else { return nil }
        current = PeriodTotal(totals, EnergyPeriod.month.range(endingOn: last))
        let prev = PeriodTotal(totals, current.range.previousMonth)
        previous = prev.days == prev.range.count ? prev : nil
        change = previous.flatMap { $0.kwh > 0 ? current.kwh / $0.kwh - 1 : nil }
    }
}

public struct MonthTotal: Sendable, Equatable, Identifiable {
    public enum Status: Sendable { case complete, current, incomplete }

    /// « AAAA-MM ».
    public var month: String
    public var heating = 0.0
    public var dhw = 0.0
    public var days = 0
    public var status = Status.incomplete
    public var id: String { month }
    public var kwh: Double { heating + dhw }

    /// Les 12 derniers mois ; seul le dernier peut être « en cours », un total partiel n'est jamais complété.
    public static func group(_ totals: [DayTotals]) -> [MonthTotal] {
        var map: [String: MonthTotal] = [:]
        for t in totals {
            let key = String(t.day.prefix(7))
            var m = map[key] ?? MonthTotal(month: key)
            m.heating += t.heating
            m.dhw += t.dhw
            m.days += 1
            map[key] = m
        }
        var rows = Array(map.values.sorted { $0.month < $1.month }.suffix(12))
        for i in rows.indices {
            let d = Paris.split(rows[i].month + "-01")
            rows[i].status = rows[i].days == Paris.daysInMonth(d.year, d.month) ? .complete : i == rows.count - 1 ? .current : .incomplete
        }
        return rows
    }
}

// MARK: - Degrés-jours (base 18 °C)

public enum DegreeDays {
    static let base = 18.0
    static let minimumCoverage = 0.8

    /// Un jour couvert à moins de 80 % par les relevés est exclu, jamais estimé.
    public static func of(_ points: [Point]) -> [Day: Double] {
        var out: [Day: Double] = [:]
        for p in points {
            guard let avg = p.avg, p.end > p.start, Double(p.coveredSeconds) >= Double(p.end - p.start) * minimumCoverage else { continue }
            out[Paris.day(p.start)] = max(0, base - avg)
        }
        return out
    }
}

/// Chauffage rapporté au froid : kWh par degré-jour ; absent si la période n'a pas assez de froid.
public struct Efficiency: Sendable, Equatable {
    public var kwhPerDegreeDay: Double
    public var degreeDaysPerDay: Double

    public init?(_ totals: [DayTotals], _ degreeDays: [Day: Double], _ range: DayRange, minimum: Double = 10) {
        let rows = totals.filter { range.contains($0.day) }.compactMap { t in degreeDays[t.day].map { (t.heating, $0) } }
        let sum = rows.reduce(0) { $0 + $1.1 }
        guard sum >= minimum else { return nil }
        kwhPerDegreeDay = rows.reduce(0) { $0 + $1.0 } / sum
        degreeDaysPerDay = sum / Double(rows.count)
    }
}

public struct ScatterPoint: Sendable, Equatable, Identifiable {
    public var day: Day
    public var degreeDays: Double
    public var kwh: Double
    public var recent: Bool
    public var id: Day { day }

    /// Un point par jour ayant énergie et degrés-jours ; les 7 derniers jours de la période sont marqués.
    public static func all(_ totals: [DayTotals], _ degreeDays: [Day: Double], _ range: DayRange) -> [ScatterPoint] {
        let cutoff = Paris.shift(range.to, by: -6)
        return totals.filter { range.contains($0.day) }.compactMap { t in
            degreeDays[t.day].map { ScatterPoint(day: t.day, degreeDays: $0, kwh: t.heating, recent: t.day >= cutoff) }
        }
    }
}

public struct LinearFit: Sendable, Equatable {
    public var slope, intercept, r2: Double

    /// Moindres carrés ; `nil` avec moins de 8 points ou sans variation.
    public init?(_ points: [ScatterPoint]) {
        guard points.count >= 8 else { return nil }
        let n = Double(points.count)
        let mx = points.reduce(0) { $0 + $1.degreeDays } / n
        let my = points.reduce(0) { $0 + $1.kwh } / n
        var sxx = 0.0, sxy = 0.0, syy = 0.0
        for p in points {
            sxx += (p.degreeDays - mx) * (p.degreeDays - mx)
            sxy += (p.degreeDays - mx) * (p.kwh - my)
            syy += (p.kwh - my) * (p.kwh - my)
        }
        guard sxx >= 1e-9 else { return nil }
        slope = sxy / sxx
        intercept = my - slope * mx
        r2 = syy < 1e-9 ? 1 : sxy * sxy / (sxx * syy)
    }
}

extension Sentence {
    /// « 454 kWh en novembre, 36 % de plus qu'en octobre à la même date, pour un mois plus froid. »
    public static func energy(_ c: MonthComparison?, current: Efficiency?, previous: Efficiency?) -> String {
        guard let c else { return "Pas encore de consommation publiée par Atlantic." }
        let base = "\(Format.kwh(c.current.kwh)) kWh en \(Paris.month(c.current.range.from, short: true))"
        guard let change = c.change, let prev = c.previous else { return base + "." }
        let month = Paris.month(prev.range.from, short: true)
        let pct = Int(abs(change * 100).rounded())
        let comparison = pct == 0 ? "autant qu'en \(month) à la même date" : "\(pct) % de \(change > 0 ? "plus" : "moins") qu'en \(month) à la même date"
        var weather = ""
        if let a = current?.degreeDaysPerDay, let b = previous?.degreeDaysPerDay, b > 0 {
            let d = a / b - 1
            weather = d > 0.05 ? ", pour un mois plus froid" : d < -0.05 ? ", pour un mois plus doux" : ", à météo comparable"
        }
        return "\(base), \(comparison)\(weather)."
    }
}

// MARK: - Puissance et tarif

extension PowerDay.Line {
    /// Paliers de puissance (kW) ; un intervalle non réparti coupe la courbe.
    public var runs: [[Sample]] {
        var runs: [[Sample]] = []
        var run: [Sample] = []
        var end: Epoch?
        func close() {
            if let e = end, let last = run.last { runs.append(run + [Sample(time: e, value: last.value)]) }
            run = []
            end = nil
        }
        for i in intervals.sorted(by: { $0.start < $1.start }) {
            guard let w = i.watts else { close(); continue }
            if let e = end, e != i.start { close() }
            run.append(Sample(time: i.start, value: w / 1000))
            end = i.end
        }
        close()
        return runs
    }

    public var peakKw: Double? { intervals.compactMap(\.watts).max().map { $0 / 1000 } }

    /// Énergie des intervalles répartis ; `skipped` compte ceux qui ne le sont pas.
    public var energy: (kwh: Double?, skipped: Int) {
        let known = intervals.compactMap { i in i.watts.map { $0 * Double(i.end - i.start) / 3_600_000 } }
        return (known.isEmpty ? nil : known.reduce(0, +), intervals.count - known.count)
    }
}

extension TariffSplit {
    public var totals: (offPeak: Double, peak: Double, unassigned: Double) {
        days.reduce((0, 0, 0)) { ($0.0 + $1.offPeakKwh, $0.1 + $1.peakKwh, $0.2 + $1.unassignedKwh) }
    }

    /// Part des heures creuses (0 à 1) ; `nil` sans énergie répartie.
    public var offPeakShare: Double? {
        let t = totals
        return t.offPeak + t.peak > 0 ? t.offPeak / (t.offPeak + t.peak) : nil
    }
}

// MARK: - Prises

public struct PlugTotals: Sendable, Equatable {
    public var kwh = 0.0
    /// Énergie impossible à placer en heures creuses ou pleines : jamais chiffrée.
    public var uncosted = 0.0
    /// `nil` si un prix nécessaire manque ou si rien n'est chiffrable.
    public var cost: Double?

    public init(_ rows: [PlugEnergyDay], _ prices: Prices?) {
        var off = 0.0, peak = 0.0
        for r in rows {
            kwh += r.kwh
            if let o = r.offPeakKwh, let p = r.peakKwh {
                off += o
                peak += p
                uncosted += r.unassignedKwh
            } else {
                uncosted += r.kwh
            }
        }
        let priced = (off == 0 || prices?.offPeak != nil) && (peak == 0 || prices?.peak != nil)
        cost = priced && off + peak > 0 ? off * (prices?.offPeak ?? 0) + peak * (prices?.peak ?? 0) : nil
    }
}

extension Prices {
    /// Prix déduits des jours chiffrés d'Atlantic : une aide à la saisie, jamais utilisée à la place d'un prix saisi.
    public static func deduced(from days: [EnergyDay]) -> Prices {
        func price(_ tariff: String) -> Double? {
            let rows = days.filter { $0.tariff == tariff && $0.kwh > 0 && $0.cost != nil }
            let kwh = rows.reduce(0) { $0 + $1.kwh }
            return kwh > 0 ? (rows.reduce(0) { $0 + $1.cost! } / kwh * 10000).rounded() / 10000 : nil
        }
        return Prices(offPeak: price("off_peak"), peak: price("peak"))
    }
}
