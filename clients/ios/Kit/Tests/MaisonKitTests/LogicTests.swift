import Foundation
import Testing
@testable import MaisonKit

private func plain(_ s: String) -> String { s.replacingOccurrences(of: "\u{00A0}", with: " ").replacingOccurrences(of: "\u{202F}", with: " ") }

@Suite struct FormatTests {
    @Test func numbers() {
        #expect(plain(Format.quantity(20.44, "°C")) == "20,4 °C")
        #expect(Format.number(41, unit: "°C") == "41")
        #expect(Format.kwh(65.64) == "65,6")
        #expect(Format.kwh(469.4) == "469")
        #expect(plain(Format.change(0.4)) == "+40 %")
        #expect(plain(Format.change(-0.04)) == "−4 %")
        #expect(plain(Format.energyDay(420)) == "420 Wh")
        #expect(plain(Format.energyDay(1250)) == "1,25 kWh")
        #expect(Format.watts(2.04) == "2,0")
    }

    @Test func durations() {
        #expect(Format.age(30) == "à l'instant")
        #expect(Format.age(7500) == "il y a 2 h 05")
        #expect(Format.age(3 * 86400) == "il y a 3 j")
        #expect(Format.duration(10800) == "3 h 00")
        #expect(Format.minutes(82) == "1 h 22")
        #expect(Format.minutes(120) == "2 h")
        #expect(Format.list(["a", "b", "c"]) == "a, b et c")
    }

    @Test func priceInput() {
        #expect(Format.parsePrice("0,2516") == .some(0.2516))
        #expect(Format.parsePrice("  ") == .some(nil))
        #expect(Format.parsePrice("abc") == nil)
        #expect(Format.parsePrice("12") == nil)
    }
}

@Suite struct ParisTests {
    @Test func daylightSavingDays() {
        // 25/10/2026 : 25 heures ; 29/03/2026 : 23 heures
        #expect(Paris.epoch("2026-10-26") - Paris.epoch("2026-10-25") == 25 * 3600)
        #expect(Paris.epoch("2026-03-30") - Paris.epoch("2026-03-29") == 23 * 3600)
        #expect(Paris.epoch("2026-11-01", minutes: 1440) == Paris.epoch("2026-11-02"))
        #expect(Paris.shift("2026-03-01", by: -1) == "2026-02-28")
    }

    @Test func labels() {
        #expect(Paris.longDay("2027-01-01") == "Vendredi 1 janvier")
        #expect(Paris.shortDay("2026-11-26") == "jeu. 26/11")
        #expect(Paris.greeting(noon) == "Bonjour")
        #expect(!Paris.isNight(noon))
    }
}

@Suite struct ComfortTests {
    @Test func dhwStates() {
        #expect(DhwState.of(on: false, heating: true, temperature: 50, setpoint: 55) == .off)
        #expect(DhwState.of(on: true, heating: false, temperature: 53, setpoint: 55) == .ready)
        #expect(DhwState.of(on: true, heating: false, temperature: 41, setpoint: 55) == .below)
        #expect(DhwState.of(on: nil, heating: false, temperature: nil, setpoint: 55) == nil)
    }

