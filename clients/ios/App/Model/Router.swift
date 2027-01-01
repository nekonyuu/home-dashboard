import SwiftUI

enum AppTab: Hashable {
    case page(Page)
    case more
}

@Observable final class Router {
    var tab = AppTab.page(.home)
    /// Pages ouvertes par-dessus chaque onglet.
    var paths: [AppTab: [Page]] = [:]

    /// Ouvre une page : son onglet si elle en a un, sinon par-dessus (« Plus » sur téléphone, l'onglet courant ailleurs).
    func open(_ page: Page, compact: Bool) {
        if Page.tabs(compact: compact).contains(page) {
            tab = .page(page)
            paths[tab] = []
        } else {
            if compact { tab = .more }
            paths[tab] = [page]
        }
    }

    /// « Plus » n'existe que sur un écran étroit, certains onglets que sur un écran large.
    func adapt(compact: Bool) {
        if compact, case .page(let p) = tab, !Page.primary.contains(p) {
            paths[.more] = [p] + (paths[tab] ?? [])
            tab = .more
        } else if !compact, tab == .more {
            tab = .page(.home)
            if let p = paths[.more]?.first { open(p, compact: false) }
            paths[.more] = []
        }
    }
}
