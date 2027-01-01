import Charts
import MaisonKit
import SwiftUI

private enum PacMode: String, CaseIterable { case overview = "Vue d'ensemble", analysis = "Analyse" }

struct EnergyView: View {
    private enum Scope: String, CaseIterable { case pac = "PAC", plugs = "Prises", all = "Tout" }

    @Environment(\.pageSize) private var size
    @AppStorage("energyScope") private var scope = Scope.pac
    @AppStorage("energyMode") private var mode = PacMode.overview

    var body: some View {
        Screen(title: "Énergie", showsAlert: false) {
            ControlBar {
                SegmentPicker(label: "Périmètre", options: Scope.allCases, selection: $scope) { $0.rawValue }
                if size != .compact, scope == .pac { SegmentPicker(label: "Vue", options: PacMode.allCases, selection: $mode) { $0.rawValue } }
            }
            switch scope {
            case .pac: HeatPumpEnergy()
            case .plugs: PlugsEnergy()
            case .all: AllEnergy()
            }
        }
    }
}

private func column(_ day: Day, _ segments: [Column.Segment]) -> Column {
    Column(id: day, label: Paris.dayMonth(day), title: Paris.shortDay(day), segments: segments)
}

private struct DailyCard: View {
    let title: String
    let columns: [Column]
    var options = EnergyPeriod.allCases
    @Binding var period: EnergyPeriod
    let isLoading: Bool

    var body: some View {
        Card(title, aside: { if !columns.isEmpty { TableButton { ColumnChart.table(title, columns, unit: "kWh") } } }) {
            ControlBar { SegmentPicker(label: "Période", options: options, selection: $period) { $0.label } }
            if columns.isEmpty {
                Placeholder(isLoading: isLoading, text: "Aucune consommation sur la période")
            } else {
                ColumnChart(columns: columns, unit: "kWh")
            }
        }
    }
}

private struct Placeholder: View {
    let isLoading: Bool
    let text: String

    var body: some View {
        ZStack { if isLoading { ProgressView() } else { Text(text).font(.subheadline).foregroundStyle(Theme.text3) } }.frame(maxWidth: .infinity).chartHeight(200)
    }
}

// MARK: - Pompe à chaleur

private struct HeatPumpEnergy: View {
    private enum Split: String, CaseIterable { case usage = "Par usage", tariff = "Par tarif" }

    @Environment(HouseStore.self) private var store
    @Environment(\.pageSize) private var size
    @AppStorage("energyMode") private var mode = PacMode.overview
    @AppStorage("energySplit") private var split = Split.usage
    @State private var period = EnergyPeriod.month
    @State private var energy = Query<[EnergyDay]>()
    @State private var outdoor = Query<Series>()

    var body: some View {
        // la portée du `VStack` garde les chargements actifs quel que soit l'état affiché
        VStack(spacing: 16) {
            if let e = energy.error { ErrorNote(error: e) }
            if energy.value?.isEmpty == true {
                EmptyCard(icon: "bolt.slash", title: "Aucune consommation reçue", text: "Atlantic publie les consommations avec un jour de décalage. Elles apparaîtront ici dès que la collecte en aura reçu.")
            } else {
                let totals = DayTotals.group(energy.value ?? [])
                let degreeDays = DegreeDays.of(outdoor.value?.points ?? [])
                hero(totals, degreeDays)
                if size == .compact { SegmentPicker(label: "Vue", options: PacMode.allCases, selection: $mode) { $0.rawValue } }
                if mode == .overview {
                    let periods = SegmentPicker(label: "Période", options: EnergyPeriod.allCases, selection: $period) { $0.label }
                    let splits = SegmentPicker(label: "Ventilation", options: Split.allCases, selection: $split) { $0.rawValue }
                    Columns(weights: [2, 1], stacked: size != .wide) {
                        Card("Consommation journalière", aside: { if !columns.isEmpty { TableButton { ColumnChart.table("Consommation journalière", columns, unit: "kWh") } } }) {
                            if size == .compact { periods } else { ControlBar { periods; splits } }
                            if columns.isEmpty { Placeholder(isLoading: energy.isLoading, text: "Aucune consommation sur la période") } else { ColumnChart(columns: columns, unit: "kWh", height: size == .compact ? 210 : 290) }
                            if size == .compact { splits }
                        }
                        MonthsCard(months: MonthTotal.group(totals))
                    }
                    Note("Atlantic fournit environ 32 jours glissants ; le dashboard les conserve au-delà.")
                } else {
                    let scatter = ScatterCard(points: ScatterPoint.all(totals, degreeDays, DayRange(store.day(daysAgo: 89), store.today)))
                    if size == .wide {
                        Columns {
                            PowerCard()
                            scatter
                        }
                        TariffCard()
                    } else {
                        PowerCard()
                        TariffCard()
                        scatter
                    }
                }
            }
        }
        .load(energy, store.today) { store, day in try await store.api.energy(from: Paris.shift(day, by: -364), to: day) }
        .load(outdoor, store.today) { store, _ in
            try await store.api.series("heat_pump", "outdoor_temperature", from: store.now - 90 * 86400, to: store.now, bucket: .day)
        }
    }