    @Test func houseSentence() {
        #expect(
            Sentence.house(comfortReached: true, heatingOn: false, heatingSince: nil, dhw: .below, running: [("le lave-linge", "21:31")])
                == "La maison est au chaud. L'eau chaude est sous sa consigne et le lave-linge termine à 21:31."
        )
        #expect(Sentence.house(comfortReached: nil, heatingOn: false, heatingSince: nil, dhw: nil, running: []) == "En attente des premières mesures.")
    }

    private func schedule(_ days: [[Schedule.Transition]]) -> Schedule {
        Schedule(
            equipment: "room_1", mode: 1, modeDisplay: "PROG", days: days.enumerated().map { .init(weekday: $0, transitions: $1) },
            currentSetpoint: 20, appliedSetpoint: 20, next: .init(at: Paris.epoch("2026-11-01", minutes: 1110), setpoint: 19), override: nil, updatedAt: noon
        )
    }

    @Test func scheduleGroups() {
        let a = [Schedule.Transition(minute: 360, setpoint: 20), .init(minute: 1320, setpoint: 17)]
        let b = [Schedule.Transition(minute: 480, setpoint: 21)]
        let g = schedule([a, a, a, a, a, b, b]).groups
        #expect(g.map(\.label) == ["Lun–Ven", "Sam–Dim"])
        // lundi hérite du dimanche (21), mardi du lundi (17) : la tête du groupe est inconnue
        #expect(g[0].segments.first == ScheduleSegment(start: 0, end: 360, setpoint: nil))
        #expect(g[1].segments.last == ScheduleSegment(start: 480, end: 1440, setpoint: 21))
        #expect(schedule(Array(repeating: a, count: 7)).groups.map(\.label) == ["Tous les jours"])
    }

    @Test func nextChange() {
        let s = schedule([])
        #expect(s.nextChange(now: noon) == NextChange(setpoint: 19, when: "à 18 h 30", delay: "dans 6 h 30"))
        #expect(s.nextChange(now: noon - 86400)?.when == "dimanche à 18 h 30")
        var overridden = s
        overridden.override = .init(active: true, remainingMinutes: 60)
        #expect(overridden.nextChange(now: noon) == nil)
    }
}

@Suite struct ApplianceTests {
    private func washer(_ state: Double, available: Bool = true, _ extra: [Latest] = []) -> Appliance {
        Appliance(equipment("w", kind: "washer", available: available), LatestIndex([latest("w", "run_state", .number(state))] + extra))
    }

    @Test func runningCycle() {
        let a = washer(2, [latest("w", "remaining_minutes", .number(81)), latest("w", "total_minutes", .number(90))])
        #expect(abs(a.progress! - 0.1) < 1e-9)
        #expect(a.summary(now: noon).headline == "1 h 21 restantes")
        #expect(a.summary(now: noon).detail == "Fin vers 13:21")
        #expect(a.sentence(now: noon) == "Le lave-linge tourne, fin vers 13:21.")
    }

    @Test func offlineHidesLastCycle() {
        let a = washer(2, available: false, [latest("w", "remaining_minutes", .number(81))])
        #expect(!a.isRunning && a.end == nil && !a.isNoteworthy)
        #expect(a.summary(now: noon).tone == .neutral)
        #expect(Appliance.sentence([a, washer(1)]) == "Le lave-linge est au repos ; le lave-linge est hors ligne.")
    }

    @Test func delayedStartFromEnd() {
        let a = washer(9, [latest("w", "delay_end_minutes", .number(300)), latest("w", "total_minutes", .number(120))])
        #expect(a.isNoteworthy)
        #expect(a.summary(now: noon).headline == "Départ dans 3 h")
        #expect(a.summary(now: noon).detail == "Démarrage vers 15:00")
    }
}

@Suite struct SystemTests {
    private func health(gaps: [Gap] = [], off: [String] = []) throws -> Health {
        var h: Health = try fixture("health")
        h.recentGaps = gaps
        h.equipment = off.map { .init(id: $0, available: false) }
        return h
    }

    @Test func onlyAtlanticAlerts() throws {
        let eq = [equipment("w", kind: "washer"), equipment("dhw", kind: "dhw")]
        #expect(try SystemState.problem(health: health(off: ["w"]), equipment: eq, newest: noon, now: noon) == nil)
        #expect(try SystemState.problem(health: health(off: ["dhw"]), equipment: eq, newest: noon, now: noon)?.detail == "dhw.")
        #expect(try SystemState.problem(health: health(), equipment: eq, newest: noon - 7 * 3600, now: noon)?.title == "Données anciennes :")
        #expect(try SystemState.problem(health: health(gaps: [gap(0, 600, ongoing: true)]), equipment: eq, newest: noon, now: noon)?.title == "Cloud Atlantic indisponible.")
    }
}

@Suite struct TimelineTests {
    @Test func runsBreakOnGaps() {
        let s = series("t", [point(0, 300, 20), point(300, 600, 21), point(600, 900, nil), point(900, 1200, 22), point(1500, 1800, 23)], gaps: [gap(1200, 1500)])
        #expect(s.runs.map { $0.map(\.value) } == [[20, 21], [22], [23]])
    }

