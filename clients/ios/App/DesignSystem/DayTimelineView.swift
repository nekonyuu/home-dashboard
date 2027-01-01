import MaisonKit
import SwiftUI

/// « Le fil de la journée » : chauffe, eau chaude, appareils et températures sur le même axe de 0 h à 24 h.
struct DayTimelineView: View {
    let timeline: DayTimeline

    var body: some View {
        Card("Le fil de la journée", aside: { TableButton(table: table) }) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 0) {
                    ForEach([0, 6, 12, 18, 24], id: \.self) { h in
                        Text("\(h) h").fixedSize()
                        if h < 24 { Spacer(minLength: 0) }
                    }
                }
                .font(.caption)
                .foregroundStyle(Theme.text3)
                .accessibilityHidden(true)

                ForEach(timeline.lanes) { lane($0) }
                temperatures
                FlowLayout(spacing: 14, lineSpacing: 6) {
                    ForEach(timeline.lines) { l in
                        LegendItem(color: Theme.metric(l.id), label: l.label, value: l.runs.last?.last.map { Format.celsius($0.value) })
                    }
                    if !timeline.offPeak.isEmpty { swatch(Theme.bandInk, "Heures creuses") }
                    if !timeline.gaps.isEmpty { swatch(Theme.gapInk, "Pas de donnée") }
                }
            }
        }
    }

    private func swatch(_ color: Color, _ label: String) -> some View {
        HStack(spacing: 6) {
            Hatch(color: color, spacing: 5).frame(width: 18, height: 11).clipShape(.rect(cornerRadius: 3))
            Text(label).font(.footnote).foregroundStyle(Theme.text2)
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
                track(geo.size) {
                    ForEach(lane.segments, id: \.self) { s in
                        RoundedRectangle(cornerRadius: 5).fill(color(lane)).frame(width: width(s, geo.size.width), height: 16).offset(x: x(s.start, geo.size.width), y: 4)
                    }
                    if let p = lane.planned {
                        RoundedRectangle(cornerRadius: 5).strokeBorder(color(lane), style: .init(lineWidth: 1.5, dash: [4, 3]))
                            .frame(width: width(p, geo.size.width), height: 16).offset(x: x(p.start, geo.size.width), y: 4)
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
                track(geo.size) {
                    Canvas { ctx, size in
                        for l in timeline.lines {
                            for run in l.runs {
                                let points = run.map { CGPoint(x: x($0.time, size.width), y: size.height * (1 - ($0.value - lo) / (hi - lo))) }
                                ctx.stroke(Path { $0.addLines(points) }, with: .color(Theme.metric(l.id)), style: .init(lineWidth: 2, lineCap: .round, lineJoin: .round))
                            }
                        }
                    }
                }
            }
            .frame(height: 92)
            .overlay(alignment: .topLeading) { scale(hi - 1) }
            .overlay(alignment: .bottomLeading) { scale(lo + 1) }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Températures de la journée, entre \(Format.celsius(lo + 1)) et \(Format.celsius(hi - 1))")
    }

    private func scale(_ v: Double) -> some View {
        Text(Format.wholeDegrees(v)).font(.caption2).foregroundStyle(Theme.text3).padding(.horizontal, 6).padding(.vertical, 3)
    }

    private func track(_ size: CGSize, @ViewBuilder content: () -> some View) -> some View {
        ZStack(alignment: .topLeading) {
            Theme.surface2
            ForEach(timeline.offPeak, id: \.self) { b in
                Hatch(color: Theme.bandInk).frame(width: width(b, size.width), height: size.height).offset(x: x(b.start, size.width))
            }
            ForEach(timeline.gaps, id: \.self) { g in
                Hatch(color: Theme.gapInk, spacing: 6).frame(width: width(g, size.width), height: size.height).offset(x: x(g.start, size.width))
            }
            content()
            Theme.text.frame(width: 2, height: size.height).offset(x: x(timeline.now, size.width) - 1)
        }
        .frame(width: size.width, height: size.height, alignment: .topLeading)
        .clipShape(.rect(cornerRadius: 7))
    }

    private func x(_ t: Epoch, _ width: CGFloat) -> CGFloat {
        width * CGFloat(min(max(Double(t - timeline.from) / Double(timeline.to - timeline.from), 0), 1))
    }

    private func width(_ i: Interval, _ total: CGFloat) -> CGFloat { max(x(i.end, total) - x(i.start, total), 2) }

    private func table() -> DataTable {
        DataTable("Le fil de la journée", columns: ["Quoi", "Début", "Fin"], rows: timeline.lanes.flatMap { l in
            l.segments.map { [l.label, Paris.clock($0.start), $0.end >= timeline.now ? "en cours" : Paris.clock($0.end)] }
        })
    }
}