    private func hero(_ totals: [DayTotals], _ degreeDays: [Day: Double]) -> some View {
        let c = MonthComparison(totals)
        let cur = c?.current
        let eff = cur.flatMap { Efficiency(totals, degreeDays, $0.range) }
        let prevEff = cur.flatMap { Efficiency(totals, degreeDays, $0.range.previousMonth) }
        let prevMonth = cur.map { Paris.month($0.range.previousMonth.from, short: true) }
        return Hero(energy.value == nil ? "Lecture des consommations…" : Sentence.energy(c, current: eff, previous: prevEff), tint: Theme.blue) {} figures: {
            Figure(
                label: cur.map { "\(Paris.month($0.range.from, short: true).capitalizedFirst) (1–\(Int($0.range.to.suffix(2)) ?? 0))" } ?? "Mois en cours",
                value: cur.map { Format.kwh($0.kwh) } ?? "—", unit: "kWh",
                meta: cur.map { ($0.cost.map { "\(Format.euros($0)) estimés · " } ?? "") + "\(Format.kwh($0.kwh / Double(max($0.days, 1)))) kWh/jour" }
            )
            Figure(
                label: "Vs \(prevMonth ?? "mois précédent")", value: c?.change.map(Format.change) ?? "—",
                meta: c?.previous.map { "\(Format.kwh($0.kwh)) kWh \($0.range.label)" } ?? "mois précédent incomplet"
            )
            Figure(
                label: "Corrigé de la météo", value: eff.map { Format.number($0.kwhPerDegreeDay) } ?? "—", unit: "kWh/DJU",
                meta: eff == nil ? "pas assez de froid ou de relevés" : prevEff.flatMap { p in
                    p.kwhPerDegreeDay > 0 ? "\(Format.change(eff!.kwhPerDegreeDay / p.kwhPerDegreeDay - 1)) vs \(prevMonth ?? "")" : nil
                } ?? "pas de comparaison possible"
            )
            Figure(label: "Heures creuses", value: cur.flatMap { $0.kwh > 0 ? "\(Int(($0.offPeak / $0.kwh * 100).rounded()))" : nil } ?? "—", unit: "%", meta: "de la consommation du mois")
        }
    }

    private var columns: [Column] {
        // « Mois » = celui du résumé : le 1er, Atlantic n'a encore rien publié du mois qui commence
        let all = energy.value ?? []
        let range = period.range(endingOn: period == .month ? all.map(\.day).max() ?? store.today : store.today)
        let days = all.filter { range.contains($0.day) }
        let groups: [(id: String, label: String, color: Color, match: (EnergyDay) -> Bool)] = split == .usage
            ? [("1", "Chauffage", Theme.blue, { $0.category == 1 }), ("2", "Eau chaude", Theme.orange, { $0.category == 2 })]
            : [
                ("off_peak", "Heures creuses", Theme.green, { $0.tariff == "off_peak" }), ("peak", "Heures pleines", Theme.yellow, { $0.tariff == "peak" }),
                ("unknown", "Tarif inconnu", Theme.purple, { $0.tariff == "unknown" }),
            ]
        let used = groups.filter { days.contains(where: $0.match) }
        return Dictionary(grouping: days, by: \.day).sorted { $0.key < $1.key }.map { day, rows in
            column(day, used.map { g in .init(id: g.id, label: g.label, color: g.color, value: rows.filter(g.match).reduce(0) { $0 + $1.kwh }) })
        }
    }
}

