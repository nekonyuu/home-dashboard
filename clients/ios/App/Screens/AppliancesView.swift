import MaisonKit
import SwiftUI

/// Appareil en une ligne : progression pendant un cycle, sinon son icône. Hors ligne : grisé, jamais rouge.
struct ApplianceRow: View {
    @Environment(HouseStore.self) private var store
    let appliance: Appliance

    var body: some View {
        let s = appliance.summary(now: store.now)
        HStack(spacing: 14) {
            if let p = appliance.progress { ProgressRing(value: p) } else {
                Image(systemName: appliance.icon).font(.title2).foregroundStyle(Theme.purple).frame(width: 46, height: 46).background(Theme.surface2, in: .rect(cornerRadius: 12)).accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 4) {
                // dans une carte étroite, l'état passe sous le nom plutôt que de le couper
                ViewThatFits(in: .horizontal) {
                    HStack {
                        Text(appliance.equipment.label).font(.headline).lineLimit(1)
                        Spacer(minLength: 4)
                        StatusPill(s.tone, s.status)
                    }
                    VStack(alignment: .leading, spacing: 4) {
                        Text(appliance.equipment.label).font(.headline)
                        StatusPill(s.tone, s.status)
                    }
                }
                Text([s.headline, s.detail].compactMap { $0 }.joined(separator: " · ")).font(.footnote).foregroundStyle(Theme.text2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .multilineTextAlignment(.leading)
        }
        .frame(maxHeight: .infinity)
        .cardSurface()
        .opacity(appliance.equipment.isOffline ? 0.65 : 1)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
    }
}

extension Appliance {
    var icon: String {
        switch equipment.kind {
        case "washer": "washer"
        case "dishwasher": "dishwasher"
        case "fridge": "refrigerator"
        default: "powerplug"
        }
    }
}

struct AppliancesView: View {
    @Environment(HouseStore.self) private var store
    @Environment(\.pageSize) private var size
    @State private var selected: String?

    var body: some View {
        let items = store.appliances
        // l'appareil qui a quelque chose à dire d'abord
        let shown = items.first { $0.id == selected } ?? items.first(where: \.isNoteworthy) ?? items.first
        Screen(title: "Appareils", showsAlert: store.error != nil) {
            if items.isEmpty {
                if store.loaded {
                    EmptyCard(icon: "washer", title: "Aucun appareil connecté", text: "Renseignez les variables THINQ_* dans le fichier .env du serveur, puis redémarrez-le.")
                }
            } else {
                Hero(Appliance.sentence(items), tint: Theme.purple) {
                    // au-delà de 30 min, LG ne répond plus : mieux vaut le dire que montrer d'anciens états
                    if let seen = items.compactMap(\.equipment.lastSeen).max(), store.now - seen > 1800 {
                        VStack(alignment: size == .compact ? .leading : .trailing, spacing: 8) {
                            StatusPill(.warning, "LG ThinQ ne répond plus")
                            Text("Dernière réponse \(Format.age(store.now - seen)). Ces états ne sont pas à jour.").font(.subheadline).foregroundStyle(Theme.text2)
                        }
                    }
                }
                if size == .compact {
                    ForEach(items) { a in NavigationLink { ApplianceView(id: a.id) } label: { ApplianceRow(appliance: a) }.buttonStyle(.plain) }
                } else {
                    // grand écran : les appareils en rangée, le détail de celui qui est choisi dessous
                    BalancedGrid(minimum: 230) {
                        ForEach(items) { a in
                            Button { selected = a.id } label: {
                                ApplianceRow(appliance: a).overlay { if a.id == shown?.id { RoundedRectangle(cornerRadius: 22).strokeBorder(Theme.purple, lineWidth: 2) } }
                            }
                            .buttonStyle(.plain)
                            .accessibilityAddTraits(a.id == shown?.id ? .isSelected : [])
                        }
                    }
                    if let shown { ApplianceDetail(id: shown.id).id(shown.id) }
                }
            }
        }
    }
}

/// Page d'un appareil (téléphone, ou ouverte depuis l'accueil).
struct ApplianceView: View {
    @Environment(HouseStore.self) private var store
    let id: String

    var body: some View {
        Screen(title: store.appliances.first { $0.id == id }?.equipment.label ?? "Appareil", showsAlert: store.error != nil) { ApplianceDetail(id: id) }
    }
}

private struct ApplianceDetail: View {
    @Environment(HouseStore.self) private var store
    @Environment(\.pageSize) private var size
    let id: String
    @State private var period = Period.week
    @State private var activity = Query<SeriesData>()
    @State private var power = Query<SeriesData?>()

    private var appliance: Appliance? { store.appliances.first { $0.id == id } }
    private var plug: Equipment? {
        store.assignments.first { $0.applianceId == id }.flatMap { a in store.equipment.first { $0.id == a.plugId } }
    }

    var body: some View {
        VStack(spacing: 16) {
            if let a = appliance {
                hero(a)
                if size == .compact { SegmentPicker($period) }
                Columns(stacked: size != .wide) {
                    LineChartCard(
                        a.isFridge ? "Consignes" : "Activité",
                        subtitle: a.isFridge ? "Réfrigérateur et congélateur" : "Temps restant du cycle : chaque descente est un lavage", query: activity,
                        aside: { PeriodAside(period: $period) }
                    )
                    if let plug, let data = power.value.flatMap({ $0 }) {
                        LineChartCard(
                            "Consommation électrique", subtitle: "Puissance mesurée par la prise « \(plug.label) »", unit: "W", lines: data.series.map { ChartLine($0) },
                            domain: data.range, gaps: data.series.mergedGaps(from: data.range.start, to: data.range.end), step: true, fromZero: true, height: 190,
                            isLoading: power.isLoading, error: power.error
                        )
                    }
                }
                if !a.isFridge, plug == nil, !store.plugs.isEmpty { Note("Aucune prise associée à cet appareil : Réglages › Prises connectées.") }
            } else {
                EmptyCard(icon: "questionmark", title: "Appareil introuvable", text: "Il n'est plus déclaré par LG ThinQ.")
            }
        }
        .load(activity, period) { store, p in
            let metrics = appliance?.isFridge == true ? ["fridge_setpoint", "freezer_setpoint"] : ["remaining_minutes"]
            return try await store.series(metrics.map { (id, $0) }, p)
        }
        .load(power, PowerKey(period: period, plug: plug?.id)) { store, key in
            guard let plug = key.plug else { return nil }
            return try await store.series([(plug, "power")], key.period)
        }
    }

    private struct PowerKey: Hashable {
        var period: Period
        var plug: String?
    }

    private func hero(_ a: Appliance) -> some View {
        let s = a.summary(now: store.now)
        return Hero(a.sentence(now: store.now), tint: Theme.purple) {
            HStack(spacing: 12) {
                if let p = a.progress { ProgressRing(value: p, size: 42) }
                StatusPill(s.tone, s.status)
            }
        } figures: {
            ForEach(figures(a), id: \.label) { f in Figure(label: f.label, value: f.value, meta: f.meta) }
            if let plug {
                let r = Plugs.readings(plug, store.index)
                Figure(label: "Consommation", value: r.power.map(Format.watts) ?? "—", unit: "W", meta: r.energyDay.map { "\(Format.energyDay($0)) aujourd'hui" } ?? "prise \(plug.label)")
            }
        }
    }

    /// Hors ligne, seuls les réglages et compteurs restent affichés : pas de dernier état trompeur.
    private func figures(_ a: Appliance) -> [(label: String, value: String, meta: String?)] {
        let rows: [(String, String, String?, Bool)] = switch a.equipment.kind {
        case "fridge": [
            ("Réfrigérateur", "fridge_setpoint", "consigne", true), ("Congélateur", "freezer_setpoint", "consigne", true),
            ("Porte ouverte", "door_open", nil, false), ("Mode express", "express_mode", nil, false), ("Mode éco", "eco_mode", nil, false),
        ]
        case "dishwasher": [
            ("Temps restant", "remaining_minutes", nil, false), ("Durée du cycle", "total_minutes", nil, false), ("Programme", "course", nil, false),
            ("Porte ouverte", "door_open", nil, false), ("Rinçage à remplir", "rinse_refill", nil, false),
        ]
        default: [
            ("Temps restant", "remaining_minutes", nil, false), ("Durée du cycle", "total_minutes", nil, false),
            ("Cycles effectués", "cycle_count", nil, true), ("Pilotage à distance", "remote_control", nil, false),
        ]
        }
        return rows.map { label, key, meta, stable in (label, a.equipment.isOffline && !stable ? "—" : Format.latest(a[key]), meta) }
    }
}
