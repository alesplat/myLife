import Foundation
import SwiftUI

public enum SyncState: Equatable, Sendable {
    case idle
    case syncing
    case synced(String)
    case error(String)
}

public enum AppTab: Hashable {
    case giornata
    case notes
    case todo
    case search
    case settings
}

/// Central @Observable state store for myLife iOS.
@MainActor
@Observable
public final class AppStore {
    public var sections: [SectionItem]
    public var notes: [NoteItem]
    public var purged: PurgedIdsStore
    public var settings: UiSettings
    public var oauthConfig: OAuthConfig
    public var authStatus: AuthStatus

    public var calendarEvents: [CalendarEvent] = []
    public var availableGoogleCalendars: [GoogleCalendarInfo] = []
    public var syncState: SyncState = .idle
    public var selectedTab: AppTab = .giornata
    public var selectedDateIso: String = DateHelpers.todayIso()
    public var granularity: Granularity = .month
    public var activeSectionId: String = "giornata"
    public var openNoteId: String? = nil

    public var toastMessage: String? = nil

    private var syncDebounceTask: Task<Void, Never>?

    public init() {
        let store = LocalStore.shared
        self.sections = store.loadSections()
        self.notes = store.loadNotes()
        self.purged = store.loadPurged()
        self.settings = store.loadUiSettings()
        self.oauthConfig = store.loadOAuthConfig()
        self.authStatus = OAuthService.shared.currentAuthStatus()
        if let last = store.lastSyncedAt {
            self.syncState = .synced(DateHelpers.formattedTime(fromIsoTimestamp: last))
        }
    }

    // MARK: - Active Environment & Derived Theme

    public var activeEnvironment: WorkspaceEnvironment {
        settings.environments.first(where: { $0.id == settings.activeEnvironmentId })
            ?? settings.environments.first
            ?? WorkspaceEnvironment.defaultEnvironments[0]
    }

    public var activeThemeMode: ThemeMode {
        activeEnvironment.preferences?.theme ?? settings.theme
    }

    public var preferredColorScheme: ColorScheme {
        activeThemeMode == .dark ? .dark : .light
    }

    public var activeAccentColorKey: SectionColorKey {
        if (activeEnvironment.preferences?.surfaceTintMode ?? settings.surfaceTintMode) == .static,
           let raw = activeEnvironment.preferences?.staticSurfaceColor ?? settings.staticSurfaceColor,
           let key = SectionColorKey(rawValue: raw) {
            return key
        }
        switch selectedTab {
        case .giornata:
            return activeEnvironment.preferences?.giornataColor ?? .sage
        case .todo:
            return activeEnvironment.preferences?.todoColor ?? .indigo
        case .notes:
            return sections.first(where: { $0.id == activeSectionId })?.color ?? .blue
        default:
            return activeEnvironment.preferences?.giornataColor ?? .sage
        }
    }

    public var activePalette: SectionPalette {
        ThemePalette.palette(for: activeAccentColorKey)
    }

    public var activeEnvironmentId: String {
        activeEnvironment.id
    }

    public var hideDaysWithoutNotes: Bool {
        activeEnvironment.preferences?.hideGiornataDaysWithoutNotes ?? settings.hideGiornataDaysWithoutNotes
    }

    public var todoBuckets: [String] {
        activeEnvironment.preferences?.todoBuckets ?? []
    }

    public var aiPreferences: SyncedAiPreferences {
        settings.aiPreferences ?? .default
    }

    // MARK: - Filtered Collections