private struct MonthsCard: View {
    let months: [MonthTotal]

    var body: some View {
        let top = months.map(\.kwh).max() ?? 1
        Card("Mois par mois") {
            ForEach(months.reversed()) { m in
                VStack(alignment: .leading, spacing: 5) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(Paris.month(m.month).capitalizedFirst).font(.subheadline.weight(.medium))
                        if m.status != .complete { Text(m.status == .current ? "en cours" : "incomplet").font(.caption).foregroundStyle(Theme.text3) }
                        Spacer()
                        Text("\(Format.kwh(m.kwh)) kWh").font(.subheadline.weight(.semibold)).monospacedDigit()
                    }
                    GeometryReader { geo in
                        HStack(spacing: 1) {
                            Theme.blue.frame(width: geo.size.width * m.heating / max(top, 1e-9))
                            Theme.orange.frame(width: max(geo.size.width * m.dhw / max(top, 1e-9) - 1, 0))
                        }
                        .clipShape(.rect(cornerRadius: 4))
                        .opacity(m.status == .complete ? 1 : 0.55)
                    }
                    .frame(height: 10)
                }
                .accessibilityElement(children: .combine)
            }
            FlowLayout(spacing: 14) {
                LegendItem(color: Theme.blue, label: "Chauffage")
                LegendItem(color: Theme.orange, label: "Eau chaude")
            }
        }
    }
}

private struct PowerCard: View {
    @Environment(HouseStore.self) private var store
    @Environment(\.pageSize) private var size
    @State private var daysAgo = 0
    @State private var power = Query<PowerDay>()

    var body: some View {
        let p = power.value
        VStack(spacing: 10) {
            if size == .compact { DayStepper(daysAgo: $daysAgo) }
            LineChartCard(
                "Puissance sur la journée", subtitle: peaks(p) ?? "Puissance moyenne entre deux relevés", unit: "kW",
                lines: (p?.series ?? []).map { ChartLine(id: $0.key, label: $0.label, color: $0.key == "dhw" ? Theme.orange : Theme.blue, runs: $0.runs) },
                domain: p.map { Interval($0.from, $0.to) }, step: true, fromZero: true, isLoading: power.isLoading, error: power.error,
                footnote: "Moyenne entre deux relevés des compteurs (environ 10 min). Un intervalle de plus d'une heure n'est pas réparti : la courbe reste vide."
            ) { if size != .compact { DayStepper(daysAgo: $daysAgo).frame(width: 220) } }
        }
        .load(power, store.day(daysAgo: daysAgo)) { store, day in try await store.api.power(day: day) }
    }

    private func peaks(_ p: PowerDay?) -> String? {
        let parts = (p?.series ?? []).compactMap { s in s.peakKw.map { "\(s.label.lowercased()) \(Format.quantity($0, "kW"))" } }
        return parts.isEmpty ? nil : "Pic : " + parts.joined(separator: ", ")
    }
}

private struct TariffCard: View {
    private enum Mode: String, CaseIterable { case day = "Par jour", hour = "Profil horaire" }

    @Environment(HouseStore.self) private var store
    @Environment(\.pageSize) private var size
    @State private var period = EnergyPeriod.month
    @State private var mode = Mode.day
    @State private var split = Query<TariffSplit?>()

