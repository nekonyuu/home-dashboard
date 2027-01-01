import MaisonKit
import SwiftUI

struct HeatingView: View {
    @Environment(HouseStore.self) private var store
    @Environment(\.pageSize) private var size
    @State private var period = Period.day
    @State private var house = Query<SeriesData>()
    @State private var outdoorDay = Query<SeriesData>()
    @State private var power = Query<PowerDay>()
    @State private var split = Query<TariffSplit?>()

    var body: some View {
        Screen(title: "Chauffage") {
            hero
            if size == .compact { SegmentPicker($period) }
            Columns(stacked: size != .wide) {
                LineChartCard("Températures", subtitle: "Ambiance et consigne (pointillé), avec l'extérieur pour contexte", query: house, height: size == .compact ? 220 : 250) { PeriodAside(period: $period) }
                powerCard
            }
            ScheduleCard()
            TechDetails(hint: "eau du circuit, pression, modulation…", rows: techRows) { WaterCharts(period: period) }
        }
        .load(house, period) { store, p in
            try await store.series([("room_1", "room_temperature"), ("room_1", "room_setpoint"), ("heat_pump", "outdoor_temperature")], p)
        }
        .load(outdoorDay, 0) { store, _ in try await store.series([("heat_pump", "outdoor_temperature")], .day) }
        .load(power, store.today) { store, day in try await store.api.power(day: day) }
        .load(split, store.today) { store, day in try await store.api.tariffSplit(from: day, to: day) }
    }

    private var hero: some View {
        let index = store.index
        let room = index.number("room_temperature"), setpoint = index.number("room_setpoint")
        let reached = Comfort.reached(room, setpoint)
        let next = store.schedule?.nextChange(now: store.now)
        let errors = Int(index.number("active_errors") ?? 0)
        let energy = power.value?.series.first { $0.key == "heating" }?.energy
        return Hero(
            store.loaded ? Sentence.heating(room: room, setpoint: setpoint, heatingOn: store.heatingOn, next: next) : store.waiting, tint: Theme.green
        ) {
            if errors > 0 {
                StatusPill(.critical, errors > 1 ? "\(errors) erreurs PAC" : "1 erreur PAC")
            } else if store.heatingOn {
                StatusPill(.info, "Chauffe en cours")
            } else if let reached {
                StatusPill(reached ? .good : .info, reached ? "Consigne atteinte" : "Sous la consigne")
            }
        } figures: {
            Figure(label: "Ambiance", value: number(room), unit: "°C", meta: setpoint.map { "Consigne \(Format.celsius($0))\(reached.map { $0 ? " · atteinte" : " · en dessous" } ?? "")" })
            Figure(label: "Prochain changement", value: number(next?.setpoint), unit: "°C", meta: next.map { "\($0.when), \($0.delay)" } ?? "Pas de programme suivi")
            Figure(label: "Extérieur", value: number(index.number("outdoor_temperature")), unit: "°C", meta: outdoorDay.value?.series.first?.minimum.map { "minimum 24 h \(Format.celsius($0))" })
            Figure(label: "Électricité aujourd'hui", value: energy?.kwh.map(Format.kwh) ?? "—", unit: "kWh", meta: energyMeta(skipped: energy?.skipped ?? 0))
        }
    }

    private func energyMeta(skipped: Int) -> String {
        let share = split.value.flatMap { $0 }?.offPeakShare.map { "\(Int(($0 * 100).rounded())) % en heures creuses" } ?? "Chauffage seul"
        return share + (skipped > 0 ? " · \(skipped) intervalle\(skipped > 1 ? "s" : "") non réparti\(skipped > 1 ? "s" : "")" : "")
    }

    private func number(_ v: Double?) -> String { v.map { Format.number($0, unit: "°C") } ?? "—" }

    private var powerCard: some View {
        let day = power.value
        let windows = split.value.flatMap { $0 }?.offPeakHours ?? []
        return LineChartCard(
            "Quand la PAC chauffe", subtitle: "Puissance électrique moyenne aujourd'hui", unit: "kW",
            lines: (day?.series ?? []).filter { $0.key == "heating" }.map { ChartLine(id: $0.key, label: $0.label, color: Theme.blue, runs: $0.runs) },
            domain: day.map { Interval($0.from, $0.to) }, bands: OffPeak.bands(windows, day: store.today), bandLabel: "Heures creuses",
            step: true, fromZero: true, isLoading: power.isLoading, error: power.error
        )
    }

