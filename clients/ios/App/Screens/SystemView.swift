import MaisonKit
import SwiftUI

struct SystemView: View {
    @Environment(HouseStore.self) private var store

    var body: some View {
        let health = store.health
        let gaps = health?.recentGaps ?? []
        let atlantic = store.equipment.filter { Kind.isAtlantic($0.kind) }
        Screen(title: "Système", showsAlert: false) {
            Hero(
                store.loaded || store.problem != nil ? SystemState.sentence(problem: store.problem, lastSuccess: health?.poller.lastSuccess, now: store.now) : "Lecture de l'état de la collecte…",
                tint: Theme.text3
            ) {
                if let p = store.problem { StatusPill(p.tone, "À vérifier") }
            } figures: {
                Figure(label: "Dernière collecte", value: health?.poller.lastSuccess.map { Format.age(store.now - $0) } ?? "—")
                Figure(label: "Équipements Atlantic", value: atlantic.isEmpty ? "—" : "\(atlantic.filter { !$0.isOffline }.count)/\(atlantic.count)", meta: "en ligne")
                Figure(label: "Interruptions (7 j)", value: health == nil ? "—" : "\(gaps.count)", meta: gaps.isEmpty ? "aucune" : Format.duration(gaps.reduce(0) { $0 + $1.durationSeconds }))
                Figure(label: "Base de données", value: health.map { Format.bytes($0.dbSizeBytes) } ?? "—")
            }
            CardGrid(minimum: 320) {
                Card("Connexion au dashboard") {
                    row("Adresse utilisée", store.route == .local ? "À la maison" : store.route == .remote ? "À l'extérieur" : "Aucune")
                    row("Serveur", (store.route == .remote ? store.settings.remoteURL : store.settings.configuration.local)?.host() ?? "—")
                }
                Card("Équipements", subtitle: "Disponibilité vue par le cloud Atlantic") {
                    ForEach(atlantic) { e in
                        HStack {
                            VStack(alignment: .leading, spacing: 1) {
                                Text(e.label).font(.subheadline.weight(.medium))
                                Text(e.lastSeen.map { "vu \(Format.age(store.now - $0))" } ?? "jamais vu").font(.caption).foregroundStyle(Theme.text3)
                            }
                            Spacer()
                            switch e.available {
                            case false?: StatusPill(.critical, "Injoignable")
                            case true?: StatusPill(.good, "En ligne")
                            case nil: StatusPill(.neutral, "Inconnu")
                            }
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
                if let health {
                    Card("Collecte", subtitle: "7 derniers jours") {
                        if let s = health.poller.nextPollInSeconds { row("Prochaine collecte", "dans \(Format.duration(s))") }
                        ForEach(gaps.suffix(3).reversed(), id: \.self) { g in row("\(Format.gapCause(g.cause)) · \(Format.dateTime(g.start))\(g.ongoing ? " (en cours)" : "")", Format.duration(g.durationSeconds)) }
                        row("Erreurs récentes", "\(health.errors.counts.values.reduce(0, +))")
                        ForEach(health.errors.counts.sorted { $0.key < $1.key }, id: \.key) { kind, n in
                            row(kind + (health.errors.last[kind]?.message.map { " : \($0)" } ?? ""), "\(n)")
                        }
                    }
                }
            }
            Note("Les valeurs de la pompe à chaleur sont celles transmises par le cloud Atlantic ; elles ne changent que lorsque l'installation signale une évolution.")
        }
    }

    private func row(_ label: String, _ value: String) -> some View { LabeledContent(label, value: value).font(.subheadline) }
}
