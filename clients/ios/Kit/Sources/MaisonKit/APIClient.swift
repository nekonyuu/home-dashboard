// Client de l'API du dashboard. Deux adresses possibles : celle de la maison (Wi-Fi) et l'adresse HTTPS de l'extérieur.
import Foundation

public struct BasicCredentials: Codable, Sendable, Equatable {
    public var user: String
    public var password: String

    public init(user: String, password: String) {
        self.user = user
        self.password = password
    }

    var header: String { "Basic " + Data("\(user):\(password)".utf8).base64EncodedString() }
}

public struct ServerConfiguration: Sendable, Equatable {
    public var local: URL?
    public var remote: URL?
    /// Identifiants d'un éventuel proxy authentifié : envoyés seulement à l'adresse extérieure, et seulement en HTTPS.
    public var credentials: BasicCredentials?

    public init(local: URL?, remote: URL? = nil, credentials: BasicCredentials? = nil) {
        self.local = local
        self.remote = remote
        self.credentials = credentials
    }

    /// Adresse saisie à la main : « nas:8080 » devient `http://nas:8080`, `nil` si elle est illisible.
    public static func parse(_ text: String, defaultScheme: String = "http") -> URL? {
        var t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return nil }
        if !t.contains("://") { t = "\(defaultScheme)://\(t)" }
        while t.hasSuffix("/") { t.removeLast() }
        guard let url = URL(string: t), ["http", "https"].contains(url.scheme), url.host()?.isEmpty == false else { return nil }
        return url
    }
}

public enum APIError: Error, Sendable, Equatable {
    case notConfigured
    case unreachable
    case http(status: Int, message: String)
    /// Réponse illisible : autre service à cette adresse, ou serveur trop ancien.
    case unexpectedResponse

    public var message: String {
        switch self {
        case .notConfigured: "Aucune adresse de serveur : renseignez-la dans Réglages."
        case .unreachable: "Serveur injoignable"
        case .http(401, _): "Accès refusé : vérifiez l'identifiant et le mot de passe dans Réglages."
        case .http(_, let message): message
        case .unexpectedResponse: "Réponse inattendue du serveur."
        }
    }

    public var isNotFound: Bool { if case .http(404, _) = self { true } else { false } }
}

public protocol HTTPTransport: Sendable {
    func data(for request: URLRequest) async throws -> (Data, URLResponse)
}

extension URLSession: HTTPTransport {
    public func data(for request: URLRequest) async throws -> (Data, URLResponse) { try await data(for: request, delegate: nil) }
}