    private var techRows: [(String, String)] {
        [
            ("Départ d'eau", "flow_temperature"), ("Retour d'eau", "return_temperature"), ("Consigne de départ", "flow_setpoint"),
            ("Pression du circuit", "water_pressure"), ("Modulation", "modulation"), ("Service de la PAC", "generator_status"),
            ("Mode du thermostat", "thermostat_mode"), ("Programmation", "setpoint_mode"), ("Chauffe en cours", "heating_ongoing"),
            ("Mode secours", "emergency_mode"), ("Erreurs actives", "active_errors"), ("Code erreur", "error_code"), ("Signal Wi-Fi", "wifi_rssi"),
        ].compactMap { label, key in store.index.first(key).map { (label, Format.latest($0)) } }
    }
}

private struct WaterCharts: View {
    @Environment(\.pageSize) private var size
    let period: Period
    @State private var water = Query<SeriesData>()
    @State private var pressure = Query<SeriesData>()

    var body: some View {
        Columns(stacked: size == .compact) {
            LineChartCard("Eau du circuit", subtitle: "Départ, retour et consigne de départ", query: water, height: 180)
            LineChartCard("Pression du circuit", query: pressure, height: 150)
        }
        .load(water, period) { store, p in
            try await store.series([("generator", "flow_temperature"), ("generator", "return_temperature"), ("circuit_1", "flow_setpoint")], p)
        }
        .load(pressure, period) { store, p in try await store.series([("generator", "water_pressure")], p) }
    }
}

/// Semaine type du thermostat, jours identiques regroupés (lecture seule).
private struct ScheduleCard: View {
    @Environment(HouseStore.self) private var store

    var body: some View {
        if let s = store.schedule {
            Card("Programme de chauffage", subtitle: "Modifié \(Format.age(store.now - s.updatedAt))") {
                HStack(spacing: 12) {
                    StatusPill(s.status.tone, s.status.label)
                    TableButton { table(s) }
                }
            } content: {
                if let next = s.next {
                    Text("Maintenant \(Format.celsius(s.currentSetpoint)) · ensuite \(Format.celsius(next.setpoint)) à \(Paris.clock(next.at))").font(.subheadline).foregroundStyle(Theme.text2)
                }
                let setpoints = s.days.flatMap { $0.transitions.map(\.setpoint) }
                ForEach(s.groups) { g in row(g, min: setpoints.min() ?? 0, max: setpoints.max() ?? 1) }
                HStack {
                    ForEach([0, 6, 12, 18, 24], id: \.self) { h in
                        Text("\(h) h").fixedSize()
                        if h < 24 { Spacer(minLength: 0) }
                    }
                }
                .font(.caption2).foregroundStyle(Theme.text3).accessibilityHidden(true)
                if let mode = s.mode, mode != 1 { Note("Le thermostat n'est pas en mode programmé : ce programme n'est pas appliqué actuellement.") }
            }
        } else {
            Card("Programme de chauffage") { Note("Programme pas encore reçu : il apparaîtra après la prochaine collecte réussie.") }
        }
    }

    private func row(_ g: ScheduleGroup, min: Double, max: Double) -> some View {
        let isToday = g.weekdays.contains(Paris.weekday(store.now))
        return VStack(alignment: .leading, spacing: 5) {
            Text(g.label).font(.footnote.weight(isToday ? .bold : .regular)).foregroundStyle(isToday ? Theme.text : Theme.text2)
            GeometryReader { geo in
                ZStack(alignment: .topLeading) {
                    ForEach(g.segments, id: \.self) { seg in
                        let w = geo.size.width * CGFloat(seg.end - seg.start) / 1440
                        let level = seg.setpoint.map { max > min ? ($0 - min) / (max - min) : 0.5 }
                        ZStack {
                            if let level { Theme.green.opacity(0.22 + 0.5 * level) } else { Hatch(color: Theme.gapInk, spacing: 6) }
                            if seg.end - seg.start >= 110 { Text(seg.setpoint.map { Format.degrees($0) } ?? "veille").font(.caption.weight(.semibold)) }
                        }
                        .frame(width: w - 1, height: 30)
                        .offset(x: geo.size.width * CGFloat(seg.start) / 1440)
                    }
                    if isToday { Theme.text.frame(width: 2, height: 30).offset(x: geo.size.width * CGFloat(Paris.minuteOfDay(store.now)) / 1440) }
                }
            }
            .frame(height: 30)
            .clipShape(.rect(cornerRadius: 8))
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(g.label)
        .accessibilityValue(g.segments.map { "\(Format.minuteOfDay($0.start)) : \($0.setpoint.map { Format.celsius($0) } ?? "consigne de la veille")" }.joined(separator: ", "))
    }

    private func table(_ s: Schedule) -> DataTable {
        DataTable("Programme de chauffage", columns: ["Jour", "Changements"], rows: s.days.map { d in
            [Schedule.weekdayName(d.weekday), d.transitions.isEmpty ? "Aucun (consigne de la veille)" : d.transitions.map { "\(Format.minuteOfDay($0.minute)) → \(Format.celsius($0.setpoint))" }.joined(separator: "\n")]
        })
    }
}

