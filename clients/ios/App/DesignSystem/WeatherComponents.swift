import MaisonKit
import SwiftUI

extension Sky {
    func symbol(night: Bool = false) -> String {
        switch self {
        case .clear: night ? "moon.stars.fill" : "sun.max.fill"
        case .partly: night ? "cloud.moon.fill" : "cloud.sun.fill"
        case .cloudy, .unknown: "cloud.fill"
        case .rain: "cloud.rain.fill"
        case .storm: "cloud.bolt.rain.fill"
        case .snow: "cloud.snow.fill"
        case .fog: "cloud.fog.fill"
        }
    }

    /// Une couleur par type de temps, fixe ; le libellé accompagne toujours l'icône.
    func color(night: Bool = false) -> Color {
        switch self {
        case .clear, .partly: night ? Theme.text3 : Theme.yellow
        case .rain, .snow: Theme.blue
        case .storm: Theme.purple
        case .cloudy, .fog, .unknown: Theme.text3
        }
    }
}

struct SkyIcon: View {
    let sky: Sky
    var night = false

    var body: some View {
        Image(systemName: sky.symbol(night: night)).symbolRenderingMode(.palette)
            .foregroundStyle(sky == .partly ? Theme.text3 : sky.color(night: night), sky.color(night: night)).accessibilityLabel(sky.label)
    }
}

/// Bandeau du ciel : grande température, provenance du chiffre, conseil.
struct SkyHero: View {
    var kicker: String
    var value: String
    var sky: Sky?
    var night: Bool
    /// Le grand chiffre est une mesure de la station, pas une prévision.
    var measured = false
    var source: String?
    var details: String?
    var sentence: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(kicker).foregroundStyle(Theme.Scene.ink)
            HStack {
                Text(value).font(.system(size: 76, weight: .bold, design: .rounded)).minimumScaleFactor(0.6).lineLimit(1)
                Spacer()
                if let sky { Image(systemName: sky.symbol(night: night)).font(.system(size: 62)).symbolRenderingMode(.palette).foregroundStyle(sky == .clear ? Theme.Scene.sun : .white, Theme.Scene.sun).accessibilityHidden(true) }
            }
            if let source {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    if measured { Circle().fill(Theme.Scene.good).frame(width: 8, height: 8) }
                    Text(source)
                }
                .foregroundStyle(measured ? Theme.Scene.good : Theme.Scene.ink)
            }
            if let details { Text(details).foregroundStyle(Theme.Scene.ink) }
            if let sentence { Text(sentence).font(.headline).padding(.top, 2) }
        }
        .font(.subheadline)
        .foregroundStyle(.white)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .padding(20)
        .background(night ? Theme.Scene.night : Theme.Scene.day, in: .rect(cornerRadius: 26))
        .accessibilityElement(children: .combine)
    }
}

/// Pluie dans l'heure : hauteur = intensité, largeur = durée réelle ; une tranche manquante reste hachurée.
struct RainCard: View {
    let rain: ForecastRain?
    let now: Epoch

    var body: some View {
        if let rain {
            let head = rain.headline(now: now)
            let bars = rain.bars(now: now)
            Card("Pluie dans l'heure", icon: "cloud.rain", aside: { StatusPill(head.tone, head.label) }) {
                Text(head.sentence).font(.subheadline.weight(.semibold))
                if bars.isEmpty {
                    Note("Les tranches publiées sont toutes passées : en attente de la prochaine prévision.")
                } else {
                    chart(bars, until: rain.coveredUntil)
                    HStack {
                        Text("Maintenant")
                        Spacer()
                        Text(Paris.clock((now + rain.coveredUntil) / 2))
                        Spacer()
                        Text(Paris.clock(rain.coveredUntil))
                    }
                    .font(.caption).foregroundStyle(Theme.text3).accessibilityHidden(true)
                }
                HStack {
                    Note("Météo-France · prévision de \(Paris.clock(rain.updatedAt))")
                    TableButton {
                        DataTable("Pluie dans l'heure", columns: ["De", "À", "Intensité"], rows: bars.map { [Paris.clock($0.start), Paris.clock($0.end), ForecastRain.levelLabel($0.level)] })
                    }
                }
            }
        } else {
            Card("Pluie dans l'heure", icon: "cloud.rain", aside: { StatusPill(.neutral, "Indisponible") }) {
                Note("Météo-France ne donne pas la pluie dans l'heure pour ce lieu, ou ne répond pas pour le moment.")
            }
        }
    }

    private func chart(_ bars: [ForecastRain.Bar], until: Epoch) -> some View {
        GeometryReader { geo in
            let scale = geo.size.width / CGFloat(max(until - now, 1))
            ZStack(alignment: .bottomLeading) {
                Hatch(color: Theme.gapInk, spacing: 6)
                ForEach(bars) { b in
                    let w = max(CGFloat(b.end - b.start) * scale - 1, 1)
                    ZStack(alignment: .bottom) {
                        Theme.surface2
                        UnevenRoundedRectangle(topLeadingRadius: 4, topTrailingRadius: 4)
                            .fill(b.level > 1 ? Theme.blue : Theme.surface3)
                            .frame(height: b.level > 1 ? geo.size.height * CGFloat(b.level - 1) / 3 : 3)
                    }
                    .frame(width: w)
                    .offset(x: CGFloat(b.start - now) * scale)
                }
            }
        }
        .chartHeight(80)
        .clipShape(.rect(cornerRadius: 10))
        .accessibilityHidden(true)
    }
}

/// Heure par heure : courbe de température et barres de pluie, qui défilent ensemble. Une heure manquante est un trou.
struct HourStrip: View {
    let title: String
    let forecast: Forecast
    let hours: [ForecastHour]
    let now: Epoch

