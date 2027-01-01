import MaisonKit
import SwiftUI

/// Données propres à un écran : rechargées quand leur clé change et à chaque relecture du store. La valeur précédente reste
/// affichée pendant le chargement.
@Observable final class Query<Value: Sendable> {
    private(set) var value: Value?
    private(set) var error: APIError?
    /// La clé demandée n'est pas encore celle de la valeur affichée.
    private(set) var isLoading = true
    private var key: AnyHashable?

    fileprivate func load(_ key: AnyHashable, _ fetch: () async throws -> Value) async {
        if self.key != key { isLoading = true }
        do {
            let v = try await fetch()
            guard !Task.isCancelled else { return }
            value = v
            error = nil
        } catch {
            guard !Task.isCancelled, !(error is CancellationError) else { return }
            self.error = error as? APIError ?? .unreachable
            if self.key != key { value = nil }
        }
        self.key = key
        isLoading = false
    }
}

private struct QueryModifier<Key: Hashable, Value: Sendable>: ViewModifier {
    @Environment(HouseStore.self) private var store
    let query: Query<Value>
    let key: Key
    let fetch: (HouseStore, Key) async throws -> Value

    private struct TaskID: Hashable {
        var key: Key
        var generation: Int
    }

    func body(content: Content) -> some View {
        content.task(id: TaskID(key: key, generation: store.generation)) {
            // avant la première lecture, `store.now` et les équipements ne sont pas encore connus
            guard store.loaded else { return }
            await query.load(key) { try await fetch(store, key) }
        }
    }
}

extension View {
    func load<Key: Hashable, Value: Sendable>(
        _ query: Query<Value>, _ key: Key, _ fetch: @escaping (HouseStore, Key) async throws -> Value
    ) -> some View {
        modifier(QueryModifier(query: query, key: key, fetch: fetch))
    }
}
