import Charts
import MaisonKit
import SwiftUI

struct ChartLine: Identifiable {
    var id: String
    var label: String
    var color: Color
    var dashed = false
    var runs: [[Sample]]

    init(id: String, label: String, color: Color, dashed: Bool = false, runs: [[Sample]]) {
        self.id = id
        self.label = label
        self.color = color
        self.dashed = dashed
        self.runs = runs
    }

    init(_ s: Series, label: String? = nil, color: Color? = nil) {
        self.init(id: "\(s.equipment)/\(s.metric)", label: label ?? s.label, color: color ?? Theme.metric(s.metric), dashed: Theme.isSetpoint(s.metric), runs: s.runs)
    }

    /// Mesure la plus proche d'un instant, à `tolerance` près ; rien dans un trou.
    func value(at t: Epoch, tolerance: Int, step: Bool) -> Double? {
        if step { return runs.first { $0.first!.time <= t && t <= $0.last!.time }?.last { $0.time <= t }?.value }
        return runs.joined().min { abs($0.time - t) < abs($1.time - t) }.flatMap { abs($0.time - t) <= tolerance ? $0.value : nil }
    }
}

/// Courbes d'une même unité : un seul axe, trous hachurés jamais interpolés, bandes de fond, lecture au doigt, tableau.
struct LineChartCard<Aside: View>: View {
    let title: String
    var subtitle: String?
    let unit: String
    let lines: [ChartLine]
    var domain: Interval?
    var gaps: [Interval] = []
    var bands: [Interval] = []
    var bandColor = Theme.bandInk
    var bandLabel: String?
    var step = false
    var fromZero = false
    var height: CGFloat = 220
    var isLoading = false
    var error: APIError?
    var footnote: String?
    let aside: Aside

    @State private var selection: Date?

    init(
        _ title: String, subtitle: String? = nil, unit: String, lines: [ChartLine], domain: Interval? = nil, gaps: [Interval] = [],
        bands: [Interval] = [], bandColor: Color = Theme.bandInk, bandLabel: String? = nil, step: Bool = false, fromZero: Bool = false,
        height: CGFloat = 220, isLoading: Bool = false, error: APIError? = nil, footnote: String? = nil, @ViewBuilder aside: () -> Aside = { EmptyView() }
    ) {
        self.title = title
        self.subtitle = subtitle
        self.unit = unit
        self.lines = lines
        self.domain = domain
        self.gaps = gaps
        self.bands = bands
        self.bandColor = bandColor
        self.bandLabel = bandLabel
        self.step = step
        self.fromZero = fromZero
        self.height = height
        self.isLoading = isLoading
        self.error = error
        self.footnote = footnote
        self.aside = aside()
    }

    private struct Run: Identifiable {
        var id: String
        var line: ChartLine
        var samples: [Sample]
    }

    private var runs: [Run] {
        lines.flatMap { l in l.runs.enumerated().map { Run(id: "\(l.id)#\($0)", line: l, samples: $1) } }
    }

    private var extent: Interval {
        if let domain { return domain }
        let t = lines.flatMap { $0.runs.joined().map(\.time) }
        return Interval(t.min() ?? 0, max(t.max() ?? 1, (t.min() ?? 0) + 1))
    }

    private var yDomain: ClosedRange<Double> {
        let v = lines.flatMap { $0.runs.joined().map(\.value) }
        guard let lo = v.min(), let hi = v.max() else { return 0...1 }
        let pad = max((hi - lo) * 0.08, unit == "°C" ? 0.5 : abs(hi) * 0.02, 0.01)
        return (fromZero ? 0 : lo - pad)...(hi + pad)
    }

    private var isEmpty: Bool { lines.allSatisfy { $0.runs.isEmpty } }

    var body: some View {
        Card(title, subtitle: subtitle) {
            HStack(spacing: 12) {
                aside
                if !isEmpty { TableButton(table: table) }
            }
        } content: {
            if let error { ErrorNote(error: error) }
            if isEmpty {
                ZStack {
                    if isLoading { ProgressView() } else if error == nil { Text("Aucune mesure sur la période").font(.subheadline).foregroundStyle(Theme.text3) }
                }
                .frame(maxWidth: .infinity).chartHeight(height)
            } else {
                chart.chartHeight(height).opacity(isLoading ? 0.45 : 1)
                legend
            }
            if let footnote { Note(footnote) }
        }
    }

