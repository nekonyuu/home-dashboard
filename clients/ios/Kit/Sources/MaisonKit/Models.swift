// Contrat JSON de l'API (backend/app/adapters/inbound/http/schemas.py). Instants en secondes epoch UTC.
// Les valeurs énumérées inconnues ne font jamais échouer le décodage : un serveur plus récent reste lisible.
import Foundation

public typealias Epoch = Int
/// Jour civil de Paris, « AAAA-MM-JJ ».
public typealias Day = String

public enum BucketSize: String, Codable, Sendable {
    case fiveMinutes = "5m"
    case hour = "1h"
    case day = "1d"
}

public struct Gap: Decodable, Sendable, Hashable {
    public var start: Epoch
    public var end: Epoch
    public var durationSeconds: Int
    public var cause: String
    public var recovered: Bool
    public var ongoing: Bool
}

public struct Health: Decodable, Sendable {
    public struct Poller: Decodable, Sendable {
        public var running: Bool
        public var stale: Bool
        public var stoppedReason: String?
        public var lastSuccess: Epoch?
        public var consecutiveFailures: Int
        public var nextPollInSeconds: Double?
    }

    public struct LastError: Decodable, Sendable {
        public var at: Epoch
        public var message: String?
    }

    public struct Errors: Decodable, Sendable {
        public var counts: [String: Int]
        public var last: [String: LastError]
    }

    public struct EquipmentState: Decodable, Sendable {
        public var id: String
        public var available: Bool?
    }

    public var status: String
    public var poller: Poller
    public var errors: Errors
    public var equipment: [EquipmentState]
    public var dbSizeBytes: Int
    public var recentGaps: [Gap]
}

public struct MetricMeta: Decodable, Sendable, Hashable {
    public var key: String
    public var label: String
    public var unit: String?
    public var cumulative: Bool
    public var `enum`: [String: String]

    /// Traçable : numérique continue (ni état codé, ni compteur cumulé).
    public var isPlottable: Bool { `enum`.isEmpty && !cumulative && unit != nil }
}

public struct Equipment: Decodable, Sendable, Identifiable, Hashable {
    public var id: String
    public var label: String
    public var kind: String
    public var available: Bool?
    public var firstSeen: Epoch?
    public var lastSeen: Epoch?
    public var metrics: [MetricMeta]

    public var isOffline: Bool { available == false }
}

/// Valeur d'une mesure ; les structures (programme hebdomadaire) ne sont pas lues ici (`/api/schedule` les donne).
public enum Value: Decodable, Sendable, Hashable {
    case number(Double)
    case bool(Bool)
    case text(String)
    case null
    case structured

    public init(from decoder: any Decoder) throws {
        guard let c = try? decoder.singleValueContainer() else { self = .structured; return }
        if c.decodeNil() {
            self = .null
        } else if let b = try? c.decode(Bool.self) {
            self = .bool(b)
        } else if let n = try? c.decode(Double.self) {
            self = .number(n)
        } else if let s = try? c.decode(String.self) {
            self = .text(s)
        } else {
            self = .structured
        }
    }
}

public struct Latest: Decodable, Sendable, Hashable {
    public var equipment: String
    public var metric: String
    public var label: String
    public var unit: String?
    public var value: Value
    public var display: String?
    /// Date du dernier changement, pas de la lecture.
    public var at: Epoch
    public var polledAt: Epoch

    public var number: Double? { if case .number(let n) = value { n } else { nil } }
    public var bool: Bool? { if case .bool(let b) = value { b } else { nil } }
}

public struct Point: Decodable, Sendable, Hashable {
    public var start: Epoch
    public var end: Epoch
    public var avg: Double?
    public var min: Double?
    public var max: Double?
    public var last: Double?
    public var samples: Int
    public var coveredSeconds: Int
}

public struct Series: Decodable, Sendable {
    public var equipment: String
    public var metric: String
    public var label: String
    public var unit: String?
    public var cumulative: Bool
    public var bucket: BucketSize
    public var from: Epoch
    public var to: Epoch
    public var points: [Point]
    public var gaps: [Gap]
}

public struct EnergyDay: Decodable, Sendable, Hashable {
    public var day: Day
    /// 1 = chauffage, 2 = eau chaude.
    public var category: Int
    /// `off_peak`, `peak` ou `unknown`.
    public var tariff: String
    public var kwh: Double
    public var cost: Double?
}

public struct Prices: Codable, Sendable, Equatable {
    public var offPeak: Double?
    public var peak: Double?

    public init(offPeak: Double? = nil, peak: Double? = nil) {
        self.offPeak = offPeak
        self.peak = peak
    }

    // `null` doit être écrit : il efface le prix côté serveur.
    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(offPeak, forKey: .offPeak)
        try c.encode(peak, forKey: .peak)
    }

    enum CodingKeys: String, CodingKey { case offPeak, peak }
}

