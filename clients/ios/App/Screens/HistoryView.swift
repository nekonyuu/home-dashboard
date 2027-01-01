import MaisonKit
import SwiftUI

struct HistoryView: View {
    private static let maxPerChart = 4

    private struct Key: Hashable {
        var period: Period
        var metrics: [String]
    }

    @Environment(HouseStore.self) private var store
    @Environment(\.pageSize) private var size
    @State private var period = Period.week
    @State private var selected = ["room_1/room_temperature", "heat_pump/outdoor_temperature", "dhw/dhw_temperature"]
    @State private var curves = Query<SeriesData>()
    @State private var picking = false

    var body: some View {
        Screen(title: "Historique", showsAlert: store.error != nil) {
            ControlBar { SegmentPicker($period, options: Period.allCases) }
            if let e = curves.error { ErrorNote(error: e) }
            if selected.isEmpty { EmptyCard(icon: "chart.xyaxis.line", title: "Aucune mesure choisie", text: "Touchez « Mesures » pour en ajouter.") }
            // un graphique par unité : jamais deux échelles sur un même axe
            Columns(weights: [2.6, 1], stacked: size != .wide, equalHeights: units.count < 2) {
                VStack(spacing: 16) {
                    ForEach(units, id: \.self) { unit in
                        let series = shown.filter { ($0.unit ?? "") == unit }
                        LineChartCard(
                            unit.isEmpty ? "Mesures" : "Mesures en \(unit)", unit: unit, lines: lines(series), domain: curves.value?.range,
                            gaps: curves.value.map { series.mergedGaps(from: $0.range.start, to: $0.range.end) } ?? [],
                            height: size == .compact || units.count > 1 ? 260 : 460, isLoading: curves.isLoading
                        )
                    }
                }
                gapsCard
            }
        }
        .toolbar { Button("Mesures", systemImage: "checklist") { picking = true }.labelStyle(.titleAndIcon) }
        .sheet(isPresented: $picking) { picker }
        .load(curves, Key(period: period, metrics: selected)) { store, key in
            let known = key.metrics.compactMap { id -> (String, String)? in
                let p = id.split(separator: "/").map(String.init)
                return store.equipment.contains { $0.id == p[0] && $0.metrics.contains { $0.key == p[1] } } ? (p[0], p[1]) : nil
            }
            return try await store.series(known, key.period)
        }
    }

    private var shown: [Series] { curves.value?.filtered { selected.contains("\($0.equipment)/\($0.metric)") } ?? [] }
    private var units: [String] { shown.reduce(into: []) { if !$0.contains($1.unit ?? "") { $0.append($1.unit ?? "") } } }

    /// Deux équipements peuvent partager une mesure (donc une couleur) : leur nom et une autre teinte les distinguent.
    private func lines(_ series: [Series]) -> [ChartLine] {
        let palette = [Theme.blue, Theme.orange, Theme.green, Theme.yellow, Theme.pink, Theme.purple, Theme.forest]
        var used: [Color] = []
        return series.map { s in
            let natural = Theme.metric(s.metric)
            let color = used.contains(natural) && !Theme.isSetpoint(s.metric) ? palette.first { !used.contains($0) } ?? natural : natural
            used.append(color)
            let shared = series.filter { $0.metric == s.metric }.count > 1
            return ChartLine(s, label: shared ? "\(s.label) (\(store.equipment.first { $0.id == s.equipment }?.label ?? s.equipment))" : s.label, color: color)
        }
    }

    private var gapsCard: some View {
        let gaps = shown.distinctGaps
        return Card("Interruptions de collecte", subtitle: "Aucune valeur n'est inventée pendant ces périodes") {
            if gaps.isEmpty { Note("Aucune interruption sur la période.") }
            ForEach(gaps.reversed(), id: \.self) { g in
                HStack(alignment: .firstTextBaseline) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(Format.gapCause(g.cause)).font(.subheadline.weight(.semibold))
                        Text("\(Format.dateTime(g.start)) – \(g.ongoing ? "en cours" : Format.dateTime(g.end))").font(.footnote).foregroundStyle(Theme.text2)
                    }
                    Spacer()
                    Text(Format.duration(g.durationSeconds)).font(.subheadline)
                }
                .monospacedDigit()
                .accessibilityElement(children: .combine)
            }
        }
    }

    private var picker: some View {
        NavigationStack {
            List {
                ForEach(store.equipment.filter { $0.metrics.contains(where: \.isPlottable) }) { e in
                    Section(e.label) { ForEach(e.metrics.filter(\.isPlottable), id: \.key) { m in row(e, m) } }
                }
            }
            .pageTitle("Mesures")
            .toolbar { Button("Terminé", systemImage: "checkmark") { picking = false } }
        }
        .sheetSize(height: 600)
    }

    private func row(_ e: Equipment, _ m: MetricMeta) -> some View {
        let id = "\(e.id)/\(m.key)"
        let on = selected.contains(id)
        let full = !on && selected.filter { unit(of: $0) == m.unit }.count >= Self.maxPerChart
        return Button {
            if on { selected.removeAll { $0 == id } } else { selected.append(id) }
        } label: {
            HStack {
                VStack(alignment: .leading) {
                    Text(m.label)
                    if full { Text("\(Self.maxPerChart) mesures au plus par graphique").font(.caption).foregroundStyle(Theme.text3) }
                }
                Spacer()
                Text(m.unit ?? "").foregroundStyle(Theme.text3)
                Image(systemName: "checkmark").opacity(on ? 1 : 0).foregroundStyle(.tint)
            }
            .foregroundStyle(Theme.text)
        }
        .disabled(full)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func unit(of id: String) -> String? {
        let p = id.split(separator: "/").map(String.init)
        return store.equipment.first { $0.id == p[0] }?.metrics.first { $0.key == p[1] }?.unit
    }
}
