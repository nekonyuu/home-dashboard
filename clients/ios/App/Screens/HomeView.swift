import MaisonKit
import SwiftUI

struct HomeView: View {
    @Environment(HouseStore.self) private var store
    @State private var energy = Query<[EnergyDay]>()

    var body: some View {
        Screen(title: Paris.greeting(store.now), showsAlert: !store.loaded || store.error != nil) {
            Text(subtitle).font(.subheadline).foregroundStyle(Theme.text3).frame(maxWidth: .infinity, alignment: .leading)
            scene
            ForEach(store.appliances.filter(\.isNoteworthy)) { a in
                NavigationLink { ApplianceView(id: a.id) } label: { ApplianceRow(appliance: a) }.buttonStyle(.plain)
            }
            if let t = store.timeline { DayTimelineView(timeline: t) }
            CardGrid {
                comfort
                hotWater
            }
            consumption
            weather
        }
        .load(energy, store.today) { store, day in try await store.api.energy(from: Paris.shift(day, by: -62), to: day) }
    }

    private var subtitle: String {
        Paris.longDay(store.today) + " · " + (store.index.newest.map { "dernière mesure \(Format.age(store.now - $0))" } ?? "en attente des premières mesures")
    }

    private var index: LatestIndex { store.index }
    private var comfortReached: Bool? { Comfort.reached(index.number("room_temperature"), index.number("room_setpoint")) }
    private var dhwHeating: Bool { store.weekCycles?.last?.ongoing == true }

    // MARK: La maison en ce moment

    private var summary: String {
        store.loaded ? Sentence.house(
            comfortReached: comfortReached, heatingOn: store.heatingOn, heatingSince: store.timeline?.heatingSince, dhw: store.dhwState,
            running: store.appliances.filter(\.isRunning).map { ($0.name, $0.end.map(Paris.clock)) }
        ) : store.waiting
    }

