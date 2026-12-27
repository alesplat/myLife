package com.alesplat.mylife

import android.app.Application
import android.content.Context
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.alesplat.mylife.models.*
import com.alesplat.mylife.services.*
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

enum class AppTab(val label: String) {
    GIORNATA("Giornata"),
    NOTES("Note"),
    TODO("To-Do"),
    SEARCH("Cerca"),
    SETTINGS("Impostazioni"),
}

sealed interface SyncState {
    data object Idle : SyncState
    data object Syncing : SyncState
    data class Synced(val timeLabel: String) : SyncState
    data class Error(val message: String) : SyncState
}

data class AppUiState(
    val sections: List<SectionItem> = emptyList(),
    val notes: List<NoteItem> = emptyList(),
    val purged: PurgedIdsStore = PurgedIdsStore(),
    val settings: UiSettings = UiSettings(),
    val oauthConfig: OAuthConfig = OAuthConfig(),
    val authStatus: AuthStatus = AuthStatus(),
    val calendarEvents: List<CalendarEvent> = emptyList(),
    val availableGoogleCalendars: List<GoogleCalendarInfo> = emptyList(),
    val syncState: SyncState = SyncState.Idle,
    val selectedTab: AppTab = AppTab.GIORNATA,
    val selectedDateIso: String = DateHelpers.todayIso(),
    val granularity: Granularity = Granularity.MONTH,
    val activeSectionId: String = "giornata",
    val openSectionId: String? = null,
    val openNoteId: String? = null,
    val toastMessage: String? = null,
) {
    val activeEnvironment: WorkspaceEnvironment
        get() = settings.environments.firstOrNull { it.id == settings.activeEnvironmentId }
            ?: settings.environments.firstOrNull()
            ?: WorkspaceEnvironment.defaultEnvironments.first()

    val activeEnvironmentId: String get() = activeEnvironment.id

    val isDarkTheme: Boolean
        get() = (activeEnvironment.preferences?.theme ?: settings.theme) == ThemeMode.DARK

    val activeColorKey: SectionColorKey
        get() {
            if ((activeEnvironment.preferences?.surfaceTintMode ?: settings.surfaceTintMode) == SurfaceTintMode.STATIC) {
                val raw = activeEnvironment.preferences?.staticSurfaceColor ?: settings.staticSurfaceColor
                val parsed = SectionColorKey.entries.firstOrNull { it.name.equals(raw, ignoreCase = true) }
                if (parsed != null) return parsed
            }
            return when (selectedTab) {
                AppTab.GIORNATA -> activeEnvironment.preferences?.giornataColor ?: SectionColorKey.SAGE
                AppTab.TODO -> activeEnvironment.preferences?.todoColor ?: SectionColorKey.INDIGO
                AppTab.NOTES -> sections.firstOrNull { it.id == (openSectionId ?: activeSectionId) }?.color ?: SectionColorKey.BLUE
                else -> activeEnvironment.preferences?.giornataColor ?: SectionColorKey.SAGE
            }
        }

    val hideDaysWithoutNotes: Boolean
        get() = activeEnvironment.preferences?.hideGiornataDaysWithoutNotes ?: settings.hideGiornataDaysWithoutNotes

    val todoBuckets: List<String>
        get() = activeEnvironment.preferences?.todoBuckets.orEmpty()

    val aiPreferences: SyncedAiPreferences
        get() = settings.aiPreferences ?: SyncedAiPreferences()

    val customSectionsInActiveEnv: List<SectionItem>
        get() {
            val raw = sections.filter { !it.isDeleted && it.id != "giornata" && it.resolvedEnvironmentId == activeEnvironmentId }
            return when (activeEnvironment.preferences?.sectionSortMode ?: settings.sectionSortMode) {
                SectionSortMode.MANUAL -> raw.sortedBy { it.sortOrder }
                SectionSortMode.NAME_ASC -> raw.sortedBy { it.name.lowercase() }
                SectionSortMode.NAME_DESC -> raw.sortedByDescending { it.name.lowercase() }
                SectionSortMode.CREATED_ASC -> raw.sortedBy { it.createdAt }
                SectionSortMode.CREATED_DESC -> raw.sortedByDescending { it.createdAt }
            }
        }

    val giornataNotesInActiveEnv: List<NoteItem>
        get() = notes.filter { !it.isDeleted && it.sectionId == "giornata" && it.resolvedEnvironmentId == activeEnvironmentId }
            .sortedWith(compareBy<NoteItem> { it.dateIso }.thenBy { it.createdAt })

    val todoNotesInActiveEnv: List<NoteItem>
        get() = notes.filter { !it.isDeleted && it.todoStatus != null && it.resolvedEnvironmentId == activeEnvironmentId }
            .sortedWith(compareBy<NoteItem> { (it.todoPriority ?: TodoPriority.MEDIUM).rank }.thenBy { it.todoDueDate ?: "9999-99-99" })

    val trashedNotes: List<NoteItem>
        get() = notes.filter { it.isDeleted }.sortedByDescending { it.deletedAt ?: it.updatedAt }

    val visibleCalendarEvents: List<CalendarEvent>
        get() {
            val hidden = (activeEnvironment.hiddenEventIds.orEmpty() + settings.hiddenEventIds).toSet()
            val titleOverrides = settings.eventTitleOverrides + activeEnvironment.eventTitleOverrides.orEmpty()
            val timeOverrides = settings.eventTimeOverrides + activeEnvironment.eventTimeOverrides.orEmpty()
            return calendarEvents.filterNot { it.id in hidden }.map { ev ->
                val customTitle = titleOverrides[ev.id]
                val customTime = timeOverrides[ev.id]
                ev.copy(
                    title = customTitle ?: ev.title,
                    startTime = customTime?.startTime ?: ev.startTime,
                    endTime = customTime?.endTime ?: ev.endTime,
                )
            }
        }

    fun notesInSection(sectionId: String): List<NoteItem> {
        val raw = notes.filter { !it.isDeleted && it.sectionId == sectionId }
        val mode = settings.noteSortModesBySection[sectionId] ?: SectionSortMode.CREATED_DESC
        val sorted = when (mode) {
            SectionSortMode.MANUAL -> raw.sortedBy { it.sortOrder ?: 0 }
            SectionSortMode.NAME_ASC -> raw.sortedBy { it.displayTitle.lowercase() }
            SectionSortMode.NAME_DESC -> raw.sortedByDescending { it.displayTitle.lowercase() }
            SectionSortMode.CREATED_ASC -> raw.sortedBy { it.createdAt }
            SectionSortMode.CREATED_DESC -> raw.sortedByDescending { it.updatedAt }
        }
        return sorted.sortedBy { if (it.isPinned) 0 else 1 }
    }
}

