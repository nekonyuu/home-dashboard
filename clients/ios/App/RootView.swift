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
            .toolbar {
                // la capsule de `PageStrip` suffit : pas de seconde autour
                ToolbarItem(placement: .principal) { PageStrip() }.sharedBackgroundVisibility(.hidden)
            }
            .toolbar(removing: .title)
    }
    #else
    private var pages: some View {
        @Bindable var router = router
        return TabView(selection: $router.tab) {
            ForEach(Page.tabs(compact: compact)) { p in
                Tab(p.title, systemImage: p.icon, value: AppTab.page(p)) { stack(.page(p)) { PageView(page: p).modifier(PlainBar(shown: !compact)) } }
            }
            if compact { Tab("Plus", systemImage: "ellipsis", value: AppTab.more) { stack(.more) { MoreView() } } }
        }
        .tabViewStyle(.tabBarOnly)
        .overlay(alignment: .top) {
            if !compact {
                PageStrip()
                    .padding(.horizontal, 62) // retour et boutons de la page
                    .frame(maxWidth: .infinity)
                    .containerCornerOffset(.leading, sizeToFit: true) // boutons de fenêtre d'iPadOS
                    .frame(height: PageStrip.barHeight)
            }
        }
    }
    #endif

    private func stack(_ tab: AppTab, @ViewBuilder root: () -> some View) -> some View {
        NavigationStack(path: Binding { router.paths[tab] ?? [] } set: { router.paths[tab] = $0 }) {
            root().navigationDestination(for: Page.self) { PageView(page: $0).modifier(PlainBar(shown: !compact)) }
        }
    }
}

/// Barre de navigation d'un grand écran, sans titre ni onglets : elle garde la place de `PageStrip`, le retour et les boutons de la page.
private struct PlainBar: ViewModifier {
    let shown: Bool

    func body(content: Content) -> some View {
        #if os(iOS)
        if shown {
            content
                // ce qui défile s'efface sous `PageStrip` : hors de la page, elle ne déclenche pas l'effet de bord d'iPadOS
                .overlay(alignment: .top) {
                    Color.clear.frame(height: 8)
                        .background(LinearGradient(stops: [.init(color: Theme.background, location: 0.6), .init(color: Theme.background.opacity(0), location: 1)],
                                                   startPoint: .top, endPoint: .bottom), ignoresSafeAreaEdges: .top)
                        .allowsHitTesting(false)
                }
                .toolbarVisibility(.hidden, for: .tabBar)
                .toolbar(removing: .title)
        } else {
            content
        }
        #else
        content
        #endif
    }
}

/// Navigation d'un grand écran : toutes les pages du quotidien, puis les autres dans un menu. Le contenu garde toute la largeur.
/// Une seule barre pour toute l'app, posée au-dessus des pages : dans la barre de chacune, iPadOS la ferait disparaître puis
/// réapparaître à la première ouverture.
private struct PageStrip: View {
    /// Hauteur de la barre de navigation d'iPadOS.
    static let barHeight: CGFloat = 44

    @Environment(Router.self) private var router
    @Environment(\.pageSize) private var size

    /// Page du menu ouverte par-dessus l'onglet : c'est alors elle la page courante.
    private var menuPage: Page? { router.paths[router.tab]?.first { Page.menu.contains($0) } }

    var body: some View {
        // le menu a son propre verre : dans celui de la barre, l'ouvrir ferait fondre toute la barre dans le menu
        HStack(spacing: 8) {
            // fenêtre étroite : la barre défile plutôt que de passer sous les boutons
            ViewThatFits(in: .horizontal) {
                items
                ScrollView(.horizontal) { items }.scrollIndicators(.hidden).clipShape(.capsule)
            }
            .glassEffect(.regular, in: .capsule)
            menu
        }
        .buttonStyle(.plain)
        .animation(.snappy(duration: 0.2), value: router.tab)
        .animation(.snappy(duration: 0.2), value: menuPage)
    }

    private var menu: some View {
        Menu {
            ForEach(Page.menu) { p in Button(p.title, systemImage: p.icon) { router.open(p, compact: false) } }
        } label: {
            Image(systemName: "ellipsis").modifier(StripItem(on: menuPage != nil, padding: 11)).padding(4)
        }
        .menuIndicator(.hidden)
        .glassEffect(.regular, in: .capsule)
        .accessibilityLabel("Plus")
    }

    private var items: some View {
        HStack(spacing: 2) {
            ForEach(Page.tabs(compact: false)) { p in
                let on = menuPage == nil && router.tab == .page(p)
                Button { router.open(p, compact: false) } label: {
                    HStack(spacing: 6) {
                        // icône et nom si la place le permet, sinon le nom seul
                        if size == .wide { Image(systemName: p.icon).imageScale(.small).symbolVariant(on ? .fill : .none) }
                        Text(p.title).fixedSize()
                    }
                    .modifier(StripItem(on: on, padding: size == .wide ? 14 : 11))
                }
                .accessibilityLabel(p.title)
                .accessibilityAddTraits(on ? [.isSelected, .isButton] : .isButton)
            }
        }
        .padding(4)
    }
}

private struct StripItem: ViewModifier {
    let on: Bool
    let padding: CGFloat

    func body(content: Content) -> some View {
        content
            .font(.subheadline.weight(on ? .semibold : .medium))
            .foregroundStyle(on ? Theme.blue : Theme.text)
            .padding(.horizontal, padding)
            .frame(height: 36)
            .background { if on { Capsule().fill(Theme.blue.opacity(0.14)) } }
            .contentShape(.capsule)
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
