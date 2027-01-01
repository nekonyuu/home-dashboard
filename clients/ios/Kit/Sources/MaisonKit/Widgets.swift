// Blocs des widgets Chauffage et Météo & air : calculs et textes, sans rendu. Une donnée absente reste `nil` (« — »).
import Foundation

public enum WidgetBackground: String, Sendable, CaseIterable { case warm, calm, water, sun, cloud, rain, night, good, fair, poor }

/// État d'une ligne : toujours un symbole et un libellé.
public struct WidgetState: Sendable, Equatable {
    public var text: String
    public var icon: String
    public var warm: Bool

    public init(text: String, icon: String, warm: Bool = false) {
        self.text = text
        self.icon = icon
        self.warm = warm
    }
}

public enum WidgetFormat {
    /// Décimales fixes, sans séparateur de milliers : « 20,0 », « 1200 », « — ».
    public static func fixed(_ v: Double?, _ digits: Int = 1) -> String {
        v.map { $0.formatted(.number.precision(.fractionLength(digits)).rounded(rule: .toNearestOrAwayFromZero).grouping(.never).locale(Format.locale)) } ?? "—"
    }

    public static func degrees(_ v: Double?, _ digits: Int = 1) -> String { v == nil ? "—" : fixed(v, digits) + "°" }

    /// « Auj. », « Dem. », puis « mer. 23 ».
    public static func dayName(_ day: Day, now: Epoch) -> String {
        let today = Paris.day(now)
        if day == today { return "Auj." }
        if day == Paris.shift(today, by: 1) { return "Dem." }
        return "\(Paris.weekdays[Paris.weekday(ofDay: day)].prefix(3)). \(Paris.split(day).day)"
    }

    /// Initiale du jour : « L », « M »…
    public static func initial(_ day: Day) -> String { Paris.weekdays[Paris.weekday(ofDay: day)].prefix(1).uppercased() }

    public static func hour(_ at: Epoch, now: Epoch) -> String { at <= now ? "Maint." : "\(Paris.hour(at)) h" }
}

extension LatestIndex {
    /// Valeurs d'une mesure sur tous les modules d'un type de la station.
    fileprivate func station(_ equipment: [Equipment], _ kind: String, _ metric: String) -> [Double] {
        equipment.filter { $0.kind == kind }.compactMap { self[$0.id, metric]?.number }
    }
}

extension Latest {
    fileprivate var flag: Bool { bool ?? (number == 1) }
}

private func mean(_ values: [Double]) -> Double? { values.isEmpty ? nil : values.reduce(0, +) / Double(values.count) }

// MARK: - Chauffage

public struct HeatingWidget: Sendable {
    /// Un jour publié par Atlantic ; `nil` : aucun relevé ce jour-là (un trou, pas un zéro).
    public struct ConsumptionDay: Sendable, Equatable {
        public var day: Day
        public var heat: Double?
        public var dhw: Double?
    }

    public var indoor, setpoint, outdoor, scheduled: Double?
    public var thermostatOff: Bool
    public var override, heatingOn, dhwHeating: Bool?
    public var dhwTemperature, dhwSetpoint: Double?
    /// « hier », « aujourd'hui » ou « 21/12 » : le dernier jour publié (toujours en retard).
    public var dayLabel: String?
    public var heatKwh, dhwKwh: Double?
    /// Les 7 jours qui finissent au dernier jour publié.
    public var week: [ConsumptionDay]

