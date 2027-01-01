import MaisonKit
import SwiftUI

/// « Le fil de la journée » : chauffe, eau chaude, appareils et températures sur le même axe de 0 h à 24 h.
struct DayTimelineView: View {
    let timeline: DayTimeline
    private var axis: DayAxis { DayAxis(from: timeline.from, to: timeline.to, now: timeline.now) }

    var body: some View {
        Card("Le fil de la journée", aside: { TableButton(table: table) }) {
            VStack(alignment: .leading, spacing: 10) {
                DayHours()
                ForEach(timeline.lanes) { lane($0) }
                temperatures
                FlowLayout(spacing: 14, lineSpacing: 6) {
                    ForEach(timeline.lines) { l in
                        LegendItem(color: Theme.metric(l.id), label: l.label, value: l.runs.last?.last.map { Format.celsius($0.value) })
                    }
                    if !timeline.offPeak.isEmpty { HatchLegend(color: Theme.bandInk, label: "Heures creuses") }
                    if !timeline.gaps.isEmpty { HatchLegend(color: Theme.gapInk, label: "Pas de donnée") }
                }
            }
        }
    }

    private func color(_ lane: DayTimeline.Lane) -> Color {
        switch lane.id {
        case "heating": Theme.blue
        case "dhw": Theme.orange
        default: Theme.purple
        }
    }

    private func lane(_ lane: DayTimeline.Lane) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 7) {
                Circle().fill(color(lane)).frame(width: 8, height: 8)
                Text(lane.label).font(.footnote.weight(.semibold))
                Spacer()
                if let note = lane.note { Text(note).font(.caption.weight(.semibold)).foregroundStyle(Theme.text2).monospacedDigit() }
            }
            GeometryReader { geo in
                DayTrack(axis: axis, offPeak: timeline.offPeak, gaps: timeline.gaps) {
                    ForEach(lane.segments, id: \.self) { s in
                        RoundedRectangle(cornerRadius: 5).fill(color(lane)).frame(width: axis.width(s, geo.size.width), height: 16).offset(x: axis.x(s.start, geo.size.width), y: 4)
                    }
                    if let p = lane.planned {
                        RoundedRectangle(cornerRadius: 5).strokeBorder(color(lane), style: .init(lineWidth: 1.5, dash: [4, 3]))
                            .frame(width: axis.width(p, geo.size.width), height: 16).offset(x: axis.x(p.start, geo.size.width), y: 4)
                    }
                }
            }
            .frame(height: 24)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(lane.label)
        .accessibilityValue(lane.segments.isEmpty ? "aucune activité" : lane.segments.map { "de \(Paris.clock($0.start)) à \(Paris.clock($0.end))" }.joined(separator: ", "))
    }

    private var temperatures: some View {
        let values = timeline.lines.flatMap { $0.runs.joined().map(\.value) }
        let lo = (values.min() ?? 0) - 1, hi = (values.max() ?? 1) + 1
        return VStack(alignment: .leading, spacing: 5) {
            Text("Températures").font(.footnote.weight(.semibold))
            GeometryReader { geo in
                DayTrack(axis: axis, offPeak: timeline.offPeak, gaps: timeline.gaps) {
                    Canvas { ctx, size in
                        for l in timeline.lines {
                            for run in l.runs {
                                let points = run.map { CGPoint(x: axis.x($0.time, size.width), y: size.height * (1 - ($0.value - lo) / (hi - lo))) }
                                ctx.stroke(Path { $0.addLines(points) }, with: .color(Theme.metric(l.id)), style: .init(lineWidth: 2, lineCap: .round, lineJoin: .round))
                            }
                        }
                    }
                }
            }
            .chartHeight(92)
            .overlay(alignment: .topLeading) { scale(hi - 1) }
            .overlay(alignment: .bottomLeading) { scale(lo + 1) }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Températures de la journée, entre \(Format.celsius(lo + 1)) et \(Format.celsius(hi - 1))")
    }

    private func scale(_ v: Double) -> some View {
        Text(Format.wholeDegrees(v)).font(.caption2).foregroundStyle(Theme.text3).padding(.horizontal, 6).padding(.vertical, 3)
    }

    private func table() -> DataTable {
        DataTable("Le fil de la journée", columns: ["Quoi", "Début", "Fin"], rows: timeline.lanes.flatMap { l in
            l.segments.map { [l.label, Paris.clock($0.start), $0.end >= timeline.now ? "en cours" : Paris.clock($0.end)] }
        })
    }
}

// MARK: - Consommation

/// « Consommation du jour » : même axe, une ligne par poste et une barre par heure. Chaque ligne a sa propre échelle (le
/// chauffage écraserait les prises) : la frise dit quand, le total de la ligne dit combien.
struct DayConsumptionView<Footer: View>: View {
    let consumption: DayConsumption
    let axis: DayAxis
    var offPeak: [Interval] = []
    @ViewBuilder var footer: Footer