    public var customSectionsInActiveEnv: [SectionItem] {
        let raw = sections.filter {
            !$0.isDeleted && $0.id != "giornata" && $0.resolvedEnvironmentId == activeEnvironmentId
        }
        let sortMode = activeEnvironment.preferences?.sectionSortMode ?? settings.sectionSortMode
        switch sortMode {
        case .manual: return raw.sorted { $0.sortOrder < $1.sortOrder }
        case .nameAsc: return raw.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
        case .nameDesc: return raw.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedDescending }
        case .createdAsc: return raw.sorted { $0.createdAt < $1.createdAt }
        case .createdDesc: return raw.sorted { $0.createdAt > $1.createdAt }
        }
    }

    public var giornataNotesInActiveEnv: [NoteItem] {
        notes.filter {
            !$0.isDeleted && $0.sectionId == "giornata" && $0.resolvedEnvironmentId == activeEnvironmentId
        }
        .sorted { ($0.dateIso, $0.createdAt) < ($1.dateIso, $1.createdAt) }
    }

    public var todoNotesInActiveEnv: [NoteItem] {
        notes.filter {
            !$0.isDeleted && $0.todoStatus != nil && $0.resolvedEnvironmentId == activeEnvironmentId
        }
        .sorted {
            let p0 = ($0.todoPriority ?? .medium).rank
            let p1 = ($1.todoPriority ?? .medium).rank
            if p0 != p1 { return p0 < p1 }
            return ($0.todoDueDate ?? "9999-99-99") < ($1.todoDueDate ?? "9999-99-99")
        }
    }

    public var trashedNotes: [NoteItem] {
        notes.filter { $0.isDeleted }
            .sorted { ($0.deletedAt ?? $0.updatedAt) > ($1.deletedAt ?? $1.updatedAt) }
    }

    public var visibleCalendarEvents: [CalendarEvent] {
        let hidden = Set((activeEnvironment.hiddenEventIds ?? []) + settings.hiddenEventIds)
        let titleOverrides = settings.eventTitleOverrides.merging(activeEnvironment.eventTitleOverrides ?? [:]) { _, env in env }
        let timeOverrides = settings.eventTimeOverrides.merging(activeEnvironment.eventTimeOverrides ?? [:]) { _, env in env }
        return calendarEvents
            .filter { !hidden.contains($0.id) }
            .map { ev in
                var copy = ev
                if let customTitle = titleOverrides[ev.id] { copy.title = customTitle }
                if let customTime = timeOverrides[ev.id] {
                    copy.startTime = customTime.startTime
                    copy.endTime = customTime.endTime
                }
                return copy
            }
    }

    public func notes(inSection sectionId: String) -> [NoteItem] {
        let raw = notes.filter { !$0.isDeleted && $0.sectionId == sectionId }
        let mode = settings.noteSortModesBySection[sectionId] ?? .createdDesc
        let sorted: [NoteItem]
        switch mode {
        case .manual:
            sorted = raw.sorted { ($0.sortOrder ?? 0) < ($1.sortOrder ?? 0) }
        case .nameAsc:
            sorted = raw.sorted { $0.displayTitle.localizedCaseInsensitiveCompare($1.displayTitle) == .orderedAscending }
        case .nameDesc:
            sorted = raw.sorted { $0.displayTitle.localizedCaseInsensitiveCompare($1.displayTitle) == .orderedDescending }
        case .createdAsc:
            sorted = raw.sorted { $0.createdAt < $1.createdAt }
        case .createdDesc:
            sorted = raw.sorted { $0.updatedAt > $1.updatedAt }
        }
        return sorted.sorted { ($0.isPinned ? 0 : 1) < ($1.isPinned ? 0 : 1) }
    }

    public func note(byId id: String) -> NoteItem? {
        notes.first(where: { $0.id == id })
    }

    public func section(byId id: String) -> SectionItem? {
        sections.first(where: { $0.id == id })
    }

    // MARK: - Persistence & Auto Sync

    private func persistAll(triggerSync: Bool = true) {
        LocalStore.shared.saveSections(sections)
        LocalStore.shared.saveNotes(notes)
        LocalStore.shared.savePurged(purged)
        LocalStore.shared.saveUiSettings(settings)
        if triggerSync && authStatus.google.connected {
            scheduleBackgroundSync()
        }
    }

    private func scheduleBackgroundSync() {
        syncDebounceTask?.cancel()
        syncDebounceTask = Task {
            try? await Task.sleep(nanoseconds: 2_500_000_000)
            guard !Task.isCancelled else { return }
            await syncNow(silent: true)
        }
    }

    public func showToast(_ msg: String) {
        toastMessage = msg
        Task {
            try? await Task.sleep(nanoseconds: 2_400_000_000)
            if toastMessage == msg { toastMessage = nil }
        }
    }

    // MARK: - Environment Actions

    public func switchEnvironment(to envId: String) {
        guard settings.environments.contains(where: { $0.id == envId }) else { return }
        settings.activeEnvironmentId = envId
        settings.updatedAt = LocalStore.shared.nextUpdatedAt(settings.updatedAt)
        persistAll()
        Task { await refreshCalendars() }
    }

    public func createEnvironment(name: String) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let env = WorkspaceEnvironment(id: IdGenerator.make("env"), name: trimmed, googleCalendars: [], includeTeams: false)
        settings.environments.append(env)
        settings.activeEnvironmentId = env.id
        settings.updatedAt = LocalStore.shared.nextUpdatedAt(settings.updatedAt)
        persistAll()
    }

    public func updateActiveEnvironmentPreferences(_ mutate: (inout EnvironmentPreferences) -> Void) {
        guard let idx = settings.environments.firstIndex(where: { $0.id == activeEnvironmentId }) else { return }
        var prefs = settings.environments[idx].preferences ?? EnvironmentPreferences()
        mutate(&prefs)
        settings.environments[idx].preferences = prefs
        let ts = LocalStore.shared.nextUpdatedAt(settings.environments[idx].preferencesUpdatedAt, settings.updatedAt)
        settings.environments[idx].preferencesUpdatedAt = ts
        settings.updatedAt = ts
        persistAll()
    }

    // MARK: - Section Actions

    @discardableResult
    public func createSection(name: String, color: SectionColorKey) -> SectionItem {
        let now = LocalStore.shared.nextUpdatedAt()
        let nextOrder = (customSectionsInActiveEnv.map(\.sortOrder).max() ?? 0) + 1
        let sec = SectionItem(
            id: IdGenerator.make("sec"),
            name: name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Nuova sezione" : name.trimmingCharacters(in: .whitespacesAndNewlines),
            color: color,
            isDefault: false,
            sortOrder: nextOrder,
            environmentId: activeEnvironmentId,
            createdAt: now,
            updatedAt: now
        )
        sections.append(sec)
        persistAll()
        return sec
    }

    public func updateSection(id: String, name: String? = nil, color: SectionColorKey? = nil) {
        guard let idx = sections.firstIndex(where: { $0.id == id }) else { return }
        if let name { sections[idx].name = name }
        if let color { sections[idx].color = color }
        sections[idx].updatedAt = LocalStore.shared.nextUpdatedAt(sections[idx].updatedAt)
        persistAll()
    }

    public func deleteSection(id: String) {
        guard id != "giornata", let idx = sections.firstIndex(where: { $0.id == id }) else { return }
        let now = LocalStore.shared.nextUpdatedAt(sections[idx].updatedAt)
        sections[idx].deleted = true
        sections[idx].deletedAt = now
        sections[idx].updatedAt = now
        for i in notes.indices where notes[i].sectionId == id && !notes[i].isDeleted {
            notes[i].deleted = true
            notes[i].deletedAt = now
            notes[i].updatedAt = now
        }
        persistAll()
    }

    // MARK: - Note Actions

    @discardableResult
    public func createNote(
        sectionId: String,
        dateIso: String = DateHelpers.todayIso(),
        title: String = "",
        contentHtml: String = "<p></p>",
        linkedEvent: CalendarEvent? = nil,
        todoStatus: TodoStatus? = nil,
        todoPriority: TodoPriority? = nil,
        todoDueDate: String? = nil,
        todoBucket: String? = nil,
        createdInTodo: Bool = false
    ) -> NoteItem {
        let now = LocalStore.shared.nextUpdatedAt()
        let note = NoteItem(
            id: IdGenerator.make("note"),
            sectionId: sectionId,
            environmentId: activeEnvironmentId,
            dateIso: dateIso,
            title: title,
            contentHtml: contentHtml,
            linkedEvent: linkedEvent,
            defaultFontSize: settings.defaultNoteFontSize,
            defaultFontFamily: settings.defaultNoteFontFamily,
            defaultLineHeight: settings.defaultNoteLineHeight,
            todoStatus: todoStatus,
            todoDueDate: todoDueDate,
            todoPriority: todoPriority,
            todoBucket: todoBucket,
            createdInTodo: createdInTodo ? true : nil,
            createdAt: now,
            updatedAt: now
        )
        notes.insert(note, at: 0)
        persistAll()
        return note
    }

    public func patchNote(id: String, recordHistory: Bool = false, _ mutate: (inout NoteItem) -> Void) {
        guard let idx = notes.firstIndex(where: { $0.id == id }) else { return }
        if recordHistory {
            LocalStore.shared.appendRevision(for: notes[idx])
        }
        mutate(&notes[idx])
        let now = LocalStore.shared.nextUpdatedAt(notes[idx].updatedAt)
        notes[idx].updatedAt = now

        // Propagate to synced copies sharing syncGroupId
        if let gid = notes[idx].syncGroupId, !gid.isEmpty {
            let newTitle = notes[idx].title
            let newHtml = notes[idx].contentHtml
            for i in notes.indices where notes[i].id != id && notes[i].syncGroupId == gid && !notes[i].isDeleted {
                notes[i].title = newTitle
                notes[i].contentHtml = newHtml
                notes[i].updatedAt = now
            }
        }
        persistAll()
    }

    public func moveNoteToTrash(id: String) {
        patchNote(id: id) { note in
            let now = LocalStore.shared.nextUpdatedAt(note.updatedAt)
            note.deleted = true
            note.deletedAt = now
        }
        showToast("Nota spostata nel Cestino")
    }

    public func restoreNoteFromTrash(id: String) {
        patchNote(id: id) { note in
            note.deleted = false
            note.deletedAt = nil
        }
        showToast("Nota ripristinata")
    }

    public func purgeNotePermanently(id: String) {
        notes.removeAll { $0.id == id }
        if !purged.notes.contains(id) { purged.notes.append(id) }
        persistAll()
    }

    public func emptyTrash() {
        let ids = trashedNotes.map(\.id)
        notes.removeAll { $0.isDeleted }
        for id in ids where !purged.notes.contains(id) {
            purged.notes.append(id)
        }
        persistAll()
        showToast("Cestino svuotato")
    }

    public func createSyncedCopy(of noteId: String, inSection targetSectionId: String) {
        guard let sourceIdx = notes.firstIndex(where: { $0.id == noteId }) else { return }
        let gid = notes[sourceIdx].syncGroupId ?? IdGenerator.make("sync")
        notes[sourceIdx].syncGroupId = gid
        let now = LocalStore.shared.nextUpdatedAt(notes[sourceIdx].updatedAt)
        notes[sourceIdx].updatedAt = now

        let copy = NoteItem(
            id: IdGenerator.make("note"),
            sectionId: targetSectionId,
            environmentId: activeEnvironmentId,
            dateIso: notes[sourceIdx].dateIso,
            title: notes[sourceIdx].title,
            contentHtml: notes[sourceIdx].contentHtml,
            syncGroupId: gid,
            createdAt: now,
            updatedAt: now
        )
        notes.insert(copy, at: 0)
        persistAll()
        showToast("Copia sincronizzata creata")
    }

    public func unlinkSyncedCopy(noteId: String) {
        patchNote(id: noteId) { $0.syncGroupId = nil }
        showToast("Copia scollegata")
    }

    // MARK: - Calendar Event Actions

    public func openOrCreateNoteForEvent(_ event: CalendarEvent) -> NoteItem {
        if let existing = notes.first(where: { !$0.isDeleted && $0.linkedEvent?.id == event.id && $0.resolvedEnvironmentId == activeEnvironmentId }) {
            return existing
        }
        return createNote(
            sectionId: "giornata",
            dateIso: event.dateIso,
            title: event.title,
            contentHtml: "<p></p>",
            linkedEvent: event
        )
    }

    public func hideCalendarEvent(id: String) {
        guard let idx = settings.environments.firstIndex(where: { $0.id == activeEnvironmentId }) else { return }
        var hidden = settings.environments[idx].hiddenEventIds ?? []
        if !hidden.contains(id) { hidden.append(id) }
        settings.environments[idx].hiddenEventIds = hidden
        settings.updatedAt = LocalStore.shared.nextUpdatedAt(settings.updatedAt)
        persistAll()
    }

    public func overrideEventTitle(eventId: String, newTitle: String) {
        guard let idx = settings.environments.firstIndex(where: { $0.id == activeEnvironmentId }) else { return }
        var map = settings.environments[idx].eventTitleOverrides ?? [:]
        map[eventId] = newTitle
        settings.environments[idx].eventTitleOverrides = map
        settings.updatedAt = LocalStore.shared.nextUpdatedAt(settings.updatedAt)
        persistAll()
    }

    // MARK: - OAuth, Sync & Calendar Refresh

    public func loginGoogle() async {
        do {
            _ = try await OAuthService.shared.loginGoogle(config: oauthConfig)
            authStatus = OAuthService.shared.currentAuthStatus()
            showToast("Google Drive connesso")
            await syncNow(silent: false)
            await refreshCalendars()
        } catch {
            showToast(error.localizedDescription)
        }
    }

    public func loginMicrosoft() async {
        do {
            _ = try await OAuthService.shared.loginMicrosoft(config: oauthConfig)
            authStatus = OAuthService.shared.currentAuthStatus()
            showToast("Microsoft Outlook/Teams connesso")
            await refreshCalendars()
        } catch {
            showToast(error.localizedDescription)
        }
    }

    public func logout(provider: String) {
        OAuthService.shared.logout(provider: provider)
        authStatus = OAuthService.shared.currentAuthStatus()
        if provider == "google" { syncState = .idle }
        showToast("Disconnesso da \(provider.capitalized)")
    }

    public func syncNow(silent: Bool = false) async {
        guard authStatus.google.connected else { return }
        syncState = .syncing
        do {
            let outcome = try await GoogleDriveSyncService.shared.sync(
                localSections: sections,
                localNotes: notes,
                localPurged: purged,
                localSettings: settings,
                oauthConfig: oauthConfig
            )
            sections = outcome.sections
            notes = outcome.notes
            purged = outcome.purged
            settings = outcome.uiSettings
            LocalStore.shared.lastSyncedAt = outcome.result.syncedAt
            persistAll(triggerSync: false)
            syncState = .synced(DateHelpers.formattedTime(fromIsoTimestamp: outcome.result.syncedAt))
            if !silent { showToast("Sincronizzato con Google Drive") }
        } catch {
            syncState = .error(error.localizedDescription)
            if !silent { showToast(error.localizedDescription) }
        }
    }

    public func refreshCalendars() async {
        let startIso = DateHelpers.addingDays(-45, to: selectedDateIso)
        let endIso = DateHelpers.addingDays(60, to: selectedDateIso)
        let selectedGoogle = activeEnvironment.googleCalendars ?? settings.googleCalendars
        let includeTeams = activeEnvironment.includeTeams ?? true

        if authStatus.google.connected {
            if let list = try? await CalendarService.shared.listGoogleCalendars(oauthConfig: oauthConfig) {
                availableGoogleCalendars = list
            }
        }
        let fetched = await CalendarService.shared.fetchEvents(
            startIso: startIso,
            endIso: endIso,
            selectedGoogleCalendars: selectedGoogle,
            includeTeams: includeTeams,
            oauthConfig: oauthConfig
        )
        calendarEvents = fetched
    }

    public func updateOAuthConfig(_ newConfig: OAuthConfig) {
        oauthConfig = newConfig
        LocalStore.shared.saveOAuthConfig(newConfig)
    }

    public func updateAIPreferences(_ mutate: (inout SyncedAiPreferences) -> Void) {
        var prefs = settings.aiPreferences ?? .default
        mutate(&prefs)
        let now = LocalStore.shared.nextUpdatedAt(prefs.updatedAt, settings.updatedAt)
        prefs.updatedAt = now
        settings.aiPreferences = prefs
        settings.updatedAt = now
        persistAll()
    }
}
