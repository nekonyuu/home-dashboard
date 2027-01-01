import SwiftUI

@main
struct MaisonApp: App {
    @State private var store = HouseStore()
    @State private var router = Router()

    var body: some Scene {
        WindowGroup {
            content
                .environment(store)
                .environment(router)
                .environment(\.locale, Locale(identifier: "fr_FR"))
        }
    }

    @ViewBuilder private var content: some View {
        #if DEBUG
        if WidgetGallery.page != nil { WidgetGallery() } else { RootView() }
        #else
        RootView()
        #endif
    }
}
