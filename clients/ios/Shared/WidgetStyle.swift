import MaisonKit
import SwiftUI
import WidgetKit

// Briques des widgets : plein cadre, un dégradé qui dit la situation, texte blanc, aucune carte.

extension WidgetBackground {
    /// (haut, bas) en clair puis en sombre ; assez foncé pour que le texte blanc reste lisible.
    private var stops: (light: (UInt32, UInt32), dark: (UInt32, UInt32)) {
        switch self {
        case .warm: ((0xC2601A, 0xA33A16), (0x4A2A16, 0x7A3718)) // ça chauffe (chauffage ou ballon)
        case .calm: ((0x4B5A72, 0x2F3B50), (0x1B222E, 0x2B3545)) // au repos, consommation, donnée inconnue
        case .water: ((0x17707C, 0x12515F), (0x0C2B33, 0x14454F)) // ballon au repos
        case .sun: ((0x1D63B8, 0x3A84CF), (0x0C1A33, 0x1F3D66))
        case .cloud: ((0x526780, 0x6D8299), (0x1D2736, 0x344156))
        case .rain: ((0x394A66, 0x566B88), (0x141C29, 0x2C3A50))
        case .night: ((0x101A3A, 0x2A3A68), (0x080D1F, 0x18234A))
        case .good: ((0x1D7A53, 0x125C42), (0x0C2E22, 0x155039))
        case .fair: ((0x9A6A06, 0x7A4D05), (0x3A2A06, 0x5E420A))
        case .poor: ((0xB23A3A, 0x8C2424), (0x3D1414, 0x6B2020))
        }
    }

    func gradient(_ scheme: ColorScheme) -> LinearGradient {
        let c = scheme == .dark ? stops.dark : stops.light
        return LinearGradient(colors: [Self.color(c.0), Self.color(c.1)], startPoint: .top, endPoint: .bottom)
    }

