import MaisonKit
import SwiftUI

/// Page : défilement, marges, tirer pour relever le cloud, bandeau d'alerte éventuel.
struct Screen<Content: View>: View {
    @Environment(HouseStore.self) private var store
    let title: String
    var showsAlert = true
    @ViewBuilder var content: Content

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                if showsAlert, let problem = store.problem { AlertBanner(problem: problem) }
                content
            }
            .frame(maxWidth: 1100)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
        }
        .background(Theme.background)
        .navigationTitle(title)
        .refreshable { await store.liveRefresh(force: true) }
    }
}

struct AlertBanner: View {
    let problem: SystemProblem

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: problem.tone.icon)
            Text("\(Text(problem.title).bold()) \(problem.detail)")
            Spacer(minLength: 0)
        }
        .font(.subheadline)
        .foregroundStyle(problem.tone.color)
        .padding(14)
        .background(problem.tone.color.opacity(0.13), in: .rect(cornerRadius: 16))
        .accessibilityElement(children: .combine)
    }
}

struct StatusPill: View {
    let tone: Tone
    let text: String

    init(_ tone: Tone, _ text: String) {
        self.tone = tone
        self.text = text
    }

    var body: some View {
        HStack(spacing: 5) {
            Image(systemName: tone.icon).font(.caption2.weight(.semibold))
            Text(text)
        }
        .font(.caption.weight(.semibold))
        .lineLimit(1)
        .foregroundStyle(tone.color)
        .padding(.horizontal, 9)
        .padding(.vertical, 5)
        .background(tone.color.opacity(0.13), in: .capsule)
        .fixedSize()
        .accessibilityElement(children: .combine)
    }
}

/// Carte : titre, complément à droite, contenu.
struct Card<Aside: View, Content: View>: View {
    let title: String
    var subtitle: String?
    var icon: String?
    var tint: Color
    let aside: Aside
    let content: Content

    init(
        _ title: String, subtitle: String? = nil, icon: String? = nil, tint: Color = Theme.blue,
        @ViewBuilder aside: () -> Aside = { EmptyView() }, @ViewBuilder content: () -> Content
    ) {
        self.title = title
        self.subtitle = subtitle
        self.icon = icon
        self.tint = tint
        self.aside = aside()
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                if let icon { Image(systemName: icon).foregroundStyle(tint).accessibilityHidden(true) }
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.headline).accessibilityAddTraits(.isHeader)
                    if let subtitle { Text(subtitle).font(.footnote).foregroundStyle(Theme.text3) }
                }
                Spacer(minLength: 8)
                aside
            }
            content
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardSurface()
    }
}

extension View {
    func cardSurface(padding: CGFloat = 16) -> some View {
        self.padding(padding)
            .foregroundStyle(Theme.text)
            .background(Theme.surface, in: .rect(cornerRadius: 22))
            .overlay { RoundedRectangle(cornerRadius: 22).strokeBorder(Theme.border) }
    }

    /// Valeur pas encore reçue.
    func placeholder(_ on: Bool) -> some View { redacted(reason: on ? .placeholder : []) }
}

/// Cartes côte à côte sur iPad, empilées sur iPhone ; celles d'une même rangée ont la même hauteur.
struct CardGrid<Content: View>: View {
    @Environment(\.horizontalSizeClass) private var width
    @ViewBuilder var content: Content

    var body: some View {
        if width == .compact {
            VStack(spacing: 16) { content }
        } else {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 300), spacing: 16, alignment: .top)], alignment: .leading, spacing: 16) { content }
        }
    }
}

struct BigValue: View {
    let value: String
    var unit: String?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
            Text(value).font(.system(.largeTitle, design: .rounded, weight: .bold)).contentTransition(.numericText())
            if let unit { Text(unit).font(.title3).foregroundStyle(Theme.text3) }
        }
        .accessibilityElement(children: .combine)
    }
}

