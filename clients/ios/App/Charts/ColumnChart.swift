import Charts
import MaisonKit
import SwiftUI

struct Column: Identifiable {
    struct Segment: Identifiable {
        var id: String
        var label: String
        var color: Color
        var value: Double
    }

    var id: String
    /// Libellé d'axe et titre complet (« 01/01 », « ven. 01/01 »).
    var label: String
    var title: String
    var segments: [Segment]
    var total: Double { segments.reduce(0) { $0 + $1.value } }
}

/// Colonnes empilées ; un toucher sur une colonne donne ses valeurs dans la légende.
struct ColumnChart: View {
    let columns: [Column]
    let unit: String
    var height: CGFloat = 210
    @State private var selection: String?

    private var selected: Column? { columns.first { $0.id == selection } }

    /// Une étiquette sur n, pour que les dates ne se chevauchent pas.
    private var axisLabels: [String: String] {
        let step = max(1, Int((Double(columns.count) / 6).rounded(.up)))
        return Dictionary(stride(from: 0, to: columns.count, by: step).map { (columns[$0].id, columns[$0].label) }) { a, _ in a }
    }

    var body: some View {
        let labels = axisLabels
        VStack(alignment: .leading, spacing: 10) {
            Chart(columns) { c in
                ForEach(c.segments) { s in
                    BarMark(x: .value("Jour", c.id), y: .value(unit, s.value), width: columns.count < 6 ? .fixed(36) : .automatic)
                        .foregroundStyle(s.color)
                        .opacity(selected == nil || selected?.id == c.id ? 1 : 0.35)
                        .accessibilityLabel("\(c.title), \(s.label)")
                        .accessibilityValue(Format.quantity(s.value, unit))
                }
            }
            .chartXScale(domain: columns.map(\.id))
            .chartXAxis {
                AxisMarks(values: columns.map(\.id)) { v in
                    if let label = v.as(String.self).flatMap({ labels[$0] }) { AxisValueLabel { Text(label).fixedSize() } }
                }
            }
            .chartYAxis {
                AxisMarks(position: .leading, values: .automatic(desiredCount: 4)) { v in
                    AxisGridLine().foregroundStyle(Theme.border)
                    AxisValueLabel { if let n = v.as(Double.self) { Text(Format.axis(n)) } }
                }
            }
            .chartXSelection(value: $selection)
            .frame(height: height)
            if let selected { Text("\(selected.title) · \(Format.quantity(selected.total, unit))").font(.footnote.weight(.semibold)) }
            FlowLayout(spacing: 14, lineSpacing: 6) {
                ForEach(columns.first?.segments ?? []) { s in
                    LegendItem(color: s.color, label: s.label, value: selected?.segments.first { $0.id == s.id }.map { Format.quantity($0.value, unit) })
                }
            }
        }
    }

    static func table(_ title: String, _ columns: [Column], unit: String, head: String = "Jour", newestFirst: Bool = true) -> DataTable {
        DataTable(
            title, columns: [head] + (columns.first?.segments.map(\.label) ?? []) + ["Total (\(unit))"],
            rows: (newestFirst ? columns.reversed() : columns).map { c in [c.title] + c.segments.map { Format.number($0.value) } + [Format.number(c.total)] }
        )
    }
}

/// Jour affiché, avec les jours voisins ; jamais dans le futur.
struct DayStepper: View {
    @Environment(HouseStore.self) private var store
    /// 0 = aujourd'hui, 1 = hier…
    @Binding var daysAgo: Int

    var body: some View {
        HStack {
            Button("Jour précédent", systemImage: "chevron.left") { daysAgo += 1 }
            Spacer()
            Text(daysAgo == 0 ? "Aujourd'hui" : daysAgo == 1 ? "Hier" : Paris.longDay(store.day(daysAgo: daysAgo))).font(.subheadline.weight(.semibold))
            Spacer()
            Button("Jour suivant", systemImage: "chevron.right") { daysAgo -= 1 }.disabled(daysAgo == 0).opacity(daysAgo == 0 ? 0.4 : 1)
        }
        .labelStyle(.iconOnly)
        .buttonStyle(.bordered)
        .buttonBorderShape(.circle)
    }
}

extension HouseStore {
    var today: Day { Paris.day(now) }
    func day(daysAgo: Int) -> Day { Paris.shift(today, by: -daysAgo) }
}
