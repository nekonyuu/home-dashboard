// Courbes, bandes et frise de la journée. Un trou reste un trou : les courbes sont coupées, jamais interpolées.
import Foundation

public struct Interval: Sendable, Hashable {
    public var start: Epoch
    public var end: Epoch

    public init(_ start: Epoch, _ end: Epoch) {
        self.start = start
        self.end = end
    }

    public var duration: Int { end - start }

    func clamped(_ from: Epoch, _ to: Epoch) -> Interval? {
        let i = Interval(max(start, from), min(end, to))
        return i.end > i.start ? i : nil
    }

    func subtracting(_ gaps: [Interval]) -> [Interval] {
        gaps.reduce([self]) { parts, g in
            parts.flatMap { p -> [Interval] in
                if g.end <= p.start || g.start >= p.end { return [p] }
                return [Interval(p.start, g.start), Interval(g.end, p.end)].filter { $0.end > $0.start }
            }
        }
    }
}

public struct Sample: Sendable, Hashable {
    public var time: Epoch
    public var value: Double
}

extension Series {
    /// Suites continues de mesures, coupées sur un point vide ou un trou de collecte.
    public var runs: [[Sample]] {
        var runs: [[Sample]] = []
        var run: [Sample] = []
        var previousEnd: Epoch?
        func close() { if !run.isEmpty { runs.append(run); run = [] } }
        for p in points.sorted(by: { $0.start < $1.start }) {
            guard let v = p.avg else { close(); continue }
            if let e = previousEnd, gaps.contains(where: { $0.start < p.start && $0.end > e }) { close() }
            run.append(Sample(time: (p.start + p.end) / 2, value: v))
            previousEnd = p.end
        }
        close()
        return runs
    }

    /// Plus petite valeur sur la période.
    public var minimum: Double? { points.compactMap { $0.min ?? $0.avg }.min() }

    /// Intervalles où un état enregistré au changement est actif : chaque point vaut jusqu'au suivant. Avant le premier
    /// point et pendant un trou, l'état est inconnu : rien n'est dessiné.
    func activeIntervals(from: Epoch, until: Epoch, isOn: (Double) -> Bool) -> [Interval] {
        let changes = points.filter { $0.samples > 0 && $0.last != nil }.sorted { $0.start < $1.start }
        var raw: [Interval] = []
        for (i, p) in changes.enumerated() where isOn(p.last!) {
            guard let s = Interval(p.start, i + 1 < changes.count ? changes[i + 1].start : until).clamped(from, until) else { continue }
            if let last = raw.indices.last, raw[last].end >= s.start { raw[last].end = max(raw[last].end, s.end) } else { raw.append(s) }
        }
        let holes = gaps.map { Interval($0.start, $0.end) }
        return raw.flatMap { $0.subtracting(holes) }
    }
}

extension [Series] {
    /// Trous de collecte fusionnés, bornés à la période.
    public func mergedGaps(from: Epoch, to: Epoch) -> [Interval] {
        var out: [Interval] = []
        for g in flatMap(\.gaps).compactMap({ Interval($0.start, $0.end).clamped(from, to) }).sorted(by: { $0.start < $1.start }) {
            if let last = out.indices.last, g.start <= out[last].end { out[last].end = Swift.max(out[last].end, g.end) } else { out.append(g) }
        }
        return out
    }

    public var distinctGaps: [Gap] {
        Dictionary(flatMap(\.gaps).map { ($0.start, $0) }, uniquingKeysWith: { a, b in a.end >= b.end ? a : b }).values.sorted { $0.start < $1.start }
    }
}

public enum OffPeak {
    private static func minutes(_ text: Substring) -> Int? {
        let p = text.split(separator: ":").compactMap { Int($0.trimmingCharacters(in: .whitespaces)) }
        return p.count == 2 && (0...1440).contains(p[0] * 60 + p[1]) ? p[0] * 60 + p[1] : nil
    }

