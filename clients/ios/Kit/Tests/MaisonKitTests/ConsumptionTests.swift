import Foundation
import Testing
@testable import MaisonKit

@Suite struct ConsumptionTests {
    let day = "2026-11-01"
    var from: Epoch { Paris.epoch(day) }

    private func power(_ key: String, _ intervals: [(Double, Double, Double?)]) -> PowerDay {
        let rows = intervals.map { i in PowerDay.Interval(start: from + Epoch(i.0 * 3600), end: from + Epoch(i.1 * 3600), watts: i.2) }
        return PowerDay(day: day, from: from, to: from + 86400, series: [.init(key: key, label: key, intervals: rows)])
    }

    private func hours(_ at: [Int: Double]) -> [Double] { (0..<24).map { at[$0] ?? 0 } }

    @Test func spreadsAnIntervalOverTheHoursItCovers() {
        let c = DayConsumption(day: day, power: power("heating", [(1.5, 2.25, 2000)]), plugHours: [], equipment: [], assignments: [])
        #expect(abs(c.lanes[0].hours[1].kwh - 1) < 1e-9)
        #expect(abs(c.lanes[0].hours[2].kwh - 0.5) < 1e-9)
        #expect(!c.partial)
    }

    @Test func showsUnknownEnergyWithoutInventingIt() {
        let c = DayConsumption(day: day, power: power("dhw", [(0, 14, nil), (14, 15, 1000)]), plugHours: [], equipment: [], assignments: [])
        #expect(c.lanes[0].unknown == [Interval(from, from + 14 * 3600)])
        #expect(abs(c.kwh - 1) < 1e-9)
        #expect(c.partial)
        #expect(c.lanes[0].total.hasPrefix("≥ 1"))
    }

    @Test func namesPlugsAndDropsIdleOnes() {
        let all = [equipment("a", kind: "smart_plug", label: "Prise A"), equipment("b", kind: "smart_plug", label: "Prise B"), equipment("w", kind: "washer", label: "Lave-linge")]
        let c = DayConsumption(
            day: day, power: nil,
            plugHours: [.init(plugId: "a", hoursKwh: hours([:]), unassignedKwh: 0), .init(plugId: "b", hoursKwh: hours([9: 0.4]), unassignedKwh: 0.1)],
            equipment: all, assignments: [Assignment(plugId: "b", applianceId: "w")]
        )
        #expect(c.lanes.map(\.label) == ["Lave-linge"])
        #expect(c.lanes[0].source == .plug(rank: 1))
        #expect(abs(c.kwh - 0.5) < 1e-9)
    }

    @Test func countsTheRepeatedHourOnce() {
        let c = DayConsumption(
            day: "2026-10-25", power: nil, plugHours: [.init(plugId: "a", hoursKwh: hours([2: 1]), unassignedKwh: 0)],
            equipment: [equipment("a", kind: "smart_plug")], assignments: []
        )
        #expect(c.lanes[0].hours.count == 25)
        #expect(c.lanes[0].hours.filter { $0.kwh > 0 }.count == 1)
    }
}
