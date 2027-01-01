import MaisonKit
import SwiftUI

struct SettingsView: View {
    @Environment(\.pageSize) private var size

    var body: some View {
        Group {
            if size == .wide {
                HStack(spacing: 0) {
                    form {
                        ServerSection()
                        PriceSection()
                    }
                    form {
                        HomePlaceSection()
                        PlugSection()
                    }
                }
            } else {
                form {
                    ServerSection()
                    PriceSection()
                    HomePlaceSection()
                    PlugSection()
                }
            }
        }
        .background(Theme.background)
        .pageTitle("Réglages", large: size == .compact)
    }

    private func form(@ViewBuilder _ sections: () -> some View) -> some View {
        Form { Group(content: sections).listRowBackground(Theme.surface) }
            .formStyle(.grouped)
            .scrollContentBackground(.hidden)
            .scrollDismissesKeyboard(.interactively)
    }
}

private func describe(_ error: any Error) -> String { (error as? APIError)?.message ?? "Enregistrement impossible" }

private struct Problem: View {
    let text: String?
    var body: some View { if let text { Label(text, systemImage: Tone.critical.icon).font(.footnote).foregroundStyle(Tone.critical.color) } }
}

// MARK: - Serveur

private struct ServerSection: View {
    @Environment(HouseStore.self) private var store
    @State private var draft = ServerSettings.load()
    @State private var testing = false
    @State private var saved = false

    var body: some View {
        Section {
            field("Adresse à la maison", "http://nas:8080", $draft.local)
            field("Adresse à l'extérieur (HTTPS)", "https://…", $draft.remote)
        } header: {
            Text("Serveur")
        } footer: {
            Text("L'adresse de la maison est essayée en premier, celle de l'extérieur prend le relais si elle ne répond pas.")
        }
        Section {
            TextField("Identifiant", text: $draft.user, prompt: Text("Identifiant (facultatif)")).field(.username)
            SecureField("Mot de passe", text: $draft.password, prompt: Text("Mot de passe")).field(.password)
            Problem(text: draft.problem)
            Button {
                Task {
                    testing = true
                    await store.apply(draft)
                    testing = false
                    saved = true
                }
            } label: {
                HStack {
                    Text("Enregistrer et tester")
                    Spacer()
                    if testing { ProgressView() }
                }
            }
            .disabled(draft.problem != nil || testing)
            if saved, !testing {
                if let error = store.error { Problem(text: error.message) } else {
                    Label("Connecté, \(store.route == .remote ? "par l'adresse extérieure" : "par l'adresse de la maison")", systemImage: Tone.good.icon).font(.footnote).foregroundStyle(Tone.good.color)
                }
            }
        } header: {
            Text("Accès extérieur protégé")
        } footer: {
            Text("Si l'adresse HTTPS est protégée par un mot de passe (authentification HTTP Basic). Ils restent dans le trousseau de l'appareil et ne partent que vers cette adresse.")
        }
    }

    private func field(_ label: String, _ prompt: String, _ text: Binding<String>) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label).font(.caption).foregroundStyle(Theme.text3)
            TextField(label, text: text, prompt: Text(prompt)).field(.url)
        }
    }
}

// MARK: - Prix du kWh

private struct PriceSection: View {
    @Environment(HouseStore.self) private var store
    @State private var current = Query<Prices>()
    @State private var atlantic = Query<[EnergyDay]>()
    @State private var offPeak = ""
    @State private var peak = ""
    @State private var problem: String?
    @State private var saved: Prices?
    @State private var filled = false

    private var draft: Prices? {
        guard let o = Format.parsePrice(offPeak), let p = Format.parsePrice(peak) else { return nil }
        return Prices(offPeak: o, peak: p)
    }

    var body: some View {
        Section {
            row("Heures creuses", $offPeak)
            row("Heures pleines", $peak)
            Problem(text: draft == nil ? "Un prix se saisit en euros, par exemple 0,2146." : problem ?? current.error?.message)
            Button(saved != nil && saved == draft ? "Enregistré" : "Enregistrer les prix") { save() }
                .disabled(draft == nil || !filled || draft == (saved ?? current.value))
        } header: {
            Text("Prix du kWh")
        } footer: {
            Text("Ils chiffrent la consommation des prises. " + hint)
        }
        .load(current, 0) { store, _ in try await store.api.prices() }
        .load(atlantic, 0) { store, _ in try await store.api.energy(from: store.day(daysAgo: 31), to: store.today) }
        .onChange(of: current.value, initial: true) { _, v in
            // une relecture périodique n'efface pas une saisie en cours
            guard let v, !filled else { return }
            offPeak = v.offPeak.map(Format.price) ?? ""
            peak = v.peak.map(Format.price) ?? ""
            filled = true
        }
    }

    private var hint: String {
        let p = Prices.deduced(from: atlantic.value ?? [])
        let parts = [p.offPeak.map { "\(Format.price($0)) € en heures creuses" }, p.peak.map { "\(Format.price($0)) € en heures pleines" }].compactMap { $0 }
        return parts.isEmpty ? "" : "Atlantic facture en moyenne \(Format.list(parts))."
    }

    private func row(_ label: String, _ text: Binding<String>) -> some View {
        LabeledContent(label) {
            HStack {
                TextField("\(label), euros par kWh", text: text, prompt: Text("0,0000")).field(.price)
                Text("€")
            }
        }
    }

    private func save() {
        guard let draft else { return }
        Task {
            do {
                saved = try await store.api.setPrices(draft)
                problem = nil
            } catch { problem = describe(error) }
        }
    }
}