    private var chart: some View {
        Chart {
            ForEach(runs) { run in
                ForEach(run.samples, id: \.time) { s in
                    LineMark(x: .value("Heure", Date(epoch: s.time)), y: .value(unit, s.value), series: .value("Suite", run.id))
                        .foregroundStyle(run.line.color)
                        .lineStyle(.init(lineWidth: 2, lineCap: .round, lineJoin: .round, dash: run.line.dashed ? [5, 5] : []))
                        .interpolationMethod(step ? .stepEnd : .linear)
                    if step {
                        AreaMark(x: .value("Heure", Date(epoch: s.time)), y: .value(unit, s.value), series: .value("Suite", run.id), stacking: .unstacked)
                            .foregroundStyle(run.line.color.opacity(0.18))
                            .interpolationMethod(.stepEnd)
                    }
                }
                if run.samples.count == 1 {
                    PointMark(x: .value("Heure", Date(epoch: run.samples[0].time)), y: .value(unit, run.samples[0].value))
                        .foregroundStyle(run.line.color).symbolSize(20)
                }
            }
            if let selection {
                RuleMark(x: .value("Lecture", selection)).foregroundStyle(Theme.text3).lineStyle(.init(lineWidth: 1))
                ForEach(lines) { l in
                    if let v = value(l, at: selection) {
                        PointMark(x: .value("Lecture", selection), y: .value(unit, v)).foregroundStyle(l.color).symbolSize(45)
                    }
                }
            }
        }
        .chartXScale(domain: Date(epoch: extent.start)...Date(epoch: extent.end))
        .chartYScale(domain: yDomain)
        .chartXAxis {
            AxisMarks(values: ticks) { v in
                AxisGridLine().foregroundStyle(Theme.border)
                AxisValueLabel(anchor: .top) { if let d = v.as(Date.self) { Text(tickLabel(d.epoch)) } }
            }
        }
        .chartYAxis {
            AxisMarks(position: .leading, values: .automatic(desiredCount: 4)) { v in
                AxisGridLine().foregroundStyle(Theme.border)
                AxisValueLabel { if let n = v.as(Double.self) { Text(Format.number(n, unit: unit)) } }
            }
        }
        .chartBackground { proxy in
            GeometryReader { geo in
                if let plot = proxy.plotFrame.map({ geo[$0] }) {
                    ForEach(bands, id: \.self) { b in
                        zone(b, proxy, plot) { Hatch(color: bandColor) }
                    }
                    ForEach(gaps, id: \.self) { g in
                        zone(g, proxy, plot) { Hatch(color: Theme.gapInk, spacing: 6) }
                    }
                }
            }
        }
        .chartXSelection(value: $selection)
        .accessibilityLabel(title)
    }

    @ViewBuilder private func zone(_ i: Interval, _ proxy: ChartProxy, _ plot: CGRect, @ViewBuilder fill: () -> some View) -> some View {
        let from = max(i.start, extent.start), to = min(i.end, extent.end)
        if to > from, let a = proxy.position(forX: Date(epoch: from)), let b = proxy.position(forX: Date(epoch: to)) {
            fill().frame(width: max(b - a, 2), height: plot.height).offset(x: plot.minX + a, y: plot.minY)
        }
    }

    private var legend: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let selection { Text(Format.dateTime(selection.epoch)).font(.footnote.weight(.semibold)).monospacedDigit() }
            FlowLayout(spacing: 14, lineSpacing: 6) {
                ForEach(lines) { l in
                    LegendItem(color: l.color, label: l.label, value: selection.map { s in value(l, at: s).map { Format.quantity($0, unit) } ?? "—" }, dashed: l.dashed)
                }
                if let bandLabel, !bands.isEmpty { swatch(bandColor, bandLabel) }
                if !gaps.isEmpty { swatch(Theme.gapInk, "Pas de donnée") }
            }
        }
    }

    private func swatch(_ color: Color, _ label: String) -> some View {
        HStack(spacing: 6) {
            Hatch(color: color, spacing: 5).frame(width: 18, height: 11).clipShape(.rect(cornerRadius: 3))
            Text(label).font(.footnote).foregroundStyle(Theme.text2)
        }
    }

    private func value(_ line: ChartLine, at date: Date) -> Double? {
        line.value(at: date.epoch, tolerance: max((extent.end - extent.start) / 60, 600), step: step)
    }

    // MARK: Axe du temps, en heure de Paris

    private var days: Int { Int((Double(extent.duration) / 86400).rounded()) }

    private var ticks: [Date] {
        let first = Paris.day(extent.start)
        let last = max(days, 1) + 1
        let values: [Epoch] = days <= 1
            ? (0...last).flatMap { d in [0, 6, 12, 18].map { Paris.epoch(Paris.shift(first, by: d), minutes: $0 * 60) } }
            : stride(from: 0, through: last, by: max(days / 5, 1)).map { Paris.epoch(Paris.shift(first, by: $0)) }
        return values.filter { extent.start <= $0 && $0 <= extent.end }.map(Date.init(epoch:))
    }

    private func tickLabel(_ t: Epoch) -> String {
        let c = Paris.clock(t)
        return days > 1 || (c == "00:00" && t != extent.start && t != extent.end) ? Paris.dayMonth(Paris.day(t)) : "\(Paris.hour(t)) h"
    }

    private func table() -> DataTable {
        let times = Set(lines.flatMap { $0.runs.joined().map(\.time) }).sorted(by: >)
        let values = lines.map { Dictionary($0.runs.joined().map { ($0.time, $0.value) }, uniquingKeysWith: { a, _ in a }) }
        return DataTable(
            title, columns: ["Date"] + lines.map { "\($0.label) (\(unit))" },
            rows: times.map { t in [Format.dateTime(t)] + values.map { v in v[t].map { Format.number($0, unit: unit) } ?? "—" } }
        )
    }
}

