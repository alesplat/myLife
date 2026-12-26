import SwiftUI

struct GlobalSearchView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.colorScheme) private var colorScheme

    @State private var query = ""
    @State private var allEnvironments = false
    @State private var openNoteId: String?

    private var matchingNotes: [NoteItem] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return [] }
        return store.notes.filter { note in
            guard !note.isDeleted else { return false }
            if !allEnvironments && note.resolvedEnvironmentId != store.activeEnvironmentId { return false }
            if note.title.lowercased().contains(q) { return true }
            return NoteHTMLCodec.plainText(from: note.contentHtml).lowercased().contains(q)
        }
        .sorted { $0.updatedAt > $1.updatedAt }
    }

    private var matchingEvents: [CalendarEvent] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return [] }
        return store.visibleCalendarEvents.filter { ev in
            ev.title.lowercased().contains(q)
                || (ev.organizer?.lowercased().contains(q) ?? false)
                || ev.attendees.contains(where: { $0.lowercased().contains(q) })
        }
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Toggle("Cerca in tutti gli ambienti", isOn: $allEnvironments)
                }

                if query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    ContentUnavailableView("Cerca in myLife", systemImage: "magnifyingglass", description: Text("Trova note, checklist ed eventi calendario all'istante."))
                } else if matchingNotes.isEmpty && matchingEvents.isEmpty {
                    ContentUnavailableView.search(text: query)
                } else {
                    if !matchingNotes.isEmpty {
                        Section("Note (\(matchingNotes.count))") {
                            ForEach(matchingNotes) { note in
                                Button {
                                    openNoteId = note.id
                                } label: {
                                    VStack(alignment: .leading, spacing: 4) {
                                        HStack {
                                            Text(note.displayTitle)
                                                .font(.headline)
                                                .foregroundStyle(.primary)
                                            Spacer()
                                            Text(DateHelpers.italianShortDate(fromIso: note.dateIso))
                                                .font(.caption2)
                                                .foregroundStyle(.secondary)
                                        }
                                        Text(NoteHTMLCodec.plainText(from: note.contentHtml))
                                            .font(.caption)
                                            .foregroundStyle(.secondary)
                                            .lineLimit(2)
                                    }
                                }
                            }
                        }
                    }
                    if !matchingEvents.isEmpty {
                        Section("Eventi calendario (\(matchingEvents.count))") {
                            ForEach(matchingEvents) { ev in
                                Button {
                                    let note = store.openOrCreateNoteForEvent(ev)
                                    openNoteId = note.id
                                } label: {
                                    VStack(alignment: .leading, spacing: 3) {
                                        Text(ev.title).font(.headline).foregroundStyle(.primary)
                                        Text("\(DateHelpers.italianShortDate(fromIso: ev.dateIso)) • \(ev.startTime)")
                                            .font(.caption)
                                            .foregroundStyle(.secondary)
                                    }
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle("Cerca")
            .searchable(text: $query, prompt: "Cerca note, attività, eventi…")
            .navigationDestination(item: $openNoteId) { noteId in
                NoteEditorView(noteId: noteId)
            }
        }
    }
}
