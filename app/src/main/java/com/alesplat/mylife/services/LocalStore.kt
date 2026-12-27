package com.alesplat.mylife.services

import android.content.Context
import com.alesplat.mylife.models.*
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.time.Instant

class LocalStore(context: Context) {
    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences("mylife_secure_prefs", Context.MODE_PRIVATE)
    private val dir = File(appContext.filesDir, "mylife_data").apply { mkdirs() }

    val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
        explicitNulls = false
    }

    @Volatile
    private var lastIssuedMs: Long = 0L

    @Synchronized
    fun nextUpdatedAt(vararg previousIsos: String?): String {
        var candidate = maxOf(System.currentTimeMillis(), lastIssuedMs + 1)
        for (iso in previousIsos) {
            if (iso.isNullOrBlank()) continue
            val parsed = runCatching { Instant.parse(iso).toEpochMilli() }.getOrNull()
            if (parsed != null && parsed >= candidate) {
                candidate = parsed + 1
            }
        }
        lastIssuedMs = candidate
        return Instant.ofEpochMilli(candidate).toString()
    }

    private inline fun <reified T> writeFile(name: String, value: T) {
        val target = File(dir, "$name.json")
        val tmp = File(dir, "$name.json.tmp")
        tmp.writeText(json.encodeToString(value), Charsets.UTF_8)
        tmp.renameTo(target)
    }

    private inline fun <reified T> readFile(name: String): T? {
        val target = File(dir, "$name.json")
        if (!target.exists()) return null
        return runCatching { json.decodeFromString<T>(target.readText(Charsets.UTF_8)) }.getOrNull()
    }

    fun loadSections(): List<SectionItem> = readFile("sections_v1") ?: defaultSections()
    fun saveSections(list: List<SectionItem>) = writeFile("sections_v1", list)

    fun loadNotes(): List<NoteItem> = readFile("notes_v1") ?: defaultNotes()
    fun saveNotes(list: List<NoteItem>) = writeFile("notes_v1", list)

    fun loadPurged(): PurgedIdsStore = readFile("purged_v1") ?: PurgedIdsStore()
    fun savePurged(store: PurgedIdsStore) = writeFile("purged_v1", store)

    fun loadUiSettings(): UiSettings = readFile("ui_settings_v1") ?: UiSettings()
    fun saveUiSettings(settings: UiSettings) = writeFile("ui_settings_v1", settings)

    fun loadOAuthConfig(): OAuthConfig = readFile("oauth_cfg_v1") ?: OAuthConfig()
    fun saveOAuthConfig(cfg: OAuthConfig) = writeFile("oauth_cfg_v1", cfg)

    fun loadRevisions(noteId: String): List<NoteRevisionSnapshot> {
        val all = readFile<Map<String, List<NoteRevisionSnapshot>>>("revisions_v1") ?: emptyMap()
        return all[noteId].orEmpty()
    }

    fun appendRevision(note: NoteItem) {
        val all = (readFile<Map<String, List<NoteRevisionSnapshot>>>("revisions_v1") ?: emptyMap()).toMutableMap()
        val list = all[note.id].orEmpty().toMutableList()
        val latest = list.firstOrNull()
        if (latest != null && latest.title == note.title && latest.contentHtml == note.contentHtml) return
        list.add(0, NoteRevisionSnapshot(noteId = note.id, title = note.title, contentHtml = note.contentHtml))
        all[note.id] = list.take(25)
        writeFile("revisions_v1", all)
    }

    var lastSyncedAt: String?
        get() = prefs.getString("last_synced_at", null)
        set(value) { prefs.edit().putString("last_synced_at", value).apply() }

    fun saveToken(provider: String, token: StoredToken) {
        prefs.edit().putString("oauth_token_$provider", json.encodeToString(token)).apply()
    }

    fun loadToken(provider: String): StoredToken? {
        val raw = prefs.getString("oauth_token_$provider", null) ?: return null
        return runCatching { json.decodeFromString<StoredToken>(raw) }.getOrNull()
    }

    fun deleteToken(provider: String) {
        prefs.edit().remove("oauth_token_$provider").apply()
    }

    fun saveApiKey(provider: AIProvider, key: String) {
        val clean = key.trim()
        if (clean.isEmpty()) prefs.edit().remove("ai_key_${provider.name}").apply()
        else prefs.edit().putString("ai_key_${provider.name}", clean).apply()
    }

    fun loadApiKey(provider: AIProvider): String = prefs.getString("ai_key_${provider.name}", "") ?: ""

    companion object {
        fun defaultSections(): List<SectionItem> {
            val now = DateHelpers.nowIso()
            return listOf(
                SectionItem(id = "giornata", name = "Giornata", color = SectionColorKey.SAGE, isDefault = true, sortOrder = 0, environmentId = "env_lavoro", createdAt = now, updatedAt = now),
                SectionItem(id = "progetto-alpha", name = "Progetti", color = SectionColorKey.BLUE, isDefault = false, sortOrder = 1, environmentId = "env_lavoro", createdAt = now, updatedAt = now),
                SectionItem(id = "personale", name = "Personale", color = SectionColorKey.LAVENDER, isDefault = false, sortOrder = 1, environmentId = "env_casa", createdAt = now, updatedAt = now),
            )
        }

        fun defaultNotes(): List<NoteItem> {
            val now = DateHelpers.nowIso()
            return listOf(
                NoteItem(
                    id = "note-welcome-android",
                    sectionId = "giornata",
                    environmentId = "env_lavoro",
                    dateIso = DateHelpers.todayIso(),
                    title = "Benvenuto su myLife Android",
                    contentHtml = "<p>Accedi con <strong>Google Drive</strong> dalle Impostazioni per sincronizzare tutte le tue note, sezioni, To-Do e calendari con Web, PC e iOS.</p>",
                    createdAt = now,
                    updatedAt = now,
                )
            )
        }
    }
}
