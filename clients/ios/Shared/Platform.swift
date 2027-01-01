import SwiftUI

// Ce qui diffère entre iOS et macOS, à un seul endroit : les écrans n'ont pas de `#if`.

#if os(macOS)
nonisolated let isMac = true
#else
nonisolated let isMac = false
#endif

nonisolated extension Color {
    /// Couleur claire ou sombre selon l'apparence.
    init(light: Color, dark: Color) {
        #if os(macOS)
        self.init(nsColor: NSColor(name: nil) { NSColor($0.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? dark : light) })
        #else
        self.init(uiColor: UIColor { UIColor($0.userInterfaceStyle == .dark ? dark : light) })
        #endif
    }
}

/// Nature d'un champ : choisit le clavier et le remplissage automatique d'iOS.
enum FieldKind { case url, username, password, address, postalCode, price }

extension View {
    func field(_ kind: FieldKind) -> some View {
        #if os(macOS)
        autocorrectionDisabled().labelsHidden().multilineTextAlignment(kind == .price ? .trailing : .leading)
        #else
        let keyboard: UIKeyboardType = switch kind {
        case .url: .URL
        case .price: .decimalPad
        case .postalCode: .numberPad
        default: .default
        }
        let content: UITextContentType? = switch kind {
        case .url: .URL
        case .username: .username
        case .password: .password
        case .address: .fullStreetAddress
        case .postalCode: .postalCode
        case .price: nil
        }
        return keyboardType(keyboard).textContentType(content).autocorrectionDisabled()
            .labelsHidden().multilineTextAlignment(kind == .price ? .trailing : .leading)
            .textInputAutocapitalization(kind == .address ? .sentences : .never)
        #endif
    }

    /// Titre de page : grand sur téléphone, discret ailleurs (sur Mac, celui de la fenêtre).
    func pageTitle(_ title: String, large: Bool = false) -> some View {
        #if os(macOS)
        navigationTitle(title)
        #else
        navigationTitle(title).navigationBarTitleDisplayMode(large ? .automatic : .inline)
        #endif
    }

    /// Feuille : mi-hauteur sur iPhone, taille fixe sur Mac, où elle prendrait sinon celle de son contenu.
    func sheetSize(width: CGFloat = 420, height: CGFloat = 480, half: Bool = false) -> some View {
        #if os(macOS)
        frame(width: width, height: height)
        #else
        presentationDetents(half ? [.medium, .large] : [.large])
        #endif
    }
}
