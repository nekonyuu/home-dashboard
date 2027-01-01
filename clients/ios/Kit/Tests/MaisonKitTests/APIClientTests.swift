import Foundation
import Testing
@testable import MaisonKit

/// Serveurs simulés : réponse par hôte, requêtes enregistrées.
actor FakeTransport: HTTPTransport {
    var down: Set<String>
    var status = 200
    var body: Data?
    private(set) var requests: [URLRequest] = []

    init(down: Set<String> = []) { self.down = down }

    func set(down: Set<String>) { self.down = down }
    func answer(_ status: Int, _ body: String) { self.status = status; self.body = Data(body.utf8) }

    func data(for request: URLRequest) async throws -> (Data, URLResponse) {
        requests.append(request)
        if down.contains(request.url!.host()!) { throw URLError(.cannotConnectToHost) }
        let isHealth = request.url!.path == "/api/health"
        let data = try isHealth || body == nil ? Data(contentsOf: Bundle.module.url(forResource: "health", withExtension: "json", subdirectory: "Fixtures")!) : body!
        return (data, HTTPURLResponse(url: request.url!, statusCode: isHealth ? 200 : status, httpVersion: nil, headerFields: nil)!)
    }

    var hosts: [String] { requests.map { $0.url!.host()! } }
}

@Suite struct APIClientTests {
    let both = ServerConfiguration(
        local: URL(string: "http://nas:8080"), remote: URL(string: "https://maison.example"), credentials: .init(user: "moi", password: "secret")
    )

    @Test func prefersHomeAddress() async throws {
        let t = FakeTransport()
        let api = APIClient(configuration: both, transport: t)
        _ = try await api.health()
        #expect(await api.route == .local)
        #expect(await t.hosts.allSatisfy { $0 == "nas" })
        #expect(await t.requests.allSatisfy { $0.value(forHTTPHeaderField: "Authorization") == nil })
    }

    @Test func fallsBackToRemoteWithCredentials() async throws {
        let t = FakeTransport(down: ["nas"])
        let api = APIClient(configuration: both, transport: t)
        _ = try await api.health()
        #expect(await api.route == .remote)
        #expect(await t.requests.last?.value(forHTTPHeaderField: "Authorization") == "Basic bW9pOnNlY3JldA==")
    }

    @Test func switchesWhenLeavingHome() async throws {
        let t = FakeTransport()
        let api = APIClient(configuration: both, transport: t)
        _ = try await api.health()
        await t.set(down: ["nas"])
        _ = try await api.health()
        #expect(await api.route == .remote)
        await t.set(down: [])
        await api.forgetRoute()
        _ = try await api.health()
        #expect(await api.route == .local)
    }

    @Test func neverSendsCredentialsInClear() async throws {
        let t = FakeTransport(down: ["nas"])
        let api = APIClient(configuration: .init(local: both.local, remote: URL(string: "http://maison.example"), credentials: both.credentials), transport: t)
        _ = try await api.health()
        #expect(await t.requests.allSatisfy { $0.value(forHTTPHeaderField: "Authorization") == nil })
    }

    @Test func reportsErrors() async throws {
        let t = FakeTransport(down: ["nas"])
        let api = APIClient(configuration: .init(local: both.local), transport: t)
        await #expect(throws: APIError.unreachable) { try await api.health() }
        await #expect(throws: APIError.notConfigured) { try await APIClient(configuration: .init(local: nil), transport: t).health() }
        await t.set(down: [])
        await t.answer(400, #"{"detail":"prise inconnue"}"#)
        await #expect(throws: APIError.http(status: 400, message: "prise inconnue")) { try await api.latest() }
        await t.answer(200, "<html>")
        await #expect(throws: APIError.unexpectedResponse) { try await api.latest() }
    }

    @Test func missingTariffSplitIsNotAnError() async throws {
        let t = FakeTransport()
        await t.answer(404, #"{"detail":"plages non configurées"}"#)
        #expect(try await APIClient(configuration: both, transport: t).tariffSplit(from: "2026-11-01", to: "2026-11-01") == nil)
    }

    @Test func clearingSendsNull() async throws {
        let t = FakeTransport()
        let api = APIClient(configuration: both, transport: t)
        await t.answer(200, "[]")
        _ = try await api.assign(plug: "plug_1", to: nil)
        #expect(await t.requests.last?.httpBody == Data(#"{"appliance_id":null}"#.utf8))
        #expect(await t.requests.last?.url?.path == "/api/assignments/plug_1")
        await t.answer(200, #"{"off_peak":null,"peak":0.2}"#)
        _ = try await api.setPrices(Prices(offPeak: nil, peak: 0.2))
        let sent = try await JSONSerialization.jsonObject(with: #require(t.requests.last?.httpBody)) as? [String: Any]
        #expect(sent?["off_peak"] is NSNull)
        #expect(sent?["peak"] as? Double == 0.2)
    }

    @Test(arguments: [
        ("nas:8080", "http://nas:8080"), (" http://nas:8080/ ", "http://nas:8080"), ("https://x.fr/maison/", "https://x.fr/maison"),
        ("", nil), ("ftp://nas", nil), ("http://", nil),
    ]) func parsesAddresses(text: String, expected: String?) {
        #expect(ServerConfiguration.parse(text)?.absoluteString == expected)
    }
}
