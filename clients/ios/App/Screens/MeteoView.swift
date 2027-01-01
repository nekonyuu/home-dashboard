import MaisonKit
import SwiftUI

/// Lieu de la page Météo. La position n'est demandée que si l'utilisateur la choisit, et part arrondie à 1 km.
@Observable final class WeatherPlace {
    private static let key = "weatherPlace"

    private(set) var choice: PlaceChoice
    private(set) var position: Coordinates?
    private(set) var problem: String?
    private(set) var town: String?

    init() {
        choice = UserDefaults.standard.data(forKey: Self.key).flatMap { try? JSONDecoder().decode(PlaceChoice.self, from: $0) } ?? .home
    }

    func choose(_ choice: PlaceChoice) {
        self.choice = choice
        position = nil
        problem = nil
        town = nil
        UserDefaults.standard.set(try? JSONEncoder().encode(choice), forKey: Self.key)
    }

    func locate(_ api: APIClient) async {
        guard choice == .here, position == nil else { return }
        do {
            let p = try await Locator.current().rounded
            position = p
            problem = nil
            town = try? await api.locate(p).name
        } catch {
            guard !Task.isCancelled else { return }
            problem = (error as? LocationError ?? .unavailable).message
        }
    }

    var isWaiting: Bool { choice == .here && position == nil && problem == nil }

    /// Coordonnées à demander ; `nil` = lieu de la maison.
    var coordinates: Coordinates? {
        switch choice {
        case .home: nil
        case .here: position
        case .town(_, let at): at
        }
    }

    /// La page parle-t-elle de la maison ? Une commune choisie à la main : jamais.
    func isHome(_ f: Forecast?) -> Bool {
        switch choice {
        case .home: true
        case .town: false
        case .here: problem != nil || (position != nil && f?.atHome == true)
        }
    }

    func name(isHome: Bool) -> String {
        if case .town(let name, _) = choice { return name }
        return isHome ? "Maison" : isWaiting ? "Position…" : town.map { "Ici · \($0)" } ?? "Ma position"
    }
}

struct MeteoView: View {
    private enum Tab: String, CaseIterable { case today = "Aujourd'hui", tomorrow = "Demain", week = "7 jours" }

    private struct Target: Hashable {
        var at: Coordinates?
        var waiting: Bool
    }

    @Environment(HouseStore.self) private var store
    @Environment(\.pageSize) private var size
    @State private var place = WeatherPlace()
    @State private var query = Query<Forecast?>()
    @State private var tab = Tab.today
    @State private var picking = false

    private var forecast: Forecast? { place.isWaiting ? nil : query.value.flatMap { $0 } }
    private var isHome: Bool { place.isHome(forecast) }

    var body: some View {
        Screen(title: "Météo", showsAlert: store.error != nil) {
            if let problem = place.problem { Note("\(problem) La page montre la maison.") }
            if size == .compact {
                SegmentPicker(label: "Échéance", options: Tab.allCases, selection: $tab) { $0.rawValue }
                if tab == .week { week } else { dayContent }
            } else {
                HStack {
                    SegmentPicker(label: "Échéance", options: [.today, .tomorrow], selection: Binding { tab == .week ? .today : tab } set: { tab = $0 }) { $0.rawValue }.frame(maxWidth: 380)
                    Spacer()
                    placeButton.buttonStyle(.bordered).buttonBorderShape(.capsule)
                }
                Columns(weights: [2, 1], stacked: size == .medium) {
                    VStack(spacing: 16) { dayContent }
                    week
                }
            }
        }
        .toolbar { if size == .compact { placeButton } }
        .sheet(isPresented: $picking) { PlacePicker(place: place) }
        .task(id: place.choice) { await place.locate(store.api) }
        .load(query, Target(at: place.coordinates, waiting: place.isWaiting)) { store, t in
            t.waiting ? nil : try await store.api.forecast(at: t.at)
        }
    }

    private var placeButton: some View {
        Button { picking = true } label: { Label(place.name(isHome: isHome), systemImage: isHome ? "house" : "location").labelStyle(.titleAndIcon) }
            .accessibilityHint("Changer de lieu")
    }

    // MARK: Jour affiché

    private var now: Epoch { store.now }
    private var tomorrow: Day { Paris.shift(store.today, by: 1) }

    /// Aujourd'hui : les 24 prochaines heures (le soir, la journée calendaire n'aurait presque plus rien à montrer).
    private func hours(_ f: Forecast) -> [ForecastHour] { tab == .tomorrow ? f.hours(of: tomorrow) : f.hours.filter { $0.at < now + 86400 } }

    @ViewBuilder private var dayContent: some View {
        if let error = query.error { ErrorNote(error: error) }
        if let f = forecast {
            if f.placeKnown {
                if tab == .tomorrow { tomorrowHero(f) } else {
                    Columns(stacked: size == .compact) {
                        todayHero(f)
                        RainCard(rain: f.rain, now: now)
                    }
                }
                HourStrip(title: tab == .tomorrow ? "Demain, heure par heure" : "Les 24 prochaines heures", forecast: f, hours: hours(f), now: now)
                if tab == .tomorrow { moments(f) } else { currentTiles(f) }
            } else {
                EmptyCard(icon: "mappin.slash", title: "Aucun lieu choisi pour la maison", text: "Choisissez-le par sa position, son adresse ou son code postal.")
                PageFooter(page: .settings, title: "Ouvrir les réglages")
            }
        } else if query.error == nil {
            ProgressView(place.isWaiting ? "Recherche de votre position…" : "Lecture des prévisions…").frame(maxWidth: .infinity, minHeight: 240)
        }
    }

    private var station: WeatherModule? { isHome ? store.modules.liveOutdoor(now: now) : nil }

