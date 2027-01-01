import MaisonKit
import SwiftUI

struct DhwView: View {
    @Environment(HouseStore.self) private var store
    @Environment(\.pageSize) private var size
    @State private var period = Period.day
    @State private var allCycles = false
    @State private var curve = Query<SeriesData>()
    @State private var shown = Query<[Cycle]>()
    @State private var energy = Query<[EnergyDay]>()

    var body: some View {
        Screen(title: "Eau chaude") {
            hero
            if size == .compact { SegmentPicker($period) }
            Columns(weights: [1.9, 1], stacked: size != .wide, equalHeights: !allCycles) {
                LineChartCard(
                    "Température du ballon", subtitle: "Consigne en pointillé", query: curve,
                    bands: (shown.value ?? []).map { Interval($0.start, $0.end ?? store.now) }, bandColor: Theme.orange.opacity(0.45), bandLabel: "Chauffe",
                    height: size == .compact ? 220 : 320
                ) { PeriodAside(period: $period) }
                cyclesCard
            }
            TechDetails(hint: "charge V40, boost, vanne…", rows: techRows) { Note("Le volume d'eau chaude restant n'est pas fourni par ce ballon.") }
        }
        .load(curve, period) { store, p in try await store.series([("dhw", "dhw_temperature"), ("dhw", "dhw_setpoint")], p) }
        .load(shown, period) { store, p in
            let r = p.range(now: store.now)
            return try await store.api.cycles(from: r.start, to: r.end)
        }
        .load(energy, store.today) { store, day in try await store.api.energy(from: Paris.shift(day, by: -62), to: day) }
    }

    private var hero: some View {
        let t = store.index.number("dhw_temperature"), setpoint = store.index.number("dhw_setpoint")
        let last = store.weekCycles?.last
        let week = store.weekCycles.map(CycleSummary.init)
        let month = MonthComparison(DayTotals.group(energy.value ?? []))?.current
        return Hero(
            store.loaded ? Sentence.dhw(temperature: t, setpoint: setpoint, state: store.dhwState, heatingSince: last?.ongoing == true ? last?.start : nil, weekCount: week?.count) : store.waiting,
            tint: Theme.orange
        ) {
            if let s = store.dhwState { StatusPill(s.tone, s.label) }
        } figures: {
            Figure(label: "Température", value: t.map { Format.number($0, unit: "°C") } ?? "—", unit: "°C", meta: setpoint.map { "Consigne \(Format.celsius($0))" })
            Figure(label: "Dernière chauffe", value: last.map { Paris.clock($0.start) } ?? "—", meta: lastMeta(last))
            Figure(label: "Chauffes sur 7 jours", value: week.map { "\($0.count)" } ?? "—", meta: week?.meanDuration.map { "durée moyenne \(Format.duration($0))" })
            Figure(label: "Électricité eau chaude", value: month.map { Format.kwh($0.dhw) } ?? "—", unit: "kWh", meta: month.map { m in
                "\(Paris.month(m.range.from, short: true)) · \(Format.kwh(m.dhw / Double(max(m.days, 1)))) kWh/jour" + (m.kwh > 0 ? " · \(Int((m.dhw / m.kwh * 100).rounded())) % du total" : "")
            })
        }
    }

    private func lastMeta(_ c: Cycle?) -> String {
        guard let c else { return "Aucune chauffe sur 7 jours" }
        if c.ongoing { return "en cours" }
        return [Paris.relativeDay(c.start, now: store.now).lowercased(), c.durationSeconds.map { Format.duration($0) }, temperatures(c)].compactMap { $0 }.joined(separator: " · ")
    }

    private func temperatures(_ c: Cycle) -> String? {
        guard let a = c.startTemperature else { return nil }
        return "\(Format.degrees(a)) → \(c.ongoing ? "…" : Format.degrees(c.endTemperature))"
    }

    /// Chauffes montrées avant « Voir les … ».
    private static let brief = 6

    private var cyclesCard: some View {
        // à côté de la courbe, la liste a la place de montrer au moins la semaine
        let week = size != .compact && period == .day
        let cycles = (week ? store.weekCycles : shown.value) ?? []
        let listed = allCycles ? cycles.reversed() : Array(cycles.reversed().prefix(Self.brief))
        let s = CycleSummary(cycles)
        return Card("Dernières chauffes", subtitle: s.count == 0 ? nil : "\(s.count) chauffe\(s.count > 1 ? "s" : "")\(s.energyKwh.map { " · \(Format.kwh($0)) kWh" } ?? "") sur \((week ? Period.week : period).label)") {
            if let e = shown.error { ErrorNote(error: e) }
            if cycles.isEmpty {
                Note(shown.isLoading ? "Lecture des chauffes…" : "Aucune chauffe sur la période. Une chauffe commence quand la vanne bascule vers l'eau chaude et finit quand elle revient au chauffage.")
            }
            VStack(spacing: 0) {
                ForEach(listed, id: \.start) { c in
                    HStack(alignment: .firstTextBaseline) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(Paris.relativeDay(c.start, now: store.now)) à \(Paris.clock(c.start))").font(.subheadline.weight(.semibold))
                            Text([c.ongoing ? "en cours" : c.durationSeconds.map { Format.duration($0) }, temperatures(c)].compactMap { $0 }.joined(separator: " · ")).font(.footnote).foregroundStyle(Theme.text2)
                        }
                        Spacer()
                        if !c.ongoing {
                            Text(c.energyWh.map { Format.quantity($0 / 1000, "kWh") } ?? "non mesurée").font(.subheadline).foregroundStyle(c.energyWh == nil ? Theme.text3 : Theme.text)
                        }
                    }
                    .monospacedDigit()
                    .padding(.vertical, 9)
                    .accessibilityElement(children: .combine)
                    if c.start != listed.last?.start { Divider() }
                }
            }
            if cycles.count > Self.brief { Button(allCycles ? "Réduire" : "Voir les \(cycles.count) chauffes") { allCycles.toggle() }.font(.subheadline.weight(.semibold)).buttonStyle(.borderless) }
            if cycles.contains(where: { !$0.ongoing && $0.energyWh == nil }) { Note("« Non mesurée » : un trou de collecte recouvre la chauffe, l'énergie n'est pas estimée.") }
        }
    }

    private var techRows: [(String, String)] {
        var rows = [("Charge cible (V40)", "dhw_charge_setpoint"), ("Boost", "dhw_boost"), ("Eau chaude activée", "dhw_on"), ("Vanne 3 voies", "dhw_status")]
            .compactMap { label, key in store.index.first(key).map { (label, Format.latest($0)) } }
        if let c = store.index.first("energy_dhw_cumulative"), let n = c.number { rows.append(("Compteur cumulé", Format.quantity(c.unit == "Wh" ? n / 1000 : n, "kWh"))) }
        return rows
    }
}