extension LineChartCard {
    /// Courbes venant de l'API, avec leurs trous.
    init(
        _ title: String, subtitle: String? = nil, query: Query<SeriesData>, lines: ((Series) -> ChartLine)? = nil, bands: [Interval] = [],
        bandColor: Color = Theme.bandInk, bandLabel: String? = nil, step: Bool = false, fromZero: Bool = false, height: CGFloat = 220,
        @ViewBuilder aside: () -> Aside = { EmptyView() }
    ) {
        let data = query.value
        self.init(
            title, subtitle: subtitle, unit: data?.series.first?.unit ?? "", lines: (data?.series ?? []).map(lines ?? { ChartLine($0) }), domain: data?.range,
            gaps: data.map { $0.series.mergedGaps(from: $0.range.start, to: $0.range.end) } ?? [],
            bands: bands, bandColor: bandColor, bandLabel: bandLabel, step: step, fromZero: fromZero, height: height,
            isLoading: query.isLoading, error: query.error, aside: aside
        )
    }
}

/// Séries et période pour laquelle elles ont été demandées.
struct SeriesData: Sendable {
    var series: [Series]
    var range: Interval

    func filtered(_ isIncluded: (Series) -> Bool) -> [Series] { series.filter(isIncluded) }
}

enum Period: String, CaseIterable, Hashable {
    case day, week, month, year

    static let short: [Period] = [.day, .week, .month]

    var label: String {
        switch self {
        case .day: "24 h"
        case .week: "7 jours"
        case .month: "30 jours"
        case .year: "1 an"
        }
    }

    private var days: Int {
        switch self {
        case .day: 1
        case .week: 7
        case .month: 30
        case .year: 365
        }
    }

    var bucket: BucketSize {
        switch self {
        case .day: .fiveMinutes
        case .week, .month: .hour
        case .year: .day
        }
    }

    func range(now: Epoch) -> Interval { Interval(now - days * 86400, now) }
}

extension HouseStore {
    func series(_ requests: [(equipment: String, metric: String)], _ period: Period) async throws -> SeriesData {
        let range = period.range(now: now)
        return SeriesData(series: try await api.series(requests, from: range.start, to: range.end, bucket: period.bucket), range: range)
    }
}

/// Période dans l'en-tête de la carte qu'elle règle, sur un grand écran (sur téléphone, le choix est au-dessus).
struct PeriodAside: View {
    @Environment(\.pageSize) private var size
    @Binding var period: Period

    var body: some View { if size != .compact { SegmentPicker($period).frame(width: 230) } }
}

/// Choix de période, en segments.
struct SegmentPicker<Value: Hashable>: View {
    let label: String
    let options: [Value]
    @Binding var selection: Value
    let title: (Value) -> String

    var body: some View {
        Picker(label, selection: $selection) { ForEach(options, id: \.self) { Text(title($0)).tag($0) } }
            .pickerStyle(.segmented)
            // le nom reste lu par VoiceOver ; macOS l'afficherait à gauche
            .labelsHidden()
            .buttonSizing(.flexible)
    }
}

extension SegmentPicker where Value == Period {
    init(_ selection: Binding<Period>, options: [Period] = Period.short) {
        self.init(label: "Période", options: options, selection: selection) { $0.label }
    }
}