    var body: some View {
        // 404 : plages d'heures creuses non configurées, la carte n'a pas de sens
        Group {
            if split.value.map({ $0 == nil }) != true {
                let s = split.value.flatMap { $0 }
                let columns = s.map(columns) ?? []
                Card(
                    "Chauffage : creuses et pleines", subtitle: s.map { "Heures creuses \($0.offPeakHours.map(OffPeak.label).joined(separator: " et "))" },
                    aside: { if !columns.isEmpty { TableButton { ColumnChart.table("Heures creuses et pleines", columns, unit: "kWh", head: mode == .day ? "Jour" : "Heure", newestFirst: mode == .day) } } }
                ) {
                    let modes = SegmentPicker(label: "Vue", options: Mode.allCases, selection: $mode) { $0.rawValue }
                    ControlBar {
                        SegmentPicker(label: "Période", options: EnergyPeriod.allCases, selection: $period) { $0.label }
                        if size != .compact { modes }
                    }
                    if let e = split.error { ErrorNote(error: e) }
                    if let s, s.offPeakShare != nil {
                        let t = s.totals
                        SplitBar(parts: [
                            .init(id: "o", label: "Creuses", color: Theme.green, value: t.offPeak, display: share(t.offPeak, s)),
                            .init(id: "p", label: "Pleines", color: Theme.yellow, value: t.peak, display: share(t.peak, s)),
                        ])
                        if t.unassigned > 0.05 { Note("\(Format.kwh(t.unassigned)) kWh non répartis (relevés trop espacés).") }
                        ColumnChart(columns: columns, unit: "kWh")
                        if size == .compact { modes }
                    } else {
                        Placeholder(isLoading: split.isLoading, text: "Aucun relevé du compteur sur la période")
                    }
                    Note("Compteur de la PAC, réparti au prorata du temps passé dans chaque plage. Il ne voit pas toute la consommation déclarée par Atlantic : l'écart porte surtout sur les heures pleines.")
                }
            }
        }
        .load(split, period) { store, p in
            let r = p.range(endingOn: store.today)
            return try await store.api.tariffSplit(from: r.from, to: r.to)
        }
    }

    private func share(_ v: Double, _ s: TariffSplit) -> String { "\(Format.kwh(v)) kWh · \(Int((v / (s.totals.offPeak + s.totals.peak) * 100).rounded())) %" }

    private func segments(_ off: Double, _ peak: Double) -> [Column.Segment] {
        [.init(id: "o", label: "Heures creuses", color: Theme.green, value: off), .init(id: "p", label: "Heures pleines", color: Theme.yellow, value: peak)]
    }

    private func columns(_ s: TariffSplit) -> [Column] {
        if mode == .day { return s.days.map { column($0.day, segments($0.offPeakKwh, $0.peakKwh)) } }
        let n = Double(max(s.days.count, 1))
        return s.hourly.map { Column(id: "\($0.hour)", label: "\($0.hour) h", title: "De \($0.hour) h à \($0.hour + 1) h, en moyenne", segments: segments($0.offPeakKwh / n, $0.peakKwh / n)) }
    }
}

/// Consommation de chauffage selon le froid : un point par jour, droite de tendance.
private struct ScatterCard: View {
    let points: [ScatterPoint]

    var body: some View {
        let fit = LinearFit(points)
        Card("Chauffage selon le froid", subtitle: "Un point par jour, 90 derniers jours", aside: { if !points.isEmpty { TableButton(table: table) } }) {
            if points.isEmpty {
                Placeholder(isLoading: false, text: "Pas encore assez de jours avec température et énergie")
            } else {
                Chart {
                    ForEach(points) { p in
                        PointMark(x: .value("Degrés-jours", p.degreeDays), y: .value("kWh", p.kwh)).foregroundStyle(p.recent ? Theme.orange : Theme.blue.opacity(0.6)).symbolSize(p.recent ? 60 : 36)
                            .accessibilityLabel(Paris.shortDay(p.day))
                    }
                    if let fit, let lo = points.map(\.degreeDays).min(), let hi = points.map(\.degreeDays).max() {
                        ForEach([lo, hi], id: \.self) { x in LineMark(x: .value("Degrés-jours", x), y: .value("kWh", fit.intercept + fit.slope * x)) }.foregroundStyle(Theme.text3).lineStyle(.init(lineWidth: 1.5, dash: [5, 4]))
                    }
                }
                .chartXAxisLabel("Degrés-jours (base 18 °C)")
                .chartYAxisLabel("kWh", position: .topLeading)
                .chartXAxis { AxisMarks { AxisGridLine().foregroundStyle(Theme.border); AxisValueLabel() } }
                .chartYAxis { AxisMarks(position: .leading) { AxisGridLine().foregroundStyle(Theme.border); AxisValueLabel() } }
                .chartHeight(230)
                FlowLayout(spacing: 14) {
                    LegendItem(color: Theme.orange, label: "7 derniers jours")
                    LegendItem(color: Theme.blue.opacity(0.6), label: "Avant")
                }
                if let fit { Note("Tendance : \(Format.number(fit.slope)) kWh de plus par degré-jour (R² \(Format.number(fit.r2))). Un point au-dessus de la droite a consommé plus que d'habitude pour ce froid.") }
            }
        }
    }