/// Chiffre clé d'un bandeau.
struct Figure: View {
    let label: String
    let value: String
    var unit: String?
    var meta: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label).font(.footnote).foregroundStyle(Theme.text2)
            HStack(alignment: .firstTextBaseline, spacing: 3) {
                Text(value).font(.system(.title2, design: .rounded, weight: .bold)).lineLimit(2).minimumScaleFactor(0.7)
                if let unit, value != "—" { Text(unit).font(.subheadline).foregroundStyle(Theme.text3) }
            }
            if let meta { Text(meta).font(.caption).foregroundStyle(Theme.text3) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// Bandeau de tête d'une page : une phrase, un statut, des chiffres clés.
struct Hero<Status: View, Figures: View>: View {
    @Environment(\.horizontalSizeClass) private var width
    @Environment(\.dynamicTypeSize) private var typeSize
    let sentence: String
    let tint: Color
    let status: Status
    let figures: Figures

    init(_ sentence: String, tint: Color, @ViewBuilder status: () -> Status = { EmptyView() }, @ViewBuilder figures: () -> Figures = { EmptyView() }) {
        self.sentence = sentence
        self.tint = tint
        self.status = status()
        self.figures = figures()
    }

    private var columns: Int { typeSize.isAccessibilitySize ? 1 : width == .compact ? 2 : 4 }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(sentence)
                .font(.title3.weight(.semibold))
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            status
            if Figures.self != EmptyView.self {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 16, alignment: .topLeading), count: columns), alignment: .leading, spacing: 16) { figures }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .foregroundStyle(Theme.text)
        .background {
            RoundedRectangle(cornerRadius: 26).fill(Theme.surface)
            RoundedRectangle(cornerRadius: 26).fill(tint.opacity(0.11))
        }
        .overlay { RoundedRectangle(cornerRadius: 26).strokeBorder(tint.opacity(0.28)) }
    }
}

/// Tuile chiffrée.
struct MetricTile: View {
    let label: String
    let value: String
    var meta: String?
    var metaColor = Theme.text2

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label).font(.caption).foregroundStyle(Theme.text3).lineLimit(1)
            Text(value).font(.system(.title2, design: .rounded, weight: .bold)).lineLimit(1).minimumScaleFactor(0.6)
            Text(meta ?? " ").font(.caption).foregroundStyle(metaColor).lineLimit(2)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(12)
        .background(Theme.surface2, in: .rect(cornerRadius: 14))
        .accessibilityElement(children: .combine)
    }
}

struct TileGrid<Content: View>: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    @ViewBuilder var content: Content

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: typeSize.isAccessibilitySize ? 260 : 140), spacing: 10)], spacing: 10) { content }
    }
}

struct ProgressRing: View {
    let value: Double
    var size: CGFloat = 46

    var body: some View {
        Circle().stroke(Theme.surface3, lineWidth: 5)
            .overlay { Circle().trim(from: 0, to: value).stroke(Theme.purple, style: .init(lineWidth: 5, lineCap: .round)).rotationEffect(.degrees(-90)) }
            .overlay { Text("\(Int((value * 100).rounded()))").font(.system(.caption2, design: .rounded, weight: .bold)).foregroundStyle(Theme.text2) }
            .frame(width: size, height: size)
            .accessibilityElement()
            .accessibilityLabel("Progression du cycle")
            .accessibilityValue("\(Int((value * 100).rounded())) %")
    }
}

/// Répartition d'un total ; chaque part est nommée et chiffrée sous la barre.
struct SplitBar: View {
    struct Part: Identifiable {
        var id: String
        var label: String
        var color: Color
        var value: Double
        var display: String
    }

    let parts: [Part]
    private var shown: [Part] { parts.filter { $0.value > 0 } }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            GeometryReader { geo in
                let total = shown.reduce(0) { $0 + $1.value }
                let usable = geo.size.width - CGFloat(max(shown.count - 1, 0)) * 2
                HStack(spacing: 2) {
                    ForEach(shown) { p in Rectangle().fill(p.color).frame(width: max(usable * p.value / max(total, 1e-9), 0)) }
                }
            }
            .frame(height: 12)
            .clipShape(.capsule)
            .accessibilityHidden(true)
            FlowLayout(spacing: 14, lineSpacing: 6) {
                ForEach(parts) { p in LegendItem(color: p.color, label: p.label, value: p.display) }
            }
        }
    }
}

