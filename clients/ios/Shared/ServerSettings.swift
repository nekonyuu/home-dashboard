import Foundation
import MaisonKit
import Security

/// Groupe commun à l'app et à ses widgets (`project.yml`).
private let appGroup = "group.com.nekonyuu.maison"

/// Adresses du dashboard, gardées sur l'appareil ; les identifiants du proxy extérieur vont dans le trousseau. L'app et ses
/// widgets lisent les mêmes.
struct ServerSettings {
    static let defaultLocal = "http://nas:8080"
    private static let localKey = "localURL"
    private static let remoteKey = "remoteURL"

    private static var shared: UserDefaults? { UserDefaults(suiteName: appGroup) }

    var local: String
    var remote: String
    var user: String
    var password: String

    /// `-localURL http://127.0.0.1:8765` au lancement remplace l'adresse (serveur de démo).
    static func load() -> ServerSettings {
        let arguments = UserDefaults.standard.volatileDomain(forName: UserDefaults.argumentDomain)
        let value = { (key: String) in arguments[key] as? String ?? shared?.string(forKey: key) }
        let credentials = Keychain.read()
        return ServerSettings(
            local: value(localKey) ?? defaultLocal,
            remote: value(remoteKey) ?? "",
            user: credentials?.user ?? "", password: credentials?.password ?? ""
        )
    }

    func save() {
        Self.shared?.set(local, forKey: Self.localKey)
        Self.shared?.set(remote, forKey: Self.remoteKey)
        Keychain.write(user.isEmpty ? nil : BasicCredentials(user: user, password: password))
    }

    var remoteURL: URL? { ServerConfiguration.parse(remote, defaultScheme: "https") }

    var configuration: ServerConfiguration {
        ServerConfiguration(
            local: ServerConfiguration.parse(local), remote: remoteURL,
            credentials: user.isEmpty ? nil : BasicCredentials(user: user, password: password)
        )
    }

    /// Ce qui empêche d'enregistrer, en clair.
    var problem: String? {
        if !local.isEmpty, ServerConfiguration.parse(local) == nil { return "L'adresse à la maison est illisible." }
        if !remote.isEmpty {
            guard let url = remoteURL else { return "L'adresse à l'extérieur est illisible." }
            if url.scheme != "https" { return "L'adresse à l'extérieur doit être en HTTPS." }
        }
        if local.isEmpty, remote.isEmpty { return "Renseignez au moins une adresse." }
        return nil
    }
}

private enum Keychain {
    private static var query: [CFString: Any] {
        var q: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: "maison.proxy", kSecAttrAccount: "credentials"]
        #if os(macOS)
        // trousseau d'iOS plutôt que l'ancien ; sans groupe nommé, c'est celui des droits de l'app, le même pour ses widgets
        q[kSecUseDataProtectionKeychain] = true
        #else
        q[kSecAttrAccessGroup] = appGroup
        #endif
        return q
    }

    static func read() -> BasicCredentials? {
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query.merging([kSecReturnData: true]) { $1 } as CFDictionary, &result)
        guard status == errSecSuccess, let data = result as? Data else { return nil }
        return try? JSONDecoder().decode(BasicCredentials.self, from: data)
    }

    static func write(_ credentials: BasicCredentials?) {
        SecItemDelete(query as CFDictionary)
        // lisible téléphone verrouillé : les widgets se rafraîchissent aussi à ce moment-là
        guard let credentials, let data = try? JSONEncoder().encode(credentials) else { return }
        SecItemAdd(query.merging([kSecValueData: data, kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 } as CFDictionary, nil)
    }
}