    private func todayHero(_ f: Forecast) -> some View {
        let today = f.day(store.today)
        let current = f.current(now: now)
        let station = station
        let source: String? = if let station {
            "Mesuré chez vous \(Format.age(now - (station.measuredAt ?? now)))\(current.map { " · Météo-France prévoit \(Format.degrees($0.temperature))" } ?? "")"
        } else if current != nil {
            "Prévision Météo-France\(isHome && store.modules.contains(where: \.outdoor) ? " · votre sonde n'a pas de mesure récente" : "")"
        } else { nil }
        return SkyHero(
            kicker: Paris.longDay(store.today) + ((current?.skyText ?? today?.skyText).map { " · \($0)" } ?? ""),
            value: Format.degrees(station?.temperature ?? current?.temperature), sky: current?.sky ?? today?.sky, night: f.isNight(now), measured: station != nil, source: source,
            details: [current?.feelsLike.map { "Ressenti \(Format.degrees($0))" }, today.map { "de \(Format.degrees($0.tMin)) à \(Format.degrees($0.tMax))" }].compactMap { $0 }.joined(separator: " · "),
            sentence: hours(f).rainAdvice(now: now)
        )
    }

    private func tomorrowHero(_ f: Forecast) -> some View {
        let d = f.day(tomorrow)
        return SkyHero(
            kicker: Paris.longDay(tomorrow) + (d.map { " · \($0.skyText)" } ?? ""), value: Format.degrees(d?.tMax), sky: d?.sky, night: false,
            details: d.map { "de \(Format.degrees($0.tMin)) à \(Format.degrees($0.tMax)) · pluie \(Format.rain($0.rainMm))" }, sentence: hours(f).rainAdvice(now: now)
        )
    }

    private func moments(_ f: Forecast) -> some View {
        TileGrid {
            ForEach(hours(f).moments(of: tomorrow)) { m in
                MetricTile(label: m.label, value: Format.degrees(m.hour?.temperature), meta: m.hour?.skyText.lowercased())
            }
        }
        .cardSurface(padding: 12)
    }

    private func currentTiles(_ f: Forecast) -> some View {
        let current = f.current(now: now)
        let today = f.day(store.today)
        let measured = station?.humidity
        return TileGrid {
            MetricTile(label: "Vent", value: current?.windKmh.map { "\(Int($0.rounded())) km/h" } ?? "—", meta: current?.windKmh.map { _ in Wind.from(current?.windDirection) })
            MetricTile(label: "Humidité", value: (measured ?? current?.humidity).map { "\(Format.number($0)) %" } ?? "—", meta: measured == nil ? nil : "mesurée chez vous")
            MetricTile(label: "Coucher du soleil", value: today?.sunset.map(Paris.clock) ?? "—", meta: today?.sunrise.map { "levé à \(Paris.clock($0))" })
            MetricTile(label: "Indice UV", value: today?.uv.map { Format.number($0) } ?? "—", meta: today?.uv.map(uvLabel))
        }
        .cardSurface(padding: 12)
    }

    // MARK: Semaine

    @ViewBuilder private var week: some View {
        if let f = forecast, f.placeKnown {
            let days = Array(f.days.filter { $0.day > store.today }.prefix(7))
            let scale = ForecastDay.scale(days)
            Card("Les 7 prochains jours") {
                if days.isEmpty { Note("Les prévisions de Météo-France ne sont pas disponibles pour le moment.") }
                VStack(spacing: 0) {
                    ForEach(days) { d in
                        DayRow(day: d, scale: scale, now: now).frame(maxHeight: .infinity)
                        if d.id != days.last?.id { Divider() }
                    }
                }
                Note("Météo-France" + (f.daysUpdatedAt.map { " · prévision de \(Paris.clock($0))" } ?? ""))
            }
        } else if size == .compact, query.error == nil {
            ProgressView().frame(maxWidth: .infinity, minHeight: 240)
        }
    }
}

/// Maison, ma position ou une autre commune.
private struct PlacePicker: View {
    @Environment(HouseStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let place: WeatherPlace
    @State private var code = ""
    @State private var found: [FoundPlace]?
    @State private var problem: String?

    var body: some View {
        NavigationStack {
            List {
                Section {
                    row("Maison", "house", selected: place.choice == .home) { choose(.home) }
                    row("Ma position", "location", selected: place.choice == .here) { choose(.here) }
                }
                Section("Une autre commune") {
                    TextField("Code postal", text: $code, prompt: Text("Code postal")).field(.postalCode)
                    if let problem { Text(problem).font(.footnote).foregroundStyle(Tone.critical.color) }
                    ForEach(found ?? [], id: \.self) { f in
                        row(f.name, "building.2", selected: false) { choose(.town(name: f.name, at: f.coordinates)) }
                    }
                    if case .town(let name, _) = place.choice, found == nil { row(name, "building.2", selected: true) { dismiss() } }
                }
            }
            .task(id: code) { await search() }
            .pageTitle("Lieu")
            .toolbar { Button("Fermer", systemImage: "xmark") { dismiss() } }
        }
        .sheetSize(half: true)
    }

    private func choose(_ c: PlaceChoice) {
        place.choose(c)
        dismiss()
    }

    private func search() async {
        found = nil
        problem = nil
        guard FoundPlace.isPostalCode(code) else { return }
        do {
            let result = try await store.api.searchPlaces(postalCode: code)
            found = result
            if result.isEmpty { problem = "Aucune commune pour le code postal \(code)." }
        } catch { if !Task.isCancelled { problem = (error as? APIError)?.message ?? "Recherche impossible" } }
    }

    private func row(_ title: String, _ icon: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                Label(title, systemImage: icon).foregroundStyle(Theme.text)
                Spacer()
                if selected { Image(systemName: "checkmark") }
            }
        }
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