    private var scene: some View {
        let night = Paris.isNight(store.now)
        let sky = night ? Theme.Scene.night : Theme.Scene.day
        let appliance = { (kind: String) in store.appliances.first { $0.equipment.kind == kind } }
        let active = store.heatingOn || dhwHeating
        return VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 12) {
                Text(summary).font(.body).foregroundStyle(Color(hex: 0xE1E7F3)).fixedSize(horizontal: false, vertical: true)
                if store.loaded { systemPill }
            }
            .padding(.horizontal, 18)
            .padding(.top, 18)
            HouseScene(
                night: night, heating: store.heatingOn, dhwHeating: dhwHeating, washer: appliance("washer")?.isRunning,
                washerProgress: appliance("washer")?.progress, dishwasher: appliance("dishwasher")?.isRunning, fridge: appliance("fridge") != nil
            )
            .frame(maxWidth: 560)
            .frame(maxWidth: .infinity)
            .background(alignment: .bottom) { Theme.Scene.ground.frame(height: 30) }
            Grid(horizontalSpacing: 1, verticalSpacing: 1) {
                GridRow {
                    tile("Séjour", Format.degrees(index.number("room_temperature")), index.number("room_setpoint").map { "consigne \(Format.degrees($0))" }, Theme.Scene.good, .heating)
                    tile("Eau chaude", Format.degrees(index.number("dhw_temperature")), dhwHeating ? "en chauffe" : store.dhwState?.label.lowercased(), Color(hex: 0xFFB08F), .dhw)
                }
                GridRow {
                    tile("Dehors", Format.degrees(index.number("outdoor_temperature")), nil, Theme.Scene.ink, .meteo)
                    tile("Pompe à chaleur", active ? "En marche" : index.bool("heating_ongoing") == nil ? "—" : "À l'arrêt", index.number("flow_temperature").map { "départ \(Format.degrees($0))" }, Color(hex: 0xA9CBF7), .heating)
                }
            }
            .background(Theme.Scene.line.opacity(0.6))
        }
        .background(sky)
        .clipShape(.rect(cornerRadius: 26))
        .environment(\.skyColor, sky)
    }

    @ViewBuilder private var systemPill: some View {
        if store.problem == nil {
            pill("checkmark.circle", "Tout fonctionne", Theme.Scene.good)
        } else {
            PageLink(page: .system) { pill("exclamationmark.triangle", "À vérifier : voir le système", Theme.Scene.window) }.buttonStyle(.plain)
        }
    }

    private func pill(_ icon: String, _ text: String, _ color: Color) -> some View {
        Label(text, systemImage: icon).font(.subheadline.weight(.semibold)).foregroundStyle(color)
            .padding(.horizontal, 12).padding(.vertical, 7).background(color.opacity(0.16), in: .capsule)
    }

    private func tile(_ label: String, _ value: String, _ meta: String?, _ color: Color, _ page: Page) -> some View {
        PageLink(page: page) { SceneTile(label: label, value: value, meta: meta, metaColor: color) }.buttonStyle(.plain)
    }

    // MARK: Cartes

    private var comfort: some View {
        let errors = Int(index.number("active_errors") ?? 0)
        let next = store.schedule?.nextChange(now: store.now)
        return Card("Confort", icon: "flame", tint: Theme.green) {
            if errors > 0 {
                StatusPill(.critical, errors > 1 ? "\(errors) erreurs" : "1 erreur")
            } else if let ok = comfortReached {
                StatusPill(ok ? .good : .info, ok ? "Consigne atteinte" : store.heatingOn ? "Chauffe en cours" : "Sous la consigne")
            }
        } content: {
            BigValue(value: index.number("room_temperature").map { Format.number($0, unit: "°C") } ?? "—", unit: "°C")
            Text("Consigne \(Text(Format.celsius(index.number("room_setpoint"))).bold())\(next.map { ", passe à \(Format.celsius($0.setpoint)) \($0.when)" } ?? "")")
                .font(.subheadline).foregroundStyle(Theme.text2)
            PageFooter(page: .heating)
        }
    }

    private var hotWater: some View {
        Card("Eau chaude", icon: "drop", tint: Theme.orange) {
            if let s = store.dhwState { StatusPill(s.tone, s.label) }
        } content: {
            BigValue(value: index.number("dhw_temperature").map { Format.number($0, unit: "°C") } ?? "—", unit: "°C")
            Text("Consigne \(Text(Format.celsius(index.number("dhw_setpoint"))).bold())\(lastCycle)").font(.subheadline).foregroundStyle(Theme.text2)
            PageFooter(page: .dhw)
        }
    }

    private var lastCycle: String {
        guard let cycles = store.weekCycles else { return "" }
        guard let c = cycles.last else { return " · aucune chauffe sur 7 jours" }
        if c.ongoing { return " · chauffe depuis \(Paris.clock(c.start))" }
        return " · dernière chauffe " + [
            "\(Paris.relativeDay(c.start, now: store.now).lowercased()) à \(Paris.clock(c.start))", c.durationSeconds.map { Format.duration($0) }, c.energyWh.map { Format.quantity($0 / 1000, "kWh") },
        ].compactMap { $0 }.joined(separator: " · ")
    }

    private var consumption: some View {
        let month = MonthComparison(DayTotals.group(energy.value ?? []))
        return Card("Consommation", icon: "bolt") {
            if let r = month?.current.range { Text("\(Paris.month(r.from, short: true).capitalizedFirst), au \(Int(r.to.suffix(2)) ?? 0)").font(.caption).foregroundStyle(Theme.text3) }
        } content: {
            if let m = month {
                BigValue(value: Format.kwh(m.current.kwh), unit: "kWh")
                Text(m.change.map { "\(Format.change($0)) par rapport à \(Paris.month(m.previous!.range.from, short: true)), à la même date" } ?? "mois précédent incomplet")
                    .font(.subheadline).foregroundStyle(Theme.text2)
                SplitBar(parts: [
                    .init(id: "1", label: "Chauffage", color: Theme.blue, value: m.current.heating, display: Format.kwh(m.current.heating) + " kWh"),
                    .init(id: "2", label: "Eau chaude", color: Theme.orange, value: m.current.dhw, display: Format.kwh(m.current.dhw) + " kWh"),
                ])
            } else if let e = energy.error {
                ErrorNote(error: e)
            } else {
                Text(energy.isLoading ? "Lecture des consommations…" : "Aucune consommation reçue d'Atlantic pour l'instant.").font(.subheadline).foregroundStyle(Theme.text2)
            }
            PageFooter(page: .energy)
        }
    }

    @ViewBuilder private var weather: some View {
        let modules = store.modules
        let rain = store.forecast?.rain
        if !modules.isEmpty || rain != nil {
            Card("Air et météo", icon: "cloud") {
                if let w = modules.worstAir { StatusPill(w.tone, w.label) }
            } content: {
                TileGrid {
                    if let t = rain?.tile(now: store.now) { MetricTile(label: "Pluie dans l'heure", value: t.value, meta: t.meta, metaColor: t.dry ? Tone.good.color : Theme.text2) }
                    ForEach(modules.sorted { $0.outdoor && !$1.outdoor }) { m in
                        MetricTile(label: m.outdoor ? "\(m.label) · dehors" : m.label, value: Format.degrees(m.offline ? nil : m.temperature), meta: meta(m), metaColor: m.air.map(\.tone.color) ?? Theme.text2)
                    }
                }
                HStack(spacing: 20) {
                    PageFooter(page: .meteo)
                    if !modules.isEmpty { PageFooter(page: .air, title: "Air de la maison") }
                }
            }
        }
    }

    private func meta(_ m: WeatherModule) -> String? {
        if m.offline { return "hors ligne" }
        if let a = m.air, let co2 = m.co2 { return "CO₂ \(Format.number(co2)) ppm · \(a.label.lowercased())" }
        return m.humidity.map { "humidité \(Format.number($0)) %" }
    }
}

extension EnvironmentValues {
    @Entry var skyColor: Color = Theme.Scene.night
}

/// Case chiffrée sous la scène.
private struct SceneTile: View {
    @Environment(\.skyColor) private var sky
    let label: String
    let value: String
    let meta: String?
    let metaColor: Color

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption).foregroundStyle(Theme.Scene.ink)
            Text(value).font(.system(.title, design: .rounded, weight: .bold)).foregroundStyle(.white).lineLimit(1).minimumScaleFactor(0.6)
            Text(meta ?? " ").font(.caption).foregroundStyle(metaColor).lineLimit(1).minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(sky)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
    }
}