class AppViewModel(application: Application) : AndroidViewModel(application) {
    val localStore = LocalStore(application)
    val oauthService = OAuthService(localStore)
    val driveSyncService = GoogleDriveSyncService(localStore, oauthService)
    val calendarService = CalendarService(oauthService)
    val aiService = AIService(localStore)
    val audioService = AudioTranscriptionService(application, localStore)

    private val _state = MutableStateFlow(
        AppUiState(
            sections = localStore.loadSections(),
            notes = localStore.loadNotes(),
            purged = localStore.loadPurged(),
            settings = localStore.loadUiSettings(),
            oauthConfig = localStore.loadOAuthConfig(),
            authStatus = oauthService.currentAuthStatus(),
            syncState = localStore.lastSyncedAt?.let { SyncState.Synced(DateHelpers.formattedTime(it)) } ?: SyncState.Idle,
        )
    )
    val state: StateFlow<AppUiState> = _state.asStateFlow()

    private var syncDebounceJob: Job? = null

    init {
        if (_state.value.authStatus.google.connected) {
            syncNow(silent = true)
        }
        if (_state.value.authStatus.google.connected || _state.value.authStatus.microsoft.connected) {
            refreshCalendars()
        }
    }

    fun selectTab(tab: AppTab) = _state.update { it.copy(selectedTab = tab, openNoteId = null) }
    fun selectDate(iso: String) = _state.update { it.copy(selectedDateIso = iso) }
    fun setGranularity(g: Granularity) = _state.update { it.copy(granularity = g) }
    fun openSection(id: String?) = _state.update { it.copy(openSectionId = id, activeSectionId = id ?: it.activeSectionId) }
    fun openNote(id: String?) = _state.update { it.copy(openNoteId = id) }
    fun clearToast() = _state.update { it.copy(toastMessage = null) }

    fun showToast(msg: String) {
        _state.update { it.copy(toastMessage = msg) }
    }

    private fun persist(triggerSync: Boolean = true) {
        val s = _state.value
        localStore.saveSections(s.sections)
        localStore.saveNotes(s.notes)
        localStore.savePurged(s.purged)
        localStore.saveUiSettings(s.settings)
        if (triggerSync && s.authStatus.google.connected) {
            syncDebounceJob?.cancel()
            syncDebounceJob = viewModelScope.launch {
                delay(2500)
                syncNow(silent = true)
            }
        }
    }

