import Foundation
import Testing
@testable import MaisonKit

private let modules = [
    equipment("out", kind: "weather_outdoor", label: "Jardin"), equipment("in", kind: "weather_indoor", label: "Séjour"),
    equipment("in2", kind: "weather_indoor", label: "Chambre"),
]
private let values = [
    latest("out", "temperature", .number(6.4)), latest("in", "temperature", .number(20.5)), latest("in", "co2", .number(900)),
    latest("in2", "temperature", .number(18.5)), latest("in2", "co2", .number(600)),
    latest("room_1", "room_temperature", .number(19)), latest("room_1", "room_setpoint", .number(20)),
    latest("room_1", "heating_ongoing", .bool(true)),
]

private func heating(_ rows: [Latest] = values, energy: [EnergyDay] = [], scheduled: Double? = nil) -> HeatingWidget {
    HeatingWidget(latest: rows, equipment: modules, energy: energy, scheduled: scheduled, now: noon)
}

private func rain(_ state: String, starts: Epoch? = nil, ends: Epoch? = nil, until: Epoch = noon + 1800, _ steps: [RainStep] = []) -> ForecastRain {
    ForecastRain(state: state, startsAt: starts, endsAt: ends, peak: 2, coveredUntil: until, updatedAt: noon, steps: steps)
}

private func hour(_ offset: Int, _ sky: Sky = .clear) -> ForecastHour { ForecastHour(at: noon + offset, temperature: 5, spanHours: 1, sky: sky) }

private func weather(rain: ForecastRain? = nil, days: [ForecastDay] = [], hours: [ForecastHour] = [], outdoor: Double? = nil, known: Bool = true, remote: Bool = false) -> WeatherWidget {
    let f = Forecast(placeKnown: known, rain: rain, days: days, hours: hours, atHome: !remote, outdoor: outdoor.map { HourTemperature(temperature: $0, at: noon) })
    return WeatherWidget(latest: values, equipment: modules, forecast: f, now: noon, remote: remote)
}

@Suite struct HeatingWidgetTests {
    @Test func averagesRoomsAndReadsLastPublishedDay() {
        let d = heating(energy: [energy("2026-10-30", 1, 9), energy("2026-10-31", 1, 10), energy("2026-10-31", 2, 2.5)])
        #expect(d.indoor == 19.5 && d.outdoor == 6.4 && d.setpoint == 20 && d.heatingOn == true)
        #expect(d.dayLabel == "hier" && d.heatKwh == 10 && d.dhwKwh == 2.5 && d.totalKwh == 12.5)
        #expect(d.state.text == "Chauffe en cours" && d.state.warm)
    }

    @Test func inventsNothing() {
        let d = HeatingWidget(latest: [], equipment: [], energy: [], scheduled: nil, now: noon)
        #expect(d.indoor == nil && d.outdoor == nil && d.totalKwh == nil && d.dayLabel == nil && d.week.isEmpty)
        #expect(d.state.text == "État inconnu" && d.dhwState.text == "État inconnu")
        #expect(HeatingWidget.setpointText(nil) == "Consigne —")
    }

    @Test func weekKeepsGaps() {
        let d = heating(energy: [energy("2026-10-29", 1, 8), energy("2026-10-31", 2, 2)])
        #expect(d.week.map(\.day).first == "2026-10-25" && d.week.count == 7)
        #expect(d.week[4].heat == 8 && d.week[4].dhw == 0)
        #expect(d.week[5].heat == nil && d.week[5].dhw == nil)
    }

    @Test func states() {
        let idle = { (extra: [Latest]) in [latest("room_1", "room_temperature", .number(19)), latest("room_1", "room_setpoint", .number(10)), latest("room_1", "heating_ongoing", .bool(false))] + extra }
        #expect(heating(idle([]), scheduled: 19).state.text == "Absence probable")
        #expect(heating(idle([]), scheduled: 12).state.text == "Au repos")
        #expect(heating(idle([latest("room_1", "override_active", .bool(true))]), scheduled: 19).state.text == "Dérogation en cours")
        #expect(heating(idle([latest("room_1", "thermostat_mode", .number(0), display: "Off")]), scheduled: 19).state.text == "À l'arrêt")
        #expect(heating([latest("dhw", "dhw_status", .number(1))]).dhwState.text == "En chauffe")
    }
}