    /// `scheduled` : consigne que le programme prévoit à cet instant.
    public init(latest: [Latest], equipment: [Equipment], energy: [EnergyDay], scheduled: Double?, now: Epoch) {
        let index = LatestIndex(latest)
        let room = index.first("room_temperature")
        let roomId = room?.equipment ?? "room_1"
        indoor = mean(index.station(equipment, "weather_indoor", "temperature")) ?? room?.number
        outdoor = mean(index.station(equipment, "weather_outdoor", "temperature")) ?? index["heat_pump", "outdoor_temperature"]?.number
        setpoint = index[roomId, "room_setpoint"]?.number
        self.scheduled = scheduled
        thermostatOff = index[roomId, "thermostat_mode"]?.display.map(Format.translate) == "Arrêt"
        override = index[roomId, "override_active"]?.flag
        heatingOn = index[roomId, "heating_ongoing"]?.flag
        dhwHeating = index["dhw", "dhw_status"].map { $0.number == 1 }
        dhwTemperature = index.number("dhw_temperature")
        dhwSetpoint = index.number("dhw_setpoint")

        let days = (0..<7).reversed()
        if let last = energy.map(\.day).max() {
            let today = Paris.day(now)
            let d = Paris.split(last)
            dayLabel = last == today ? "aujourd'hui" : last == Paris.shift(today, by: -1) ? "hier" : "\(d.day)/" + String(format: "%02d", d.month)
            week = days.map { back in
                let day = Paris.shift(last, by: -back)
                let rows = energy.filter { $0.day == day }
                let sum = { (c: Int) in rows.isEmpty ? nil : rows.filter { $0.category == c }.reduce(0) { $0 + $1.kwh } }
                return ConsumptionDay(day: day, heat: sum(1), dhw: sum(2))
            }
            heatKwh = week.last?.heat
            dhwKwh = week.last?.dhw
        } else {
            week = []
        }
    }

    public var totalKwh: Double? { heatKwh.flatMap { h in dhwKwh.map { h + $0 } } }
    public var dayTitle: String { dayLabel?.capitalizedFirst ?? "Conso" }

    /// L'absence est une déduction : Atlantic ne la signale pas, la consigne tombe seulement bien sous celle du programme.
    public var state: WidgetState {
        if thermostatOff { return .init(text: "À l'arrêt", icon: "power") }
        if heatingOn == true { return .init(text: "Chauffe en cours", icon: "flame.fill", warm: true) }
        if override == true { return .init(text: "Dérogation en cours", icon: "hand.raised.fill") }
        if let setpoint, let scheduled, scheduled - setpoint >= 3 { return .init(text: "Absence probable", icon: "figure.walk") }
        return heatingOn == nil ? Self.unknown : Self.idle
    }

    public var dhwState: WidgetState {
        guard let dhwHeating else { return Self.unknown }
        return dhwHeating ? .init(text: "En chauffe", icon: "flame.fill", warm: true) : Self.idle
    }

    private static let unknown = WidgetState(text: "État inconnu", icon: "questionmark.circle")
    private static let idle = WidgetState(text: "Au repos", icon: "pause.circle")

    public static func setpointText(_ v: Double?) -> String {
        v.map { "Consigne \(WidgetFormat.degrees($0, $0 == $0.rounded() ? 0 : 1))" } ?? "Consigne —"
    }
}

// MARK: - Météo et air

extension AirLevel {
    public var symbol: String { ["leaf.fill", "wind", "exclamationmark.triangle.fill"][rawValue] }
    public var widgetBackground: WidgetBackground { [.good, .fair, .poor][rawValue] }
}

extension Sky {
    public func widgetSymbol(night: Bool) -> String {
        switch self {
        case .clear: night ? "moon.stars.fill" : "sun.max.fill"
        case .partly: night ? "cloud.moon.fill" : "cloud.sun.fill"
        case .rain: "cloud.rain.fill"
        case .storm: "cloud.bolt.rain.fill"
        case .snow: "cloud.snow.fill"
        case .fog: "cloud.fog.fill"
        case .cloudy, .unknown: "cloud.fill"
        }
    }
}

public struct WeatherWidget: Sendable {
    public struct Room: Sendable, Equatable {
        public var label: String
        public var co2, humidity, temperature: Double?
    }

    /// Barre de pluie, en fractions de la fenêtre « maintenant → fin des prévisions » ; hauteur nulle = temps sec.
    public struct RainBar: Sendable, Equatable {
        public var left, width, height: Double
    }

