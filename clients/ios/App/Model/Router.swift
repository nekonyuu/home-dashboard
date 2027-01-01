import SwiftUI

enum AppTab: Hashable {
    case page(Page)
    case more
}

@Observable final class Router {
    var tab = AppTab.page(.home)
    /// Pages ouvertes depuis « Plus » (téléphone).
    var more: [Page] = []

    /// Ouvre une page depuis l'extérieur de l'app (widget).
    func open(_ page: Page, compact: Bool) {
        if compact, !Page.primary.contains(page) {
            tab = .more
            more = [page]
        } else {
            tab = .page(page)
        }
    }
}
