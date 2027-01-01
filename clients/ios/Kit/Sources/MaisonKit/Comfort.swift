// Confort : consigne atteinte, ballon, programme du thermostat et phrases de résumé.
import Foundation

public enum Comfort {
    /// À 0,5 °C près, la consigne d'ambiance est atteinte ; à 2 °C près, le ballon est prêt.
    public static let roomTolerance = 0.5
    public static let dhwTolerance = 2.0

    /// `nil` : inconnu.
    public static func reached(_ value: Double?, _ setpoint: Double?, tolerance: Double = roomTolerance) -> Bool? {
        guard let value, let setpoint else { return nil }
        return value >= setpoint - tolerance
    }
}

public enum DhwState: Sendable, Equatable {
    case off, heating, ready, below

    /// Désactivé > en chauffe > prêt > sous la consigne ; `nil` si on ne sait pas.
    public static func of(on: Bool?, heating: Bool, temperature: Double?, setpoint: Double?) -> DhwState? {
        if on == false { return .off }
        if heating { return .heating }
        return Comfort.reached(temperature, setpoint, tolerance: Comfort.dhwTolerance).map { $0 ? .ready : .below }
    }

    public var label: String {
        switch self {
        case .off: "Désactivée"
        case .heating: "En chauffe"
        case .ready: "Prête"
        case .below: "Sous la consigne"
        }
    }

    public var tone: Tone {
        switch self {
        case .off: .critical
        case .ready: .good
        case .heating, .below: .info
        }
    }
}

// MARK: - Programme hebdomadaire

public struct NextChange: Sendable, Equatable {
    public var setpoint: Double
    /// « à 18 h 30 », précédé du jour si ce n'est pas aujourd'hui.
    public var when: String
    /// « dans 2 h 46 ».
    public var delay: String
}

public struct ScheduleSegment: Sendable, Equatable, Hashable {
    public var start: Int
    /// Minute exclue (1440 = minuit).
    public var end: Int
    /// `nil` : dépend de la veille, qui diffère selon les jours du groupe.
    public var setpoint: Double?
}

public struct ScheduleGroup: Sendable, Equatable, Identifiable {
    public var weekdays: [Int]
    public var label: String
    public var segments: [ScheduleSegment]
    public var id: Int { weekdays[0] }
}

extension Schedule {
    /// Programme suivi : mode programmé, sans dérogation.
    public var isFollowed: Bool { mode == 1 && self.override?.active != true }

    public func nextChange(now: Epoch) -> NextChange? {
        guard isFollowed, let next else { return nil }
        let m = Paris.minuteOfDay(next.at)
        let clock = m % 60 == 0 ? "à \(m / 60) h" : "à \(m / 60) h " + String(format: "%02d", m % 60)
        let day = Paris.day(next.at) == Paris.day(now) ? "" : Paris.weekdays[Paris.weekday(next.at)] + " "
        return NextChange(setpoint: next.setpoint, when: day + clock, delay: "dans \(Format.duration(max(next.at - now, 60)))")
    }

    public var status: (tone: Tone, label: String) {
        if let o = self.override, o.active {
            return (.warning, "Dérogation" + (o.remainingMinutes.map { $0 > 0 ? ", encore \(Format.duration($0 * 60))" : "" } ?? ""))
        }
        if mode == 1 { return (.info, "Programme suivi") }
        return (.neutral, modeDisplay.map(Format.translate) ?? "Mode inconnu")
    }

    public static func weekdayName(_ weekday: Int) -> String { Paris.weekdays[weekday].capitalizedFirst }

    private static func segments(_ transitions: [Transition], head: Double?) -> [ScheduleSegment] {
        var out: [ScheduleSegment] = []
        var current = head
        var start = 0
        func close(_ end: Int) {
            guard end > start else { return }
            if let last = out.indices.last, out[last].setpoint == current { out[last].end = end } else {
                out.append(.init(start: start, end: end, setpoint: current))
            }
        }
        for t in transitions {
            close(t.minute)
            current = t.setpoint
            start = t.minute
        }
        close(1440)
        return out
    }

