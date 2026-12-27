package com.alesplat.mylife.models

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.UUID

@Serializable
enum class SectionColorKey {
    @SerialName("sage") SAGE,
    @SerialName("blue") BLUE,
    @SerialName("terracotta") TERRACOTTA,
    @SerialName("lavender") LAVENDER,
    @SerialName("ochre") OCHRE,
    @SerialName("rose") ROSE,
    @SerialName("teal") TEAL,
    @SerialName("coral") CORAL,
    @SerialName("amber") AMBER,
    @SerialName("indigo") INDIGO,
    @SerialName("emerald") EMERALD,
    @SerialName("plum") PLUM,
    @SerialName("slate") SLATE,
    @SerialName("sky") SKY,
}

@Serializable
enum class SectionSortMode(val label: String) {
    @SerialName("manual") MANUAL("Manuale"),
    @SerialName("name-asc") NAME_ASC("Nome (A → Z)"),
    @SerialName("name-desc") NAME_DESC("Nome (Z → A)"),
    @SerialName("created-asc") CREATED_ASC("Meno recenti"),
    @SerialName("created-desc") CREATED_DESC("Più recenti"),
}

@Serializable
enum class Granularity(val label: String) {
    @SerialName("day") DAY("Giorno"),
    @SerialName("week") WEEK("Settimana"),
    @SerialName("month") MONTH("Mese"),
}

@Serializable
enum class ThemeMode(val label: String) {
    @SerialName("light") LIGHT("Chiaro"),
    @SerialName("dark") DARK("Scuro"),
}

@Serializable
enum class SurfaceTintMode(val label: String) {
    @SerialName("dynamic") DYNAMIC("Dinamico"),
    @SerialName("static") STATIC("Statico"),
}

@Serializable
enum class TodoStatus(val label: String) {
    @SerialName("todo") TODO("Da fare"),
    @SerialName("in_progress") IN_PROGRESS("In corso"),
    @SerialName("done") DONE("Completato"),
}

@Serializable
enum class TodoPriority(val label: String, val rank: Int) {
    @SerialName("urgent") URGENT("Urgente", 0),
    @SerialName("high") HIGH("Alta", 1),
    @SerialName("medium") MEDIUM("Media", 2),
    @SerialName("low") LOW("Bassa", 3),
}

@Serializable
enum class CalendarProvider {
    @SerialName("google") GOOGLE,
    @SerialName("teams") TEAMS,
}

@Serializable
enum class AIProvider(val label: String) {
    @SerialName("gemini") GEMINI("Google Gemini"),
    @SerialName("groq") GROQ("Groq"),
}

@Serializable
data class SectionItem(
    val id: String,
    val name: String,
    val color: SectionColorKey = SectionColorKey.SAGE,
    val isDefault: Boolean = false,
    val sortOrder: Int = 0,
    val environmentId: String? = "env_lavoro",
    val createdAt: String = DateHelpers.nowIso(),
    val updatedAt: String = DateHelpers.nowIso(),
    val deleted: Boolean? = null,
    val deletedAt: String? = null,
) {
    val isDeleted: Boolean get() = deleted == true
    val resolvedEnvironmentId: String get() = environmentId ?: "env_lavoro"
}

@Serializable
data class CalendarEvent(
    val id: String,
    val provider: CalendarProvider = CalendarProvider.GOOGLE,
    val title: String,
    val dateIso: String,
    val startTime: String = "",
    val endTime: String = "",
    val joinUrl: String? = null,
    val organizer: String? = null,
    val attendees: List<String> = emptyList(),
    val optionalAttendees: List<String>? = null,
    val calendarId: String? = null,
    val calendarName: String? = null,
    val calendarColor: String? = null,
)

@Serializable
data class GoogleCalendarInfo(
    val id: String,
    val summary: String,
    val primary: Boolean? = null,
    val backgroundColor: String? = null,
)

@Serializable
data class SelectedGoogleCalendar(
    val id: String,
    val provider: CalendarProvider = CalendarProvider.GOOGLE,
)

@Serializable
data class EventTimeOverride(
    val startTime: String,
    val endTime: String,
)