struct LegendItem: View {
    let color: Color
    let label: String
    var value: String?
    var dashed = false

    var body: some View {
        HStack(spacing: 6) {
            Line().stroke(color, style: .init(lineWidth: 4, lineCap: .round, dash: dashed ? [3, 6] : [])).frame(width: 14, height: 4)
            Text(label).foregroundStyle(Theme.text2)
            if let value { Text(value).fontWeight(.semibold).monospacedDigit() }
        }
        .font(.footnote)
        .accessibilityElement(children: .combine)
    }

    private nonisolated struct Line: Shape {
        func path(in r: CGRect) -> Path {
            Path { $0.move(to: CGPoint(x: r.minX, y: r.midY)); $0.addLine(to: CGPoint(x: r.maxX, y: r.midY)) }
        }
    }
}

/// Éléments à la suite, avec retour à la ligne.
struct FlowLayout: Layout {
    var spacing: CGFloat = 8
    var lineSpacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        arrange(subviews, width: proposal.width ?? .infinity).size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (view, p) in zip(subviews, arrange(subviews, width: bounds.width).origins) {
            view.place(at: CGPoint(x: bounds.minX + p.x, y: bounds.minY + p.y), proposal: ProposedViewSize(width: bounds.width, height: nil))
        }
    }

    private func arrange(_ subviews: Subviews, width: CGFloat) -> (origins: [CGPoint], size: CGSize) {
        var origins: [CGPoint] = []
        var x: CGFloat = 0, y: CGFloat = 0, line: CGFloat = 0, widest: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(ProposedViewSize(width: width, height: nil))
            if x > 0, x + s.width > width {
                x = 0
                y += line + lineSpacing
                line = 0
            }
            origins.append(CGPoint(x: x, y: y))
            x += s.width + spacing
            widest = max(widest, x - spacing)
            line = max(line, s.height)
        }
        return (origins, CGSize(width: widest, height: y + line))
    }
}

/// Détails techniques repliés ; le contenu n'est chargé qu'à l'ouverture.
struct TechDetails<Content: View>: View {
    let hint: String
    let rows: [(String, String)]
    @ViewBuilder var content: Content
    @State private var open = false

    var body: some View {
        DisclosureGroup(isExpanded: $open) {
            VStack(alignment: .leading, spacing: 14) {
                if open { content }
                VStack(spacing: 0) {
                    ForEach(rows, id: \.0) { r in
                        LabeledContent(r.0, value: r.1).font(.subheadline).padding(.vertical, 9)
                        Divider()
                    }
                }
            }
            .padding(.top, 12)
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text("Détails techniques").font(.headline)
                Text(hint).font(.footnote).foregroundStyle(Theme.text3)
            }
            .foregroundStyle(Theme.text)
        }
        .cardSurface()
    }
}

struct EmptyCard: View {
    let icon: String
    let title: String
    let text: String

    var body: some View {
        ContentUnavailableView(title, systemImage: icon, description: Text(text)).cardSurface()
    }
}

struct ErrorNote: View {
    let error: APIError

    var body: some View {
        Label(error.message, systemImage: Tone.critical.icon).font(.subheadline).foregroundStyle(Tone.critical.color)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct Note: View {
    let text: String
    init(_ text: String) { self.text = text }

    var body: some View {
        Text(text).font(.footnote).foregroundStyle(Theme.text3).frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// « Chauffage › » en pied de carte.
struct PageFooter: View {
    let page: Page
    var title: String?

    var body: some View {
        PageLink(page: page) {
            HStack(spacing: 4) {
                Text(title ?? page.title)
                Image(systemName: "chevron.right").font(.caption2.weight(.bold))
            }
            .font(.subheadline.weight(.semibold))
        }
        .buttonStyle(.borderless)
    }
}
