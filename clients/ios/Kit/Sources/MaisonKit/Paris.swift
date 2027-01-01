// Dates et heures de Paris : l'API parle en secondes UTC, l'interface toujours en heure de Paris.
import Foundation

public enum Paris {
    public static let timeZone = TimeZone(identifier: "Europe/Paris")!

    static let calendar: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = timeZone
        c.firstWeekday = 2
        return c
    }()

    static let weekdays = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]
    static let months = [
        "janvier", "février", "mars", "avril", "mai", "juin",
        "juillet", "août", "septembre", "octobre", "novembre", "décembre",
    ]

    static func components(_ epoch: Epoch) -> DateComponents {
        calendar.dateComponents([.year, .month, .day, .hour, .minute, .weekday], from: Date(epoch: epoch))
    }

    public static func day(_ epoch: Epoch) -> Day {
        let c = components(epoch)
        return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
    }

    /// « 14:02 ».
    public static func clock(_ epoch: Epoch) -> String {
        let c = components(epoch)
        return String(format: "%02d:%02d", c.hour!, c.minute!)
    }

    public static func hour(_ epoch: Epoch) -> Int { components(epoch).hour! }

    public static func minuteOfDay(_ epoch: Epoch) -> Int {
        let c = components(epoch)
        return c.hour! * 60 + c.minute!
    }

    /// 0 = lundi.
    public static func weekday(_ epoch: Epoch) -> Int { (components(epoch).weekday! + 5) % 7 }

    static func split(_ day: Day) -> (year: Int, month: Int, day: Int) {
        let p = day.split(separator: "-").compactMap { Int($0) }
        return p.count == 3 ? (p[0], p[1], p[2]) : (1970, 1, 1)
    }

    /// Instant de l'heure murale « jour + minutes depuis minuit » ; gère le changement d'heure et minuit le lendemain.
    public static func epoch(_ day: Day, minutes: Int = 0) -> Epoch {
        let d = split(day)
        let c = DateComponents(year: d.year, month: d.month, day: d.day + minutes / 1440, hour: (minutes % 1440) / 60, minute: minutes % 60)
        return Int(calendar.date(from: c)!.timeIntervalSince1970)
    }

    public static func shift(_ day: Day, by delta: Int) -> Day {
        let d = split(day)
        return Paris.day(Int(calendar.date(from: DateComponents(year: d.year, month: d.month, day: d.day + delta, hour: 12))!.timeIntervalSince1970))
    }

    static func daysInMonth(_ year: Int, _ month: Int) -> Int {
        calendar.range(of: .day, in: .month, for: calendar.date(from: DateComponents(year: year, month: month, day: 1))!)!.count
    }

    /// 0 = lundi.
    static func weekday(ofDay day: Day) -> Int { weekday(epoch(day, minutes: 720)) }

    /// « Vendredi 1 janvier ».
    public static func longDay(_ day: Day) -> String {
        let d = split(day)
        return "\(weekdays[weekday(ofDay: day)]) \(d.day) \(months[d.month - 1])".capitalizedFirst
    }

    /// « ven. 01/01 ».
    public static func shortDay(_ day: Day) -> String {
        let d = split(day)
        return "\(weekdays[weekday(ofDay: day)].prefix(3)). " + String(format: "%02d/%02d", d.day, d.month)
    }

    /// « 01/01 ».
    public static func dayMonth(_ day: Day) -> String {
        let d = split(day)
        return String(format: "%02d/%02d", d.day, d.month)
    }

    /// « janvier 2027 », ou « janvier » en version courte, d'après « AAAA-MM » ou un jour.
    public static func month(_ day: String, short: Bool = false) -> String {
        let p = day.split(separator: "-").compactMap { Int($0) }
        guard p.count >= 2, (1...12).contains(p[1]) else { return day }
        return short ? months[p[1] - 1] : "\(months[p[1] - 1]) \(p[0])"
    }

    /// « Aujourd'hui », « Hier », sinon « jeu. 26/11 ».
    public static func relativeDay(_ epoch: Epoch, now: Epoch) -> String {
        let d = day(epoch)
        let today = day(now)
        if d == today { return "Aujourd'hui" }
        return d == shift(today, by: -1) ? "Hier" : shortDay(d)
    }

    // Lever et coucher moyens à Paris (heures décimales), par mois : suffisant pour l'ambiance de la scène.
    private static let sun: [(Double, Double)] = [
        (8.7, 17.2), (8.1, 18.0), (7.2, 18.8), (7.1, 20.6), (6.3, 21.3), (5.9, 21.9),
        (6.2, 21.9), (6.8, 21.2), (7.5, 20.1), (8.3, 19.0), (8.1, 17.2), (8.6, 16.9),
    ]

    public static func isNight(_ epoch: Epoch) -> Bool {
        let (rise, set) = sun[components(epoch).month! - 1]
        let h = Double(minuteOfDay(epoch)) / 60
        return h < rise || h >= set
    }

    /// « Bonjour » de 5 h à 18 h, « Bonsoir » ensuite.
    public static func greeting(_ epoch: Epoch) -> String { (5..<18).contains(hour(epoch)) ? "Bonjour" : "Bonsoir" }
}

extension Date {
    public init(epoch: Epoch) { self.init(timeIntervalSince1970: TimeInterval(epoch)) }
    public var epoch: Epoch { Int(timeIntervalSince1970) }
}

extension String {
    public var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}