@Serializable
data class NoteItem(
    val id: String = IdGenerator.make("note"),
    val sectionId: String,
    val environmentId: String? = "env_lavoro",
    val dateIso: String = DateHelpers.todayIso(),
    val title: String = "",
    val contentHtml: String = "<p></p>",
    val linkedEvent: CalendarEvent? = null,
    val sortOrder: Int? = null,
    val syncGroupId: String? = null,
    val pinned: Boolean? = null,
    val defaultFontSize: Double? = null,
    val defaultFontFamily: String? = null,
    val defaultLineHeight: String? = null,
    val todoStatus: TodoStatus? = null,
    val todoDueDate: String? = null,
    val todoPriority: TodoPriority? = null,
    val todoBucket: String? = null,
    val createdInTodo: Boolean? = null,
    val createdAt: String = DateHelpers.nowIso(),
    val updatedAt: String = DateHelpers.nowIso(),
    val deleted: Boolean? = null,
    val deletedAt: String? = null,
    val calendarCancelledAt: String? = null,
) {
    val isDeleted: Boolean get() = deleted == true
    val isPinned: Boolean get() = pinned == true
    val resolvedEnvironmentId: String get() = environmentId ?: "env_lavoro"
    val displayTitle: String get() = title.trim().ifEmpty { "Senza titolo" }
}

@Serializable
data class SyncedAiPreferences(
    val provider: AIProvider = AIProvider.GEMINI,
    val audioProvider: AIProvider = AIProvider.GROQ,
    val groqModel: String = "openai/gpt-oss-120b",
    val groqAudioModel: String = "whisper-large-v3-turbo",
    val groqThinkingLevel: String = "low",
    val geminiModel: String = "gemini-2.5-flash",
    val geminiAudioModel: String = "gemini-2.5-flash",
    val geminiThinkingLevel: String = "low",
    val updatedAt: String = "",
)

@Serializable
data class EnvironmentPreferences(
    val theme: ThemeMode? = null,
    val surfaceTintMode: SurfaceTintMode? = null,
    val staticSurfaceColor: String? = null,
    val uiFontScale: String? = null,
    val uiDensity: String? = null,
    val defaultNoteFontSize: Double? = null,
    val defaultNoteFontFamily: String? = null,
    val defaultNoteLineHeight: String? = null,
    val sectionSortMode: SectionSortMode? = null,
    val hideGiornataDaysWithoutNotes: Boolean? = null,
    val giornataColor: SectionColorKey? = null,
    val todoColor: SectionColorKey? = null,
    val todoBuckets: List<String>? = null,
    val includeGiornataCalendarOnlyDays: Boolean? = null,
)

@Serializable
data class WorkspaceEnvironment(
    val id: String,
    val name: String,
    val preferences: EnvironmentPreferences? = null,
    val preferencesUpdatedAt: String? = null,
    val googleCalendars: List<SelectedGoogleCalendar>? = null,
    val includeTeams: Boolean? = null,
    val hiddenEventIds: List<String>? = null,
    val eventTitleOverrides: Map<String, String>? = null,
    val eventTimeOverrides: Map<String, EventTimeOverride>? = null,
) {
    companion object {
        val defaultEnvironments = listOf(
            WorkspaceEnvironment(id = "env_lavoro", name = "Lavoro", includeTeams = true),
            WorkspaceEnvironment(id = "env_casa", name = "Casa", googleCalendars = emptyList(), includeTeams = false),
        )
    }
}

@Serializable
data class UiSettings(
    val updatedAt: String = DateHelpers.nowIso(),
    val hideGiornataDaysWithoutNotes: Boolean = false,
    val aiPreferences: SyncedAiPreferences? = SyncedAiPreferences(),
    val theme: ThemeMode = ThemeMode.LIGHT,
    val surfaceTintMode: SurfaceTintMode? = SurfaceTintMode.DYNAMIC,
    val staticSurfaceColor: String? = "neutral",
    val uiFontScale: String = "default",
    val uiDensity: String? = "normal",
    val defaultNoteFontSize: Double = 15.0,
    val defaultNoteFontFamily: String = "system",
    val defaultNoteLineHeight: String = "1.6",
    val sectionSortMode: SectionSortMode = SectionSortMode.MANUAL,
    val noteSortModesBySection: Map<String, SectionSortMode> = emptyMap(),
    val sidebarWidth: Double = 230.0,
    val notesColWidth: Double = 280.0,
    val eventTitleOverrides: Map<String, String> = emptyMap(),
    val eventTimeOverrides: Map<String, EventTimeOverride> = emptyMap(),
    val hiddenEventIds: List<String> = emptyList(),
    val googleCalendars: List<SelectedGoogleCalendar> = listOf(SelectedGoogleCalendar("primary", CalendarProvider.GOOGLE)),
    val environments: List<WorkspaceEnvironment> = WorkspaceEnvironment.defaultEnvironments,
    val activeEnvironmentId: String = "env_lavoro",
    val defaultDesktopEnvironmentId: String? = "env_lavoro",
    val defaultMobileEnvironmentId: String? = "env_casa",
)

