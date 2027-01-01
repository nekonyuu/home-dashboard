import MaisonKit
import SwiftUI
import WidgetKit

enum HeatingFocus: String, CaseIterable, Sendable { case room, dhw, consumption }

/// Widget Chauffage : le séjour, l'eau chaude ou la consommation en grand, dans tous les formats.
struct HeatingWidgetView: View {
    let data: HeatingWidget
    let focus: HeatingFocus
    let family: WidgetFamily

    private struct Block {
        var name, icon, value, setpoint: String
        var state: WidgetState
    }

    private var room: Block {
        Block(name: "Séjour", icon: "house.fill", value: WidgetFormat.degrees(data.indoor), setpoint: HeatingWidget.setpointText(data.setpoint), state: data.state)
    }

    private var dhw: Block {
        Block(name: "Eau chaude", icon: "drop.fill", value: WidgetFormat.degrees(data.dhwTemperature, 0), setpoint: HeatingWidget.setpointText(data.dhwSetpoint), state: data.dhwState)
    }

    private var main: Block { focus == .dhw ? dhw : room }
    private var total: String { WidgetFormat.fixed(data.totalKwh) }

    var page: Page { focus == .consumption ? .energy : focus == .dhw ? .dhw : .heating }
    var background: WidgetBackground { focus == .consumption ? .calm : main.state.warm ? .warm : focus == .dhw ? .water : .calm }

    var body: some View {
        if family.isAccessory { accessory } else {
            VStack(alignment: .leading, spacing: 0) {
                if focus == .consumption { consumption } else if family == .systemSmall { hero } else { overview }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }

    /// Le grand chiffre : titre, valeur fine, puis l'état en bas.
    @ViewBuilder private var hero: some View {
        WidgetTitle(name: main.name, icon: main.icon)
        Ink(main.value, 46, .light)
        Gap()
        StateLine(state: main.state)
        Ink(main.setpoint, 11, alpha: 0.75)
    }

    @ViewBuilder private var overview: some View {
        let other = focus == .dhw ? room : dhw
        HStack(spacing: 16) {
            VStack(alignment: .leading, spacing: 0) { hero }.frame(width: 148, alignment: .leading)
            VStack(spacing: 7) {
                ValueLine(icon: other.icon, name: other.name, value: other.value)
                Hairline()
                ValueLine(icon: "thermometer", name: "Dehors", value: WidgetFormat.degrees(data.outdoor))
                Hairline()
                ValueLine(icon: "bolt.fill", name: data.dayTitle, value: total, unit: "kWh")
            }
        }
        .frame(height: family == .systemLarge ? 130 : nil)
        if family == .systemLarge {
            Gap(12)
            Hairline()
            Gap(10)
            Ink("7 derniers jours publiés", 12, .semibold)
            Gap(8)
            week(90)
            Gap(6)
            Ink(split, 11, alpha: 0.75)
        }
    }

    @ViewBuilder private var consumption: some View {
        HStack(spacing: 0) {
            WidgetTitle(name: ["Conso", data.dayLabel].compactMap { $0 }.joined(separator: " "), icon: "bolt.fill")
            Spacer(minLength: 0)
            if family != .systemSmall { Ink("7 jours", 11, alpha: 0.7) }
        }
        HStack(alignment: .lastTextBaseline, spacing: 3) {
            Ink(total, family == .systemSmall ? 40 : 34, .light)
            Ink("kWh", 14, alpha: 0.75)
        }
        Gap()
        if family == .systemSmall {
            Ink("Chauffage \(WidgetFormat.fixed(data.heatKwh))", 11, alpha: 0.85)
            Ink("Eau chaude \(WidgetFormat.fixed(data.dhwKwh))", 11, alpha: 0.85)
        } else {
            week(family == .systemLarge ? 170 : 44)
            if family == .systemLarge {
                Gap(8)
                Ink(split, 12, alpha: 0.85)
            }
        }
    }

    @ViewBuilder private func week(_ height: CGFloat) -> some View {
        if data.week.isEmpty { Ink("Aucune consommation publiée", 12, alpha: 0.75) } else { WeekGraph(week: data.week, height: height) }
    }

    private var split: String {
        data.heatKwh == nil ? "Chauffage — · eau chaude —" : "Chauffage \(WidgetFormat.fixed(data.heatKwh)) · eau chaude \(WidgetFormat.fixed(data.dhwKwh)) kWh"
    }

    @ViewBuilder private var accessory: some View {
        if focus == .consumption {
            AccessoryWidget(
                family: family, icon: "bolt.fill", value: total, title: "\(total) kWh",
                lines: ["\(data.dayTitle) · chauf. \(WidgetFormat.fixed(data.heatKwh))", "eau chaude \(WidgetFormat.fixed(data.dhwKwh))"],
                inline: "\(data.dayTitle) : \(total) kWh"
            )
        } else {
            let second = focus == .dhw ? "Séjour \(room.value)" : "ECS \(dhw.value) · dehors \(WidgetFormat.degrees(data.outdoor, 0))"
            AccessoryWidget(
                family: family, icon: main.icon, value: focus == .dhw ? main.value : WidgetFormat.degrees(data.indoor, 0), title: "\(main.name) \(main.value)",
                lines: [main.state.text, second], inline: "\(main.value) · \(main.state.text)"
            )
        }
    }
}
