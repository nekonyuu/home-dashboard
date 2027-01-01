import SwiftUI

/// Équivalent en tableau d'un graphique, ouvert depuis sa carte.
struct DataTable {
    var title: String
    var columns: [String]
    var rows: [Row]

    struct Row: Identifiable {
        var id: Int
        var cells: [String]
    }

    init(_ title: String, columns: [String], rows: [[String]]) {
        self.title = title
        self.columns = columns
        self.rows = rows.enumerated().map { Row(id: $0, cells: $1) }
    }
}

struct TableButton: View {
    let table: () -> DataTable
    @State private var shown = false

    var body: some View {
        Button("Voir le tableau", systemImage: "tablecells") { shown = true }
            .labelStyle(.iconOnly)
            .buttonStyle(.borderless)
            .sheet(isPresented: $shown) { TableSheet(table: table()) }
    }
}

private struct TableSheet: View {
    @Environment(\.dismiss) private var dismiss
    let table: DataTable

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(table.rows) { row in line(row.cells).accessibilityElement(children: .combine) }
                } header: {
                    line(table.columns).font(.caption.weight(.semibold)).textCase(nil)
                }
            }
            .listStyle(.plain)
            .overlay { if table.rows.isEmpty { ContentUnavailableView("Aucune donnée", systemImage: "tablecells") } }
            .navigationTitle(table.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Fermer", systemImage: "xmark") { dismiss() } }
        }
    }

    private func line(_ cells: [String]) -> some View {
        HStack(alignment: .firstTextBaseline) {
            ForEach(Array(cells.enumerated()), id: \.offset) { i, c in
                Text(c).frame(maxWidth: .infinity, alignment: i == 0 ? .leading : .trailing).multilineTextAlignment(i == 0 ? .leading : .trailing)
            }
        }
        .font(.subheadline)
        .monospacedDigit()
    }
}
