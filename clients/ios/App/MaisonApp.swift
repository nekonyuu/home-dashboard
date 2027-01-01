import SwiftUI

@main
struct MaisonApp: App {
    @State private var store = HouseStore()
    @State private var router = Router()

    var body: some Scene {
        #if os(macOS)
        Window("Maison", id: "maison") { root.frame(minWidth: 860, minHeight: 600) }
            .defaultSize(width: 1280, height: 860)
            .commands { PageCommands(store: store, router: router) }
        #else
        WindowGroup { root }
        #endif
    }

    private var root: some View {
        content
            .environment(store)
            .environment(router)
            .environment(\.locale, Locale(identifier: "fr_FR"))
            .tint(Theme.blue) // sur Mac, sinon la couleur d'accent du système
    }

    @ViewBuilder private var content: some View {
        #if DEBUG
        if WidgetGallery.page != nil { WidgetGallery() } else { RootView() }
        #else
        RootView()
        #endif
    }
}

#if os(macOS)
/// Barre des menus : chaque page a son raccourci (⌘1 à ⌘9, ⌘, pour les réglages).
private struct PageCommands: Commands {
    let store: HouseStore
    let router: Router

    var body: some Commands {
        CommandGroup(replacing: .appSettings) { item(.settings, ",") }
        CommandMenu("Pages") {
            ForEach(Array((Page.tabs(compact: false) + [.history, .system]).enumerated()), id: \.element) { i, p in
                item(p, KeyEquivalent(Character("\(i + 1)")))
            }
            Divider()
            Button("Actualiser", systemImage: "arrow.clockwise") { Task { await store.liveRefresh(force: true) } }.keyboardShortcut("r")
        }
    }

    private func item(_ p: Page, _ key: KeyEquivalent) -> some View {
        Button(p.title, systemImage: p.icon) { router.open(p, compact: false) }.keyboardShortcut(key)
    }
}
#endif
