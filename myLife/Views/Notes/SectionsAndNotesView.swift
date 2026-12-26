import SwiftUI

struct SectionsAndNotesView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.colorScheme) private var colorScheme

    @State private var selectedSectionId: String?
    @State private var showNewSectionSheet = false
    @State private var newSectionName = ""
    @State private var newSectionColor: SectionColorKey = .blue
    @State private var showTrashSheet = false
    @State private var editingSection: SectionItem?

    var body: some View {
        let palette = store.activePalette

        NavigationStack {
            ZStack {
                ThemePalette.ambientBackground(accent: palette, scheme: colorScheme)
                    .ignoresSafeArea()

                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        if store.customSectionsInActiveEnv.isEmpty {
                            VStack(spacing: 12) {
                                Image(systemName: "folder.badge.plus")
                                    .font(.largeTitle)
                                    .foregroundStyle(palette.primary(for: colorScheme))
                                Text("Nessuna sezione in \(store.activeEnvironment.name)")
                                    .font(.headline)
                                Text("Crea una sezione per organizzare i tuoi appunti per progetto o argomento.")
                                    .font(.subheadline)
                                    .foregroundStyle(.secondary)
                                    .multilineTextAlignment(.center)
                                Button {
                                    showNewSectionSheet = true
                                } label: {
                                    Label("Nuova sezione", systemImage: "plus")
                                        .font(.subheadline.weight(.semibold))
                                        .padding(.horizontal, 16)
                                        .padding(.vertical, 10)
                                        .liquidGlassCapsule(tint: palette.dot)
                                }
                            }
                            .padding(28)
                            .frame(maxWidth: .infinity)
                            .liquidGlassCard(cornerRadius: 24)
                        } else {
                            LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
                                ForEach(store.customSectionsInActiveEnv) { sec in
                                    sectionTile(sec)
                                }
                            }
                        }

                        // Trash card
                        Button {
                            showTrashSheet = true
                        } label: {
                            HStack(spacing: 12) {
                                Image(systemName: "trash")
                                    .foregroundStyle(.red)
                                    .frame(width: 34, height: 34)
                                    .background(Color.red.opacity(0.14), in: Circle())
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("Cestino")
                                        .font(.headline)
                                        .foregroundStyle(.primary)
                                    Text("\(store.trashedNotes.count) note eliminate")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                Image(systemName: "chevron.right")
                                    .font(.caption.weight(.bold))
                                    .foregroundStyle(.secondary)
                            }
                            .padding(14)
                            .liquidGlassCard(cornerRadius: 20)
                        }
                        .buttonStyle(.plain)
                        .padding(.top, 6)

                        Spacer(minLength: 90)
                    }
                    .padding(.horizontal, 14)
                    .padding(.top, 8)
                }
            }
            .navigationTitle("Note e Sezioni")
            .navigationBarTitleDisplayMode(.large)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button {
                        showNewSectionSheet = true
                    } label: {
                        Image(systemName: "folder.badge.plus")
                    }
                    .accessibilityLabel("Nuova sezione")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    EnvironmentAndSyncToolbar()
                }
            }
            .navigationDestination(item: $selectedSectionId) { secId in
                SectionNotesListView(sectionId: secId)
            }
            .sheet(isPresented: $showNewSectionSheet) {
                sectionEditorSheet(existing: nil)
            }
            .sheet(item: $editingSection) { sec in
                sectionEditorSheet(existing: sec)
            }
            .sheet(isPresented: $showTrashSheet) {
                TrashSheetView()
            }
        }
    }

    @ViewBuilder
    private func sectionTile(_ sec: SectionItem) -> some View {
        let pal = ThemePalette.palette(for: sec.color)
        let count = store.notes(inSection: sec.id).count

        Button {
            store.activeSectionId = sec.id
            selectedSectionId = sec.id
        } label: {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Circle()
                        .fill(pal.dot)
                        .frame(width: 14, height: 14)
                    Spacer()
                    Text("\(count)")
                        .font(.caption.weight(.bold))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(pal.container(for: colorScheme), in: Capsule())
                        .foregroundStyle(pal.onContainer(for: colorScheme))
                }
                Text(sec.name)
                    .font(.headline.weight(.semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                Text(count == 1 ? "1 nota" : "\(count) note")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            .padding(16)
            .frame(maxWidth: .infinity, minHeight: 112, alignment: .topLeading)
            .liquidGlassCard(cornerRadius: 22, tint: pal.dot, interactive: true)
        }
        .buttonStyle(.plain)
        .contextMenu {
            Button {
                newSectionName = sec.name
                newSectionColor = sec.color
                editingSection = sec
            } label: {
                Label("Modifica sezione", systemImage: "pencil")
            }
            Button(role: .destructive) {
                store.deleteSection(id: sec.id)
            } label: {
                Label("Elimina sezione", systemImage: "trash")
            }
        }
    }

    @ViewBuilder
    private func sectionEditorSheet(existing: SectionItem?) -> some View {
        NavigationStack {
            Form {
                Section("Nome sezione") {
                    TextField("Es. Progetti, Riunioni, Idee…", text: $newSectionName)
                }
                Section("Colore") {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 7), spacing: 12) {
                        ForEach(SectionColorKey.allCases) { key in
                            let pal = ThemePalette.palette(for: key)
                            Button {
                                newSectionColor = key
                            } label: {
                                Circle()
                                    .fill(pal.dot)
                                    .frame(width: 32, height: 32)
                                    .overlay {
                                        if newSectionColor == key {
                                            Image(systemName: "checkmark")
                                                .font(.caption.weight(.bold))
                                                .foregroundStyle(.white)
                                        }
                                    }
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.vertical, 6)
                }
            }
            .navigationTitle(existing == nil ? "Nuova sezione" : "Modifica sezione")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Annulla") {
                        showNewSectionSheet = false
                        editingSection = nil
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Salva") {
                        if let existing {
                            store.updateSection(id: existing.id, name: newSectionName, color: newSectionColor)
                            editingSection = nil
                        } else {
                            _ = store.createSection(name: newSectionName, color: newSectionColor)
                            newSectionName = ""
                            showNewSectionSheet = false
                        }
                    }
                    .disabled(newSectionName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
        .presentationDetents([.medium])
    }
}

struct SectionNotesListView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.colorScheme) private var colorScheme

    let sectionId: String
    @State private var openNoteId: String?

    private var section: SectionItem? { store.section(byId: sectionId) }
    private var palette: SectionPalette { ThemePalette.palette(for: section?.color ?? .blue) }
    private var sectionNotes: [NoteItem] { store.notes(inSection: sectionId) }

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            ThemePalette.ambientBackground(accent: palette, scheme: colorScheme)
                .ignoresSafeArea()

            ScrollView {
                LazyVStack(spacing: 12) {
                    if sectionNotes.isEmpty {
                        VStack(spacing: 10) {
                            Image(systemName: "doc.text")
                                .font(.largeTitle)
                                .foregroundStyle(.secondary)
                            Text("Nessuna nota in questa sezione")
                                .font(.headline)
                            Text("Tocca + per iniziare a scrivere.")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                        .padding(32)
                        .frame(maxWidth: .infinity)
                        .liquidGlassCard(cornerRadius: 22)
                    } else {
                        ForEach(sectionNotes) { note in
                            Button {
                                openNoteId = note.id
                            } label: {
                                VStack(alignment: .leading, spacing: 6) {
                                    HStack {
                                        if note.isPinned {
                                            Image(systemName: "pin.fill")
                                                .font(.caption)
                                                .foregroundStyle(palette.primary(for: colorScheme))
                                        }
                                        Text(note.displayTitle)
                                            .font(.headline.weight(.semibold))
                                            .foregroundStyle(.primary)
                                            .lineLimit(2)
                                        Spacer()
                                        Text(DateHelpers.italianShortDate(fromIso: note.dateIso))
                                            .font(.caption2)
                                            .foregroundStyle(.secondary)
                                    }
                                    let preview = NoteHTMLCodec.plainText(from: note.contentHtml)
                                    if !preview.isEmpty {
                                        Text(preview)
                                            .font(.subheadline)
                                            .foregroundStyle(.secondary)
                                            .lineLimit(3)
                                            .multilineTextAlignment(.leading)
                                    }
                                }
                                .padding(15)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .liquidGlassCard(cornerRadius: 20, tint: palette.dot, interactive: true)
                            }
                            .buttonStyle(.plain)
                            .contextMenu {
                                Button {
                                    store.patchNote(id: note.id) { $0.pinned = !(note.pinned ?? false) }
                                } label: {
                                    Label(note.isPinned ? "Rimuovi fissaggio" : "Fissa in alto", systemImage: note.isPinned ? "pin.slash" : "pin")
                                }
                                Button(role: .destructive) {
                                    store.moveNoteToTrash(id: note.id)
                                } label: {
                                    Label("Sposta nel Cestino", systemImage: "trash")
                                }
                            }
                        }
                    }
                    Spacer(minLength: 96)
                }
                .padding(.horizontal, 14)
                .padding(.top, 10)
            }

            Button {
                let created = store.createNote(sectionId: sectionId, title: "")
                openNoteId = created.id
            } label: {
                Image(systemName: "plus")
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(.white)
                    .frame(width: 52, height: 52)
                    .background(palette.primary(for: colorScheme), in: Circle())
                    .shadow(color: palette.dot.opacity(0.35), radius: 10, y: 4)
            }
            .padding(.trailing, 18)
            .padding(.bottom, 16)
        }
        .navigationTitle(section?.name ?? "Sezione")
        .navigationDestination(item: $openNoteId) { noteId in
            NoteEditorView(noteId: noteId)
        }
    }
}

struct TrashSheetView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                if store.trashedNotes.isEmpty {
                    ContentUnavailableView("Il Cestino è vuoto", systemImage: "trash")
                } else {
                    ForEach(store.trashedNotes) { note in
                        HStack {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(note.displayTitle).font(.headline)
                                Text(DateHelpers.italianShortDate(fromIso: note.dateIso))
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button("Ripristina") {
                                store.restoreNoteFromTrash(id: note.id)
                            }
                            .buttonStyle(.bordered)
                        }
                        .swipeActions(edge: .trailing) {
                            Button("Elimina", role: .destructive) {
                                store.purgeNotePermanently(id: note.id)
                            }
                        }
                    }
                }
            }
            .navigationTitle("Cestino")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    if !store.trashedNotes.isEmpty {
                        Button("Svuota", role: .destructive) { store.emptyTrash() }
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Chiudi") { dismiss() }
                }
            }
        }
    }
}