    var body: some View {
        Card("Consommation du jour", aside: { TableButton(table: table) }) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                BigValue(value: Format.kwh(consumption.kwh), unit: "kWh")
                Text(consumption.partial ? "au moins, depuis minuit" : "depuis minuit").font(.subheadline).foregroundStyle(Theme.text3)
            }
            VStack(alignment: .leading, spacing: 10) {
                DayHours()
                ForEach(consumption.lanes) { lane($0) }
                FlowLayout(spacing: 14, lineSpacing: 6) {
                    if !offPeak.isEmpty { HatchLegend(color: Theme.bandInk, label: "Heures creuses") }
                    if consumption.partial { HatchLegend(color: Theme.gapInk, label: "Énergie non répartie") }
                    if consumption.lanes.count > 1 { Text("Hauteurs propres à chaque ligne").font(.footnote).foregroundStyle(Theme.text3) }
                }
            }
            footer
        }
    }

    private func color(_ lane: DayConsumption.Lane) -> Color {
        switch lane.source {
        case .heating: Theme.blue
        case .dhw: Theme.orange
        case .plug(let rank): Theme.plug(rank)
        }
    }

    private func lane(_ lane: DayConsumption.Lane) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 7) {
                Circle().fill(color(lane)).frame(width: 8, height: 8)
                Text(lane.label).font(.footnote.weight(.semibold))
                Spacer()
                Text(lane.total).font(.footnote.weight(.semibold)).foregroundStyle(Theme.text2).monospacedDigit()
            }
            GeometryReader { geo in
                DayTrack(axis: axis, offPeak: offPeak, gaps: lane.unknown) {
                    ForEach(lane.hours.filter { $0.kwh > 0 }, id: \.interval) { h in
                        let height = max(geo.size.height * 0.88 * h.kwh / lane.peak, 2)
                        UnevenRoundedRectangle(topLeadingRadius: 3, topTrailingRadius: 3).fill(color(lane))
                            .frame(width: max(axis.width(h.interval, geo.size.width) - 1, 1), height: height)
                            .offset(x: axis.x(h.interval.start, geo.size.width), y: geo.size.height - height)
                    }
                }
            }
            .chartHeight(30)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(lane.label)
        .accessibilityValue(lane.total)
    }

    private func table() -> DataTable {
        let lanes = consumption.lanes
        let hours = lanes.first?.hours.indices.filter { i in lanes.contains { $0.hours[i].kwh > 0 } } ?? []
        return DataTable("Consommation du jour", columns: ["Heure"] + lanes.map(\.label), rows: hours.map { i in
            ["\(Paris.hour(lanes[0].hours[i].interval.start)) h"] + lanes.map { l in
                let h = l.hours[i]
                let unknown = h.kwh == 0 && l.unknown.contains { $0.start < h.interval.end && $0.end > h.interval.start }
                return unknown ? "—" : Format.smallKwh(h.kwh)
            }
        } + [["Total"] + lanes.map(\.total)])
    }
}

// MARK: - Parties communes

/// Position d'un instant sur une journée de 0 h à 24 h.
struct DayAxis {
    var from: Epoch
    var to: Epoch
    var now: Epoch

    func x(_ t: Epoch, _ width: CGFloat) -> CGFloat { width * CGFloat(min(max(Double(t - from) / Double(to - from), 0), 1)) }
    func width(_ i: Interval, _ total: CGFloat) -> CGFloat { max(x(i.end, total) - x(i.start, total), 2) }
}

extension DayAxis {
    init(now: Epoch) {
        let day = Paris.day(now)
        self.init(from: Paris.epoch(day), to: Paris.epoch(Paris.shift(day, by: 1)), now: now)
    }
}

/// Graduations 0 h à 24 h.
private struct DayHours: View {
    var body: some View {
        HStack(spacing: 0) {
            ForEach([0, 6, 12, 18, 24], id: \.self) { h in
                Text("\(h) h").fixedSize()
                if h < 24 { Spacer(minLength: 0) }
            }
        }
        .font(.caption)
        .foregroundStyle(Theme.text3)
        .accessibilityHidden(true)
    }
}

private struct HatchLegend: View {
    let color: Color
    let label: String

    var body: some View {
        HStack(spacing: 6) {
            Hatch(color: color, spacing: 5).frame(width: 18, height: 11).clipShape(.rect(cornerRadius: 3))
            Text(label).font(.footnote).foregroundStyle(Theme.text2)
        }
    }
}

/// Fond d'une ligne : heures creuses, périodes inconnues, repère « maintenant ».
private struct DayTrack<Content: View>: View {
    let axis: DayAxis
    let offPeak: [Interval]
    let gaps: [Interval]
    @ViewBuilder var content: Content

    var body: some View {
        GeometryReader { geo in
            let size = geo.size
            ZStack(alignment: .topLeading) {
                Theme.surface2
                ForEach(offPeak, id: \.self) { b in
                    Hatch(color: Theme.bandInk).frame(width: axis.width(b, size.width), height: size.height).offset(x: axis.x(b.start, size.width))
                }
                ForEach(gaps, id: \.self) { g in
                    Hatch(color: Theme.gapInk, spacing: 6).frame(width: axis.width(g, size.width), height: size.height).offset(x: axis.x(g.start, size.width))
                }
                content
                Theme.text.frame(width: 2, height: size.height).offset(x: axis.x(axis.now, size.width) - 1)
            }
            .frame(width: size.width, height: size.height, alignment: .topLeading)
            .clipShape(.rect(cornerRadius: 7))
        }
    }
}