    // MARK: - Environments

    fun switchEnvironment(envId: String) {
        _state.update { s ->
            val now = localStore.nextUpdatedAt(s.settings.updatedAt)
            s.copy(settings = s.settings.copy(activeEnvironmentId = envId, updatedAt = now), openSectionId = null, openNoteId = null)
        }
        persist()
        refreshCalendars()
    }

    fun createEnvironment(name: String) {
        val clean = name.trim()
        if (clean.isEmpty()) return
        val env = WorkspaceEnvironment(id = IdGenerator.make("env"), name = clean, googleCalendars = emptyList(), includeTeams = false)
        _state.update { s ->
            val now = localStore.nextUpdatedAt(s.settings.updatedAt)
            s.copy(settings = s.settings.copy(environments = s.settings.environments + env, activeEnvironmentId = env.id, updatedAt = now))
        }
        persist()
        showToast("Ambiente «$clean» creato")
    }

    fun updateActiveEnvPreferences(transform: (EnvironmentPreferences) -> EnvironmentPreferences) {
        _state.update { s ->
            val envId = s.activeEnvironmentId
            val now = localStore.nextUpdatedAt(s.settings.updatedAt)
            val updatedEnvs = s.settings.environments.map { env ->
                if (env.id == envId) {
                    env.copy(preferences = transform(env.preferences ?: EnvironmentPreferences()), preferencesUpdatedAt = now)
                } else env
            }
            s.copy(settings = s.settings.copy(environments = updatedEnvs, updatedAt = now))
        }
        persist()
    }

    fun updateSettings(transform: (UiSettings) -> UiSettings) {
        _state.update { s ->
            val now = localStore.nextUpdatedAt(s.settings.updatedAt)
            s.copy(settings = transform(s.settings).copy(updatedAt = now))
        }
        persist()
    }

    fun toggleGoogleCalendar(calId: String, enabled: Boolean) {
        _state.update { s ->
            val envId = s.activeEnvironmentId
            val now = localStore.nextUpdatedAt(s.settings.updatedAt)
            val updatedEnvs = s.settings.environments.map { env ->
                if (env.id == envId) {
                    val cur = (env.googleCalendars ?: s.settings.googleCalendars).toMutableList()
                    if (enabled) {
                        if (cur.none { it.id == calId }) cur.add(SelectedGoogleCalendar(calId, CalendarProvider.GOOGLE))
                    } else {
                        cur.removeAll { it.id == calId }
                    }
                    env.copy(googleCalendars = cur)
                } else env
            }
            s.copy(settings = s.settings.copy(environments = updatedEnvs, updatedAt = now))
        }
        persist()
        refreshCalendars()
    }

    // MARK: - Sections

    fun createSection(name: String, color: SectionColorKey) {
        val clean = name.trim().ifEmpty { "Nuova sezione" }
        val now = localStore.nextUpdatedAt()
        val nextOrder = (_state.value.customSectionsInActiveEnv.maxOfOrNull { it.sortOrder } ?: 0) + 1
        val sec = SectionItem(
            id = IdGenerator.make("sec"),
            name = clean,
            color = color,
            sortOrder = nextOrder,
            environmentId = _state.value.activeEnvironmentId,
            createdAt = now,
            updatedAt = now,
        )
        _state.update { it.copy(sections = it.sections + sec) }
        persist()
    }

    fun updateSection(id: String, name: String, color: SectionColorKey) {
        _state.update { s ->
            val now = localStore.nextUpdatedAt()
            s.copy(sections = s.sections.map { if (it.id == id) it.copy(name = name.trim(), color = color, updatedAt = now) else it })
        }
        persist()
    }

    fun deleteSection(id: String) {
        if (id == "giornata") return
        val now = localStore.nextUpdatedAt()
        _state.update { s ->
            s.copy(
                sections = s.sections.map { if (it.id == id) it.copy(deleted = true, deletedAt = now, updatedAt = now) else it },
                notes = s.notes.map { if (it.sectionId == id && !it.isDeleted) it.copy(deleted = true, deletedAt = now, updatedAt = now) else it },
            )
        }
        persist()
        showToast("Sezione eliminata")
    }

    // MARK: - Notes

