// Prévisions Météo-France : lieu affiché, pluie dans l'heure, heures et jours.
import Foundation

public struct Coordinates: Codable, Sendable, Hashable {
    public var latitude: Double
    public var longitude: Double

    public init(latitude: Double, longitude: Double) {
        self.latitude = latitude
        self.longitude = longitude
    }

    /// « 48,85;2,35 » ou « 48.85 2.35 » (latitude puis longitude).
    public init?(text: String) {
        guard let m = text.wholeMatch(of: /\s*(-?[0-9]+(?:[.,][0-9]+)?)\s*[;\/ ]\s*(-?[0-9]+(?:[.,][0-9]+)?)\s*/),
              let latitude = Double(m.1.replacing(",", with: ".")), let longitude = Double(m.2.replacing(",", with: ".")),
              abs(latitude) <= 90, abs(longitude) <= 180 else { return nil }
        self.init(latitude: latitude, longitude: longitude)
    }

    /// Arrondi à ~1 km avant tout envoi : le serveur n'a pas besoin de mieux.
    public var rounded: Coordinates { .init(latitude: (latitude * 100).rounded() / 100, longitude: (longitude * 100).rounded() / 100) }
}

/// Lieu choisi pour la page Météo, gardé sur l'appareil.
public enum PlaceChoice: Codable, Sendable, Equatable {
    case home
    case here
    case town(name: String, at: Coordinates)
}

extension FoundPlace {
    public var coordinates: Coordinates { .init(latitude: latitude, longitude: longitude) }

    /// « Maisons-Alfort (94700) » : le code saisi si on le connaît, sinon le seul code de la commune.
    public func label(postalCode: String? = nil) -> String {
        (postalCode ?? (postalCodes.count == 1 ? postalCodes[0] : nil)).map { "\(name) (\($0))" } ?? name
    }

    public static func isPostalCode(_ text: String) -> Bool { text.wholeMatch(of: /[0-9]{5}/) != nil }

    /// Un code postal ou un début d'adresse (3 caractères, lettre ou chiffre en tête).
    public static func isQuery(_ text: String) -> Bool { text.count >= 3 && (text.first!.isLetter || text.first!.isNumber) }
}

extension Sky {
    public var label: String {
        switch self {
        case .clear: "Ciel dégagé"
        case .partly: "Éclaircies"
        case .cloudy: "Couvert"
        case .rain: "Pluie"
        case .storm: "Orages"
        case .snow: "Neige"
        case .fog: "Brouillard"
        case .unknown: "Temps inconnu"
        }
    }
}

// MARK: - Pluie dans l'heure

extension ForecastRain {
    public static func levelLabel(_ level: Int) -> String {
        switch level {
        case 1: "Temps sec"
        case 2: "Pluie faible"
        case 3: "Pluie modérée"
        case 4: "Pluie forte"
        default: "Pluie"
        }
    }

    func level(at t: Epoch) -> Int? { steps.first { $0.start <= t && t < $0.start + $0.duration }?.level }

    private var until: String { endsAt.map { "jusqu'à \(Paris.clock($0))" } ?? "au moins jusqu'à \(Paris.clock(coveredUntil))" }

    private func delay(now: Epoch, _ start: Epoch) -> String { Format.duration(max(1, Int((Double(start - now) / 60).rounded(.up))) * 60) }

    public func headline(now: Epoch) -> (sentence: String, label: String, tone: Tone) {
        if state == "dry" { return ("Pas de pluie prévue jusqu'à \(Paris.clock(coveredUntil))", "Temps sec", .good) }
        if state == "coming", let startsAt {
            return ("\(Self.levelLabel(level(at: startsAt) ?? peak)) dans \(delay(now: now, startsAt)), vers \(Paris.clock(startsAt))", "Pluie à venir", .info)
        }
        return ("\(Self.levelLabel(level(at: now) ?? peak)) en ce moment, \(until)", "Il pleut", .info)
    }

    /// Version courte pour une tuile.
    public func tile(now: Epoch) -> (value: String, meta: String, dry: Bool) {
        if state == "dry" { return ("Sec", "jusqu'à \(Paris.clock(coveredUntil))", true) }
        if state == "coming", let startsAt {
            return (delay(now: now, startsAt), "\(Self.levelLabel(level(at: startsAt) ?? peak).lowercased()) vers \(Paris.clock(startsAt))", false)
        }
        return ("En cours", until, false)
    }

