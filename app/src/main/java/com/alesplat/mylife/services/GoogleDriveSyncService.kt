package com.alesplat.mylife.services

import com.alesplat.mylife.models.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.UUID

data class DriveSyncOutcome(
    val sections: List<SectionItem>,
    val notes: List<NoteItem>,
    val purged: PurgedIdsStore,
    val uiSettings: UiSettings,
    val syncedAt: String,
)

/**
 * 100% wire-compatible Google Drive appDataFolder sync (`giorno-sync.json`).
 * Shares the exact same JSON format with Web (`main`), PC (`pc`), and iOS (`ios`).
 */
class GoogleDriveSyncService(
    private val localStore: LocalStore,
    private val oauthService: OAuthService,
) {
    private val syncFileName = "giorno-sync.json"
    private val filesUrl = "https://www.googleapis.com/drive/v3/files"
    private val uploadUrl = "https://www.googleapis.com/upload/drive/v3/files"

    suspend fun sync(
        localSections: List<SectionItem>,
        localNotes: List<NoteItem>,
        localPurged: PurgedIdsStore,
        localSettings: UiSettings,
        oauthConfig: OAuthConfig,
    ): DriveSyncOutcome = withContext(Dispatchers.IO) {
        var token = oauthService.ensureFreshGoogleToken(oauthConfig)

        suspend fun request(urlStr: String, method: String = "GET", contentType: String? = null, body: ByteArray? = null): String {
            fun runOnce(access: String): Pair<Int, String> {
                val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                    requestMethod = if (method == "PATCH") "POST" else method
                    if (method == "PATCH") setRequestProperty("X-HTTP-Method-Override", "PATCH")
                    setRequestProperty("Authorization", "Bearer $access")
                    if (contentType != null) setRequestProperty("Content-Type", contentType)
                    connectTimeout = 20000
                    readTimeout = 20000
                    if (body != null) {
                        doOutput = true
                        outputStream.use { it.write(body) }
                    }
                }
                val code = conn.responseCode
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                return code to (stream?.bufferedReader()?.readText().orEmpty())
            }

            var (code, text) = runOnce(token.accessToken)
            if (code == 401) {
                token = oauthService.ensureFreshGoogleToken(oauthConfig, forceRefresh = true)
                val retry = runOnce(token.accessToken)
                code = retry.first
                text = retry.second
            }
            if (code !in 200..299) {
                throw IllegalStateException("Errore Google Drive (HTTP $code)")
            }
            return text
        }

        // 1. Find existing giorno-sync.json
        val q = URLEncoder.encode("trashed = false and name = '$syncFileName'", "UTF-8")
        val listResp = JSONObject(request("$filesUrl?q=$q&spaces=appDataFolder&orderBy=modifiedTime%20desc&pageSize=10&fields=files(id,name,modifiedTime)"))
        val filesArr = listResp.optJSONArray("files")
        val existingId = if (filesArr != null && filesArr.length() > 0) filesArr.getJSONObject(0).optString("id").ifBlank { null } else null

        // 2. Download remote snapshot
        val remotePayload: DriveSyncPayload? = if (existingId != null) {
            val raw = request("$filesUrl/$existingId?alt=media")
            if (raw.isNotBlank()) runCatching { localStore.json.decodeFromString<DriveSyncPayload>(raw) }.getOrNull() else null
        } else null

        // 3. Merge monotonically
        val mergedPurgedSec = (localPurged.sections + remotePayload?.purgedSectionIds.orEmpty()).toSet() - "giornata"
        val mergedPurgedNotes = (localPurged.notes + remotePayload?.purgedNoteIds.orEmpty()).toSet()

        val mergedSections = mergeSections(localSections, remotePayload?.sections.orEmpty(), mergedPurgedSec)
        val mergedNotes = reconcileSyncedCopies(mergeNotes(localNotes, remotePayload?.notes.orEmpty(), mergedPurgedNotes))
        val mergedSettings = mergeSettings(localSettings, remotePayload?.uiSettings)
        val syncedAt = localStore.nextUpdatedAt(remotePayload?.syncedAt, localSettings.updatedAt)

        val outPayload = DriveSyncPayload(
            syncedAt = syncedAt,
            sections = mergedSections,
            notes = mergedNotes,
            purgedSectionIds = mergedPurgedSec.toList(),
            purgedNoteIds = mergedPurgedNotes.toList(),
            uiSettings = mergedSettings,
        )
        val payloadBytes = localStore.json.encodeToString(outPayload).toByteArray(Charsets.UTF_8)

        // 4. Upload back
        if (existingId != null) {
            request("$uploadUrl/$existingId?uploadType=media&fields=id,modifiedTime", method = "PATCH", contentType = "application/json", body = payloadBytes)
        } else {
            val boundary = "mylife-${UUID.randomUUID()}"
            val metadata = """{"name":"$syncFileName","parents":["appDataFolder"],"mimeType":"application/json"}"""
            val multipart = buildString {
                append("--$boundary\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n$metadata\r\n")
                append("--$boundary\r\nContent-Type: application/json\r\n\r\n")
            }.toByteArray(Charsets.UTF_8) + payloadBytes + "\r\n--$boundary--\r\n".toByteArray(Charsets.UTF_8)
            request("$uploadUrl?uploadType=multipart&fields=id,modifiedTime", method = "POST", contentType = "multipart/related; boundary=$boundary", body = multipart)
        }

        DriveSyncOutcome(
            sections = mergedSections,
            notes = mergedNotes,
            purged = PurgedIdsStore(mergedPurgedSec.toList(), mergedPurgedNotes.toList()),
            uiSettings = mergedSettings,
            syncedAt = syncedAt,
        )
    }

    private fun mergeSections(local: List<SectionItem>, remote: List<SectionItem>, purged: Set<String>): List<SectionItem> {
        val map = LinkedHashMap<String, SectionItem>()
        remote.filterNot { it.id in purged }.forEach { map[it.id] = it }
        local.filterNot { it.id in purged }.forEach { s ->
            val ex = map[s.id]
            if (ex == null || s.updatedAt >= ex.updatedAt) map[s.id] = s
        }
        if ("giornata" !in map) {
            val now = DateHelpers.nowIso()
            map["giornata"] = SectionItem(id = "giornata", name = "Giornata", color = SectionColorKey.SAGE, isDefault = true, sortOrder = 0, environmentId = "env_lavoro", createdAt = now, updatedAt = now)
        }
        return map.values.sortedBy { it.sortOrder }
    }

    private fun mergeNotes(local: List<NoteItem>, remote: List<NoteItem>, purged: Set<String>): List<NoteItem> {
        val map = LinkedHashMap<String, NoteItem>()
        remote.filterNot { it.id in purged }.forEach { map[it.id] = it }
        local.filterNot { it.id in purged }.forEach { n ->
            val ex = map[n.id]
            if (ex == null) {
                map[n.id] = n
            } else {
                val lCancel = n.calendarCancelledAt.orEmpty()
                val rCancel = ex.calendarCancelledAt.orEmpty()
                if (lCancel != rCancel) {
                    map[n.id] = if (lCancel > rCancel) n else ex
                } else if (n.updatedAt >= ex.updatedAt) {
                    map[n.id] = n
                }
            }
        }
        return map.values.toList()
    }

    private fun reconcileSyncedCopies(notes: List<NoteItem>): List<NoteItem> {
        val latestByGroup = mutableMapOf<String, NoteItem>()
        for (n in notes) {
            if (n.isDeleted || n.syncGroupId.isNullOrBlank()) continue
            val prev = latestByGroup[n.syncGroupId]
            if (prev == null || n.updatedAt > prev.updatedAt) latestByGroup[n.syncGroupId] = n
        }
        return notes.map { note ->
            val gid = note.syncGroupId
            val master = if (!note.isDeleted && !gid.isNullOrBlank()) latestByGroup[gid] else null
            if (master != null && master.id != note.id && master.updatedAt > note.updatedAt) {
                note.copy(title = master.title, contentHtml = master.contentHtml, updatedAt = master.updatedAt)
            } else note
        }
    }

    private fun mergeSettings(local: UiSettings, remote: UiSettings?): UiSettings {
        if (remote == null) return local
        val preferred = if (local.updatedAt >= remote.updatedAt) local else remote
        val mergedAi = when {
            local.aiPreferences != null && remote.aiPreferences != null ->
                if (local.aiPreferences.updatedAt >= remote.aiPreferences.updatedAt) local.aiPreferences else remote.aiPreferences
            else -> local.aiPreferences ?: remote.aiPreferences
        }
        val envMap = LinkedHashMap<String, WorkspaceEnvironment>()
        remote.environments.forEach { envMap[it.id] = it }
        local.environments.forEach { env ->
            val rEnv = envMap[env.id]
            if (rEnv == null || (env.preferencesUpdatedAt.orEmpty()) >= (rEnv.preferencesUpdatedAt.orEmpty())) {
                envMap[env.id] = env
            }
        }
        return preferred.copy(aiPreferences = mergedAi, environments = envMap.values.toList())
    }
}
