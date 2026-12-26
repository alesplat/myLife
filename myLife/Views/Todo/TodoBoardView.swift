import SwiftUI

struct TodoBoardView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.colorScheme) private var colorScheme

    @State private var selectedStatus: TodoStatus = .todo
    @State private var selectedBucket: String? = nil
    @State private var openNoteId: String?
    @State private var showNewTodoSheet = false
    @State private var newTitle = ""
    @State private var newPriority: TodoPriority = .medium
    @State private var newDueDateEnabled = false
    @State private var newDueDate = Date()
    @State private var newBucket = ""
    @State private var newChecklistLines = ""

    private var filteredTodos: [NoteItem] {
        store.todoNotesInActiveEnv.filter { note in
            let matchesStatus = (note.todoStatus ?? .todo) == selectedStatus
            let matchesBucket = selectedBucket == nil || note.todoBucket == selectedBucket
            return matchesStatus && matchesBucket
        }
    }

    var body: some View {
        let palette = store.activePalette

        NavigationStack {
            ZStack(alignment: .bottomTrailing) {
                ThemePalette.ambientBackground(accent: palette, scheme: colorScheme)
                    .ignoresSafeArea()

                VStack(spacing: 12) {
                    Picker("Stato", selection: $selectedStatus) {
                        ForEach(TodoStatus.allCases) { st in
                            let count = store.todoNotesInActiveEnv.filter { ($0.todoStatus ?? .todo) == st }.count
                            Text("\(st.label) (\(count))").tag(st)
                        }
                    }
                    .pickerStyle(.segmented)
                    .padding(.horizontal, 14)

                    if !store.todoBuckets.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                bucketChip(label: "Tutti", isSelected: selectedBucket == nil, palette: palette) {
                                    selectedBucket = nil
                                }
                                ForEach(store.todoBuckets, id: \.self) { bucket in
                                    bucketChip(label: bucket, isSelected: selectedBucket == bucket, palette: palette) {
                                        selectedBucket = bucket
                                    }
                                }
                            }
                            .padding(.horizontal, 14)
                        }
                    }

                    ScrollView {
                        LazyVStack(spacing: 12) {
                            if filteredTodos.isEmpty {
                                VStack(spacing: 10) {
                                    Image(systemName: selectedStatus.systemImage)
                                        .font(.largeTitle)
                                        .foregroundStyle(palette.primary(for: colorScheme))
                                    Text("Nessun elemento in «\(selectedStatus.label)»")
                                        .font(.headline)
                                    Text("Tocca + per creare una nuova attività o checklist.")
                                        .font(.subheadline)
                                        .foregroundStyle(.secondary)
                                }
                                .padding(30)
                                .frame(maxWidth: .infinity)
                                .liquidGlassCard(cornerRadius: 22)
                            } else {
                                ForEach(filteredTodos) { note in
                                    todoCard(note: note, palette: palette)
                                }
                            }
                            Spacer(minLength: 96)
                        }
                        .padding(.horizontal, 14)
                        .padding(.top, 4)
                    }
                }
                .padding(.top, 8)

                Button {
                    showNewTodoSheet = true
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
            .navigationTitle("To-Do")
            .navigationBarTitleDisplayMode(.large)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    EnvironmentAndSyncToolbar()
                }
            }
            .navigationDestination(item: $openNoteId) { noteId in
                NoteEditorView(noteId: noteId)
            }
            .sheet(isPresented: $showNewTodoSheet) {
                newTodoSheet
            }
        }
    }

    @ViewBuilder
    private func bucketChip(label: String, isSelected: Bool, palette: SectionPalette, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label)
                .font(.caption.weight(.semibold))
                .padding(.horizontal, 12)
                .padding(.vertical, 7)
                .liquidGlassCapsule(tint: isSelected ? palette.dot : nil)
                .foregroundStyle(isSelected ? palette.primary(for: colorScheme) : .primary)
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private func todoCard(note: NoteItem, palette: SectionPalette) -> some View {
        let priority = note.todoPriority ?? .medium
        let checklist = NoteHTMLCodec.parseChecklist(from: note.contentHtml)

        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 10) {
                Button {
                    let next: TodoStatus = (note.todoStatus == .done) ? .todo : .done
                    store.patchNote(id: note.id) { $0.todoStatus = next }
                } label: {
                    Image(systemName: (note.todoStatus ?? .todo).systemImage)
                        .font(.title3)
                        .foregroundStyle(note.todoStatus == .done ? .green : palette.primary(for: colorScheme))
                }
                .buttonStyle(.plain)

                VStack(alignment: .leading, spacing: 4) {
                    Text(note.displayTitle)
                        .font(.headline.weight(.semibold))
                        .strikethrough(note.todoStatus == .done)
                    HStack(spacing: 6) {
                        priorityBadge(priority)
                        if let due = note.todoDueDate, !due.isEmpty {
                            Label(DateHelpers.italianShortDate(fromIso: due), systemImage: "calendar")
                                .font(.caption2.weight(.medium))
                                .padding(.horizontal, 7)
                                .padding(.vertical, 3)
                                .background(.quaternary, in: Capsule())
                        }
                        if let bucket = note.todoBucket, !bucket.isEmpty {
                            Text(bucket)
                                .font(.caption2.weight(.medium))
                                .padding(.horizontal, 7)
                                .padding(.vertical, 3)
                                .background(palette.container(for: colorScheme), in: Capsule())
                                .foregroundStyle(palette.onContainer(for: colorScheme))
                        }
                    }
                }
                Spacer()
                Button {
                    openNoteId = note.id
                } label: {
                    Image(systemName: "chevron.right")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
            }

            if !checklist.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array(checklist.enumerated()), id: \.element.id) { idx, item in
                        Button {
                            var updated = checklist
                            updated[idx].checked.toggle()
                            let newHtml = NoteHTMLCodec.checklistHTML(from: updated)
                            store.patchNote(id: note.id) { $0.contentHtml = newHtml }
                        } label: {
                            HStack(spacing: 8) {
                                Image(systemName: item.checked ? "checkmark.square.fill" : "square")
                                    .foregroundStyle(item.checked ? palette.primary(for: colorScheme) : .secondary)
                                Text(item.text)
                                    .font(.subheadline)
                                    .strikethrough(item.checked)
                                    .foregroundStyle(item.checked ? .secondary : .primary)
                                Spacer()
                            }
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.leading, 30)
            } else {
                let preview = NoteHTMLCodec.plainText(from: note.contentHtml)
                if !preview.isEmpty {
                    Text(preview)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(3)
                        .padding(.leading, 30)
                }
            }
        }
        .padding(15)
        .liquidGlassCard(cornerRadius: 22, tint: palette.dot)
        .contextMenu {
            ForEach(TodoStatus.allCases) { st in
                Button {
                    store.patchNote(id: note.id) { $0.todoStatus = st }
                } label: {
                    Label("Sposta in \(st.label)", systemImage: st.systemImage)
                }
            }
            Divider()
            Button {
                openNoteId = note.id
            } label: {
                Label("Apri editor completo", systemImage: "square.and.pencil")
            }
            Button(role: .destructive) {
                store.moveNoteToTrash(id: note.id)
            } label: {
                Label("Sposta nel Cestino", systemImage: "trash")
            }
        }
    }

    private func priorityBadge(_ p: TodoPriority) -> some View {
        let color: Color = {
            switch p {
            case .urgent: return .red
            case .high: return .orange
            case .medium: return .blue
            case .low: return .secondary
            }
        }()
        return Text(p.label)
            .font(.caption2.weight(.bold))
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background(color.opacity(0.16), in: Capsule())
            .foregroundStyle(color)
    }

    private var newTodoSheet: some View {
        NavigationStack {
            Form {
                Section("Attività") {
                    TextField("Titolo attività…", text: $newTitle)
                    Picker("Priorità", selection: $newPriority) {
                        ForEach(TodoPriority.allCases) { p in
                            Text(p.label).tag(p)
                        }
                    }
                    TextField("Categoria / Bucket (opzionale)", text: $newBucket)
                }
                Section("Scadenza") {
                    Toggle("Imposta data di scadenza", isOn: $newDueDateEnabled)
                    if newDueDateEnabled {
                        DatePicker("Scadenza", selection: $newDueDate, displayedComponents: [.date])
                    }
                }
                Section("Checklist (una voce per riga)") {
                    TextField("Voce 1\nVoce 2…", text: $newChecklistLines, axis: .vertical)
                        .lineLimit(3...8)
                }
            }
            .navigationTitle("Nuovo To-Do")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Annulla") { showNewTodoSheet = false } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Crea") {
                        let lines = newChecklistLines
                            .components(separatedBy: .newlines)
                            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                            .filter { !$0.isEmpty }
                        let html = lines.isEmpty
                            ? "<p></p>"
                            : NoteHTMLCodec.checklistHTML(from: lines.map { TodoChecklistEntry(text: $0) })
                        let bucketClean = newBucket.trimmingCharacters(in: .whitespacesAndNewlines)
                        if !bucketClean.isEmpty && !store.todoBuckets.contains(bucketClean) {
                            store.updateActiveEnvironmentPreferences { prefs in
                                var cur = prefs.todoBuckets ?? []
                                cur.append(bucketClean)
                                prefs.todoBuckets = cur
                            }
                        }
                        _ = store.createNote(
                            sectionId: "giornata",
                            dateIso: DateHelpers.todayIso(),
                            title: newTitle,
                            contentHtml: html,
                            todoStatus: selectedStatus,
                            todoPriority: newPriority,
                            todoDueDate: newDueDateEnabled ? DateHelpers.iso(from: newDueDate) : nil,
                            todoBucket: bucketClean.isEmpty ? nil : bucketClean,
                            createdInTodo: true
                        )
                        newTitle = ""
                        newChecklistLines = ""
                        newBucket = ""
                        newDueDateEnabled = false
                        showNewTodoSheet = false
                    }
                    .disabled(newTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }
}
