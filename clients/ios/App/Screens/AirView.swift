import MaisonKit
import SwiftUI

struct AirView: View {
    private static let charts: [(metric: String, title: String, subtitle: String, indoorOnly: Bool)] = [
        ("temperature", "Température", "Chaque module garde sa couleur", false),
        ("humidity", "Humidité", "Confort entre 40 et 60 %", false),
        ("co2", "CO₂", "Au-dessus de 800 ppm, pensez à aérer", true),
        ("noise", "Bruit", "Niveau sonore de la station", true),
        ("pressure", "Pression atmosphérique", "Niveau de la mer", true),
    ]

    private struct Key: Hashable {
        var period: Period
        var modules: [String]
    }

    @Environment(HouseStore.self) private var store
    @Environment(\.pageSize) private var size
    @State private var period = Period.day
    @State private var curves = Query<SeriesData>()

    var body: some View {
        let modules = store.modules
        Screen(title: "Air", showsAlert: store.error != nil) {
            if modules.isEmpty {
                if store.loaded {
                    EmptyCard(icon: "sensor", title: "Aucune station météo connectée", text: "Renseignez les variables NETATMO_* dans le fichier .env du serveur, puis redémarrez-le.")
                } else if store.error == nil {
                    ProgressView().frame(minHeight: 240)
                }
            } else {
                hero(modules)
                CardGrid { ForEach(modules.sorted { !$0.outdoor && $1.outdoor }) { card($0) } }
                ControlBar { SegmentPicker($period) }
                BalancedGrid(minimum: size == .compact ? 300 : 360, columns: size == .compact ? nil : 2) { ForEach(Self.charts, id: \.metric) { c in chart(c, modules) } }
            }
        }
        .load(curves, Key(period: period, modules: modules.map(\.id))) { store, key in
            // un module n'a de courbe que pour les mesures qu'il expose
            let wanted = Self.charts.flatMap { c in
                store.modules.filter { !(c.indoorOnly && $0.outdoor) && store.index[$0.id, c.metric] != nil }.map { ($0.id, c.metric) }
            }
            return try await store.series(wanted, key.period)
        }
    }

    private func hero(_ modules: [WeatherModule]) -> some View {
        let rooms = modules.filter { !$0.outdoor && !$0.offline }
        let out = modules.first { $0.outdoor && !$0.offline && $0.temperature != nil }
        let temps = rooms.compactMap(\.temperature)
        let highest = rooms.filter { $0.co2 != nil }.max { $0.co2! < $1.co2! }
        let base = modules.first { $0.pressure != nil && !$0.offline }
        let rain = store.forecast?.rain
        return Hero(modules.airSentence, tint: Theme.blue) {
            if let worst = modules.worstAir {
                VStack(alignment: size == .compact ? .leading : .trailing, spacing: 8) {
                    StatusPill(worst.tone, worst.label)
                    if worst != .good, let rain, rain.state == "dry" {
                        Text("Sec jusqu'à \(Paris.clock(rain.coveredUntil)) : bon moment pour ouvrir.").font(.subheadline).foregroundStyle(Theme.text2)
                    }
                }
            }
        } figures: {
            Figure(label: "Dehors", value: value(out?.temperature, "°C"), unit: "°C", meta: out?.humidity.map { "humidité \(Format.number($0)) %" })
            Figure(
                label: "Dedans", value: value(temps.isEmpty ? nil : temps.reduce(0, +) / Double(temps.count), "°C"), unit: "°C",
                meta: temps.count > 1 ? "moyenne · de \(Format.degrees(temps.min())) à \(Format.degrees(temps.max()))" : nil
            )
            Figure(label: "CO₂ le plus haut", value: value(highest?.co2, "ppm"), unit: "ppm", meta: highest?.label)
            Figure(label: "Pression", value: value(base?.pressure, "hPa"), unit: "hPa", meta: base?.noise.map { "bruit \(Format.number($0)) dB" })
        }
    }

    private func value(_ v: Double?, _ unit: String) -> String { v.map { Format.number($0, unit: unit) } ?? "—" }

    private func card(_ m: WeatherModule) -> some View {
        Card(m.label, icon: m.outdoor ? "tree" : "thermometer.medium", tint: Theme.module(m.rank)) {
            if m.offline { StatusPill(.neutral, "Hors ligne") } else if let a = m.air { StatusPill(a.tone, a.label) } else {
                Text(m.outdoor ? "Extérieur" : "Intérieur").font(.caption).foregroundStyle(Theme.text3)
            }
        } content: {
            BigValue(value: value(m.temperature, "°C"), unit: "°C")
            VStack(spacing: 7) {
                if let h = m.humidity { LabeledContent("Humidité", value: "\(Format.number(h)) %" + (m.humidityNote.map { " · \($0)" } ?? "")) }
                if let c = m.co2 { LabeledContent("CO₂", value: "\(Format.number(c)) ppm") }
                if let n = m.noise { LabeledContent("Bruit", value: "\(Format.number(n)) dB") }
                if let p = m.pressure { LabeledContent("Pression", value: "\(Format.number(p, unit: "hPa")) hPa") }
            }
            .font(.subheadline)
            HStack {
                Text(m.measuredAt.map { "\(m.offline || m.isStale(now: store.now) ? "Dernière mesure" : "Mesuré") \(Format.age(store.now - $0))" } ?? "Aucune mesure")
                    .font(.caption).foregroundStyle(Theme.text3)
                Spacer()
                if let b = m.battery {
                    if b <= 20 { StatusPill(.warning, "Batterie faible (\(Format.number(b)) %)") } else { Text("batterie \(Format.number(b)) %").font(.caption).foregroundStyle(Theme.text3) }
                }
            }
        }
        .opacity(m.offline ? 0.6 : 1)
    }

    @ViewBuilder private func chart(_ c: (metric: String, title: String, subtitle: String, indoorOnly: Bool), _ modules: [WeatherModule]) -> some View {
        let series = curves.value?.filtered { $0.metric == c.metric } ?? []
        if curves.value == nil || !series.isEmpty {
            LineChartCard(
                c.title, subtitle: c.subtitle, unit: series.first?.unit ?? "",
                lines: modules.compactMap { m in series.first { $0.equipment == m.id }.map { ChartLine($0, label: m.label, color: Theme.module(m.rank)) } },
                domain: curves.value?.range, gaps: curves.value.map { series.mergedGaps(from: $0.range.start, to: $0.range.end) } ?? [],
                height: 190, isLoading: curves.isLoading, error: curves.error
            )
        }
    }
}