    private func table() -> DataTable {
        DataTable("Chauffage selon le froid", columns: ["Jour", "DJU", "kWh"], rows: points.reversed().map { [Paris.shortDay($0.day), Format.number($0.degreeDays), Format.number($0.kwh)] })
    }
}

// MARK: - Prises

private struct PlugData: Sendable {
    var rows: [PlugEnergyDay]
    var prices: Prices
}

private struct PlugInfo: Identifiable {
    var plug: Equipment
    var name: String
    var color: Color
    var id: String { plug.id }
}

private extension HouseStore {
    /// Prises ayant au moins un relevé, avec le nom de l'appareil alimenté et une couleur stable.
    func plugInfos(_ data: PlugData?) -> [PlugInfo] {
        let known = Set((data?.rows ?? []).map(\.plugId))
        return plugs.filter { known.contains($0.id) }.enumerated().map { PlugInfo(plug: $1, name: Plugs.name($1, equipment, assignments), color: Theme.plug($0)) }
    }

    func plugData() async throws -> PlugData {
        // deux mois et plus : le mois en cours et la même période du mois précédent
        async let rows = api.plugEnergy(from: day(daysAgo: 69), to: today)
        async let prices = api.prices()
        return try await PlugData(rows: rows, prices: prices)
    }
}

private func plugSegments(_ plugs: [PlugInfo], _ rows: [PlugEnergyDay], day: Day) -> [Column.Segment] {
    plugs.map { p in .init(id: p.id, label: p.name, color: p.color, value: rows.filter { $0.day == day && $0.plugId == p.id }.reduce(0) { $0 + $1.kwh }) }
}

private struct NoPlugs: View {
    let detected: Bool

    var body: some View {
        EmptyCard(
            icon: "powerplug", title: detected ? "Aucune consommation reçue" : "Aucune prise connectée",
            text: detected ? "L'énergie du jour de chaque prise apparaîtra ici après quelques relevés." : "Renseignez MEROSS_EMAIL et MEROSS_PASSWORD dans le fichier .env du serveur, puis redémarrez-le."
        )
    }
}

private struct PlugsEnergy: View {
    @Environment(HouseStore.self) private var store
    @Environment(\.pageSize) private var size
    @State private var period = EnergyPeriod.month
    @State private var query = Query<PlugData>()

    var body: some View {
        let data = query.value
        let plugs = store.plugInfos(data)
        let range = period.range(endingOn: store.today)
        let rows = (data?.rows ?? []).filter { range.contains($0.day) }
        VStack(spacing: 16) {
            if let e = query.error { ErrorNote(error: e) }
            if data != nil, plugs.isEmpty { NoPlugs(detected: !store.plugs.isEmpty) } else {
                hero(data, plugs, rows, range)
                Columns(stacked: size != .wide) {
                    HourlyCard(plugs: plugs)
                    DailyCard(title: "Consommation journalière", columns: Set(rows.map(\.day)).sorted().map { column($0, plugSegments(plugs, rows, day: $0)) }, options: [.month, .days31], period: $period, isLoading: query.isLoading)
                }
                perPlug(data, plugs, rows)
                Note("Seule l'énergie des appareils branchés sur une prise est mesurée. Les prix viennent des Réglages.")
            }
        }
        .load(query, store.today) { store, _ in try await store.plugData() }
    }