// MARK: - Lieu de la maison

private struct HomePlaceSection: View {
    private struct Candidate: Identifiable {
        var title: String
        var label: String
        var at: Coordinates
        var id: String { "\(title)\(at)" }
    }

    @Environment(HouseStore.self) private var store
    @State private var current = Query<HomePlace>()
    @State private var override: HomePlace?
    @State private var text = ""
    @State private var candidates: [Candidate] = []
    @State private var problem: String?
    @State private var busy = false

    private var label: String? { (override ?? current.value)?.label }

    var body: some View {
        Section {
            LabeledContent("Lieu", value: label ?? "Aucun")
            HStack {
                TextField("Adresse ou code postal", text: $text, prompt: Text("Adresse ou code postal")).field(.address).submitLabel(.search).onSubmit(search)
                if busy { ProgressView() } else {
                    Button("Chercher", systemImage: "magnifyingglass", action: search).labelStyle(.iconOnly).disabled(!FoundPlace.isQuery(trimmed))
                }
            }
            Button("Utiliser ma position", systemImage: "location", action: locate).disabled(busy)
            Problem(text: problem)
            ForEach(candidates) { c in
                Button { save(c) } label: {
                    VStack(alignment: .leading) {
                        Text(c.title).foregroundStyle(Theme.text)
                        Text("Utiliser ce lieu").font(.caption)
                    }
                }
            }
            if label != nil { Button("Oublier ce lieu", role: .destructive, action: reset) }
        } header: {
            Text("Lieu de la maison")
        } footer: {
            Text("Pour la pluie et les prévisions. La recherche passe par un annuaire officiel (IGN ou geo.api.gouv.fr) ; le serveur ne garde que le nom de la commune et un point arrondi à 1 km, jamais l'adresse.")
        }
        .load(current, 0) { store, _ in try await store.api.homePlace() }
    }

    private var trimmed: String { text.trimmingCharacters(in: .whitespaces) }

    private func attempt(_ work: @escaping () async throws -> Void) {
        problem = nil
        candidates = []
        busy = true
        Task {
            do { try await work() } catch { problem = (error as? LocationError)?.message ?? describe(error) }
            busy = false
        }
    }

    private func search() {
        let q = trimmed
        guard FoundPlace.isQuery(q) else { return }
        attempt {
            let code = FoundPlace.isPostalCode(q) ? q : nil
            let found = try await code == nil ? store.api.searchAddress(q) : store.api.searchPlaces(postalCode: q)
            candidates = found.map { Candidate(title: $0.address ?? $0.label(postalCode: code), label: $0.label(postalCode: code), at: $0.coordinates) }
            if found.isEmpty { problem = code == nil ? "Aucune adresse trouvée." : "Aucune commune pour ce code postal." }
        }
    }

    private func locate() {
        attempt {
            let at = try await Locator.current()
            let found = try await store.api.locate(at)
            candidates = [Candidate(title: found.label(), label: found.label(), at: at)]
        }
    }

    private func save(_ c: Candidate) {
        attempt {
            override = try await store.api.setHomePlace(c.at, label: c.label)
            text = ""
            await store.reload()
        }
    }

    private func reset() {
        attempt {
            override = try await store.api.resetHomePlace()
            await store.reload()
        }
    }
}

// MARK: - Prises

private struct PlugSection: View {
    @Environment(HouseStore.self) private var store
    @State private var problem: String?

    var body: some View {
        let plugs = store.plugs
        Section {
            if plugs.isEmpty {
                Text("Aucune prise détectée").foregroundStyle(Theme.text3)
            } else {
                ForEach(Plugs.assignable(store.equipment)) { a in
                    Picker(a.label, selection: selection(a.id)) {
                        Text("Aucune prise").tag(String?.none)
                        ForEach(plugs) { p in Text(title(p)).tag(Optional(p.id)) }
                    }
                }
                ForEach(plugs) { p in
                    LabeledContent {
                        Text(Plugs.readings(p, store.index).power.map { "\(Format.watts($0)) W" } ?? "—").monospacedDigit()
                    } label: {
                        Text(p.label)
                        Text(owner(p) ?? (p.isOffline ? "hors ligne" : "non associée"))
                    }
                }
            }
            Problem(text: problem)
        } header: {
            Text("Prises connectées")
        } footer: {
            Text(plugs.isEmpty ? "Renseignez MEROSS_EMAIL et MEROSS_PASSWORD dans le fichier .env du serveur." : "Pour reconnaître une prise, démarrez l'appareil : sa puissance s'affiche ici.")
        }
    }

    private func owner(_ plug: Equipment) -> String? {
        store.assignments.first { $0.plugId == plug.id }.flatMap { a in store.equipment.first { $0.id == a.applianceId }?.label }
    }

    private func title(_ p: Equipment) -> String {
        if p.isOffline { return "\(p.label) (hors ligne)" }
        return p.label + (Plugs.readings(p, store.index).power.map { " · \(Format.watts($0)) W" } ?? "")
    }

    private func selection(_ appliance: String) -> Binding<String?> {
        Binding {
            store.assignments.first { $0.applianceId == appliance }?.plugId
        } set: { plug in
            let previous = store.assignments.first { $0.applianceId == appliance }?.plugId
            guard plug != previous, let target = plug ?? previous else { return }
            Task {
                do {
                    store.assignments = try await store.api.assign(plug: target, to: plug == nil ? nil : appliance)
                    problem = nil
                } catch { problem = describe(error) }
            }
        }
    }
}
