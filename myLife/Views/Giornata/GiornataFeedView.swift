import SwiftUI

struct GiornataFeedView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.colorScheme) private var colorScheme

    @State private var showCalendarPicker = false
    @State private var activeNoteId: String?
    @State private var daysBefore = 14
    @State private var daysAfter = 14
    @State private var showScrollTopButton = false

    private var visibleDayIsos: [String] {
        let start: String
        let end: String
        switch store.granularity {
        case .day:
            start = store.selectedDateIso
            end = store.selectedDateIso
        case .week:
            start = DateHelpers.addingDays(-3, to: store.selectedDateIso)
            end = DateHelpers.addingDays(3, to: store.selectedDateIso)
        case .month:
            start = DateHelpers.addingDays(-daysBefore, to: store.selectedDateIso)
            end = DateHelpers.addingDays(daysAfter, to: store.selectedDateIso)
        }
        let allDays = DateHelpers.daysRange(from: start, to: end)
        if !store.hideDaysWithoutNotes { return allDays }

        let noteDays = Set(store.giornataNotesInActiveEnv.map(\.dateIso))
        let eventDays = Set(store.visibleCalendarEvents.map(\.dateIso))
        return allDays.filter { $0 == store.selectedDateIso || $0 == DateHelpers.todayIso() || noteDays.contains($0) || eventDays.contains($0) }
    }

    var body: some View {
        @Bindable var bindableStore = store
        let palette = store.activePalette

        NavigationStack {
            ZStack(alignment: .bottomTrailing) {
                ThemePalette.ambientBackground(accent: palette, scheme: colorScheme)
                    .ignoresSafeArea()

                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(spacing: 16, pinnedViews: []) {
                            // Top Liquid Glass controls bar (Granularity + Today + Calendar Picker + Empty Days filter)
                            topControlRibbon(proxy: proxy, palette: palette)
                                .id("giornata-top")

                            if store.granularity == .month {
                                Button {
                                    daysBefore += 30
                                } label: {
                                    Label("Carica mese precedente", systemImage: "arrow.up.circle")
                                        .font(.footnote.weight(.medium))
                                        .padding(.horizontal, 14)
                                        .padding(.vertical, 8)
                                        .liquidGlassCapsule()
                                }
                            }

                            ForEach(visibleDayIsos, id: \.self) { dayIso in
                                daySection(for: dayIso, palette: palette)
                                    .id(dayIso)
                            }

                            if store.granularity == .month {
                                Button {
                                    daysAfter += 30
                                } label: {
                                    Label("Carica mese successivo", systemImage: "arrow.down.circle")
                                        .font(.footnote.weight(.medium))
                                        .padding(.horizontal, 14)
                                        .padding(.vertical, 8)
                                        .liquidGlassCapsule()
                                }
                            }

                            Spacer(minLength: 96)
                        }
                        .padding(.horizontal, 14)
                        .padding(.top, 8)
                    }
                    .refreshable {
                        await store.syncNow(silent: false)
                        await store.refreshCalendars()
                    }
                    .onAppear {
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
                            withAnimation(.easeOut(duration: 0.25)) {
                                proxy.scrollTo(store.selectedDateIso, anchor: .top)
                            }
                        }
                    }

                    // Floating Liquid Glass Quick-Add + Jump-to-Today cluster
                    LiquidGlassGroup(spacing: 10) {
                        HStack(spacing: 10) {
                            Button {
                                store.selectedDateIso = DateHelpers.todayIso()
                                withAnimation(.spring(response: 0.35, dampingFraction: 0.82)) {
                                    proxy.scrollTo(DateHelpers.todayIso(), anchor: .top)
                                }
                            } label: {
                                Text("Oggi")
                                    .font(.subheadline.weight(.semibold))
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 10)
                                    .liquidGlassCapsule(tint: palette.dot)
                            }

                            Button {
                                let created = store.createNote(sectionId: "giornata", dateIso: store.selectedDateIso, title: "")
                                activeNoteId = created.id
                            } label: {
                                Image(systemName: "plus")
                                    .font(.title3.weight(.semibold))
                                    .foregroundStyle(.white)
                                    .frame(width: 52, height: 52)
                                    .background(palette.primary(for: colorScheme), in: Circle())
                                    .shadow(color: palette.dot.opacity(0.35), radius: 10, y: 4)
                            }
                            .accessibilityLabel("Nuova nota in Giornata")
                        }
                    }
                    .padding(.trailing, 18)
                    .padding(.bottom, 16)
                }
            }
            .navigationTitle("Giornata")
            .navigationBarTitleDisplayMode(.large)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    EnvironmentAndSyncToolbar()
                }
            }
            .navigationDestination(item: $activeNoteId) { noteId in
                NoteEditorView(noteId: noteId)
            }
            .sheet(isPresented: $showCalendarPicker) {
                calendarPickerSheet
            }
        }
    }

    @ViewBuilder
    private func topControlRibbon(proxy: ScrollViewProxy, palette: SectionPalette) -> some View {
        @Bindable var bindableStore = store
        VStack(spacing: 10) {
            HStack(spacing: 10) {
                Picker("Vista", selection: $bindableStore.granularity) {
                    ForEach(Granularity.allCases, id: \.self) { g in
                        Text(g.label).tag(g)
                    }
                }
                .pickerStyle(.segmented)

                Button {
                    showCalendarPicker = true
                } label: {
                    Image(systemName: "calendar")
                        .font(.subheadline.weight(.semibold))
                        .frame(width: 36, height: 36)
                        .liquidGlassCapsule(tint: palette.dot)
                }

                Button {
                    store.updateActiveEnvironmentPreferences { prefs in
                        prefs.hideGiornataDaysWithoutNotes = !store.hideDaysWithoutNotes
                    }
                } label: {
                    Image(systemName: store.hideDaysWithoutNotes ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(store.hideDaysWithoutNotes ? palette.primary(for: colorScheme) : .primary)
                        .frame(width: 36, height: 36)
                        .liquidGlassCapsule()
                }
                .accessibilityLabel("Filtra giorni vuoti")
            }
        }
        .padding(12)
        .liquidGlassCard(cornerRadius: 20, tint: palette.dot)
    }

    @ViewBuilder
    private func daySection(for dayIso: String, palette: SectionPalette) -> some View {
        let isToday = dayIso == DateHelpers.todayIso()
        let dayNotes = store.giornataNotesInActiveEnv.filter { $0.dateIso == dayIso }
        let dayEvents = store.visibleCalendarEvents.filter { $0.dateIso == dayIso }

        VStack(alignment: .leading, spacing: 10) {
            HStack {
                HStack(spacing: 8) {
                    if isToday {
                        Text("OGGI")
                            .font(.caption2.weight(.heavy))
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(palette.primary(for: colorScheme), in: Capsule())
                            .foregroundStyle(.white)
                    }
                    Text(DateHelpers.italianLongDate(fromIso: dayIso))
                        .font(.headline.weight(.bold))
                        .foregroundStyle(isToday ? palette.primary(for: colorScheme) : .primary)
                }
                Spacer()
                Button {
                    store.selectedDateIso = dayIso
                    let created = store.createNote(sectionId: "giornata", dateIso: dayIso, title: "")
                    activeNoteId = created.id
                } label: {
                    Image(systemName: "square.and.pencil")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(palette.primary(for: colorScheme))
                        .frame(width: 32, height: 32)
                        .liquidGlassCapsule(tint: palette.dot)
                }
            }
            .padding(.horizontal, 4)

            if !dayEvents.isEmpty {
                VStack(spacing: 8) {
                    ForEach(dayEvents) { event in
                        CalendarEventCardView(event: event) {
                            let note = store.openOrCreateNoteForEvent(event)
                            activeNoteId = note.id
                        }
                    }
                }
            }

            if dayNotes.isEmpty && dayEvents.isEmpty {
                Button {
                    store.selectedDateIso = dayIso
                    let created = store.createNote(sectionId: "giornata", dateIso: dayIso, title: "")
                    activeNoteId = created.id
                } label: {
                    HStack {
                        Image(systemName: "plus.circle")
                        Text("Aggiungi appunto per questo giorno…")
                            .font(.subheadline)
                        Spacer()
                    }
                    .foregroundStyle(.secondary)
                    .padding(14)
                    .liquidGlassCard(cornerRadius: 18)
                }
                .buttonStyle(.plain)
            } else {
                ForEach(dayNotes) { note in
                    giornataNoteCard(note: note, palette: palette)
                }
            }
        }
    }

    @ViewBuilder
    private func giornataNoteCard(note: NoteItem, palette: SectionPalette) -> some View {
        let preview = NoteHTMLCodec.plainText(from: note.contentHtml)
        let checklist = NoteHTMLCodec.parseChecklist(from: note.contentHtml)

        Button {
            activeNoteId = note.id
        } label: {
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    if note.createdInTodo == true || note.todoStatus != nil {
                        Image(systemName: (note.todoStatus ?? .todo).systemImage)
                            .foregroundStyle(palette.primary(for: colorScheme))
                    } else if note.linkedEvent != nil {
                        Image(systemName: note.linkedEvent?.provider == .teams ? "video.fill" : "calendar")
                            .foregroundStyle(palette.primary(for: colorScheme))
                    }
                    Text(note.displayTitle)
                        .font(.headline.weight(.semibold))
                        .foregroundStyle(.primary)
                        .lineLimit(2)
                    Spacer()
                    Text(DateHelpers.formattedTime(fromIsoTimestamp: note.updatedAt))
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }

                if let ev = note.linkedEvent {
                    HStack(spacing: 6) {
                        Text("\(ev.startTime)\(ev.endTime.isEmpty ? "" : " – \(ev.endTime)")")
                            .font(.caption.weight(.medium))
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(palette.container(for: colorScheme), in: Capsule())
                            .foregroundStyle(palette.onContainer(for: colorScheme))
                        if let cal = ev.calendarName {
                            Text(cal)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                    }
                }

                if !checklist.isEmpty {
                    let doneCount = checklist.filter(\.checked).count
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(checklist.prefix(4)) { item in
                            HStack(spacing: 6) {
                                Image(systemName: item.checked ? "checkmark.circle.fill" : "circle")
                                    .font(.caption)
                                    .foregroundStyle(item.checked ? palette.primary(for: colorScheme) : .secondary)
                                Text(item.text)
                                    .font(.subheadline)
                                    .strikethrough(item.checked)
                                    .foregroundStyle(item.checked ? .secondary : .primary)
                                    .lineLimit(1)
                            }
                        }
                        if checklist.count > 4 {
                            Text("\(doneCount)/\(checklist.count) completate")
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                        }
                    }
                } else if !preview.isEmpty {
                    Text(preview)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(5)
                        .multilineTextAlignment(.leading)
                }

                if let syncGroup = note.syncGroupId, !syncGroup.isEmpty {
                    Label("Nota sincronizzata", systemImage: "link")
                        .font(.caption2.weight(.medium))
                        .foregroundStyle(palette.primary(for: colorScheme))
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .liquidGlassCard(cornerRadius: 22, tint: palette.dot, interactive: true)
        }
        .buttonStyle(.plain)
        .contextMenu {
            Button {
                activeNoteId = note.id
            } label: {
                Label("Apri nota", systemImage: "square.and.pencil")
            }
            if note.todoStatus == nil {
                Button {
                    store.patchNote(id: note.id) { $0.todoStatus = .todo }
                    store.showToast("Aggiunta alla bacheca To-Do")
                } label: {
                    Label("Aggiungi a To-Do", systemImage: "checklist")
                }
            }
            Button(role: .destructive) {
                store.moveNoteToTrash(id: note.id)
            } label: {
                Label("Sposta nel Cestino", systemImage: "trash")
            }
        }
    }

    private var calendarPickerSheet: some View {
        NavigationStack {
            VStack {
                DatePicker(
                    "Seleziona data",
                    selection: Binding(
                        get: { DateHelpers.date(fromIso: store.selectedDateIso) ?? Date() },
                        set: { newDate in
                            store.selectedDateIso = DateHelpers.iso(from: newDate)
                        }
                    ),
                    displayedComponents: [.date]
                )
                .datePickerStyle(.graphical)
                .padding()
                Spacer()
            }
            .navigationTitle("Vai a una data")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fatto") { showCalendarPicker = false }
                }
            }
        }
        .presentationDetents([.medium])
    }
}
