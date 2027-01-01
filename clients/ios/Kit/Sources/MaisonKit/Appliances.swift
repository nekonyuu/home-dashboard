// Électroménager LG ThinQ et prises connectées. Codes d'état : backend/app/adapters/outbound/thinq/semantics.yaml.
import Foundation

public enum CyclePhase: Sendable {
    case off, idle, running, paused, done, error, unknown

    /// Code « Départ différé ».
    static let reserved = 9.0

    /// Phase d'après le code numérique, jamais d'après le libellé.
    public init(code: Double?) {
        switch code.map({ Int($0) }) {
        case 0: self = .off
        case 2, 6, 7, 8, 10, 11, 12, 13, 14, 22: self = .running
        case 3: self = .paused
        case 4: self = .done
        case 5, 20: self = .error
        case 1, 9, 15, 21: self = .idle
        default: self = .unknown
        }
    }

    public var isActive: Bool { self == .running || self == .paused }

    var tone: Tone {
        switch self {
        case .running: .info
        case .paused: .warning
        case .done: .good
        case .error: .critical
        case .off, .idle, .unknown: .neutral
        }
    }

    var label: String {
        switch self {
        case .off: "Éteint"
        case .idle: "Prêt"
        case .running: "En cours"
        case .paused: "En pause"
        case .done: "Terminé"
        case .error: "Erreur"
        case .unknown: "État inconnu"
        }
    }
}

/// Un appareil et ses dernières valeurs. Hors ligne, son dernier cycle connu n'est jamais présenté comme actuel.
public struct Appliance: Sendable, Identifiable {
    public let equipment: Equipment
    let index: LatestIndex

    public var id: String { equipment.id }
    public var isFridge: Bool { equipment.kind == "fridge" }

    public init(_ equipment: Equipment, _ index: LatestIndex) {
        self.equipment = equipment
        self.index = index
    }

    public static func all(_ equipment: [Equipment], _ index: LatestIndex) -> [Appliance] {
        Kind.appliances.flatMap { kind in equipment.filter { $0.kind == kind }.sorted { $0.id < $1.id } }.map { Appliance($0, index) }
    }

    public subscript(metric: String) -> Latest? { index[equipment.id, metric] }

    public var phase: CyclePhase { equipment.isOffline ? .unknown : CyclePhase(code: self["run_state"]?.number) }
    public var isRunning: Bool { phase.isActive }
    public var doorOpen: Bool { !equipment.isOffline && self["door_open"]?.bool == true }
    public var isDelayed: Bool { !equipment.isOffline && self["run_state"]?.number == CyclePhase.reserved }

    /// Fin estimée : le temps restant est celui de la lecture, pas celui d'aujourd'hui.
    public var end: Epoch? {
        guard isRunning, let r = self["remaining_minutes"], let n = r.number, n > 0 else { return nil }
        return r.polledAt + Int(n * 60)
    }

    public var progress: Double? {
        guard phase == .running, let r = self["remaining_minutes"]?.number, let t = self["total_minutes"]?.number, t > 0 else { return nil }
        return min(max(1 - r / t, 0), 1)
    }

    /// Départ différé : le lave-vaisselle donne le délai avant départ, le lave-linge celui avant la **fin**.
    var delayedStart: (minutes: Double, at: Epoch)? {
        guard isDelayed else { return nil }
        if let d = self["delay_start_minutes"], let n = d.number { return (n, d.polledAt + Int(n * 60)) }
        guard let d = self["delay_end_minutes"], let n = d.number else { return nil }
        let wait = max(n - (self["total_minutes"]?.number ?? 0), 0)
        return (wait, d.polledAt + Int(wait * 60))
    }

    /// À signaler sur l'accueil ; un appareil éteint, prêt ou hors ligne reste discret.
    public var isNoteworthy: Bool {
        if equipment.isOffline { return false }
        if isFridge { return doorOpen }
        return isDelayed || phase.isActive || phase == .done || phase == .error
    }

    public struct Summary: Sendable, Equatable {
        public var tone: Tone
        public var status: String
        public var headline: String
        public var detail: String?
    }

