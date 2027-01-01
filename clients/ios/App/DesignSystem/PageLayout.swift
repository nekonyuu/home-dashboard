import SwiftUI

/// Largeur disponible, mesurée une fois sur la fenêtre (`RootView`) : téléphone, tablette en portrait, grand écran.
enum PageSize {
    case compact, medium, wide

    init(width: CGFloat, compact: Bool) { self = compact ? .compact : width < 1050 ? .medium : .wide }
}

extension EnvironmentValues {
    @Entry var pageSize = PageSize.compact
}

/// Cartes côte à côte, de même hauteur : les graphiques absorbent la place en plus. Empilées quand `stacked`.
struct Columns: Layout {
    /// Part de largeur de chaque colonne (1 par défaut).
    var weights: [CGFloat] = []
    var stacked = false
    /// Sans égalisation, chaque colonne garde sa hauteur : pour une liste qui peut devenir longue.
    var equalHeights = true
    var spacing: CGFloat = 16

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.replacingUnspecifiedDimensions().width
        let heights = heights(subviews, width)
        return CGSize(width: width, height: stacked ? heights.reduce(0, +) + spacing * CGFloat(max(subviews.count - 1, 0)) : heights.max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let widths = widths(subviews.count, bounds.width)
        let heights = heights(subviews, bounds.width)
        var p = bounds.origin
        for (i, v) in subviews.enumerated() {
            let h = stacked || !equalHeights ? heights[i] : bounds.height
            v.place(at: p, proposal: ProposedViewSize(width: widths[i], height: h))
            if stacked { p.y += h + spacing } else { p.x += widths[i] + spacing }
        }
    }

    private func widths(_ n: Int, _ width: CGFloat) -> [CGFloat] {
        if stacked { return Array(repeating: width, count: n) }
        let w = (0..<n).map { $0 < weights.count ? weights[$0] : 1 }
        let usable = max(width - spacing * CGFloat(max(n - 1, 0)), 0)
        return w.map { usable * $0 / w.reduce(0, +) }
    }

    private func heights(_ subviews: Subviews, _ width: CGFloat) -> [CGFloat] {
        zip(subviews, widths(subviews.count, width)).map { $0.sizeThatFits(ProposedViewSize(width: $1, height: nil)).height }
    }
}

/// Éléments semblables sur autant de colonnes que la largeur le permet, sans laisser de case vide : on préfère un nombre de
/// colonnes qui tombe juste, sinon la dernière rangée occupe toute la largeur.
struct BalancedGrid: Layout {
    var minimum: CGFloat
    /// Nombre de colonnes imposé.
    var columns: Int?
    var spacing: CGFloat = 16

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.replacingUnspecifiedDimensions().width
        let rows = rows(subviews, width)
        return CGSize(width: width, height: rows.reduce(0) { $0 + $1.height } + spacing * CGFloat(max(rows.count - 1, 0)))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in rows(subviews, bounds.width) {
            for (i, v) in row.views.enumerated() {
                v.place(at: CGPoint(x: bounds.minX + CGFloat(i) * (row.width + spacing), y: y), proposal: ProposedViewSize(width: row.width, height: row.height))
            }
            y += row.height + spacing
        }
    }

    private func rows(_ subviews: Subviews, _ width: CGFloat) -> [(views: [LayoutSubview], width: CGFloat, height: CGFloat)] {
        let n = subviews.count
        guard n > 0 else { return [] }
        let most = min(max(Int((width + spacing) / (minimum + spacing)), 1), n)
        let columns = columns ?? (2...max(most, 2)).last { $0 <= most && n % $0 == 0 } ?? most
        return stride(from: 0, to: n, by: columns).map { start in
            let views = Array(subviews[start..<min(start + columns, n)])
            let w = (width - spacing * CGFloat(views.count - 1)) / CGFloat(views.count)
            return (views, w, views.map { $0.sizeThatFits(ProposedViewSize(width: w, height: nil)).height }.max() ?? 0)
        }
    }
}

extension View {
    /// Hauteur d'un graphique : `height`, ou plus si la rangée est plus haute.
    func chartHeight(_ height: CGFloat) -> some View { frame(minHeight: height, idealHeight: height, maxHeight: .infinity) }
}