@Suite struct WeatherWidgetTests {
    @Test func worstRoomFirst() {
        let d = weather()
        #expect(d.rooms.map(\.label) == ["Séjour", "Chambre"] && d.worstLevel == .fair)
    }

    /// Ailleurs, la température est la prévision du lieu, jamais le jardin.
    @Test func remoteNeverUsesTheStation() {
        #expect(weather(outdoor: 3.4).outdoor == 6.4)
        #expect(weather(outdoor: 3.4, remote: true).outdoor == 3.4)
        #expect(weather(remote: true).outdoor == nil)
    }

    @Test func rainSentences() {
        #expect(weather(rain: rain("dry")).rainHeadline == ("Pas de pluie", "jusqu'à 12:30"))
        let coming = weather(rain: rain("coming", starts: noon + 665, [RainStep(start: noon + 660, duration: 300, level: 2)]))
        #expect(coming.rainHeadline == ("Pluie dans 12 min", "pluie faible vers 12:11") && coming.wet && coming.rainDelay == "12 min")
        #expect(weather(rain: rain("raining")).rainHeadline == ("Il pleut", "au moins jusqu'à 12:30"))
        #expect(weather().rainHeadline.title == "Pas de prévision de pluie")
        #expect(weather(known: false).rainHeadline.title == "Prévisions non configurées")
        #expect(WeatherWidget(latest: [], equipment: [], forecast: nil, now: noon).rainHeadline.title == "Prévisions non configurées")
    }

    @Test func rainBarsKeepDurationsAndGaps() {
        let steps = [RainStep(start: noon - 100, duration: 400, level: 1), RainStep(start: noon + 300, duration: 300, level: 3), RainStep(start: noon + 900, duration: 300, level: 2)]
        let bars = weather(rain: rain("coming", until: noon + 1200, steps)).rainBars
        #expect(bars == [.init(left: 0, width: 0.25, height: 0), .init(left: 0.25, width: 0.25, height: 0.67), .init(left: 0.75, width: 0.25, height: 0.34)])
    }

    @Test func hoursNightAndBackground() {
        #expect(weather(hours: [-7200, -1200, 2400].map { hour($0) }).hours.map { $0.at - noon } == [-1200, 2400])
        let day = { (set: Int) in ForecastDay(day: "2026-11-01", sky: .clear, sunrise: noon - 30000, sunset: noon + set) }
        #expect(weather(days: [day(-100)]).background == .night && weather(days: [day(-100)]).symbol == "moon.stars.fill")
        #expect(weather(days: [day(100)]).background == .sun)
        #expect(weather(rain: rain("coming"), days: [day(-100)]).background == .rain)
        #expect(weather(hours: [hour(0, .fog)]).background == .cloud && weather().background == .calm)
    }

    @Test func typedCoordinates() {
        #expect(Coordinates(text: "48,85;2,35") == Coordinates(latitude: 48.85, longitude: 2.35))
        #expect(Coordinates(text: "-20.1 55.5") == Coordinates(latitude: -20.1, longitude: 55.5))
        #expect(Coordinates(text: "75001") == nil && Coordinates(text: "95;2") == nil)
    }

    @Test func labels() {
        #expect(["2026-11-01", "2026-11-02", "2026-11-04"].map { WidgetFormat.dayName($0, now: noon) } == ["Auj.", "Dem.", "mer. 4"])
        #expect(WidgetFormat.fixed(1234.4, 0) == "1234" && WidgetFormat.degrees(20) == "20,0°" && WidgetFormat.degrees(nil) == "—")
        #expect(WidgetFormat.hour(noon + 3600, now: noon) == "13 h" && WidgetFormat.hour(noon, now: noon) == "Maint.")
    }
}