public struct PlugEnergyDay: Decodable, Sendable, Hashable {
    public var plugId: String
    public var day: Day
    public var kwh: Double
    public var offPeakKwh: Double?
    public var peakKwh: Double?
    public var unassignedKwh: Double
}

public struct PlugEnergyHours: Decodable, Sendable {
    public var plugId: String
    public var hoursKwh: [Double]
    public var unassignedKwh: Double
}

public struct TariffSplit: Decodable, Sendable {
    public struct DaySplit: Decodable, Sendable {
        public var day: Day
        public var offPeakKwh: Double
        public var peakKwh: Double
        public var unassignedKwh: Double
    }

    public struct HourSplit: Decodable, Sendable {
        public var hour: Int
        public var offPeakKwh: Double
        public var peakKwh: Double
    }

    public var offPeakHours: [String]
    public var days: [DaySplit]
    public var hourly: [HourSplit]
}

public struct PowerDay: Decodable, Sendable {
    public struct Interval: Decodable, Sendable {
        public var start: Epoch
        public var end: Epoch
        public var watts: Double?
    }

    public struct Line: Decodable, Sendable {
        public var key: String
        public var label: String
        public var intervals: [Interval]
    }

    public var day: Day
    public var from: Epoch
    public var to: Epoch
    public var series: [Line]
}

public struct Cycle: Decodable, Sendable, Hashable {
    public var start: Epoch
    public var end: Epoch?
    public var durationSeconds: Int?
    public var ongoing: Bool
    public var startTemperature: Double?
    public var endTemperature: Double?
    public var energyWh: Double?
}

public struct Schedule: Decodable, Sendable {
    public struct Transition: Decodable, Sendable, Hashable {
        /// Minutes depuis minuit, heure de Paris.
        public var minute: Int
        public var setpoint: Double
    }

    public struct Weekday: Decodable, Sendable {
        /// 0 = lundi.
        public var weekday: Int
        public var transitions: [Transition]
    }

    public struct Next: Decodable, Sendable {
        public var at: Epoch
        public var setpoint: Double
    }

    public struct Override: Decodable, Sendable {
        public var active: Bool
        public var remainingMinutes: Int?
    }

    public var equipment: String
    public var mode: Int?
    public var modeDisplay: String?
    public var days: [Weekday]
    public var currentSetpoint: Double?
    public var appliedSetpoint: Double?
    public var next: Next?
    public var override: Override?
    public var updatedAt: Epoch
}

public enum Sky: String, Decodable, Sendable {
    case clear, partly, cloudy, rain, storm, snow, fog, unknown

    public init(from decoder: any Decoder) throws {
        self = Sky(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .unknown
    }
}

public struct RainStep: Decodable, Sendable, Hashable {
    public var start: Epoch
    public var duration: Int
    /// 1 = temps sec, 2 = faible, 3 = modérée, 4 = forte.
    public var level: Int
}

public struct ForecastRain: Decodable, Sendable {
    /// `dry`, `raining` ou `coming`.
    public var state: String
    public var startsAt: Epoch?
    public var endsAt: Epoch?
    public var peak: Int
    public var coveredUntil: Epoch
    public var updatedAt: Epoch
    public var steps: [RainStep]
}

public struct ForecastDay: Decodable, Sendable, Identifiable {
    public var day: Day
    public var tMin: Double?
    public var tMax: Double?
    public var rainMm: Double?
    public var sky: Sky
    public var description: String?
    public var sunrise: Epoch?
    public var sunset: Epoch?
    public var uv: Double?

    public var id: Day { day }
}

public struct ForecastHour: Decodable, Sendable {
    public var at: Epoch
    public var temperature: Double
    public var feelsLike: Double?
    public var humidity: Double?
    public var windKmh: Double?
    public var windDirection: Double?
    /// Cumul sur `spanHours` (pas d'1 h, puis 3 h et 6 h).
    public var rainMm: Double?
    public var spanHours: Int
    public var sky: Sky
    public var description: String?

    public var end: Epoch { at + spanHours * 3600 }
}

/// Température prévue pour l'heure en cours (pas une mesure).
public struct HourTemperature: Decodable, Sendable {
    public var temperature: Double
    public var at: Epoch
}

public struct Forecast: Decodable, Sendable {
    public var placeKnown: Bool
    public var rain: ForecastRain?
    public var days: [ForecastDay]
    public var daysUpdatedAt: Epoch?
    public var hours: [ForecastHour]
    public var atHome: Bool
    public var outdoor: HourTemperature?
}

public struct Assignment: Decodable, Sendable, Hashable {
    public var plugId: String
    public var applianceId: String
}

public struct HomePlace: Decodable, Sendable {
    public var label: String?
}

public struct FoundPlace: Decodable, Sendable, Hashable {
    public var name: String
    public var postalCodes: [String]
    public var address: String?
    public var latitude: Double
    public var longitude: Double
}

public struct RefreshResult: Decodable, Sendable {
    /// `refreshed`, `recent`, `unavailable` ou `failed`.
    public var status: String
}