    fun createNote(
        sectionId: String,
        dateIso: String = _state.value.selectedDateIso,
        title: String = "",
        contentHtml: String = "<p></p>",
        linkedEvent: CalendarEvent? = null,
        todoStatus: TodoStatus? = null,
        todoPriority: TodoPriority? = null,
        todoDueDate: String? = null,
        todoBucket: String? = null,
        createdInTodo: Boolean = false,
        openAfter: Boolean = true,
    ): NoteItem {
        val now = localStore.nextUpdatedAt()
        val note = NoteItem(
            id = IdGenerator.make("note"),
            sectionId = sectionId,
            environmentId = _state.value.activeEnvironmentId,
            dateIso = dateIso,
            title = title,
            contentHtml = contentHtml,
            linkedEvent = linkedEvent,
            defaultFontSize = _state.value.settings.defaultNoteFontSize,
            todoStatus = todoStatus,
            todoPriority = todoPriority,
            todoDueDate = todoDueDate,
            todoBucket = todoBucket,
            createdInTodo = if (createdInTodo) true else null,
            createdAt = now,
            updatedAt = now,
        )
        _state.update { it.copy(notes = listOf(note) + it.notes, openNoteId = if (openAfter) note.id else it.openNoteId) }
        persist()
        return note
    }

    fun patchNote(id: String, recordHistory: Boolean = false, transform: (NoteItem) -> NoteItem) {
        _state.update { s ->
            val target = s.notes.firstOrNull { it.id == id } ?: return@update s
            if (recordHistory) localStore.appendRevision(target)
            val now = localStore.nextUpdatedAt(target.updatedAt)
            val updated = transform(target).copy(updatedAt = now)
            val gid = updated.syncGroupId
            val nextNotes = s.notes.map { n ->
                when {
                    n.id == id -> updated
                    !gid.isNullOrBlank() && n.syncGroupId == gid && !n.isDeleted ->
                        n.copy(title = updated.title, contentHtml = updated.contentHtml, updatedAt = now)
                    else -> n
                }
            }
            s.copy(notes = nextNotes)
        }
        persist()
    }

    fun moveNoteToTrash(id: String) {
        patchNote(id) { n ->
            val now = localStore.nextUpdatedAt(n.updatedAt)
            n.copy(deleted = true, deletedAt = now)
        }
        _state.update { if (it.openNoteId == id) it.copy(openNoteId = null) else it }
        showToast("Nota spostata nel Cestino")
    }

    fun restoreNoteFromTrash(id: String) {
        patchNote(id) { it.copy(deleted = false, deletedAt = null) }
        showToast("Nota ripristinata")
    }

    fun purgeNotePermanently(id: String) {
        _state.update { s ->
            s.copy(
                notes = s.notes.filterNot { it.id == id },
                purged = s.purged.copy(notes = (s.purged.notes + id).distinct()),
            )
        }
        persist()
    }

    fun emptyTrash() {
        _state.update { s ->
            val ids = s.trashedNotes.map { it.id }
            s.copy(
                notes = s.notes.filterNot { it.isDeleted },
                purged = s.purged.copy(notes = (s.purged.notes + ids).distinct()),
            )
        }
        persist()
        showToast("Cestino svuotato")
    }

    fun createSyncedCopy(noteId: String, targetSectionId: String) {
        val src = _state.value.notes.firstOrNull { it.id == noteId } ?: return
        val gid = src.syncGroupId ?: IdGenerator.make("sync")
        val now = localStore.nextUpdatedAt(src.updatedAt)
        val copy = NoteItem(
            id = IdGenerator.make("note"),
            sectionId = targetSectionId,
            environmentId = _state.value.activeEnvironmentId,
            dateIso = src.dateIso,
            title = src.title,
            contentHtml = src.contentHtml,
            syncGroupId = gid,
            createdAt = now,
            updatedAt = now,
        )
        _state.update { s ->
            val updated = s.notes.map { if (it.id == noteId) it.copy(syncGroupId = gid, updatedAt = now) else it }
            s.copy(notes = listOf(copy) + updated)
        }
        persist()
        showToast("Copia sincronizzata creata")
    }

    fun unlinkSyncedCopy(noteId: String) {
        patchNote(noteId) { it.copy(syncGroupId = null) }
        showToast("Copia scollegata")
    }

    // MARK: - Calendar Events

    fun openOrCreateNoteForEvent(ev: CalendarEvent) {
        val existing = _state.value.notes.firstOrNull { !it.isDeleted && it.linkedEvent?.id == ev.id && it.resolvedEnvironmentId == _state.value.activeEnvironmentId }
        if (existing != null) {
            openNote(existing.id)
        } else {
            createNote(sectionId = "giornata", dateIso = ev.dateIso, title = ev.title, linkedEvent = ev, openAfter = true)
        }
    }