    @Test func stateIsUnknownDuringGaps() {
        let s = series("heating_ongoing", [point(100, 200, 1), point(1000, 1100, 0)], gaps: [gap(400, 600)])
        #expect(s.activeIntervals(from: 0, until: 2000) { $0 > 0.5 } == [Interval(100, 400), Interval(600, 1000)])
    }

    @Test func offPeakAcrossMidnight() {
        let day = "2026-11-01"
        #expect(OffPeak.bands(["22:00-06:00"], day: day) == [
            Interval(Paris.epoch(day), Paris.epoch(day, minutes: 360)), Interval(Paris.epoch(day, minutes: 1320), Paris.epoch("2026-11-02")),
        ])
        #expect(OffPeak.bands(["n'importe quoi"], day: day).isEmpty)
        #expect(OffPeak.label("01:38-06:00") == "1\u{00A0}h\u{00A0}38 – 6\u{00A0}h")
    }

    @Test func dayTimeline() {
        let w = Appliance(equipment("w", kind: "washer"), LatestIndex([latest("w", "run_state", .number(2)), latest("w", "remaining_minutes", .number(60))]))
        let t = DayTimeline(
            now: noon, states: [series("heating_ongoing", [point(noon - 3600, noon, 1)])], temperatures: [], cycles: [], offPeakWindows: [], appliances: [w]
        )
        #expect(t.heatingSince == noon - 3600)
        #expect(t.lanes.map(\.id) == ["heating", "dhw", "w"])
        #expect(t.lanes[2].planned == Interval(noon, noon + 3600))
    }
}

@Suite struct WeatherTests {
    private func hour(_ offset: Int, rain: Double?, span: Int = 1) -> ForecastHour {
        ForecastHour(at: noon + offset * 3600, temperature: 10, rainMm: rain, spanHours: span, sky: .rain)
    }

    @Test func rainAdvice() {
        #expect([hour(0, rain: 0), hour(1, rain: 1), hour(2, rain: 1), hour(3, rain: 0)].rainAdvice(now: noon) == "Pluie de 13 h à 15 h : prenez un parapluie.")
        #expect([hour(0, rain: 1)].rainAdvice(now: noon) == "Pluie jusqu'à 13 h environ : prenez un parapluie.")
        #expect([hour(0, rain: 0)].rainAdvice(now: noon) == "Pas de pluie prévue.")
        #expect([hour(0, rain: nil)].rainAdvice(now: noon) == nil)
    }

    @Test func missingHoursAreGaps() {
        #expect([hour(0, rain: 0), hour(2, rain: 0)].withGaps.map { $0 == nil } == [false, true, false])
    }

    @Test func rainBarsKeepRealDurations() {
        let rain = ForecastRain(
            state: "coming", startsAt: noon + 600, endsAt: nil, peak: 2, coveredUntil: noon + 3600, updatedAt: noon,
            steps: [.init(start: noon - 200, duration: 300, level: 1), .init(start: noon + 600, duration: 600, level: 2)]
        )
        #expect(rain.bars(now: noon) == [.init(start: noon, end: noon + 100, level: 1), .init(start: noon + 600, end: noon + 1200, level: 2)])
        #expect(rain.headline(now: noon).sentence == "Pluie faible dans 10 min, vers 12:10")
        #expect(rain.tile(now: noon).value == "10 min")
    }

    @Test func modulesKeepTheirRank() {
        let eq = [equipment("b", kind: "weather_indoor", firstSeen: 2, label: "Bureau"), equipment("a", kind: "weather_indoor", firstSeen: 1, label: "Salon")]
        let m = WeatherModule.all(eq, LatestIndex([latest("b", "co2", .number(900)), latest("a", "co2", .number(700))]))
        #expect(m.map(\.label) == ["Salon", "Bureau"])
        #expect(m.worstAir == .fair)
        #expect(m.airSentence == "Bureau est à aérer.")
    }

    @Test func staleOutdoorProbeIsNotAMeasure() {
        let eq = [equipment("o", kind: "weather_outdoor")]
        let m = WeatherModule.all(eq, LatestIndex([latest("o", "temperature", .number(8), at: noon - 3600)]))
        #expect(m.liveOutdoor(now: noon) == nil)
        #expect(m.liveOutdoor(now: noon - 3000)?.temperature == 8)
    }