public actor APIClient {
    public enum Route: String, Sendable { case local, remote }

    struct Endpoint: Sendable, Equatable {
        var url: URL
        var route: Route
    }

    /// Au-delà, on considère être hors de la maison et on passe à l'adresse extérieure.
    static let localProbeTimeout: TimeInterval = 2

    private var configuration: ServerConfiguration
    private let transport: any HTTPTransport
    private var active: Endpoint?
    private var resolving: Task<Endpoint, any Error>?
    private var epoch = 0

    public init(configuration: ServerConfiguration, transport: (any HTTPTransport)? = nil) {
        self.configuration = configuration
        self.transport = transport ?? URLSession(configuration: {
            let c = URLSessionConfiguration.ephemeral
            c.requestCachePolicy = .reloadIgnoringLocalCacheData
            c.timeoutIntervalForRequest = 15
            return c
        }())
    }

    /// Adresse utilisée en ce moment (`nil` tant qu'aucune n'a répondu).
    public var route: Route? { active?.route }

    public func update(_ configuration: ServerConfiguration) {
        guard configuration != self.configuration else { return }
        self.configuration = configuration
        forgetRoute()
    }

    /// À appeler quand le réseau change : l'adresse de la maison redevient prioritaire.
    public func forgetRoute() {
        epoch += 1
        active = nil
        resolving = nil
    }

    // MARK: Choix de l'adresse

    private func endpoint() async throws -> Endpoint {
        if let active { return active }
        if let resolving { return try await resolving.value }
        let task = Task { try await self.resolve() }
        let started = epoch
        resolving = task
        defer { if started == epoch { resolving = nil } }
        let found = try await task.value
        if started == epoch { active = found }
        return found
    }

    private func resolve() async throws -> Endpoint {
        let candidates = [
            configuration.local.map { Endpoint(url: $0, route: .local) },
            configuration.remote.map { Endpoint(url: $0, route: .remote) },
        ].compactMap { $0 }
        guard let last = candidates.last else { throw APIError.notConfigured }
        // la dernière adresse n'est pas sondée : sa propre erreur sera plus parlante
        for candidate in candidates.dropLast() where await answers(candidate) { return candidate }
        return last
    }

    /// Le dashboard répond-il vraiment ? Un portail captif ou un autre « nas » ne compte pas.
    private func answers(_ endpoint: Endpoint) async -> Bool {
        var request = makeRequest(endpoint, "GET", "/api/health", [:], nil)
        request.timeoutInterval = Self.localProbeTimeout
        guard let (data, response) = try? await transport.data(for: request), (response as? HTTPURLResponse)?.statusCode == 200 else { return false }
        return (try? Self.decoder.decode(Health.self, from: data)) != nil
    }

    // MARK: Requêtes

    static let decoder: JSONDecoder = {
        let d = JSONDecoder()
        d.keyDecodingStrategy = .convertFromSnakeCase
        return d
    }()

    static let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.keyEncodingStrategy = .convertToSnakeCase
        return e
    }()

    private func makeRequest(_ endpoint: Endpoint, _ method: String, _ path: String, _ query: [String: String], _ body: Data?) -> URLRequest {
        var url = endpoint.url.appending(path: path)
        if !query.isEmpty { url.append(queryItems: query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }) }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body {
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        if endpoint.route == .remote, url.scheme == "https", let credentials = configuration.credentials {
            request.setValue(credentials.header, forHTTPHeaderField: "Authorization")
        }
        return request
    }

    private func send<T: Decodable & Sendable>(
        _ method: String, _ path: String, _ query: [String: String] = [:], body: Data? = nil, timeout: TimeInterval? = nil
    ) async throws -> T {
        // un seul nouvel essai : l'adresse retenue ne répond plus (on vient de sortir de chez soi). Toutes les écritures
        // de l'API sont idempotentes, les rejouer est sans effet.
        for attempt in 0...1 {
            let endpoint = try await endpoint()
            var request = makeRequest(endpoint, method, path, query, body)
            if let timeout { request.timeoutInterval = timeout }
            do {
                let (data, response) = try await transport.data(for: request)
                return try Self.read(data, response)
            } catch let error as URLError {
                if error.code == .cancelled || Task.isCancelled { throw CancellationError() }
                let canSwitch = configuration.local != nil && configuration.remote != nil
                if active == endpoint { forgetRoute() }
                if attempt == 1 || !canSwitch { throw APIError.unreachable }
            }
        }
        throw APIError.unreachable
    }

    private struct Detail: Decodable { var detail: String }

    private static func read<T: Decodable>(_ data: Data, _ response: URLResponse) throws -> T {
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let detail = (try? decoder.decode(Detail.self, from: data))?.detail
            throw APIError.http(status: status, message: detail ?? "Erreur HTTP \(status)")
        }
        do { return try decoder.decode(T.self, from: data) } catch { throw APIError.unexpectedResponse }
    }

    // MARK: Routes

    /// Relève immédiate du cloud ; le serveur la limite à une par minute.
    public func refresh() async throws -> RefreshResult { try await send("POST", "/api/refresh", timeout: 45) }
    public func health() async throws -> Health { try await send("GET", "/api/health") }
    public func equipment() async throws -> [Equipment] { try await send("GET", "/api/equipment") }
    public func latest() async throws -> [Latest] { try await send("GET", "/api/latest") }
    public func schedule() async throws -> Schedule { try await send("GET", "/api/schedule") }

    public func series(_ equipment: String, _ metric: String, from: Epoch, to: Epoch, bucket: BucketSize? = nil) async throws -> Series {
        var q = ["equipment": equipment, "metric": metric, "from": String(from), "to": String(to)]
        q["bucket"] = bucket?.rawValue
        return try await send("GET", "/api/series", q)
    }

    /// Plusieurs séries en parallèle, dans l'ordre demandé.
    public nonisolated func series(
        _ requests: [(equipment: String, metric: String)], from: Epoch, to: Epoch, bucket: BucketSize? = nil
    ) async throws -> [Series] {
        try await withThrowingTaskGroup(of: (Int, Series).self) { group in
            for (i, r) in requests.enumerated() {
                group.addTask { (i, try await self.series(r.equipment, r.metric, from: from, to: to, bucket: bucket)) }
            }
            var found: [(Int, Series)] = []
            for try await s in group { found.append(s) }
            return found.sorted { $0.0 < $1.0 }.map(\.1)
        }
    }

    public func cycles(from: Epoch, to: Epoch) async throws -> [Cycle] {
        try await send("GET", "/api/cycles", ["from": String(from), "to": String(to)])
    }

    public func energy(from: Day, to: Day) async throws -> [EnergyDay] { try await send("GET", "/api/energy", ["from": from, "to": to]) }

    /// `nil` : plages d'heures creuses non configurées (404).
    public func tariffSplit(from: Day, to: Day) async throws -> TariffSplit? {
        do { return try await send("GET", "/api/energy/tariff-split", ["from": from, "to": to]) as TariffSplit } catch let e as APIError where e.isNotFound {
            return nil
        }
    }

    public func power(day: Day) async throws -> PowerDay { try await send("GET", "/api/energy/power", ["day": day]) }

    public func forecast(at place: Coordinates? = nil) async throws -> Forecast {
        try await send("GET", "/api/forecast", place.map { ["lat": String($0.latitude), "lon": String($0.longitude)] } ?? [:])
    }

    public func plugEnergy(from: Day, to: Day) async throws -> [PlugEnergyDay] { try await send("GET", "/api/plugs/energy", ["from": from, "to": to]) }
    public func plugEnergyHourly(day: Day) async throws -> [PlugEnergyHours] { try await send("GET", "/api/plugs/energy/hourly", ["day": day]) }

    public func prices() async throws -> Prices { try await send("GET", "/api/settings/prices") }
    public func setPrices(_ prices: Prices) async throws -> Prices {
        try await send("PUT", "/api/settings/prices", body: Self.encoder.encode(prices))
    }

    public func assignments() async throws -> [Assignment] { try await send("GET", "/api/assignments") }
    public func assign(plug: String, to appliance: String?) async throws -> [Assignment] {
        try await send("PUT", "/api/assignments/\(plug)", body: JSONEncoder().encode(["appliance_id": appliance]))
    }

    public func homePlace() async throws -> HomePlace { try await send("GET", "/api/settings/home-place") }
    public func setHomePlace(_ place: Coordinates, label: String) async throws -> HomePlace {
        struct Body: Encodable { var latitude, longitude: Double; var label: String }
        return try await send("PUT", "/api/settings/home-place", body: Self.encoder.encode(Body(latitude: place.latitude, longitude: place.longitude, label: label)))
    }
    public func resetHomePlace() async throws -> HomePlace { try await send("DELETE", "/api/settings/home-place") }

    public func searchPlaces(postalCode: String) async throws -> [FoundPlace] { try await send("GET", "/api/places/search", ["postal_code": postalCode]) }
    /// En POST : l'adresse saisie reste hors des journaux d'accès.
    public func searchAddress(_ query: String) async throws -> [FoundPlace] {
        try await send("POST", "/api/places/address", body: Self.encoder.encode(["query": query]))
    }
    public func locate(_ place: Coordinates) async throws -> FoundPlace {
        try await send("GET", "/api/places/locate", ["lat": String(place.latitude), "lon": String(place.longitude)])
    }
}