    private func hero(_ data: PlugData?, _ plugs: [PlugInfo], _ rows: [PlugEnergyDay], _ range: DayRange) -> some View {
        let total = PlugTotals(rows, data?.prices)
        let top = plugs.map { p in (p.name, rows.filter { $0.plugId == p.id }.reduce(0) { $0 + $1.kwh }) }.max { $0.1 < $1.1 }
        let prev = range.previousMonth
        let prevRows = (data?.rows ?? []).filter { prev.contains($0.day) }
        // comparaison seulement si chaque jour du mois précédent est connu
        let before = period == .month && Set(prevRows.map(\.day)).count == prev.count ? prevRows.reduce(0) { $0 + $1.kwh } : 0
        let sentence = data == nil ? "Lecture des consommations…" : total.kwh > 0 && top != nil
            ? "Vos appareils sur prise ont consommé \(Format.smallKwh(total.kwh)), dont \(Format.smallKwh(top!.1)) pour « \(top!.0) »." : "Aucune consommation de prise sur la période."
        return Hero(sentence, tint: Theme.blue) {} figures: {
            Figure(label: period == .month ? Paris.month(range.from, short: true).capitalizedFirst : "31 derniers jours", value: data == nil ? "—" : Format.kwh(total.kwh), unit: "kWh", meta: cost(total, data?.prices))
            Figure(
                label: "Vs mois précédent", value: before > 0 ? Format.change(total.kwh / before - 1) : "—",
                meta: before > 0 ? "\(Format.kwh(before)) kWh \(prev.label)" : period == .month ? "mois précédent incomplet" : "choisir « Mois »"
            )
            if let top, top.1 > 0 { Figure(label: "Plus gros consommateur", value: top.0, meta: "\(Format.smallKwh(top.1)) · \(Int((top.1 / total.kwh * 100).rounded())) % des prises") }
        }
    }

    private func cost(_ t: PlugTotals, _ prices: Prices?) -> String? {
        guard let prices else { return nil }
        guard let c = t.cost else { return prices.offPeak == nil && prices.peak == nil ? "prix du kWh à renseigner" : "coût non chiffrable" }
        return "\(Format.euros(c)) estimés" + (t.uncosted > 0.005 ? " · \(Format.kwh(t.uncosted)) kWh non chiffrés" : "")
    }

    private func perPlug(_ data: PlugData?, _ plugs: [PlugInfo], _ rows: [PlugEnergyDay]) -> some View {
        Card("Par appareil") {
            BalancedGrid(minimum: 240, spacing: size == .compact ? 12 : 28) { ForEach(plugs) { p in
                let t = PlugTotals(rows.filter { $0.plugId == p.id }, data?.prices)
                HStack {
                    Circle().fill(p.color).frame(width: 9, height: 9)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(p.name).font(.subheadline.weight(.medium))
                        if let w = Plugs.readings(p.plug, store.index).power { Text("\(Format.watts(w)) W en ce moment").font(.caption).foregroundStyle(Theme.text3) }
                    }
                    Spacer()
                    VStack(alignment: .trailing, spacing: 1) {
                        Text(Format.smallKwh(t.kwh)).font(.subheadline.weight(.semibold))
                        Text(t.cost.map(Format.euros) ?? "—").font(.caption).foregroundStyle(Theme.text3)
                    }
                    .monospacedDigit()
                }
                .accessibilityElement(children: .combine)
            } }
        }
    }
}

private struct HourlyCard: View {
    @Environment(HouseStore.self) private var store
    let plugs: [PlugInfo]
    @State private var daysAgo = 0
    @State private var hours = Query<[PlugEnergyHours]>()

    var body: some View {
        let data = hours.value ?? []
        let columns = (0..<24).map { h in
            Column(id: "\(h)", label: "\(h) h", title: "De \(h) h à \(h + 1) h", segments: plugs.map { p in
                .init(id: p.id, label: p.name, color: p.color, value: (data.first { $0.plugId == p.id }?.hoursKwh[safe: h] ?? 0) * 1000)
            })
        }
        let empty = columns.allSatisfy { $0.total == 0 }
        let unassigned = data.reduce(0) { $0 + $1.unassignedKwh }
        Card("Consommation par heure", aside: { if !empty { TableButton { ColumnChart.table("Consommation par heure", columns, unit: "Wh", head: "Heure", newestFirst: false) } } }) {
            ControlBar { DayStepper(daysAgo: $daysAgo) }
            if let e = hours.error { ErrorNote(error: e) }
            if empty {
                Placeholder(isLoading: hours.isLoading, text: unassigned > 0 ? "Consommation impossible à placer dans les heures" : "Aucune consommation ce jour-là")
            } else {
                ColumnChart(columns: columns, unit: "Wh")
            }
            if unassigned >= 0.001 { Note("\(Format.quantity(unassigned * 1000, "Wh")) non placés dans une heure (relevés trop espacés).") }
        }
        .load(hours, store.day(daysAgo: daysAgo)) { store, day in try await store.api.plugEnergyHourly(day: day) }
    }
}

private extension Array {
    subscript(safe i: Int) -> Element? { indices.contains(i) ? self[i] : nil }
}