    public func summary(now: Epoch) -> Summary {
        if equipment.isOffline {
            return Summary(
                tone: .neutral, status: "Hors ligne", headline: isFridge ? "Pas de réponse" : "Éteint ou hors réseau",
                detail: equipment.lastSeen.map { "Dernier échange \(Format.age(now - $0))" }
            )
        }
        if isFridge {
            return Summary(
                tone: doorOpen ? .warning : .good, status: doorOpen ? "Porte ouverte" : "Porte fermée",
                headline: "\(Format.celsius(self["fridge_setpoint"]?.number)) · \(Format.celsius(self["freezer_setpoint"]?.number))",
                detail: "Consignes réfrigérateur · congélateur"
            )
        }
        let label = self["run_state"]?.display ?? phase.label
        if phase == .running, let remaining = self["remaining_minutes"]?.number {
            return Summary(tone: .info, status: label, headline: "\(Format.minutes(remaining)) restantes", detail: end.map { "Fin vers \(Paris.clock($0))" })
        }
        if isDelayed {
            guard let d = delayedStart else { return Summary(tone: .info, status: label, headline: label) }
            return Summary(
                tone: .info, status: label, headline: d.minutes > 0 ? "Départ dans \(Format.minutes(d.minutes))" : "Départ imminent",
                detail: "Démarrage vers \(Paris.clock(d.at))"
            )
        }
        return Summary(tone: phase.tone, status: label, headline: phase.label)
    }

    /// Nom dans une phrase, d'après le type (jamais d'après le nom personnalisé).
    public var name: String {
        switch equipment.kind {
        case "washer": "le lave-linge"
        case "dishwasher": "le lave-vaisselle"
        case "fridge": "le réfrigérateur"
        default: "l'appareil « \(equipment.label) »"
        }
    }

    private var activity: String? {
        if isFridge { return doorOpen ? "la porte du réfrigérateur est ouverte" : nil }
        if let d = delayedStart { return "\(name) démarre vers \(Paris.clock(d.at))" }
        return switch phase {
        case .running: end.map { "\(name) tourne, fin vers \(Paris.clock($0))" } ?? "\(name) tourne"
        case .paused: "\(name) est en pause"
        case .done: "\(name) a terminé son cycle"
        case .error: "\(name) signale une erreur"
        case .off, .idle, .unknown: nil
        }
    }

    public func sentence(now: Epoch) -> String {
        let n = name.capitalizedFirst
        if equipment.isOffline { return "\(n) est hors ligne\(equipment.lastSeen.map { " (dernier échange \(Format.age(now - $0)))" } ?? "")." }
        if let activity { return activity.capitalizedFirst + "." }
        if isFridge { return "La porte du réfrigérateur est fermée." }
        return phase == .off ? "\(n) est éteint." : "\(n) est au repos."
    }

    /// Les appareils hors ligne sont dits hors ligne, jamais au repos.
    public static func sentence(_ items: [Appliance]) -> String {
        if items.isEmpty { return "Aucun appareil connecté." }
        let online = items.filter { !$0.equipment.isOffline }
        var parts = online.compactMap(\.activity)
        func state(_ group: [Appliance], _ what: String) {
            if !group.isEmpty { parts.append("\(Format.list(group.map(\.name))) \(group.count > 1 ? "sont" : "est") \(what)") }
        }
        state(online.filter { $0.activity == nil }, "au repos")
        state(items.filter(\.equipment.isOffline), "hors ligne")
        return parts.joined(separator: " ; ").capitalizedFirst + "."
    }
}

// MARK: - Prises

public enum Plugs {
    public static func all(_ equipment: [Equipment]) -> [Equipment] {
        equipment.filter { $0.kind == Kind.plug }.sorted { ($0.label.lowercased(), $0.id) < ($1.label.lowercased(), $1.id) }
    }

    /// Appareils auxquels on peut associer une prise (le réfrigérateur reste branché en permanence).
    public static func assignable(_ equipment: [Equipment]) -> [Equipment] {
        ["washer", "dishwasher"].flatMap { k in equipment.filter { $0.kind == k } }
    }

    /// Puissance en direct et énergie du jour ; rien si la prise est hors ligne (jamais de valeur périmée).
    public static func readings(_ plug: Equipment, _ index: LatestIndex) -> (power: Double?, energyDay: Double?) {
        plug.isOffline ? (nil, nil) : (index[plug.id, "power"]?.number, index[plug.id, "energy_day"]?.number)
    }

    /// L'appareil alimenté, sinon le nom de la prise.
    public static func name(_ plug: Equipment, _ equipment: [Equipment], _ assignments: [Assignment]) -> String {
        let id = assignments.first { $0.plugId == plug.id }?.applianceId
        return equipment.first { $0.id == id }?.label ?? plug.label
    }
}