    /// Jours consécutifs (lundi à dimanche) aux changements identiques. Si la consigne de la veille au soir diffère entre
    /// les jours du groupe, la plage de tête est `nil` plutôt que la valeur d'un seul des jours.
    public var groups: [ScheduleGroup] {
        let week = days.sorted { $0.weekday < $1.weekday }.map(\.transitions)
        guard week.count == 7 else { return [] }
        func carried(into weekday: Int) -> Double? {
            (1...7).lazy.compactMap { week[(weekday - $0 + 7) % 7].last?.setpoint }.first
        }
        var runs: [[Int]] = []
        for d in week.indices {
            if let last = runs.last?.last, week[last] == week[d] { runs[runs.count - 1].append(d) } else { runs.append([d]) }
        }
        return runs.map { run in
            let heads = run.map(carried(into:))
            let head = Set(heads).count == 1 ? heads[0] : nil
            let short = { (d: Int) in String(Paris.weekdays[d].prefix(3)).capitalizedFirst }
            let label = run.count == 7 ? "Tous les jours" : run.count == 1 ? Self.weekdayName(run[0]) : "\(short(run[0]))–\(short(run.last!))"
            return ScheduleGroup(weekdays: run, label: label, segments: Self.segments(week[run[0]], head: head))
        }
    }
}

// MARK: - Chauffes du ballon

public struct CycleSummary: Sendable, Equatable {
    public var count: Int
    /// Sur les chauffes terminées.
    public var meanDuration: Double?
    /// Somme des énergies connues ; `nil` si aucune ne l'est.
    public var energyKwh: Double?

    public init(_ cycles: [Cycle]) {
        count = cycles.count
        let durations = cycles.compactMap(\.durationSeconds).map(Double.init)
        meanDuration = durations.isEmpty ? nil : durations.reduce(0, +) / Double(durations.count)
        let known = cycles.compactMap(\.energyWh)
        energyKwh = known.isEmpty ? nil : known.reduce(0, +) / 1000
    }
}

// MARK: - Phrases

public enum Sentence {
    public static func heating(room: Double?, setpoint: Double?, heatingOn: Bool, next: NextChange?) -> String {
        guard let room else { return "En attente des premières mesures du thermostat." }
        var s = "Il fait \(Format.celsius(room))"
        switch (setpoint, Comfort.reached(room, setpoint)) {
        case (let sp?, true?): s += ", la consigne de \(Format.celsius(sp)) est atteinte"
        case (let sp?, false?): s += heatingOn ? ", la PAC chauffe pour atteindre \(Format.celsius(sp))" : ", sous la consigne de \(Format.celsius(sp))"
        default: if heatingOn { s += ", la PAC chauffe" }
        }
        s += "."
        if let next { s += " Passage à \(Format.celsius(next.setpoint)) \(next.when)." }
        return s
    }

    public static func dhw(temperature: Double?, setpoint: Double?, state: DhwState?, heatingSince: Epoch?, weekCount: Int?) -> String {
        if state == .off { return "L'eau chaude est désactivée." }
        var parts: [String] = []
        if let t = temperature.map(Format.celsius) {
            let goal = setpoint.map(Format.celsius)
            switch state {
            case .heating: parts.append("Le ballon chauffe\(heatingSince.map { " depuis \(Paris.clock($0))" } ?? "") : \(t)\(goal.map { " pour \($0)" } ?? "").")
            case .ready: parts.append("Le ballon est prêt : \(t)\(goal.map { " pour une consigne de \($0)" } ?? "").")
            case .below: parts.append("Le ballon est à \(t), sous sa consigne de \(goal ?? "—").")
            default: parts.append("Le ballon est à \(t).")
            }
        } else {
            parts.append("En attente des premières mesures du ballon.")
        }
        if let weekCount { parts.append(weekCount == 0 ? "Aucune chauffe sur 7 jours." : "\(weekCount) chauffe\(weekCount > 1 ? "s" : "") sur 7 jours.") }
        return parts.joined(separator: " ")
    }

    /// Résumé de la maison : « La maison est au chaud. La PAC chauffe depuis 16:52 et l'eau chaude est prête. »
    public static func house(
        comfortReached: Bool?, heatingOn: Bool, heatingSince: Epoch?, dhw: DhwState?, running: [(name: String, end: String?)]
    ) -> String {
        var sentences: [String] = []
        if comfortReached == true { sentences.append("La maison est au chaud.") }
        if comfortReached == false { sentences.append(heatingOn ? "La maison remonte en température." : "La maison est sous sa consigne.") }
        var clauses: [String] = []
        if heatingOn { clauses.append("la PAC chauffe" + (heatingSince.map { " depuis \(Paris.clock($0))" } ?? "")) }
        switch dhw {
        case .ready: clauses.append("l'eau chaude est prête")
        case .heating: clauses.append("l'eau chaude chauffe")
        case .below: clauses.append("l'eau chaude est sous sa consigne")
        case .off: clauses.append("l'eau chaude est désactivée")
        case nil: break
        }
        clauses += running.map { r in r.end.map { "\(r.name) termine à \($0)" } ?? "\(r.name) tourne" }
        if !clauses.isEmpty { sentences.append(Format.list(clauses).capitalizedFirst + ".") }
        return sentences.isEmpty ? "En attente des premières mesures." : sentences.joined(separator: " ")
    }
}
