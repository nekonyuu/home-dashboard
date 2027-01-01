// Textes et nombres en français (mêmes règles que clients/web/src/lib/format.ts).
import Foundation

public enum Format {
    static let locale = Locale(identifier: "fr_FR")
    static let nbsp = "\u{00A0}"

    static func decimal(_ v: Double, min: Int = 0, max: Int) -> String {
        v.formatted(.number.precision(.fractionLength(min...max)).rounded(rule: .toNearestOrAwayFromZero).locale(locale))
    }

    /// Nombre seul : °C, bar et hPa au dixième, sinon 2 décimales sous 100.
    public static func number(_ v: Double, unit: String? = nil) -> String {
        let digits = ["°C", "bar", "hPa"].contains(unit) ? 1 : abs(v) >= 100 ? 0 : 2
        return decimal(v, max: digits)
    }

    public static func quantity(_ v: Double, _ unit: String?) -> String {
        unit.map { number(v, unit: $0) + nbsp + $0 } ?? number(v)
    }

    public static func celsius(_ v: Double?) -> String { v.map { quantity($0, "°C") } ?? "—" }

    /// « 20,4° ».
    public static func degrees(_ v: Double?) -> String { v.map { number($0, unit: "°C") + "°" } ?? "—" }

    public static func wholeDegrees(_ v: Double?) -> String { v.map { decimal($0, max: 0) + "°" } ?? "—" }

    /// Énergie en kWh : au dixième sous 100, à l'unité au-delà.
    public static func kwh(_ v: Double) -> String { decimal(v, max: abs(v) >= 100 ? 0 : 1) }

    /// Énergie d'une prise, parfois infime : en Wh sous 0,1 kWh.
    public static func smallKwh(_ v: Double) -> String { v > 0 && v < 0.1 ? energyDay(v * 1000) : kwh(v) + nbsp + "kWh" }

    /// Graduation d'axe : les très petites valeurs gardent deux chiffres significatifs au lieu de s'arrondir à 0.
    public static func axis(_ v: Double) -> String {
        v != 0 && abs(v) < 0.1 ? v.formatted(.number.precision(.significantDigits(1...2)).locale(locale)) : number(v)
    }

    public static func euros(_ v: Double) -> String { number(v) + nbsp + "€" }

    /// Prix à 4 décimales : « 0,2516 ».
    public static func price(_ v: Double) -> String { decimal(v, min: 4, max: 4) }

    /// Saisie « 0,2516 » ou « 0.2516 ». Vide : `.some(nil)` (effacer) ; illisible ou hors de 0 à 10 € : `nil`.
    public static func parsePrice(_ text: String) -> Double?? {
        let t = text.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")
        if t.isEmpty { return .some(nil) }
        guard t.wholeMatch(of: /[0-9]+(\.[0-9]+)?/) != nil, let n = Double(t), n > 0, n < 10 else { return nil }
        return .some(n)
    }

    /// Puissance : au dixième sous 10 W (veille), entière au-delà.
    public static func watts(_ w: Double) -> String { abs(w) < 10 ? decimal(w, min: 1, max: 1) : decimal(w, max: 0) }

    /// Énergie du jour d'une prise : en Wh sous 1 kWh, sinon en kWh.
    public static func energyDay(_ wh: Double) -> String {
        abs(wh) < 1000 ? decimal(wh, max: 0) + nbsp + "Wh" : decimal(wh / 1000, min: 2, max: 2) + nbsp + "kWh"
    }

    public static func rain(_ mm: Double?) -> String { mm.map { decimal($0, max: 1) + nbsp + "mm" } ?? "—" }

    /// « +18 % », « −4 % » (vrai signe moins).
    public static func change(_ ratio: Double) -> String {
        let p = Int((ratio * 100).rounded())
        return p == 0 ? "0" + nbsp + "%" : "\(p > 0 ? "+" : "−")\(abs(p))" + nbsp + "%"
    }

    public static func bytes(_ b: Int) -> String {
        let v = Double(b) / 1024
        return v < 1024 ? decimal(v, max: 0) + nbsp + "Ko" : decimal(v / 1024, max: 1) + nbsp + "Mo"
    }

    /// « il y a 3 min », « il y a 2 h 05 », « il y a 3 j ».
    public static func age(_ seconds: Int) -> String {
        if seconds < 60 { return "à l'instant" }
        let min = seconds / 60
        if min < 60 { return "il y a \(min) min" }
        let h = min / 60
        return h < 48 ? "il y a \(h) h " + String(format: "%02d", min % 60) : "il y a \(h / 24) j"
    }

    public static func duration(_ seconds: Double) -> String {
        let min = Int((seconds / 60).rounded())
        if min < 60 { return "\(min) min" }
        let h = min / 60
        return h < 48 ? "\(h) h " + String(format: "%02d", min % 60) : "\(Int((Double(h) / 24).rounded())) j"
    }

    public static func duration(_ seconds: Int) -> String { duration(Double(seconds)) }

    /// « 1 h 22 », « 45 min », « 2 h ».
    public static func minutes(_ minutes: Double, alwaysHours: Bool = false) -> String {
        let m = Int(minutes.rounded())
        if m < 60, !alwaysHours { return "\(m) min" }
        return m % 60 == 0 ? "\(m / 60) h" : "\(m / 60) h " + String(format: "%02d", m % 60)
    }

    /// « 06:30 » à partir de minutes depuis minuit.
    public static func minuteOfDay(_ minute: Int) -> String { String(format: "%02d:%02d", minute / 60, minute % 60) }

    public static func dateTime(_ epoch: Epoch) -> String { Paris.dayMonth(Paris.day(epoch)) + " " + Paris.clock(epoch) }

    /// « a, b et c ».
    public static func list(_ items: [String]) -> String {
        items.count < 2 ? items.joined() : items.dropLast().joined(separator: ", ") + " et " + items.last!
    }

    // Libellés d'enum du catalogue Atlantic (anglais ou abréviations).
    private static let enums = [
        "Heat": "Chauffage", "Cool": "Rafraîchissement", "Auto": "Automatique", "Off": "Arrêt", "On": "Marche",
        "No": "Non", "Yes": "Oui", "PROG": "Programmé", "BASIC": "Manuel", "Inactive": "Inactif", "Active": "Actif",
        "Disabled": "Désactivé", "Enabled": "Activé", "ECS": "Eau chaude", "DHW": "Eau chaude", "Stop": "Arrêt",
        "Standby": "Veille", "Undefined": "Non défini",
    ]

    public static func translate(_ label: String) -> String { enums[label] ?? label }

    public static func latest(_ l: Latest?) -> String {
        guard let l else { return "—" }
        if let d = l.display, !d.isEmpty { return translate(d) }
        return switch l.value {
        case .number(let n): quantity(n, l.unit)
        case .bool(let b): b ? "Oui" : "Non"
        case .text(let s): s
        case .null, .structured: "—"
        }
    }

    public static func gapCause(_ cause: String) -> String {
        switch cause {
        case "downtime": "Service arrêté"
        case "provider_error": "Erreur du cloud Atlantic"
        case "credentials": "Identifiants refusés"
        case "unknown": "Erreur inattendue"
        default: cause
        }
    }
}