@Serializable
data class OAuthConfig(
    val googleClientId: String = "373246705745-6orft54279bn4n01uqvtfac5ql6qkend.apps.googleusercontent.com",
    val microsoftClientId: String = "",
    val oauthWorkerUrl: String = "https://giorno-oauth-worker.alesplat98.workers.dev",
    val customRedirectScheme: String = "mylife",
)

@Serializable
data class StoredToken(
    val accessToken: String,
    val refreshToken: String? = null,
    val encryptedSession: String? = null,
    val expiresAt: Long,
    val email: String? = null,
    val name: String? = null,
    val avatarUrl: String? = null,
)

data class ProviderAccount(
    val connected: Boolean = false,
    val email: String? = null,
    val name: String? = null,
)

data class AuthStatus(
    val google: ProviderAccount = ProviderAccount(),
    val microsoft: ProviderAccount = ProviderAccount(),
)

@Serializable
data class PurgedIdsStore(
    val sections: List<String> = emptyList(),
    val notes: List<String> = emptyList(),
)

@Serializable
data class DriveSyncPayload(
    val syncedAt: String,
    val sections: List<SectionItem>,
    val notes: List<NoteItem>,
    val purgedSectionIds: List<String>? = null,
    val purgedNoteIds: List<String>? = null,
    val uiSettings: UiSettings? = null,
)

@Serializable
data class NoteRevisionSnapshot(
    val id: String = UUID.randomUUID().toString(),
    val noteId: String,
    val title: String,
    val contentHtml: String,
    val savedAt: String = DateHelpers.nowIso(),
)

data class TodoChecklistEntry(
    val id: String = UUID.randomUUID().toString(),
    val text: String,
    val checked: Boolean = false,
)

object IdGenerator {
    fun make(prefix: String): String {
        val short = UUID.randomUUID().toString().replace("-", "").take(12).lowercase()
        return "$prefix-$short"
    }
}

object DateHelpers {
    private val italianLocale = Locale.ITALIAN
    private val longFmt = DateTimeFormatter.ofPattern("EEEE d MMMM yyyy", italianLocale)
    private val shortFmt = DateTimeFormatter.ofPattern("EEE d MMM", italianLocale)
    private val timeFmt = DateTimeFormatter.ofPattern("HH:mm", italianLocale)

    fun nowIso(): String = Instant.now().toString()
    fun todayIso(): String = LocalDate.now().toString()

    fun addingDays(days: Long, toIso: String): String {
        val base = runCatching { LocalDate.parse(toIso.take(10)) }.getOrDefault(LocalDate.now())
        return base.plusDays(days).toString()
    }

    fun daysRange(startIso: String, endIso: String): List<String> {
        val start = runCatching { LocalDate.parse(startIso.take(10)) }.getOrNull() ?: return emptyList()
        val end = runCatching { LocalDate.parse(endIso.take(10)) }.getOrNull() ?: return emptyList()
        if (start.isAfter(end)) return emptyList()
        val out = mutableListOf<String>()
        var cursor = start
        while (!cursor.isAfter(end)) {
            out.add(cursor.toString())
            cursor = cursor.plusDays(1)
        }
        return out
    }

    fun italianLongDate(iso: String): String {
        val d = runCatching { LocalDate.parse(iso.take(10)) }.getOrNull() ?: return iso
        return d.format(longFmt).replaceFirstChar { it.titlecase(italianLocale) }
    }

    fun italianShortDate(iso: String): String {
        val d = runCatching { LocalDate.parse(iso.take(10)) }.getOrNull() ?: return iso
        return d.format(shortFmt).replaceFirstChar { it.titlecase(italianLocale) }
    }

    fun formattedTime(isoTimestamp: String): String {
        val instant = runCatching { Instant.parse(isoTimestamp) }.getOrNull() ?: return ""
        return instant.atZone(ZoneId.systemDefault()).format(timeFmt)
    }
}
