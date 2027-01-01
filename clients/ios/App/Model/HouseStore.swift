import Foundation
import MaisonKit
import Network
import Observation
import WidgetKit

/// État partagé par les écrans : dernières valeurs, équipements, santé du serveur, prévisions. Relu toutes les minutes
/// tant que l'app est au premier plan ; en cas d'échec, les dernières données reçues restent affichées avec l'erreur.
@Observable final class HouseStore {
    let api: APIClient

    private(set) var settings: ServerSettings
    private(set) var route: APIClient.Route?
    private(set) var now = Date().epoch
    /// Augmente à chaque relecture : les écrans rechargent alors leurs propres données (voir `Query`).
    private(set) var generation = 0

    private(set) var index = LatestIndex()
    private(set) var equipment: [Equipment] = []
    private(set) var health: Health?
    private(set) var schedule: Schedule?
    private(set) var forecast: Forecast?
    private(set) var timeline: DayTimeline?
    /// Chauffes du ballon sur 7 jours.
    private(set) var weekCycles: [Cycle]?
    var assignments: [Assignment] = []
    private(set) var loaded = false
    private(set) var error: APIError?

    private var lastLiveRefresh = Date.distantPast
    private let monitor = NWPathMonitor()

    init() {
        let settings = ServerSettings.load()
        self.settings = settings
        api = APIClient(configuration: settings.configuration)
        monitor.pathUpdateHandler = { [api] _ in Task { await api.forgetRoute() } }
        monitor.start(queue: .main)
    }

    // MARK: Dérivés

    var appliances: [Appliance] { Appliance.all(equipment, index) }
    var modules: [WeatherModule] { WeatherModule.all(equipment, index) }
    var plugs: [Equipment] { Plugs.all(equipment) }

    var problem: SystemProblem? {
        if let error {
            let title = if case .unreachable = error { "Serveur du dashboard injoignable." } else { "Lecture impossible." }
            let cause = if case .unreachable = error { "Vérifiez le réseau, ou l'adresse dans Réglages." } else { error.message }
            return SystemProblem(tone: .critical, title: title, detail: loaded ? cause + " Les valeurs affichées peuvent être anciennes." : cause)
        }
        return health.flatMap { SystemState.problem(health: $0, equipment: equipment, newest: index.newest, now: now) }
    }

    var dhwState: DhwState? {
        DhwState.of(
            on: index.bool("dhw_on"), heating: weekCycles?.last?.ongoing ?? false,
            temperature: index.number("dhw_temperature"), setpoint: index.number("dhw_setpoint")
        )
    }

    /// Phrase affichée tant qu'aucune mesure n'est arrivée.
    var waiting: String { error == nil ? "Lecture des dernières mesures…" : "Aucune mesure reçue pour l'instant." }
    var heatingOn: Bool { index.bool("heating_ongoing") == true }

    // MARK: Lecture

    /// Boucle de rafraîchissement, à lancer dans une tâche liée au premier plan.
    func run() async {
        await liveRefresh()
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(60))
            if !Task.isCancelled { await reload() }
        }
    }

    /// Relit l'API tout de suite, puis demande au serveur de relever le cloud (il limite à une fois par minute) et relit
    /// s'il y a du nouveau.
    func liveRefresh(force: Bool = false) async {
        await reload()
        guard error == nil, force || Date().timeIntervalSince(lastLiveRefresh) > 60 else { return }
        lastLiveRefresh = Date()
        if let result = try? await api.refresh(), result.status == "refreshed" { await reload() }
    }

    func reload() async {
        now = Date().epoch
        do {
            async let health = api.health()
            async let equipment = api.equipment()
            async let latest = api.latest()
            let (h, e, l) = try await (health, equipment, latest)
            self.health = h
            self.equipment = e
            index = LatestIndex(l)
            error = nil
            loaded = true
        } catch is CancellationError {
            return
        } catch {
            self.error = error as? APIError ?? .unreachable
            route = await api.route
            return
        }
        route = await api.route
        generation += 1
        await reloadContext()
    }

    /// Données secondaires : chacune peut manquer sans gêner les autres.
    private func reloadContext() async {
        let now = now
        async let schedule = api.schedule()
        async let forecast = api.forecast()
        async let assignments = api.assignments()
        async let cycles = api.cycles(from: now - 7 * 86400, to: now)
        if let v = try? await cycles { weekCycles = v }
        if let v = try? await schedule { self.schedule = v }
        if let v = try? await forecast { self.forecast = v }
        if let v = try? await assignments { self.assignments = v }
        await reloadTimeline()
    }

    private func reloadTimeline() async {
        let now = now
        let start = Paris.epoch(Paris.day(now))
        let washers = appliances.filter { !$0.isFridge }
        // états enregistrés au seul changement : deux jours d'avance pour connaître celui du début de journée
        var states = washers.map { ($0.id, "run_state") }
        if let e = index.first("heating_ongoing")?.equipment { states.append((e, "heating_ongoing")) }
        let temperatures = ["room_temperature", "outdoor_temperature"].compactMap { m in index.first(m).map { ($0.equipment, m) } }
        async let stateSeries = api.series(states, from: start - 2 * 86400, to: now, bucket: .fiveMinutes)
        async let temperatureSeries = api.series(temperatures, from: start, to: now)
        async let split = api.tariffSplit(from: Paris.day(now), to: Paris.day(now))
        guard let s = try? await stateSeries, let t = try? await temperatureSeries else { return }
        timeline = DayTimeline(
            now: now, states: s, temperatures: t, cycles: (weekCycles ?? []).filter { ($0.end ?? now) > start },
            offPeakWindows: (try? await split)?.offPeakHours ?? [], appliances: washers
        )
    }

    // MARK: Réglages

    func apply(_ settings: ServerSettings) async {
        settings.save()
        self.settings = settings
        await api.update(settings.configuration)
        WidgetCenter.shared.reloadAllTimelines()
        await reload()
    }
}
