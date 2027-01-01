import MaisonKit
import SwiftUI
import WidgetKit

enum WeatherFocus: String, CaseIterable, Sendable { case automatic, rain, hours, days, air }

/// Lieu affiché par le widget Météo.
struct WidgetPlace: Sendable {
    /// `nil` : la maison.
    var name: String?
    /// Position du téléphone indisponible : on montre la maison, et on le dit.
    var fallback = false
}

/// Widget Météo & air : température dehors, pluie dans l'heure, heures et jours à venir, air des pièces.
struct WeatherWidgetView: View {
    let data: WeatherWidget
    let place: WidgetPlace
    let focus: WeatherFocus
    let family: WidgetFamily

    private var placeName: String { place.name ?? "Maison" }
    private var placeIcon: String { place.name == nil ? "house.fill" : "location.fill" }
    private var temperature: String { WidgetFormat.degrees(data.outdoor, 0) }

    var page: Page { focus == .air ? .air : .meteo }
    var background: WidgetBackground { focus == .air ? data.worstLevel?.widgetBackground ?? .calm : data.background }

    var body: some View {
        if family.isAccessory { accessory } else {
            VStack(alignment: .leading, spacing: 0) {
                if focus == .air { air } else if family == .systemSmall { small } else { wide }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }

    @ViewBuilder private var small: some View {
        let rain = data.rainHeadline
        WidgetTitle(name: placeName, icon: placeIcon)
        Ink(temperature, 46, .light)
        if data.remote { Ink("prévu", 10, alpha: 0.7) }
        Gap()
        Glyph(data.wet ? "cloud.rain.fill" : data.symbol, 18)
        Gap(4)
        Ink(rain.title, 12, .semibold)
        Ink(place.fallback ? "Position indisponible" : rain.detail, 11, alpha: 0.75)
    }

    @ViewBuilder private var wide: some View {
        header
        Gap()
        if family == .systemLarge {
            if data.wet, !data.rainBars.isEmpty {
                RainGraph(data: data, height: 40)
                Gap(10)
            }
            if !data.hours.isEmpty {
                Hairline()
                Gap(8)
                hourColumns
                Gap(8)
            }
            if !data.days.isEmpty {
                Hairline()
                Gap(6)
                ForEach(data.days.prefix(data.wet ? 3 : 5)) { dayRow($0) }
            }
            Gap()
        } else {
            middle
        }
        Gap(6)
        if place.fallback { Ink("Position indisponible : lieu de la maison", 10, alpha: 0.75) } else { airLine }
    }

    /// Le lieu et la température à gauche, la pluie à droite.
    private var header: some View {
        let rain = data.rainHeadline
        return HStack(alignment: .top, spacing: 0) {
            VStack(alignment: .leading, spacing: 0) {
                WidgetTitle(name: placeName, icon: placeIcon)
                HStack(alignment: .lastTextBaseline, spacing: 4) {
                    Ink(temperature, 40, .light)
                    if data.remote { Ink("prévu", 10, alpha: 0.7) }
                }
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 0) {
                Glyph(data.symbol, 20)
                Gap(3)
                Ink(rain.title, 13, .semibold)
                Ink(data.wet || data.todayRange.isEmpty ? rain.detail : data.todayRange, 11, alpha: 0.75)
            }
        }
    }

    /// Bloc central du format moyen. Automatique : la pluie quand elle tombe ou arrive, sinon les jours.
    @ViewBuilder private var middle: some View {
        let chosen = focus == .automatic ? (data.wet ? .rain : .days) : focus
        if chosen == .rain, !data.rainBars.isEmpty { RainGraph(data: data, height: 34) }
        else if chosen == .hours, !data.hours.isEmpty { hourColumns }
        else if chosen != .rain, !data.days.isEmpty { dayColumns }
        else { Ink(data.configured ? "Pas de prévision ici" : "Choisissez le lieu de la maison dans Réglages", 12, alpha: 0.75, lines: 2) }
    }

    private var hourColumns: some View {
        HStack(spacing: 0) {
            ForEach(Array(data.hours.enumerated()), id: \.offset) { i, h in
                if i > 0 { Spacer(minLength: 0) }
                VStack(spacing: 3) {
                    Ink(WidgetFormat.hour(h.at, now: data.now), 11, alpha: 0.75, .semibold)
                    Glyph(h.sky.widgetSymbol(night: data.isNight(h.at)), 17)
                    Ink(WidgetFormat.degrees(h.temperature, 0), 13, .rounded)
                }
                .frame(width: 40)
            }
        }
    }

    private var dayColumns: some View {
        HStack(spacing: 0) {
            ForEach(Array(data.days.prefix(4).enumerated()), id: \.offset) { i, d in
                if i > 0 { Spacer(minLength: 0) }
                VStack(spacing: 3) {
                    Ink(WidgetFormat.dayName(d.day, now: data.now), 11, alpha: 0.75, .semibold)
                    Glyph(d.sky.widgetSymbol(night: false), 17)
                    HStack(spacing: 4) {
                        Ink(WidgetFormat.degrees(d.tMax, 0), 13, .rounded)
                        Ink(WidgetFormat.degrees(d.tMin, 0), 13, alpha: 0.65, .rounded)
                    }
                }
                .frame(width: 62)
            }
        }
    }

    private func dayRow(_ d: ForecastDay) -> some View {
        HStack(spacing: 8) {
            Ink(WidgetFormat.dayName(d.day, now: data.now), 13, .semibold).frame(width: 58, height: 22, alignment: .leading)
            Glyph(d.sky.widgetSymbol(night: false), 15)
            Spacer(minLength: 0)
            if let mm = d.rainMm, mm > 0 { Ink("\(WidgetFormat.fixed(mm)) mm", 11, alpha: 0.7).padding(.trailing, 10) }
            Ink(WidgetFormat.degrees(d.tMin, 0), 14, alpha: 0.65, .rounded)
            Ink(WidgetFormat.degrees(d.tMax, 0), 14, .rounded)
        }
        .accessibilityElement(children: .combine)
    }

    /// La pièce la plus chargée en CO₂ donne le niveau ; on la nomme.
    @ViewBuilder private var airLine: some View {
        if let room = data.worstRoom, let level = data.worstLevel {
            HStack(spacing: 5) {
                Glyph(level.symbol, 11)
                Ink(level.label, 11, .semibold)
                Ink("\(room.label) · CO₂ \(WidgetFormat.fixed(room.co2, 0)) ppm", 11, alpha: 0.75)
            }
        }
    }

    /// Une ligne par pièce, la plus chargée en tête.
    @ViewBuilder private var air: some View {
        let compact = family == .systemSmall
        HStack(spacing: 0) {
            WidgetTitle(name: "Air intérieur", icon: "leaf.fill")
            Spacer(minLength: 0)
            if !compact, data.outdoor != nil { Ink("Dehors \(temperature)", 11, alpha: 0.75) }
        }
        Gap(4)
        if let level = data.worstLevel {
            StateLine(state: WidgetState(text: level.label, icon: level.symbol), size: compact ? 17 : 20)
        } else {
            Ink("Aucune mesure", 17, .semibold)
        }
        Gap(family == .systemLarge ? 14 : nil)
        ForEach(Array(data.rooms.prefix(family == .systemLarge ? 8 : 3).enumerated()), id: \.offset) { _, room in
            Hairline()
            HStack(spacing: 6) {
                if let level = AirLevel(co2: room.co2) { Glyph(level.symbol, 10, alpha: 0.9) }
                Ink(room.label, 12, .semibold)
                Spacer(minLength: 0)
                if !compact { Ink("\(WidgetFormat.degrees(room.temperature)) · \(WidgetFormat.fixed(room.humidity, 0)) %", 11, alpha: 0.75).padding(.trailing, 8) }
                Ink(WidgetFormat.fixed(room.co2, 0), 13, .rounded)
                if !compact { Ink("ppm", 10, alpha: 0.7) }
            }
            .padding(.vertical, 3)
            .accessibilityElement(children: .combine)
        }
        if family == .systemLarge { Gap() }
    }

    @ViewBuilder private var accessory: some View {
        if focus == .air {
            let level = data.worstLevel
            let co2 = WidgetFormat.fixed(data.worstRoom?.co2, 0)
            AccessoryWidget(
                family: family, icon: level?.symbol ?? "leaf.fill", value: co2, title: level?.label ?? "Air —",
                lines: data.worstRoom.map { [$0.label, "CO₂ \(co2) ppm"] } ?? ["Aucune mesure"], inline: "\(level?.label ?? "Air —") · \(co2) ppm"
            )
        } else {
            let rain = data.rainHeadline
            AccessoryWidget(
                family: family, icon: data.wet ? "cloud.rain.fill" : data.symbol, value: data.rainDelay ?? temperature, title: "\(temperature) · \(placeName)",
                lines: [rain.title, data.wet ? rain.detail : data.todayRange], inline: "\(temperature) · \(rain.title)"
            )
        }
    }
}
