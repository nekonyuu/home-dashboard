#if DEBUG
import MaisonKit
import SwiftUI
import WidgetKit

/// Tous les widgets, toutes les vues, aux tailles d'un iPhone : argument de lancement `-widgetGallery chauffage` (ou
/// `chauffage-grand`, `meteo`, `meteo-grand`, `air`, `verrouille`). Pour les vérifier sans les poser un à un ; absent de la version installée.
struct WidgetGallery: View {
    static let page = UserDefaults.standard.string(forKey: "widgetGallery")

    @Environment(HouseStore.self) private var store
    @State private var heating: HeatingWidget?
    #if os(macOS)
    private static let accessories: [WidgetFamily] = []
    #else
    private static let accessories: [WidgetFamily] = [.accessoryCircular, .accessoryRectangular, .accessoryInline]
    #endif
    @State private var weather: WeatherWidget?

    var body: some View {
        ScrollView {
            if let heating, let weather { content(heating, weather).padding(.top, 8) } else { ProgressView() }
        }
        .frame(maxWidth: .infinity)
        .background(Color(white: 0.5))
        .task {
            let now = Date().epoch
            let today = Paris.day(now)
            guard let latest = try? await store.api.latest(), let equipment = try? await store.api.equipment(),
                  let energy = try? await store.api.energy(from: Paris.shift(today, by: -14), to: today) else { return }
            heating = HeatingWidget(latest: latest, equipment: equipment, energy: energy, scheduled: nil, now: now)
            weather = WeatherWidget(latest: latest, equipment: equipment, forecast: try? await store.api.forecast(), now: now)
        }
    }

    @ViewBuilder private func content(_ h: HeatingWidget, _ w: WeatherWidget) -> some View {
        let warm = { var d = h; d.heatingOn = true; return d }()
        let dry = { var d = w; d.rain?.state = "dry"; return d }()
        let away = { var d = dry; d.remote = true; d.outdoor = 8.6; return d }()
        VStack(spacing: 10) {
            switch Self.page {
            case "chauffage":
                row { tile(h, .room, .systemSmall); tile(h, .dhw, .systemSmall) }
                row { tile(warm, .room, .systemSmall); tile(h, .consumption, .systemSmall) }
                tile(h, .room, .systemMedium)
                tile(h, .dhw, .systemMedium)
                tile(h, .consumption, .systemMedium)
            case "chauffage-grand":
                tile(warm, .room, .systemLarge)
                tile(h, .consumption, .systemLarge)
            case "meteo":
                row { tile(w, .automatic, .systemSmall); tile(away, .automatic, .systemSmall, WidgetPlace(name: "Ici")) }
                tile(w, .automatic, .systemMedium)
                tile(dry, .automatic, .systemMedium, WidgetPlace(fallback: true))
                tile(away, .hours, .systemMedium, WidgetPlace(name: "Lyon"))
            case "meteo-grand":
                tile(w, .automatic, .systemLarge)
                tile(dry, .automatic, .systemLarge)
            case "air":
                row { tile(w, .air, .systemSmall); failure(.systemSmall) }
                tile(w, .air, .systemMedium)
                tile(w, .air, .systemLarge)
                failure(.systemMedium)
            default:
                ForEach(Self.accessories, id: \.self) { f in
                    ForEach(HeatingFocus.allCases, id: \.self) { HeatingWidgetView(data: h, focus: $0, family: f).modifier(Frame(family: f, background: .night)) }
                    ForEach([WeatherFocus.automatic, .air], id: \.self) {
                        WeatherWidgetView(data: w, place: WidgetPlace(), focus: $0, family: f).modifier(Frame(family: f, background: .night))
                    }
                }
            }
        }
    }

    private func row(@ViewBuilder _ content: () -> some View) -> some View { HStack(spacing: 10) { content() } }

    private func tile(_ d: HeatingWidget, _ focus: HeatingFocus, _ family: WidgetFamily) -> some View {
        let view = HeatingWidgetView(data: d, focus: focus, family: family)
        return view.modifier(Frame(family: family, background: view.background))
    }

    private func tile(_ d: WeatherWidget, _ focus: WeatherFocus, _ family: WidgetFamily, _ place: WidgetPlace = WidgetPlace()) -> some View {
        let view = WeatherWidgetView(data: d, place: place, focus: focus, family: family)
        return view.modifier(Frame(family: family, background: view.background))
    }

    private func failure(_ family: WidgetFamily) -> some View {
        WidgetFailure(family: family, message: APIError.unreachable.message).modifier(Frame(family: family, background: .calm))
    }

    private struct Frame: ViewModifier {
        let family: WidgetFamily
        let background: WidgetBackground

        private var size: CGSize {
            switch (family, family.accessory) {
            case (_, .circular): CGSize(width: 72, height: 72)
            case (_, .rectangular): CGSize(width: 172, height: 76)
            case (_, .inline): CGSize(width: 250, height: 22)
            case (.systemSmall, _): CGSize(width: 170, height: 170)
            case (.systemMedium, _): CGSize(width: 364, height: 170)
            default: CGSize(width: 364, height: 382)
            }
        }

        func body(content: Content) -> some View {
            content
                .padding(.horizontal, family.isAccessory ? 0 : 16)
                .padding(.vertical, family.isAccessory ? 0 : 14)
                .frame(width: size.width, height: size.height)
                .background { WidgetGradient(name: background) }
                .clipShape(.rect(cornerRadius: family.isAccessory ? 8 : 24))
        }
    }
}
#endif
