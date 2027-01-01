import MaisonKit
import SwiftUI
import WidgetKit

@main
struct MaisonWidgets: WidgetBundle {
    var body: some Widget {
        HeatingHomeWidget()
        WeatherHomeWidget()
    }
}

#if os(macOS)
private let families: [WidgetFamily] = [.systemSmall, .systemMedium, .systemLarge]
#else
private let families: [WidgetFamily] = [.systemSmall, .systemMedium, .systemLarge, .accessoryCircular, .accessoryRectangular, .accessoryInline]
#endif

/// L'API est relevée toutes les 5 min ; iOS espace souvent plus.
private func nextRefresh() -> Date { Date(timeIntervalSinceNow: 300) }

private func describe(_ error: any Error) -> String { (error as? APIError)?.message ?? "Lecture impossible." }

/// Réponse facultative : un 404 dit que la fonction est absente du serveur. Toute autre erreur remonte, pour afficher l'écran
/// d'erreur plutôt qu'une valeur fausse.
private func optional<T>(_ read: () async throws -> T) async throws -> T? {
    do { return try await read() } catch let e as APIError where e.isNotFound { return nil }
}

/// Cadre commun : dégradé, marges et page ouverte d'un toucher.
private struct WidgetFrame<Content: View>: View {
    let family: WidgetFamily
    let background: WidgetBackground
    let page: Page
    @ViewBuilder var content: Content

    var body: some View {
        content
            .padding(.horizontal, family.isAccessory ? 0 : 16)
            .padding(.vertical, family.isAccessory ? 0 : 14)
            .containerBackground(for: .widget) { WidgetGradient(name: background) }
            .widgetURL(page.link)
    }
}

// MARK: - Chauffage

struct HeatingEntry: TimelineEntry {
    var date: Date
    var focus: HeatingFocus
    var result: Result<HeatingWidget, WidgetProblem>
}

struct WidgetProblem: Error { var message: String }

struct HeatingProvider: AppIntentTimelineProvider {
    private static func empty(_ focus: HeatingFocus) -> HeatingEntry {
        HeatingEntry(date: .now, focus: focus, result: .success(HeatingWidget(latest: [], equipment: [], energy: [], scheduled: nil, now: Date.now.epoch)))
    }

    func placeholder(in context: Context) -> HeatingEntry { Self.empty(.room) }

    func snapshot(for intent: HeatingIntent, in context: Context) async -> HeatingEntry {
        let entry = await read(intent)
        // dans la galerie de widgets, des « — » plutôt qu'un message d'erreur
        if context.isPreview, case .failure = entry.result { return Self.empty(intent.view.focus) }
        return entry
    }

    func timeline(for intent: HeatingIntent, in context: Context) async -> Timeline<HeatingEntry> {
        Timeline(entries: [await read(intent)], policy: .after(nextRefresh()))
    }

    private func read(_ intent: HeatingIntent) async -> HeatingEntry {
        let api = APIClient(configuration: ServerSettings.load().configuration)
        let now = Date.now.epoch
        let today = Paris.day(now)
        do {
            async let latest = api.latest()
            async let equipment = api.equipment()
            async let energy = api.energy(from: Paris.shift(today, by: -14), to: today)
            async let schedule = optional { try await api.schedule() }
            let data = try await HeatingWidget(latest: latest, equipment: equipment, energy: energy, scheduled: schedule?.currentSetpoint, now: now)
            return HeatingEntry(date: .now, focus: intent.view.focus, result: .success(data))
        } catch {
            return HeatingEntry(date: .now, focus: intent.view.focus, result: .failure(WidgetProblem(message: describe(error))))
        }
    }
}

struct HeatingHomeWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "chauffage", intent: HeatingIntent.self, provider: HeatingProvider()) { HeatingEntryView(entry: $0) }
            .configurationDisplayName("Chauffage")
            .description("Le séjour, l'eau chaude ou la consommation des 7 derniers jours.")
            .supportedFamilies(families)
            .contentMarginsDisabled()
    }
}

private struct HeatingEntryView: View {
    @Environment(\.widgetFamily) private var family
    let entry: HeatingEntry

    var body: some View {
        switch entry.result {
        case .success(let data):
            let view = HeatingWidgetView(data: data, focus: entry.focus, family: family)
            WidgetFrame(family: family, background: view.background, page: view.page) { view }
        case .failure(let problem):
            WidgetFrame(family: family, background: .calm, page: .home) { WidgetFailure(family: family, message: problem.message) }
        }
    }
}

// MARK: - Météo et air

struct WeatherEntry: TimelineEntry {
    var date: Date
    var focus: WeatherFocus
    var place = WidgetPlace()
    var result: Result<WeatherWidget, WidgetProblem>
}

struct WeatherProvider: AppIntentTimelineProvider {
    private static func empty(_ focus: WeatherFocus) -> WeatherEntry {
        WeatherEntry(date: .now, focus: focus, result: .success(WeatherWidget(latest: [], equipment: [], forecast: nil, now: Date.now.epoch)))
    }

    func placeholder(in context: Context) -> WeatherEntry { Self.empty(.automatic) }

    func snapshot(for intent: WeatherIntent, in context: Context) async -> WeatherEntry {
        let entry = await read(intent)
        if context.isPreview, case .failure = entry.result { return Self.empty(intent.view.focus) }
        return entry
    }

    func timeline(for intent: WeatherIntent, in context: Context) async -> Timeline<WeatherEntry> {
        Timeline(entries: [await read(intent)], policy: .after(nextRefresh()))
    }

    private func read(_ intent: WeatherIntent) async -> WeatherEntry {
        let api = APIClient(configuration: ServerSettings.load().configuration)
        let (place, coordinates) = await intent.resolvePlace()
        let now = Date.now.epoch
        do {
            async let latest = api.latest()
            async let equipment = api.equipment()
            async let forecast = optional { try await api.forecast(at: coordinates) }
            let data = try await WeatherWidget(latest: latest, equipment: equipment, forecast: forecast, now: now, remote: coordinates != nil)
            return WeatherEntry(date: .now, focus: intent.view.focus, place: place, result: .success(data))
        } catch {
            return WeatherEntry(date: .now, focus: intent.view.focus, place: place, result: .failure(WidgetProblem(message: describe(error))))
        }
    }
}

struct WeatherHomeWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "meteo", intent: WeatherIntent.self, provider: WeatherProvider()) { WeatherEntryView(entry: $0) }
            .configurationDisplayName("Météo & air")
            .description("La pluie dans l'heure, les prévisions et l'air des pièces.")
            .supportedFamilies(families)
            .contentMarginsDisabled()
    }
}

private struct WeatherEntryView: View {
    @Environment(\.widgetFamily) private var family
    let entry: WeatherEntry

    var body: some View {
        switch entry.result {
        case .success(let data):
            let view = WeatherWidgetView(data: data, place: entry.place, focus: entry.focus, family: family)
            WidgetFrame(family: family, background: view.background, page: view.page) { view }
        case .failure(let problem):
            WidgetFrame(family: family, background: .calm, page: .home) { WidgetFailure(family: family, message: problem.message) }
        }
    }
}
