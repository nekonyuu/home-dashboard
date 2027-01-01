import SwiftUI
import WidgetKit

struct RootView: View {
    @Environment(HouseStore.self) private var store
    @Environment(Router.self) private var router
    @Environment(\.scenePhase) private var phase
    @Environment(\.horizontalSizeClass) private var width

    var body: some View {
        @Bindable var router = router
        TabView(selection: $router.tab) {
            ForEach(Page.primary) { s in tab(s) }
            if width == .compact {
                Tab("Plus", systemImage: "ellipsis", value: AppTab.more) { NavigationStack(path: $router.more) { MoreView().navigationDestination(for: Page.self) { PageView(page: $0) } } }
            } else {
                TabSection("Détails") { ForEach(Page.secondary) { s in tab(s) } }
                TabSection("Installation") { ForEach(Page.utility) { s in tab(s) } }
            }
        }
        .tabViewStyle(.sidebarAdaptable)
        .onOpenURL { url in if let page = Page(link: url) { router.open(page, compact: width == .compact) } }
        .onChange(of: phase) { if phase == .background { WidgetCenter.shared.reloadAllTimelines() } }
        .task(id: phase) { if phase == .active { await store.run() } }
        .onChange(of: router.tab) { Task { await store.liveRefresh() } }
        .onChange(of: width) { _, width in
            // « Plus » n'existe que sur un écran étroit, les pages secondaires ne sont des onglets que sur un écran large
            if case .page(let s) = router.tab, width == .compact, !Page.primary.contains(s) { router.tab = .more }
            if width != .compact, router.tab == .more { router.tab = .page(.energy) }
        }
    }

    private func tab(_ page: Page) -> some TabContent<AppTab> {
        Tab(page.title, systemImage: page.icon, value: AppTab.page(page)) {
            NavigationStack { PageView(page: page) }
        }
    }
}

struct PageView: View {
    let page: Page

    var body: some View {
        switch page {
        case .home: HomeView()
        case .heating: HeatingView()
        case .dhw: DhwView()
        case .meteo: MeteoView()
        case .energy: EnergyView()
        case .air: AirView()
        case .appliances: AppliancesView()
        case .history: HistoryView()
        case .system: SystemView()
        case .settings: SettingsView()
        }
    }
}

/// Lien vers une page : change d'onglet si elle en est un, sinon l'ouvre par-dessus (avec retour).
struct PageLink<Label: View>: View {
    @Environment(Router.self) private var router
    @Environment(\.horizontalSizeClass) private var width
    let page: Page
    @ViewBuilder var label: Label

    var body: some View {
        if width != .compact || Page.primary.contains(page) {
            Button { router.tab = .page(page) } label: { label }
        } else {
            NavigationLink { PageView(page: page) } label: { label }
        }
    }
}

struct MoreView: View {
    @Environment(HouseStore.self) private var store

    var body: some View {
        List {
            Section { rows(Page.secondary) }
            Section { rows(Page.utility) }
        }
        .navigationTitle("Plus")
        .scrollContentBackground(.hidden)
        .background(Theme.background)
    }

    private func rows(_ pages: [Page]) -> some View {
        ForEach(pages) { s in
            NavigationLink(value: s) {
                Label {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(s.title)
                        Text(s == .system ? store.problem?.title ?? s.subtitle : s.subtitle).font(.footnote).foregroundStyle(Theme.text3)
                    }
                } icon: {
                    Image(systemName: s.icon)
                }
            }
            .listRowBackground(Theme.surface)
        }
    }
}
