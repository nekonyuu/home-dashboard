import SwiftUI

/// Coupe de la maison : ciel du moment, fenêtre éclairée quand ça chauffe, ballon, appareils, PAC. Décorative : les
/// chiffres sont dans les tuiles de l'accueil. La couleur du ballon n'est pas un niveau (le volume n'est pas mesuré).
struct HouseScene: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var night: Bool
    var heating: Bool
    var dhwHeating: Bool
    var washer: Bool?
    var washerProgress: Double?
    var dishwasher: Bool?
    var fridge: Bool

    private var pumpActive: Bool { heating || dhwHeating }

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 30, paused: !pumpActive || reduceMotion)) { context in
            Canvas { ctx, size in
                ctx.scaleBy(x: size.width / 400, y: size.width / 400)
                draw(&ctx, angle: pumpActive && !reduceMotion ? context.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 4) / 4 * 2 * .pi : 0)
            }
        }
        .aspectRatio(400 / 182, contentMode: .fit)
        .accessibilityHidden(true)
    }

    private func draw(_ ctx: inout GraphicsContext, angle: Double) {
        typealias S = Theme.Scene
        func rect(_ x: Double, _ y: Double, _ w: Double, _ h: Double, _ r: Double = 0) -> Path {
            Path(roundedRect: CGRect(x: x, y: y, width: w, height: h), cornerRadius: r)
        }
        func circle(_ x: Double, _ y: Double, _ r: Double) -> Path { Path(ellipseIn: CGRect(x: x - r, y: y - r, width: 2 * r, height: 2 * r)) }
        func line(_ x1: Double, _ y1: Double, _ x2: Double, _ y2: Double) -> Path {
            Path { $0.move(to: CGPoint(x: x1, y: y1)); $0.addLine(to: CGPoint(x: x2, y: y2)) }
        }

        if night {
            for (x, y, r) in [(48.0, 33.0, 1.6), (84, 60, 1.2), (132, 22, 1.4), (244, 28, 1.2), (296, 52, 1.6), (384, 81, 1.2), (24, 92, 1.2)] {
                ctx.fill(circle(x, y, r), with: .color(.white.opacity(0.55)))
            }
            ctx.fill(circle(352, 32, 15).subtracting(circle(360, 27, 14)), with: .color(S.moon))
        } else {
            ctx.fill(circle(352, 32, 15), with: .color(S.sun))
        }
        ctx.fill(rect(0, 160, 400, 22), with: .color(S.ground))
        ctx.fill(Path { $0.addLines([CGPoint(x: 40, y: 88), CGPoint(x: 170, y: 28), CGPoint(x: 300, y: 88)]); $0.closeSubpath() }, with: .color(S.roof))
        ctx.fill(rect(52, 86, 236, 74), with: .color(S.wall))
        ctx.stroke(rect(52, 86, 236, 74), with: .color(S.line), lineWidth: 2)
        ctx.stroke(line(164, 87, 164, 160), with: .color(S.line), lineWidth: 2)
        ctx.stroke(line(226, 87, 226, 160), with: .color(S.line), lineWidth: 2)
        ctx.fill(rect(64, 96, 88, 34, 3), with: .color(heating ? S.window : S.windowOff))
        ctx.stroke(line(108, 96, 108, 130), with: .color(S.line), lineWidth: 1.5)
        if fridge {
            ctx.stroke(rect(174, 104, 16, 50, 3), with: .color(S.ink), lineWidth: 1.5)
            ctx.stroke(line(174, 120, 190, 120), with: .color(S.ink), lineWidth: 1.5)
        }
        if let dishwasher {
            let c = dishwasher ? S.appliance : S.stroke
            ctx.stroke(rect(196, 130, 22, 24, 3), with: .color(c), lineWidth: 1.5)
            ctx.stroke(line(200, 135, 214, 135), with: .color(c), lineWidth: 1.5)
        }
        ctx.fill(rect(234, 96, 16, 58, 8), with: .color(S.dhw.opacity(dhwHeating ? 1 : 0.7)))
        if let washer {
            ctx.stroke(rect(256, 124, 24, 30, 3), with: .color(S.ink), lineWidth: 1.5)
            ctx.stroke(circle(268, 140, 7), with: .color(washer ? S.appliance.opacity(0.35) : S.line), lineWidth: 2.5)
            if washer {
                let arc = Path { $0.addArc(center: CGPoint(x: 268, y: 140), radius: 7, startAngle: .degrees(-90), endAngle: .degrees(-90 + 360 * (washerProgress ?? 1)), clockwise: false) }
                ctx.stroke(arc, with: .color(S.appliance), style: .init(lineWidth: 2.5, lineCap: .round))
            }
        }
        ctx.stroke(line(289, 148, 316, 148), with: .color(pumpActive ? S.heat : S.line), lineWidth: 4)
        let unit = Color(hex: 0x5A6C96)
        ctx.fill(rect(316, 128, 58, 32, 4), with: .color(S.roof))
        ctx.stroke(rect(316, 128, 58, 32, 4), with: .color(unit), lineWidth: 1.5)
        for y in [137.0, 144, 151] { ctx.stroke(line(354, y, 368, y), with: .color(unit), lineWidth: 1.5) }
        let fan = Color(hex: 0x9FB3D9)
        ctx.stroke(circle(335, 144, 11), with: .color(fan), lineWidth: 1.3)
        for k in 0..<4 {
            let a = angle + Double(k) * .pi / 4
            ctx.stroke(line(335 - 11 * cos(a), 144 - 11 * sin(a), 335 + 11 * cos(a), 144 + 11 * sin(a)), with: .color(fan), lineWidth: 1.3)
        }
    }
}
