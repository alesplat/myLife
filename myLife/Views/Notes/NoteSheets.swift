import SwiftUI

struct InsertTableSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var table = NoteTableBlock()
    let onInsert: (NoteTableBlock) -> Void

    var body: some View {
        NavigationStack {
            List {
                Section("Righe e colonne") {
                    ForEach(table.rows.indices, id: \.self) { r in
                        HStack(spacing: 8) {
                            ForEach(table.rows[r].indices, id: \.self) { c in
                                TextField(r == 0 ? "Col \(c + 1)" : "Cella", text: $table.rows[r][c])
                                    .textFieldStyle(.roundedBorder)
                                    .font(r == 0 ? .subheadline.weight(.semibold) : .subheadline)
                            }
                        }
                    }
                }
                Section {
                    Button {
                        let cols = max(2, table.rows.first?.count ?? 2)
                        table.rows.append(Array(repeating: "", count: cols))
                    } label: {
                        Label("Aggiungi riga", systemImage: "plus.rectangle.on.rectangle")
                    }
                    Button {
                        for i in table.rows.indices {
                            table.rows[i].append(i == 0 ? "Col \(table.rows[i].count + 1)" : "")
                        }
                    } label: {
                        Label("Aggiungi colonna", systemImage: "rectangle.split.3x1")
                    }
                }
            }
            .navigationTitle("Inserisci tabella")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Annulla") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Inserisci") {
                        onInsert(table)
                        dismiss()
                    }
                }
            }
        }
    }
}

struct InsertDateBoxSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var date = Date()
    @State private var title = ""
    @State private var bodyText = ""
    let onInsert: (NoteDateBoxBlock) -> Void

    var body: some View {
        NavigationStack {
            Form {
                DatePicker("Data", selection: $date, displayedComponents: [.date])
                TextField("Titolo box (opzionale)", text: $title)
                TextField("Appunti…", text: $bodyText, axis: .vertical)
                    .lineLimit(4...10)
            }
            .navigationTitle("Inserisci box data")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Annulla") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Inserisci") {
                        onInsert(NoteDateBoxBlock(dateIso: DateHelpers.iso(from: date), title: title, bodyText: bodyText))
                        dismiss()
                    }
                }
            }
        }
        .presentationDetents([.medium])
    }
}

struct NoteHistorySheet: View {
    @Environment(\.dismiss) private var dismiss
    let noteId: String
    let onRestore: (NoteRevisionSnapshot) -> Void
    @State private var revisions: [NoteRevisionSnapshot] = []

    var body: some View {
        NavigationStack {
            List {
                if revisions.isEmpty {
                    ContentUnavailableView("Nessuna versione precedente", systemImage: "clock.arrow.circlepath")
                } else {
                    ForEach(revisions) { snap in
                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text(snap.title.isEmpty ? "Senza titolo" : snap.title)
                                    .font(.headline)
                                Spacer()
                                Text(DateHelpers.formattedTime(fromIsoTimestamp: snap.savedAt))
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            Text(NoteHTMLCodec.plainText(from: snap.contentHtml))
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .lineLimit(3)
                            Button("Ripristina questa versione") {
                                onRestore(snap)
                                dismiss()
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                        }
                        .padding(.vertical, 4)
                    }
                }
            }
            .navigationTitle("Cronologia versioni")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Chiudi") { dismiss() } }
            }
            .onAppear {
                revisions = LocalStore.shared.loadRevisions(for: noteId)
            }
        }
    }
}

struct LinkSyncSheet: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let noteId: String

    private var note: NoteItem? { store.note(byId: noteId) }
    private var syncedSiblings: [NoteItem] {
        guard let gid = note?.syncGroupId, !gid.isEmpty else { return [] }
        return store.notes.filter { !$0.isDeleted && $0.syncGroupId == gid }
    }

    var body: some View {
        NavigationStack {
            List {
                if !syncedSiblings.isEmpty {
                    Section("Copie collegate") {
                        ForEach(syncedSiblings) { sib in
                            HStack {
                                VStack(alignment: .leading) {
                                    Text(sib.displayTitle).font(.subheadline.weight(.semibold))
                                    Text(store.section(byId: sib.sectionId)?.name ?? sib.sectionId)
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                if sib.id == noteId {
                                    Text("Questa nota").font(.caption2).foregroundStyle(.secondary)
                                }
                            }
                        }
                        Button("Scollega questa copia", role: .destructive) {
                            store.unlinkSyncedCopy(noteId: noteId)
                        }
                    }
                }

                Section("Crea copia sincronizzata in…") {
                    Button {
                        store.createSyncedCopy(of: noteId, inSection: "giornata")
                        dismiss()
                    } label: {
                        Label("Giornata", systemImage: "calendar.day.timeline.left")
                    }
                    ForEach(store.customSectionsInActiveEnv) { sec in
                        Button {
                            store.createSyncedCopy(of: noteId, inSection: sec.id)
                            dismiss()
                        } label: {
                            Label(sec.name, systemImage: "folder")
                        }
                    }
                }
            }
            .navigationTitle("Copie sincronizzate")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Chiudi") { dismiss() } }
            }
        }
    }
}

struct SymbolPickerSheet: View {
    @Environment(\.dismiss) private var dismiss
    let onPick: (String) -> Void
    private let symbols = ["→", "←", "↔", "✓", "✗", "★", "•", "▸", "⚡", "📌", "🔥", "💡", "📅", "✅", "⚠️", "🎯", "📝", "🔗"]

    var body: some View {
        NavigationStack {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 6), spacing: 14) {
                ForEach(symbols, id: \.self) { sym in
                    Button {
                        onPick(sym)
                        dismiss()
                    } label: {
                        Text(sym)
                            .font(.title2)
                            .frame(width: 48, height: 48)
                            .liquidGlassCard(cornerRadius: 14, interactive: true)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding()
            .navigationTitle("Inserisci simbolo")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Chiudi") { dismiss() } }
            }
        }
        .presentationDetents([.height(280)])
    }
}
