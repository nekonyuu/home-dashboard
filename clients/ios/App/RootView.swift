import SwiftUI
import WidgetKit

struct RootView: View {
    @Environment(HouseStore.self) private var store
    @Environment(Router.self) private var router
    @Environment(\.scenePhase) private var phase
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var width: CGFloat = 0

    private var compact: Bool { sizeClass == .compact }
    /// Une fenêtre de Mac reste visible derrière une autre app : elle continue de se mettre à jour.
    private var awake: Bool { isMac ? phase != .background : phase == .active }

    var body: some View {
        pages
            .environment(\.pageSize, PageSize(width: width, compact: compact))
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .onOpenURL { url in if let page = Page(link: url) { router.open(page, compact: compact) } }
            .onChange(of: phase) {
                if phase == .background { WidgetCenter.shared.reloadAllTimelines() }
                if isMac, phase == .active { Task { await store.liveRefresh() } }
            }
            .task(id: awake) { if awake { await store.run() } }
            .onChange(of: router.tab) { Task { await store.liveRefresh() } }
            .onChange(of: compact) { router.adapt(compact: compact) }
    }

    #if os(macOS)
    private var pages: some View {
        ZStack { if case .page(let p) = router.tab { stack(router.tab) { PageView(page: p) }.id(p) } }
            .toolbar { TopBarItems() }
            .toolbar(removing: .title)
    }
    #else
    private var pages: some View {
        @Bindable var router = router
        return TabView(selection: $router.tab) {
            ForEach(Page.tabs(compact: compact)) { p in
                Tab(p.title, systemImage: p.icon, value: AppTab.page(p)) { stack(.page(p)) { PageView(page: p).modifier(TopBar(shown: !compact)) } }
            }
            if compact { Tab("Plus", systemImage: "ellipsis", value: AppTab.more) { stack(.more) { MoreView() } } }
        }
        .tabViewStyle(.tabBarOnly)
    }
    #endif

    private func stack(_ tab: AppTab, @ViewBuilder root: () -> some View) -> some View {
        NavigationStack(path: Binding { router.paths[tab] ?? [] } set: { router.paths[tab] = $0 }) {
            root().navigationDestination(for: Page.self) { PageView(page: $0) }
        }
    }
}

/// Navigation d'un grand écran : toutes les pages du quotidien dans la barre du haut, les autres dans un menu. Le contenu garde
/// toute la largeur, et rien n'est caché derrière un défilement (la barre d'onglets d'iPadOS n'en montre que quatre en portrait).
private struct TopBarItems: ToolbarContent {
    @Environment(Router.self) private var router

    var body: some ToolbarContent {
        // la capsule de `PageStrip` suffit : pas de seconde autour
        ToolbarItem(placement: .principal) { PageStrip() }.sharedBackgroundVisibility(.hidden)
        ToolbarItem(placement: .primaryAction) {
            Menu("Plus", systemImage: "ellipsis") {
                ForEach(Page.menu) { p in Button(p.title, systemImage: p.icon) { router.open(p, compact: false) } }
            }
            .menuIndicator(.hidden)
        }
    }
}

#if os(iOS)
private struct TopBar: ViewModifier {
    let shown: Bool

    func body(content: Content) -> some View {
        if shown { content.toolbarVisibility(.hidden, for: .tabBar).toolbar { TopBarItems() } } else { content }
    }
}
#endif

/// Onglets : icône et nom si la place le permet, sinon le nom seul.
private struct PageStrip: View {
    @Environment(Router.self) private var router
    @Environment(\.pageSize) private var size

    var body: some View {
        HStack(spacing: 2) {
            ForEach(Page.tabs(compact: false)) { p in
                // une page du menu ouverte par-dessus n'est pas celle de l'onglet
                let on = router.tab == .page(p) && !(router.paths[router.tab] ?? []).contains(where: Page.menu.contains)
                Button { withAnimation(.snappy(duration: 0.2)) { router.open(p, compact: false) } } label: {
                    HStack(spacing: 6) {
                        if size == .wide { Image(systemName: p.icon).imageScale(.small).symbolVariant(on ? .fill : .none) }
                        Text(p.title).fixedSize()
                    }
                    .font(.subheadline.weight(on ? .semibold : .medium))
                    .foregroundStyle(on ? Theme.blue : Theme.text)
                    .padding(.horizontal, size == .wide ? 14 : 12)
                    .frame(height: 36)
                    .background { if on { Capsule().fill(Theme.blue.opacity(0.14)) } }
                    .contentShape(.capsule)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(p.title)
                .accessibilityAddTraits(on ? [.isSelected, .isButton] : .isButton)
            }
        }
        .padding(4)
        .glassEffect(.regular, in: .capsule)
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
    @Environment(\.pageSize) private var size
    let page: Page
    @ViewBuilder var label: Label

    var body: some View {
        if Page.tabs(compact: size == .compact).contains(page) {
            Button { router.tab = .page(page) } label: { label }
        } else {
            NavigationLink(value: page) { label }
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