// MARK: - Tout

private struct AllEnergy: View {
    @Environment(HouseStore.self) private var store
    @Environment(\.pageSize) private var size
    @State private var period = EnergyPeriod.month
    @State private var plugQuery = Query<PlugData>()
    @State private var energy = Query<[EnergyDay]>()

    var body: some View {
        let totals = DayTotals.group(energy.value ?? [])
        let plugs = store.plugInfos(plugQuery.value)
        // le dernier jour publié par Atlantic borne les deux sources : les prises, plus fraîches, ne gonflent pas le total
        let range = period.range(endingOn: totals.last?.day ?? store.today)
        let pac = PeriodTotal(totals, range)
        let rows = (plugQuery.value?.rows ?? []).filter { range.contains($0.day) }
        let plugTotal = PlugTotals(rows, plugQuery.value?.prices)
        let sum = pac.kwh + plugTotal.kwh
        let share = { (v: Double) in "\(sum > 0 ? Int((v / sum * 100).rounded()) : 0) %" }
        let pending = energy.value == nil || plugQuery.value == nil
        let parts: [SplitBar.Part] = [("1", "Chauffage", Theme.blue, pac.heating), ("2", "Eau chaude", Theme.orange, pac.dhw)].map { .init(id: $0.0, label: $0.1, color: $0.2, value: $0.3, display: "\(Format.kwh($0.3)) kWh") }
            + plugs.map { p in
                let v = rows.filter { $0.plugId == p.id }.reduce(0) { $0 + $1.kwh }
                return .init(id: p.id, label: p.name, color: p.color, value: v, display: "\(Format.kwh(v)) kWh")
            }
        VStack(spacing: 16) {
            if let e = energy.error ?? plugQuery.error { ErrorNote(error: e) }
            if !pending, totals.isEmpty, plugs.isEmpty { NoPlugs(detected: !store.plugs.isEmpty) } else {
                Hero(
                    pending ? "Lecture des consommations…" : sum > 0
                        ? "\(range.label.capitalizedFirst), la pompe à chaleur représente \(share(pac.kwh)) de ce que vous mesurez, les appareils sur prise \(share(plugTotal.kwh))." : "Aucune consommation sur la période.",
                    tint: Theme.blue
                ) {} figures: {
                    Figure(
                        label: "Total mesuré", value: pending ? "—" : Format.kwh(sum), unit: "kWh",
                        meta: pac.cost.flatMap { a in plugTotal.cost.map { "\(Format.euros(a + $0)) estimés" } } ?? range.label
                    )
                    Figure(label: "Pompe à chaleur", value: pending ? "—" : Format.kwh(pac.kwh), unit: "kWh", meta: "\(share(pac.kwh)) · \(pac.cost.map { "\(Format.euros($0)) (Atlantic)" } ?? "coût inconnu")")
                    Figure(label: "Sur prise", value: pending ? "—" : Format.kwh(plugTotal.kwh), unit: "kWh", meta: "\(share(plugTotal.kwh)) · \(plugTotal.cost.map(Format.euros) ?? "coût non chiffré")")
                }
                Columns(weights: [1, 2.2], stacked: size != .wide) {
                    Card("Répartition mesurée") { SplitBar(parts: parts, listed: size == .wide) }
                    DailyCard(
                        title: "Consommation journalière", columns: Set(rows.map(\.day) + totals.map(\.day).filter(range.contains)).sorted().map { day in
                            let t = totals.first { $0.day == day }
                            return column(day, [
                                .init(id: "1", label: "Chauffage", color: Theme.blue, value: t?.heating ?? 0), .init(id: "2", label: "Eau chaude", color: Theme.orange, value: t?.dhw ?? 0),
                            ] + plugSegments(plugs, rows, day: day))
                        }, options: [.month, .days31], period: $period, isLoading: pending
                    )
                }
                Note("Ce n'est pas la consommation totale de la maison : seuls la pompe à chaleur (Atlantic) et les appareils branchés sur une prise sont mesurés. Les jours s'arrêtent à la dernière publication d'Atlantic.")
            }
        }
        .load(energy, store.today) { store, day in try await store.api.energy(from: Paris.shift(day, by: -62), to: day) }
        .load(plugQuery, store.today) { store, _ in try await store.plugData() }
    }
}