    private static func color(_ hex: UInt32) -> Color {
        Color(red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}

struct WidgetGradient: View {
    @Environment(\.colorScheme) private var scheme
    let name: WidgetBackground

    var body: some View { name.gradient(scheme) }
}

extension WidgetFamily {
    enum Accessory { case circular, rectangular, inline }

    /// Forme sur l'écran verrouillé ; elle n'existe pas sur Mac.
    var accessory: Accessory? {
        #if os(macOS)
        nil
        #else
        switch self {
        case .accessoryCircular: .circular
        case .accessoryRectangular: .rectangular
        case .accessoryInline: .inline
        default: nil
        }
        #endif
    }

    var isAccessory: Bool { accessory != nil }
}

/// Texte d'une ligne, en blanc plus ou moins marqué.
struct Ink: View {
    enum Weight { case light, medium, semibold, rounded }

    let content: String
    let size: CGFloat
    var alpha = 1.0
    var weight = Weight.medium
    var lines = 1

    init(_ content: String, _ size: CGFloat, alpha: Double = 1, _ weight: Weight = .medium, lines: Int = 1) {
        self.content = content
        self.size = size
        self.alpha = alpha
        self.weight = weight
        self.lines = lines
    }

    var body: some View {
        Text(content).font(font).foregroundStyle(.white.opacity(alpha)).lineLimit(lines).minimumScaleFactor(0.6)
    }

    private var font: Font {
        switch weight {
        case .light: .system(size: size, weight: .light)
        case .medium: .system(size: size, weight: .medium)
        case .semibold: .system(size: size, weight: .semibold)
        case .rounded: .system(size: size, weight: .semibold, design: .rounded)
        }
    }
}

struct Glyph: View {
    let name: String
    let size: CGFloat
    var alpha = 1.0

    init(_ name: String, _ size: CGFloat, alpha: Double = 1) {
        self.name = name
        self.size = size
        self.alpha = alpha
    }

    var body: some View {
        Image(systemName: name).resizable().scaledToFit().frame(width: size, height: size).foregroundStyle(.white.opacity(alpha)).accessibilityHidden(true)
    }
}

struct Hairline: View {
    var body: some View { Color.white.opacity(0.18).frame(height: 1) }
}

/// Espace fixe, ou ressort sans hauteur.
struct Gap: View {
    var height: CGFloat?

    init(_ height: CGFloat? = nil) { self.height = height }

    var body: some View { if let height { Color.clear.frame(width: 0, height: height) } else { Spacer(minLength: 0) } }
}

struct WidgetTitle: View {
    let name: String
    let icon: String

    var body: some View {
        HStack(spacing: 4) {
            Ink(name, 13, .semibold)
            Glyph(icon, 11)
        }
    }
}

struct StateLine: View {
    let state: WidgetState
    var size: CGFloat = 12

    var body: some View {
        HStack(spacing: 4) {
            Glyph(state.icon, size)
            Ink(state.text, size, .semibold)
        }
    }
}

/// « symbole, libellé … valeur ».
struct ValueLine: View {
    let icon: String
    let name: String
    let value: String
    var unit = ""

    var body: some View {
        HStack(spacing: 7) {
            Glyph(icon, 13, alpha: 0.9)
            Ink(name, 12, alpha: 0.75)
            Spacer(minLength: 0)
            Ink(value, 16, .rounded)
            if !unit.isEmpty { Ink(unit, 11, alpha: 0.75) }
        }
        .accessibilityElement(children: .combine)
    }
}

private func bar(_ ctx: GraphicsContext, _ rect: CGRect, _ alpha: Double) {
    let r = min(7 / 3, rect.width / 2, rect.height / 2)
    ctx.fill(Path(roundedRect: rect, cornerRadius: r), with: .color(.white.opacity(alpha)))
}

/// Barres de pluie : la hauteur dit l'intensité, le temps sec est un trait, une tranche manquante reste vide.
struct RainGraph: View {
    let data: WeatherWidget
    let height: CGFloat

    var body: some View {
        VStack(spacing: 0) {
            Canvas { ctx, size in
                for b in data.rainBars {
                    let h = b.height == 0 ? 2 : b.height * size.height
                    bar(ctx, CGRect(x: b.left * size.width, y: size.height - h, width: max(b.width * size.width - 2, 4 / 3), height: h), b.height == 0 ? 0.35 : 0.9)
                }
            }
            .frame(height: height)
            .accessibilityLabel("Pluie dans l'heure : \(data.rainHeadline.title), \(data.rainHeadline.detail)")
            HStack(spacing: 0) {
                Ink("Maint.", 10, alpha: 0.7)
                Spacer(minLength: 0)
                Ink(data.rain.map { Paris.clock($0.coveredUntil) } ?? "", 10, alpha: 0.7)
            }
        }
        .frame(maxWidth: 260)
        .frame(maxWidth: .infinity)
    }
}

/// 7 jours de consommation : chauffage plein, eau chaude au-dessus en transparence ; un jour sans donnée reste vide.
struct WeekGraph: View {
    let week: [HeatingWidget.ConsumptionDay]
    let height: CGFloat

    var body: some View {
        let top = max(week.map { ($0.heat ?? 0) + ($0.dhw ?? 0) }.max() ?? 0, 0.001)
        VStack(spacing: 0) {
            Canvas { ctx, size in
                let slot = size.width / Double(week.count)
                for (i, d) in week.enumerated() {
                    guard let heat = d.heat, let dhw = d.dhw else { continue }
                    let (h, e) = (heat / top * size.height, dhw / top * size.height)
                    let (x, w) = (Double(i) * slot + slot * 0.19, slot * 0.62)
                    if h > 0 { bar(ctx, CGRect(x: x, y: size.height - h, width: w, height: h), 0.95) }
                    if e > 0 { bar(ctx, CGRect(x: x, y: max(size.height - h - e - 1, 0), width: w, height: e), 0.45) }
                }
            }
            .frame(height: height)
            .accessibilityLabel("Consommation : " + week.map { d in "\(WidgetFormat.initial(d.day)) \(WidgetFormat.fixed(d.heat.map { $0 + (d.dhw ?? 0) }))" }.joined(separator: ", ") + " kWh")
            HStack(spacing: 0) { ForEach(week, id: \.day) { Ink(WidgetFormat.initial($0.day), 10, alpha: 0.7).fixedSize().frame(maxWidth: .infinity) } }
        }
        .frame(maxWidth: 259) // 7 cases de 37 : tient sur les plus petits iPhone
        .frame(maxWidth: .infinity)
    }
}

/// Widgets de l'écran verrouillé : iOS les teinte lui-même, donc ni fond ni couleur.
struct AccessoryWidget: View {
    let family: WidgetFamily
    let icon: String
    let value: String
    let title: String
    let lines: [String]
    let inline: String

    var body: some View {
        switch family.accessory {
        case .inline: Text(inline)
        case .circular:
            ZStack {
                AccessoryWidgetBackground()
                VStack(spacing: 0) {
                    Glyph(icon, 13)
                    Ink(value, 17, .rounded)
                }
                .padding(.horizontal, 4)
            }
            .accessibilityElement(children: .combine)
        default:
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 4) {
                    Glyph(icon, 12)
                    Ink(title, 14, .semibold)
                }
                ForEach(lines, id: \.self) { Ink($0, 12) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
        }
    }
}

struct WidgetFailure: View {
    let family: WidgetFamily
    let message: String

    var body: some View {
        if family.isAccessory {
            Text(family.accessory == .circular ? "—" : "Dashboard injoignable")
        } else {
            VStack(alignment: .leading, spacing: 4) {
                Ink("Dashboard injoignable", 14, .semibold)
                Ink(message, 11, alpha: 0.75, lines: 4)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        }
    }
}