    private let column: CGFloat = 56

    var body: some View {
        Card(title, aside: { if !hours.isEmpty { TableButton(table: table) } }) {
            if hours.isEmpty {
                Note("Pas de prévision heure par heure pour le moment.")
            } else {
                ScrollView(.horizontal) { strip }.scrollIndicators(.hidden).padding(.horizontal, -16).contentMargins(.horizontal, 16)
            }
        }
    }

    private var strip: some View {
        let items = hours.withGaps
        let temps = hours.map(\.temperature)
        let lo = temps.min()!, hi = temps.max()!
        let top = max(1, hours.compactMap(\.rainMm).max() ?? 0)
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 0) {
                ForEach(items.indices, id: \.self) { i in
                    if let h = items[i] {
                        let night = forecast.isNight(h.at)
                        VStack(spacing: 8) {
                            Text(h.at <= now ? "Maint." : "\(Paris.hour(h.at)) h").font(.caption).foregroundStyle(Theme.text2)
                            SkyIcon(sky: h.sky, night: night).font(.title3).frame(height: 24)
                        }
                        .frame(width: column)
                    } else {
                        Hatch(color: Theme.gapInk, spacing: 6).frame(width: column, height: 48)
                    }
                }
            }
            ZStack(alignment: .topLeading) {
                Canvas { ctx, size in
                    var run: [CGPoint] = []
                    func flush() {
                        if run.count > 1 { ctx.stroke(Path { $0.addLines(run) }, with: .color(Theme.orange), style: .init(lineWidth: 2.5, lineJoin: .round)) }
                        for p in run { ctx.fill(Path(ellipseIn: CGRect(x: p.x - 3.5, y: p.y - 3.5, width: 7, height: 7)), with: .color(Theme.orange)) }
                        run = []
                    }
                    for (i, h) in items.enumerated() {
                        if let h { run.append(CGPoint(x: (CGFloat(i) + 0.5) * column, y: y(h.temperature, lo, hi))) } else { flush() }
                    }
                    flush()
                }
                ForEach(items.indices, id: \.self) { i in
                    if let h = items[i] {
                        Text(Format.wholeDegrees(h.temperature)).font(.subheadline.weight(.semibold))
                            .position(x: (CGFloat(i) + 0.5) * column, y: y(h.temperature, lo, hi) - 17)
                    }
                }
            }
            .frame(width: CGFloat(items.count) * column, height: 76)
            Text(hours.allSatisfy { $0.rainMm == 0 } ? "Pluie (mm) · aucune prévue" : "Pluie (mm)").font(.caption).foregroundStyle(Theme.text3)
            HStack(alignment: .bottom, spacing: 0) {
                ForEach(items.indices, id: \.self) { i in
                    VStack(spacing: 3) {
                        if let mm = items[i]?.rainMm, mm > 0 {
                            Text(Format.number(mm)).font(.caption2)
                            UnevenRoundedRectangle(topLeadingRadius: 3, topTrailingRadius: 3).fill(Theme.blue).frame(width: 22, height: max(3, mm / top * 30))
                        }
                    }
                    .frame(width: column, height: 48, alignment: .bottom)
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Entre \(Format.wholeDegrees(lo)) et \(Format.wholeDegrees(hi)). Tableau disponible.")
    }

    private func y(_ t: Double, _ lo: Double, _ hi: Double) -> CGFloat { 66 - CGFloat((t - lo) / max(hi - lo, 1)) * 34 }

    private func table() -> DataTable {
        DataTable(title, columns: ["Heure", "Temps", "Temp.", "Pluie"], rows: hours.map {
            ["\(Paris.hour($0.at)) h", $0.skyText, Format.wholeDegrees($0.temperature), Format.rain($0.rainMm)]
        })
    }
}

/// Un jour de la semaine : minimum et maximum sur une échelle commune, détail au toucher.
struct DayRow: View {
    let day: ForecastDay
    let scale: ClosedRange<Double>?
    let now: Epoch
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { withAnimation(.snappy) { open.toggle() } } label: {
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(day.label(now: now)).font(.subheadline.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.8)
                        Text(day.rainMm == 0 ? "sec" : Format.rain(day.rainMm)).font(.caption).foregroundStyle(Theme.text3)
                    }
                    .frame(width: 100, alignment: .leading)
                    SkyIcon(sky: day.sky).font(.title3).frame(width: 32)
                    Text(Format.wholeDegrees(day.tMin)).foregroundStyle(Theme.text3).frame(width: 34, alignment: .trailing)
                    range.frame(height: 6)
                    Text(Format.wholeDegrees(day.tMax)).fontWeight(.semibold).frame(width: 34, alignment: .leading)
                }
                .font(.subheadline)
                .monospacedDigit()
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityHint("Affiche le détail")
            if open {
                VStack(alignment: .leading, spacing: 3) {
                    Text(day.skyText)
                    Text("Pluie : \(Format.rain(day.rainMm))")
                    if let rise = day.sunrise, let set = day.sunset { Text("Soleil \(Paris.clock(rise)) – \(Paris.clock(set))") }
                }
                .font(.footnote).foregroundStyle(Theme.text2)
            }
        }
        .padding(.vertical, 10)
    }

    private var range: some View {
        GeometryReader { geo in
            Capsule().fill(Theme.surface3)
            if let scale, let lo = day.tMin, let hi = day.tMax {
                let span = scale.upperBound - scale.lowerBound
                Capsule().fill(LinearGradient(colors: [Theme.blue, Theme.orange], startPoint: .leading, endPoint: .trailing))
                    .frame(width: max(geo.size.width * (hi - lo) / span, 6)).offset(x: geo.size.width * (lo - scale.lowerBound) / span)
            }
        }
        .accessibilityHidden(true)
    }
}