    @Test func places() {
        #expect(FoundPlace.isPostalCode("94700") && !FoundPlace.isPostalCode("9470"))
        #expect(FoundPlace.isQuery("12 rue") && !FoundPlace.isQuery("--a") && !FoundPlace.isQuery("ab"))
        #expect(Coordinates(latitude: 48.8566, longitude: 2.3522).rounded == Coordinates(latitude: 48.86, longitude: 2.35))
    }
}

@Suite struct EnergyTests {
    @Test func monthComparison() throws {
        let c = try #require(MonthComparison(twoMonths()))
        #expect(c.current.kwh == 60)
        #expect(c.previous?.kwh == 50)
        #expect(abs(c.change! - 0.2) < 1e-9)
        #expect(plain(Sentence.energy(c, current: nil, previous: nil)) == "60 kWh en novembre, 20 % de plus qu'en octobre à la même date.")
    }

    @Test func incompletePreviousMonthIsNotCompared() {
        #expect(MonthComparison(twoMonths(skipping: "2026-10-03"))?.change == nil)
    }

    @Test func previousMonthIsClamped() {
        #expect(DayRange("2026-03-01", "2026-03-31").previousMonth == DayRange("2026-02-01", "2026-02-28"))
        #expect(DayRange("2027-01-01", "2027-01-04").previousMonth == DayRange("2026-12-01", "2026-12-04"))
        #expect(DayRange("2026-10-01", "2026-10-31").count == 31)
        #expect(DayRange("2026-10-01", "2026-10-27").label == "du 1er au 27 octobre")
    }

    @Test func monthStatuses() {
        #expect(MonthTotal.group(twoMonths()).map(\.status) == [.complete, .current])
        #expect(MonthTotal.group(twoMonths(skipping: "2026-10-03")).first?.status == .incomplete)
    }

    @Test func degreeDaysNeedCoverage() {
        let start = Paris.epoch("2026-11-01")
        #expect(DegreeDays.of([point(start, start + 86400, 8)]) == ["2026-11-01": 10])
        #expect(DegreeDays.of([point(start, start + 86400, 8, covered: 40000)]).isEmpty)
    }

    @Test func linearFit() throws {
        let p = (0..<10).map { ScatterPoint(day: "\($0)", degreeDays: Double($0), kwh: 2 * Double($0) + 1, recent: false) }
        let f = try #require(LinearFit(p))
        #expect(abs(f.slope - 2) < 1e-9 && abs(f.intercept - 1) < 1e-9 && abs(f.r2 - 1) < 1e-9)
        #expect(LinearFit(Array(p.prefix(5))) == nil)
    }

    @Test func powerSteps() {
        let l = PowerDay.Line(key: "heating", label: "Chauffage", intervals: [
            .init(start: 0, end: 600, watts: 1000), .init(start: 600, end: 1200, watts: 2000), .init(start: 1200, end: 9000, watts: nil), .init(start: 9000, end: 9600, watts: 500),
        ])
        #expect(l.runs.map { $0.map(\.time) } == [[0, 600, 1200], [9000, 9600]])
        #expect(l.peakKw == 2)
        #expect(l.energy.skipped == 1)
        #expect(abs(l.energy.kwh! - (1000 + 2000 + 500) / 6000) < 1e-9)
    }

    @Test func plugCosts() {
        let row = PlugEnergyDay(plugId: "p", day: "2026-11-01", kwh: 3, offPeakKwh: 1, peakKwh: 1.5, unassignedKwh: 0.5)
        let t = PlugTotals([row], Prices(offPeak: 0.1, peak: 0.2))
        #expect(abs(t.cost! - 0.4) < 1e-9 && t.uncosted == 0.5)
        #expect(PlugTotals([row], Prices(offPeak: 0.1, peak: nil)).cost == nil)
    }

    @Test func deducedPrices() {
        let p = Prices.deduced(from: [energy("2026-11-01", 1, 10, tariff: "peak", cost: 2.146), energy("2026-11-01", 1, 5, tariff: "off_peak")])
        #expect(p == Prices(offPeak: nil, peak: 0.2146))
    }
}