    public var now: Epoch
    /// Autre lieu que la maison : la température est alors la prévision du lieu, jamais la station.
    public var remote: Bool
    public var outdoor: Double?
    /// La pièce la plus chargée en CO₂ en tête.
    public var rooms: [Room]
    /// Faux : aucun lieu choisi côté serveur, ou prévisions absentes.
    public var configured: Bool
    public var rain: ForecastRain?
    public var days: [ForecastDay]
    /// Les 6 prochaines échéances, celle en cours comprise.
    public var hours: [ForecastHour]

    public init(latest: [Latest], equipment: [Equipment], forecast: Forecast?, now: Epoch, remote: Bool = false) {
        let index = LatestIndex(latest)
        self.now = now
        self.remote = remote
        outdoor = remote ? forecast?.outdoor?.temperature
            : mean(index.station(equipment, "weather_outdoor", "temperature")) ?? index["heat_pump", "outdoor_temperature"]?.number
        rooms = equipment.filter { $0.kind == "weather_indoor" }
            .map { Room(label: $0.label, co2: index[$0.id, "co2"]?.number, humidity: index[$0.id, "humidity"]?.number, temperature: index[$0.id, "temperature"]?.number) }
            .filter { $0.co2 != nil || $0.humidity != nil || $0.temperature != nil }
            .sorted { ($0.co2 ?? -1) > ($1.co2 ?? -1) }
        configured = forecast != nil && (forecast!.placeKnown || remote)
        rain = forecast?.rain
        days = forecast?.days ?? []
        hours = Array((forecast?.hours ?? []).filter { $0.end > now }.prefix(6))
    }

    public var worstRoom: Room? { rooms.first { $0.co2 != nil } }
    public var worstLevel: AirLevel? { AirLevel(co2: worstRoom?.co2) }

    /// Il pleut, ou la pluie arrive dans l'heure.
    public var wet: Bool { rain.map { $0.state != "dry" } ?? false }
    /// Délai avant la pluie (« 12 min »), seulement quand elle arrive.
    public var rainDelay: String? { rain?.state == "coming" ? rain?.tile(now: now).value : nil }

    private var sky: Sky? { hours.first?.sky ?? days.first?.sky }
    public var symbol: String { (sky ?? .unknown).widgetSymbol(night: isNight(now)) }

    /// Entre le coucher et le lever du jour considéré ; faux si le fournisseur ne les donne pas.
    public func isNight(_ at: Epoch) -> Bool {
        guard let d = days.first(where: { $0.day == Paris.day(at) }), let rise = d.sunrise, let set = d.sunset else { return false }
        return at < rise || at >= set
    }

    /// La pluie d'abord, puis la nuit, puis le ciel du jour.
    public var background: WidgetBackground {
        if wet || sky == .rain || sky == .storm { return .rain }
        if isNight(now) { return .night }
        if sky == .clear || sky == .partly { return .sun }
        return sky == nil ? .calm : .cloud
    }

    /// La pluie en une phrase courte et son détail ; sans prévision, on le dit.
    public var rainHeadline: (title: String, detail: String) {
        guard configured else { return ("Prévisions non configurées", "") }
        guard let rain else { return ("Pas de prévision de pluie", "") }
        let tile = rain.tile(now: now)
        return (rain.state == "dry" ? "Pas de pluie" : rainDelay.map { "Pluie dans \($0)" } ?? "Il pleut", tile.meta)
    }

    public var todayRange: String {
        days.first.map { "\(WidgetFormat.degrees($0.tMin, 0)) / \(WidgetFormat.degrees($0.tMax, 0)) aujourd'hui" } ?? ""
    }

    /// Vraie durée de chaque tranche ; une tranche manquante reste un vide.
    public var rainBars: [RainBar] {
        guard let rain, rain.coveredUntil > now else { return [] }
        let span = Double(rain.coveredUntil - now)
        return rain.bars(now: now).map {
            RainBar(left: Double($0.start - now) / span, width: Double($0.end - $0.start) / span, height: [2: 0.34, 3: 0.67, 4: 1][$0.level] ?? 0)
        }
    }
}
