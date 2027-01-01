import MaisonKit
import SwiftUI

/// Couleurs du dashboard (clients/web/src/ds/tokens.css), claires et sombres. La palette des séries est validée pour le
/// contraste et le daltonisme : ne pas la modifier seule, les deux clients doivent rester d'accord.
nonisolated enum Theme {
    static let background = adaptive(0xEEF1F5, 0x0F141C)
    static let surface = adaptive(0xFFFFFF, 0x171D27)
    static let surface2 = adaptive(0xF4F6F9, 0x1E2632)
    static let surface3 = adaptive(0xE9EDF2, 0x283141)
    static let border = adaptive(0xE3E7ED, 0x252E3B)
    static let text = adaptive(0x101828, 0xEEF1F6)
    static let text2 = adaptive(0x475467, 0xC0C8D4)
    static let text3 = adaptive(0x5D6B82, 0x8E9AAB)
    static let bandInk = adaptive(0xC3D3EC, 0x2F4264)
    static let gapInk = adaptive(0xBDBDBB, 0x4A4F58)

    static let blue = adaptive(0x2A78D6, 0x3987E5)
    static let orange = adaptive(0xEB6834, 0xD95926)
    static let green = adaptive(0x1BAF7A, 0x199E70)
    static let yellow = adaptive(0xEDA100, 0xC98500)
    static let pink = adaptive(0xE87BA4, 0xD55181)
    static let forest = adaptive(0x008300, 0x008300)
    static let purple = adaptive(0x6250D6, 0x9085E9)

    /// Scène de la maison et bandeau du ciel : ambiance propre, la même en clair et en sombre (ou presque).
    enum Scene {
        static let night = adaptive(0x22304F, 0x1B2640)
        static let day = adaptive(0x3D6AA8, 0x2F568C)
        static let ground = adaptive(0x1A2540, 0x141D33)
        static let wall = Color(hex: 0x2C3A5C)
        static let roof = Color(hex: 0x3A4A72)
        static let line = Color(hex: 0x46577F)
        static let ink = Color(hex: 0xB8C4DE)
        static let stroke = Color(hex: 0x7F8DAD)
        static let window = Color(hex: 0xFFC864)
        static let windowOff = Color(hex: 0x3B4A6B)
        static let moon = Color(hex: 0xF4E7C5)
        static let sun = Color(hex: 0xFFD36B)
        static let good = Color(hex: 0x7BE3B4)
        static let heat = Color(hex: 0x4C93EA)
        static let dhw = Color(hex: 0xEB6834)
        static let appliance = Color(hex: 0xB69CFF)
    }

    /// Couleur fixe par mesure ; une consigne reprend la teinte de ce qu'elle pilote, en pointillé.
    static func metric(_ key: String) -> Color {
        switch key {
        case "dhw_temperature", "dhw_setpoint", "dhw_charge_setpoint": orange
        case "room_temperature", "room_setpoint", "remaining_minutes", "temperature": green
        case "flow_temperature", "flow_setpoint", "co2": yellow
        case "return_temperature", "current", "battery": pink
        case "circulator_flow", "power", "pressure": forest
        case "modulation", "wifi_rssi", "freezer_setpoint", "voltage", "noise": purple
        default: blue
        }
    }

    static func isSetpoint(_ key: String) -> Bool { key.hasSuffix("setpoint") }

    /// Une couleur par module de la station, d'après son rang de découverte (stable).
    static func module(_ rank: Int) -> Color { [green, blue, yellow, purple, pink, orange, forest][rank % 7] }
    /// Une couleur par prise, distincte du chauffage et de l'eau chaude.
    static func plug(_ rank: Int) -> Color { [pink, forest, purple, green][rank % 4] }

    private static func adaptive(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(uiColor: UIColor { UIColor(Color(hex: $0.userInterfaceStyle == .dark ? dark : light)) })
    }
}

nonisolated extension Color {
    init(hex: UInt32) {
        self.init(red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}

extension Tone {
    var color: Color {
        switch self {
        case .good: Tone.adaptive(0x0E7A55, 0x6FE0B2)
        case .info: Tone.adaptive(0x1F5FB0, 0x8DB8F2)
        case .warning: Tone.adaptive(0x8A5A00, 0xFAB219)
        case .critical: Tone.adaptive(0xB42323, 0xEF7A7A)
        case .neutral: Theme.text3
        }
    }

    var icon: String {
        switch self {
        case .good: "checkmark.circle"
        case .info: "clock"
        case .warning: "exclamationmark.triangle"
        case .critical: "xmark.octagon"
        case .neutral: "minus.circle"
        }
    }

    private static func adaptive(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(uiColor: UIColor { UIColor(Color(hex: $0.userInterfaceStyle == .dark ? dark : light)) })
    }
}

/// Hachures : heures creuses, trous de collecte, consigne inconnue.
struct Hatch: View {
    var color: Color
    var spacing: CGFloat = 7

    var body: some View {
        Canvas { ctx, size in
            var path = Path()
            for x in stride(from: -size.height, to: size.width, by: spacing) {
                path.move(to: CGPoint(x: x, y: size.height))
                path.addLine(to: CGPoint(x: x + size.height, y: 0))
            }
            ctx.stroke(path, with: .color(color), lineWidth: 2)
        }
        .clipped()
        .accessibilityHidden(true)
    }
}