    fun hideCalendarEvent(id: String) {
        _state.update { s ->
            val envId = s.activeEnvironmentId
            val now = localStore.nextUpdatedAt(s.settings.updatedAt)
            val envs = s.settings.environments.map { env ->
                if (env.id == envId) env.copy(hiddenEventIds = (env.hiddenEventIds.orEmpty() + id).distinct()) else env
            }
            s.copy(settings = s.settings.copy(environments = envs, updatedAt = now))
        }
        persist()
    }

    fun renameCalendarEvent(id: String, newTitle: String) {
        _state.update { s ->
            val envId = s.activeEnvironmentId
            val now = localStore.nextUpdatedAt(s.settings.updatedAt)
            val envs = s.settings.environments.map { env ->
                if (env.id == envId) env.copy(eventTitleOverrides = env.eventTitleOverrides.orEmpty() + (id to newTitle)) else env
            }
            s.copy(settings = s.settings.copy(environments = envs, updatedAt = now))
        }
        persist()
    }

    // MARK: - OAuth & Sync

    fun launchGoogleLogin(context: Context) {
        runCatching { oauthService.launchGoogleLogin(context, _state.value.oauthConfig) }
            .onFailure { showToast(it.message ?: "Errore avvio login Google") }
    }

    fun launchMicrosoftLogin(context: Context) {
        runCatching { oauthService.launchMicrosoftLogin(context, _state.value.oauthConfig) }
            .onFailure { showToast(it.message ?: "Errore avvio login Microsoft") }
    }

    fun handleOAuthRedirect(uri: Uri) {
        viewModelScope.launch {
            val res = oauthService.handleRedirectUri(uri, _state.value.oauthConfig)
            res.onSuccess { provider ->
                _state.update { it.copy(authStatus = oauthService.currentAuthStatus()) }
                showToast(if (provider == "google") "Google Drive connesso" else "Outlook / Teams connesso")
                if (provider == "google") syncNow(silent = false)
                refreshCalendars()
            }.onFailure { err ->
                showToast(err.message ?: "Accesso OAuth fallito")
            }
        }
    }

    fun logout(provider: String) {
        oauthService.logout(provider)
        _state.update {
            it.copy(
                authStatus = oauthService.currentAuthStatus(),
                syncState = if (provider == "google") SyncState.Idle else it.syncState,
            )
        }
        showToast("Disconnesso da ${provider.replaceFirstChar { c -> c.uppercase() }}")
    }

    fun updateOAuthConfig(cfg: OAuthConfig) {
        localStore.saveOAuthConfig(cfg)
        _state.update { it.copy(oauthConfig = cfg) }
        showToast("Configurazione OAuth salvata")
    }

    fun syncNow(silent: Boolean = false) {
        val snap = _state.value
        if (!snap.authStatus.google.connected) return
        viewModelScope.launch {
            _state.update { it.copy(syncState = SyncState.Syncing) }
            runCatching {
                driveSyncService.sync(snap.sections, snap.notes, snap.purged, snap.settings, snap.oauthConfig)
            }.onSuccess { outcome ->
                localStore.lastSyncedAt = outcome.syncedAt
                _state.update {
                    it.copy(
                        sections = outcome.sections,
                        notes = outcome.notes,
                        purged = outcome.purged,
                        settings = outcome.uiSettings,
                        syncState = SyncState.Synced(DateHelpers.formattedTime(outcome.syncedAt)),
                    )
                }
                persist(triggerSync = false)
                if (!silent) showToast("Sincronizzato con Google Drive")
            }.onFailure { err ->
                val msg = err.message ?: "Errore sincronizzazione"
                _state.update { it.copy(syncState = SyncState.Error(msg)) }
                if (!silent) showToast(msg)
            }
        }
    }

    fun refreshCalendars() {
        val snap = _state.value
        viewModelScope.launch {
            if (snap.authStatus.google.connected) {
                val cals = runCatching { calendarService.listGoogleCalendars(snap.oauthConfig) }.getOrNull()
                if (cals != null) _state.update { it.copy(availableGoogleCalendars = cals) }
            }
            val startIso = DateHelpers.addingDays(-45, snap.selectedDateIso)
            val endIso = DateHelpers.addingDays(60, snap.selectedDateIso)
            val selectedGoogle = snap.activeEnvironment.googleCalendars ?: snap.settings.googleCalendars
            val includeTeams = snap.activeEnvironment.includeTeams ?: true
            val events = calendarService.fetchEvents(startIso, endIso, selectedGoogle, includeTeams, snap.oauthConfig)
            _state.update { it.copy(calendarEvents = events) }
        }
    }
}
