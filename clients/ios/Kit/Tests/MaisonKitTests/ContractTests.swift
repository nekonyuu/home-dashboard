import Foundation
import Testing
@testable import MaisonKit

/// Réponses réelles du serveur de démo (scripts/refresh-fixtures.sh) : tout le contrat utilisé se décode.
@Suite struct ContractTests {
    @Test func decodesEveryRoute() throws {
        #expect(try fixture("health", as: Health.self).status == "ok")
        let equipment: [Equipment] = try fixture("equipment")
        #expect(Set(equipment.map(\.kind)).isSuperset(of: ["dhw", "room", "washer", "smart_plug", "weather_outdoor"]))
        #expect(try fixture("schedule", as: Schedule.self).days.count == 7)
        #expect(try !fixture("forecast", as: Forecast.self).hours.isEmpty)
        #expect(try !fixture("assignments", as: [Assignment].self).isEmpty)
        #expect(try fixture("prices", as: Prices.self).peak != nil)
        #expect(try fixture("home-place", as: HomePlace.self).label != nil)
        #expect(try !fixture("series", as: Series.self).points.isEmpty)
        #expect(try fixture("cycles", as: [Cycle].self).contains { $0.energyWh != nil })
        #expect(try !fixture("energy", as: [EnergyDay].self).isEmpty)
        #expect(try !fixture("tariff-split", as: TariffSplit.self).offPeakHours.isEmpty)
        #expect(try fixture("power", as: PowerDay.self).series.contains { $0.key == "heating" })
        #expect(try fixture("plug-energy", as: [PlugEnergyDay].self).contains { $0.offPeakKwh != nil })
        #expect(try fixture("plug-hours", as: [PlugEnergyHours].self).allSatisfy { $0.hoursKwh.count == 24 })
    }

    @Test func readsTypedValues() throws {
        let index = LatestIndex(try fixture("latest"))
        #expect(index.number("room_temperature") != nil)
        #expect(index.bool("dhw_on") == true)
        #expect(index.number("dhw_on") == nil)
        #expect(index.first("dhw_status")?.display != nil)
    }

    @Test func unknownSkyIsReadable() throws {
        #expect(try JSONDecoder().decode([Sky].self, from: Data(#"["clear","hail"]"#.utf8)) == [.clear, .unknown])
    }
}