    public struct Bar: Sendable, Equatable, Identifiable {
        public var start: Epoch
        public var end: Epoch
        public var level: Int
        public var id: Epoch { start }
    }

    /// Tranches encore à venir, à leur vraie durée ; une tranche manquante reste un vide, jamais un « temps sec » deviné.
    public func bars(now: Epoch) -> [Bar] {
        steps.compactMap { s in
            let start = max(s.start, now)
            let end = min(s.start + s.duration, coveredUntil)
            return end > start ? Bar(start: start, end: end, level: s.level) : nil
        }
    }
}

// MARK: - Heures et jours

public struct DayMoment: Sendable, Identifiable {
    public var label: String
    public var hour: ForecastHour?
    public var id: String { label }
}

extension Forecast {
    public func day(_ day: Day) -> ForecastDay? { days.first { $0.day == day } }
    public func hours(of day: Day) -> [ForecastHour] { hours.filter { Paris.day($0.at) == day } }
    public func current(now: Epoch) -> ForecastHour? { hours.first { $0.at <= now && now < $0.end } }

    public func isNight(_ epoch: Epoch) -> Bool {
        guard let d = day(Paris.day(epoch)), let rise = d.sunrise, let set = d.sunset else { return false }
        return epoch + 1800 < rise || epoch + 1800 > set
    }
}

extension ForecastDay {
    public var skyText: String { description ?? sky.label }

    /// « Aujourd'hui », « Demain », puis « Mercredi 23 ».
    public func label(now: Epoch) -> String {
        let today = Paris.day(now)
        if day == today { return "Aujourd'hui" }
        if day == Paris.shift(today, by: 1) { return "Demain" }
        return "\(Paris.weekdays[Paris.weekday(ofDay: day)]) \(Paris.split(day).day)".capitalizedFirst
    }

    public static func scale(_ days: [ForecastDay]) -> ClosedRange<Double>? {
        let v = days.flatMap { [$0.tMin, $0.tMax] }.compactMap { $0 }
        guard let lo = v.min(), let hi = v.max() else { return nil }
        return lo...max(hi, lo + 1)
    }
}

extension ForecastHour {
    public var skyText: String { description ?? sky.label }
    fileprivate var isWet: Bool { (rainMm ?? 0) >= 0.2 }
}

public enum Wind {
    private static let cardinals = ["nord", "nord-est", "est", "sud-est", "sud", "sud-ouest", "ouest", "nord-ouest"]
    public static func from(_ degrees: Double?) -> String { degrees.map { cardinals[Int(($0 / 45).rounded()) % 8] } ?? "direction variable" }
}

extension [ForecastHour] {
    /// Une heure manquante entre deux pas donne un `nil` (colonne « trou »).
    public var withGaps: [ForecastHour?] {
        var out: [ForecastHour?] = []
        for (i, h) in enumerated() {
            if i > 0, h.at > self[i - 1].end { out.append(nil) }
            out.append(h)
        }
        return out
    }

    /// Le premier épisode de pluie, ou l'absence de pluie ; `nil` si une heure n'a pas de cumul publié.
    public func rainAdvice(now: Epoch) -> String? {
        if isEmpty { return nil }
        guard let first = firstIndex(where: \.isWet) else { return contains { $0.rainMm == nil } ? nil : "Pas de pluie prévue." }
        var last = first
        while last + 1 < count, self[last + 1].isWet, self[last + 1].at == self[last].end { last += 1 }
        let until = Paris.hour(self[last].end)
        if self[first].at <= now { return "Pluie jusqu'à \(until) h environ : prenez un parapluie." }
        return "Pluie de \(Paris.hour(self[first].at)) h à \(until) h : prenez un parapluie."
    }

    /// Nuit, matin, après-midi, soirée : la prévision qui couvre 3 h, 9 h, 15 h et 21 h.
    public func moments(of day: Day) -> [DayMoment] {
        [("Nuit", 3), ("Matin", 9), ("Après-midi", 15), ("Soirée", 21)].map { label, h in
            let t = Paris.epoch(day, minutes: h * 60)
            return DayMoment(label: label, hour: first { $0.at <= t && t < $0.end })
        }
    }
}

public func uvLabel(_ uv: Double) -> String { uv <= 2 ? "faible" : uv <= 5 ? "modéré" : uv <= 7 ? "fort" : "très fort" }