    /// Heures creuses d'un jour, bornées à la journée ; une plage qui passe minuit alimente aussi le début du jour.
    public static func bands(_ windows: [String], day: Day) -> [Interval] {
        let from = Paris.epoch(day)
        let to = Paris.epoch(Paris.shift(day, by: 1))
        return [Paris.shift(day, by: -1), day].flatMap { base in
            windows.compactMap { w -> Interval? in
                let p = w.split(separator: "-")
                guard p.count == 2, let a = minutes(p[0]), let b = minutes(p[1]), a != b else { return nil }
                let end = b > a ? Paris.epoch(base, minutes: b) : Paris.epoch(Paris.shift(base, by: 1), minutes: b)
                return Interval(Paris.epoch(base, minutes: a), end).clamped(from, to)
            }
        }.sorted { $0.start < $1.start }
    }

    /// "01:38-06:38" -> "1 h 38 – 6 h 38".
    public static func label(_ window: String) -> String {
        window.split(separator: "-").compactMap { minutes($0) }
            .map { Format.minutes(Double($0), alwaysHours: true).replacingOccurrences(of: " ", with: Format.nbsp) }
            .joined(separator: " – ")
    }
}

// MARK: - Frise de la journée

public struct DayTimeline: Sendable {
    public struct Lane: Sendable, Identifiable {
        public var id: String
        public var label: String
        public var segments: [Interval]
        /// Fin estimée d'un cycle en cours.
        public var planned: Interval?
        public var note: String?
    }

    public struct Line: Sendable, Identifiable {
        public var id: String
        public var label: String
        public var runs: [[Sample]]
    }

    public var day: Day
    public var now: Epoch
    public var lanes: [Lane]
    public var offPeak: [Interval]
    public var gaps: [Interval]
    public var lines: [Line]

    public var from: Epoch { Paris.epoch(day) }
    public var to: Epoch { Paris.epoch(Paris.shift(day, by: 1)) }

    /// Début de la chauffe en cours, si elle est connue.
    public var heatingSince: Epoch? {
        lanes.first { $0.id == "heating" }?.segments.last.flatMap { $0.end >= now - 600 ? $0.start : nil }
    }

    public init(now: Epoch, states: [Series], temperatures: [Series], cycles: [Cycle], offPeakWindows: [String], appliances: [Appliance]) {
        day = Paris.day(now)
        self.now = now
        let start = Paris.epoch(day)
        let end = Paris.epoch(Paris.shift(day, by: 1))

        let heating = states.first { $0.metric == "heating_ongoing" }
        var lanes = [
            Lane(id: "heating", label: "Chauffage", segments: heating?.activeIntervals(from: start, until: now) { $0 > 0.5 } ?? []),
            Lane(
                id: "dhw", label: "Eau chaude", segments: cycles.compactMap { Interval($0.start, $0.end ?? now).clamped(start, now) },
                note: cycles.last.map { ($0.ongoing ? "depuis " : "") + Paris.clock($0.start) }
            ),
        ]
        for a in appliances where !a.isFridge {
            let s = states.first { $0.equipment == a.id && $0.metric == "run_state" }
            var lane = Lane(id: a.id, label: a.equipment.label, segments: s?.activeIntervals(from: start, until: now) { CyclePhase(code: $0).isActive } ?? [])
            if let finish = a.end {
                lane.note = "fin \(Paris.clock(finish))"
                lane.planned = Interval(now, finish).clamped(start, end)
            }
            lanes.append(lane)
        }
        self.lanes = lanes
        offPeak = OffPeak.bands(offPeakWindows, day: day)
        gaps = temperatures.mergedGaps(from: start, to: min(now, end)).filter { $0.duration >= 900 }
        lines = [("room_temperature", "Séjour"), ("outdoor_temperature", "Extérieur")].map { metric, label in
            Line(id: metric, label: label, runs: temperatures.first { $0.metric == metric }?.runs ?? [])
        }
    }
}
