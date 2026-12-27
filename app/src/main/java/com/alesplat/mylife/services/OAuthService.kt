package com.alesplat.mylife.services

import android.content.Context
import android.net.Uri
import android.util.Base64
import androidx.browser.customtabs.CustomTabsIntent
import com.alesplat.mylife.models.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest
import java.security.SecureRandom

class OAuthService(private val localStore: LocalStore) {
    private val googleScopes = "openid email profile https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/calendar.readonly"
    private val msScopes = "openid profile email offline_access User.Read Calendars.Read"

    private data class PendingAuth(
        val provider: String,
        val state: String,
        val codeVerifier: String,
        val redirectUri: String,
        val clientId: String,
    )

    @Volatile
    private var pendingAuth: PendingAuth? = null

    fun currentAuthStatus(): AuthStatus {
        val g = localStore.loadToken("google")
        val m = localStore.loadToken("microsoft")
        return AuthStatus(
            google = g?.let { ProviderAccount(true, it.email, it.name) } ?: ProviderAccount(),
            microsoft = m?.let { ProviderAccount(true, it.email, it.name) } ?: ProviderAccount(),
        )
    }

    fun logout(provider: String) {
        localStore.deleteToken(provider)
    }

    fun launchGoogleLogin(context: Context, config: OAuthConfig) {
        val clientId = config.googleClientId.trim()
        require(clientId.isNotEmpty()) { "Inserisci il Google OAuth Client ID nelle Impostazioni." }
        val verifier = randomBase64Url(48)
        val challenge = sha256Base64Url(verifier)
        val state = "g_${randomBase64Url(16)}"
        val reversed = reversedGoogleScheme(clientId)
        val redirectUri = if (reversed != null) "$reversed:/oauth2redirect" else "${config.customRedirectScheme}://oauth/google"

        pendingAuth = PendingAuth("google", state, verifier, redirectUri, clientId)
        val uri = Uri.parse("https://accounts.google.com/o/oauth2/v2/auth").buildUpon()
            .appendQueryParameter("client_id", clientId)
            .appendQueryParameter("redirect_uri", redirectUri)
            .appendQueryParameter("response_type", "code")
            .appendQueryParameter("scope", googleScopes)
            .appendQueryParameter("state", state)
            .appendQueryParameter("access_type", "offline")
            .appendQueryParameter("prompt", "consent select_account")
            .appendQueryParameter("code_challenge", challenge)
            .appendQueryParameter("code_challenge_method", "S256")
            .build()

        CustomTabsIntent.Builder().build().launchUrl(context, uri)
    }

    fun launchMicrosoftLogin(context: Context, config: OAuthConfig) {
        val clientId = config.microsoftClientId.trim()
        require(clientId.isNotEmpty()) { "Inserisci il Microsoft Client ID nelle Impostazioni OAuth." }
        val verifier = randomBase64Url(48)
        val challenge = sha256Base64Url(verifier)
        val state = "ms_${randomBase64Url(16)}"
        val redirectUri = "${config.customRedirectScheme}://oauth/microsoft"

        pendingAuth = PendingAuth("microsoft", state, verifier, redirectUri, clientId)
        val uri = Uri.parse("https://login.microsoftonline.com/common/oauth2/v2.0/authorize").buildUpon()
            .appendQueryParameter("client_id", clientId)
            .appendQueryParameter("redirect_uri", redirectUri)
            .appendQueryParameter("response_type", "code")
            .appendQueryParameter("scope", msScopes)
            .appendQueryParameter("state", state)
            .appendQueryParameter("code_challenge", challenge)
            .appendQueryParameter("code_challenge_method", "S256")
            .appendQueryParameter("prompt", "select_account")
            .build()

        CustomTabsIntent.Builder().build().launchUrl(context, uri)
    }

    suspend fun handleRedirectUri(uri: Uri, config: OAuthConfig): Result<String> = withContext(Dispatchers.IO) {
        val pending = pendingAuth ?: return@withContext Result.failure(IllegalStateException("Nessun accesso OAuth in corso."))
        val err = uri.getQueryParameter("error")
        if (!err.isNullOrBlank()) {
            pendingAuth = null
            return@withContext Result.failure(IllegalStateException("Accesso negato: $err"))
        }
        val state = uri.getQueryParameter("state")
        val code = uri.getQueryParameter("code")
        if (state != pending.state || code.isNullOrBlank()) {
            return@withContext Result.failure(IllegalStateException("Risposta OAuth non valida."))
        }
        pendingAuth = null

        runCatching {
            if (pending.provider == "google") {
                var tok = exchangeGoogleCode(code, pending.clientId, pending.redirectUri, pending.codeVerifier, config.oauthWorkerUrl)
                val profile = runCatching { fetchGoogleProfile(tok.accessToken) }.getOrNull()
                if (profile != null) {
                    tok = tok.copy(email = profile.first, name = profile.second)
                }
                localStore.saveToken("google", tok)
                "google"
            } else {
                var tok = exchangeMicrosoftCode(code, pending.clientId, pending.redirectUri, pending.codeVerifier)
                val profile = runCatching { fetchMicrosoftProfile(tok.accessToken) }.getOrNull()
                if (profile != null) {
                    tok = tok.copy(email = profile.first, name = profile.second)
                }
                localStore.saveToken("microsoft", tok)
                "microsoft"
            }
        }
    }

    suspend fun ensureFreshGoogleToken(config: OAuthConfig, forceRefresh: Boolean = false): StoredToken = withContext(Dispatchers.IO) {
        val session = localStore.loadToken("google")
            ?: throw IllegalStateException("Sessione Google mancante. Accedi da Impostazioni.")
        val nowSec = System.currentTimeMillis() / 1000L
        if (!forceRefresh && nowSec < session.expiresAt - 600L) return@withContext session

        if (!session.refreshToken.isNullOrBlank()) {
            val refreshed = runCatching { refreshGoogleDirect(session.refreshToken, config.googleClientId, session) }.getOrNull()
            if (refreshed != null) {
                localStore.saveToken("google", refreshed)
                return@withContext refreshed
            }
        }

        if (!session.encryptedSession.isNullOrBlank() && config.oauthWorkerUrl.isNotBlank()) {
            val refreshed = runCatching { refreshGoogleWorker(config.oauthWorkerUrl, session) }.getOrNull()
            if (refreshed != null) {
                localStore.saveToken("google", refreshed)
                return@withContext refreshed
            }
        }

        if (!forceRefresh && nowSec < session.expiresAt) return@withContext session
        throw IllegalStateException("Sessione Google scaduta. Riconnetti Google Drive.")
    }

    suspend fun ensureFreshMicrosoftToken(config: OAuthConfig): StoredToken? = withContext(Dispatchers.IO) {
        val session = localStore.loadToken("microsoft") ?: return@withContext null
        val nowSec = System.currentTimeMillis() / 1000L
        if (nowSec < session.expiresAt - 600L) return@withContext session
        val refresh = session.refreshToken ?: return@withContext if (nowSec < session.expiresAt) session else null

        val resp = runCatching {
            postForm(
                "https://login.microsoftonline.com/common/oauth2/v2.0/token",
                mapOf(
                    "client_id" to config.microsoftClientId,
                    "grant_type" to "refresh_token",
                    "refresh_token" to refresh,
                    "scope" to msScopes,
                )
            )
        }.getOrNull() ?: return@withContext if (nowSec < session.expiresAt) session else null

        val access = resp.optString("access_token")
        if (access.isBlank()) return@withContext if (nowSec < session.expiresAt) session else null
        val updated = session.copy(
            accessToken = access,
            refreshToken = resp.optString("refresh_token").ifBlank { session.refreshToken },
            expiresAt = nowSec + maxOf(60L, resp.optLong("expires_in", 3600L) - 60L),
        )
        localStore.saveToken("microsoft", updated)
        updated
    }

    private fun exchangeGoogleCode(
        code: String,
        clientId: String,
        redirectUri: String,
        codeVerifier: String,
        workerUrl: String,
    ): StoredToken {
        val nowSec = System.currentTimeMillis() / 1000L
        val direct = runCatching {
            postForm(
                "https://oauth2.googleapis.com/token",
                mapOf(
                    "code" to code,
                    "client_id" to clientId,
                    "redirect_uri" to redirectUri,
                    "code_verifier" to codeVerifier,
                    "grant_type" to "authorization_code",
                )
            )
        }.getOrNull()

        if (direct != null && direct.optString("access_token").isNotBlank()) {
            return StoredToken(
                accessToken = direct.getString("access_token"),
                refreshToken = direct.optString("refresh_token").ifBlank { null },
                expiresAt = nowSec + maxOf(60L, direct.optLong("expires_in", 3600L) - 60L),
            )
        }

        val base = workerUrl.trim().trimEnd('/')
        require(base.isNotEmpty()) { "Scambio token Google fallito." }
        val payload = JSONObject().apply {
            put("code", code)
            put("redirect_uri", redirectUri)
            put("code_verifier", codeVerifier)
        }
        val workerResp = postJson("$base/oauth/exchange", payload)
        val access = workerResp.optString("access_token")
        require(access.isNotBlank()) { "Scambio OAuth sul Worker fallito." }
        return StoredToken(
            accessToken = access,
            refreshToken = workerResp.optString("refresh_token").ifBlank { null },
            encryptedSession = workerResp.optString("encrypted_session").ifBlank { null },
            expiresAt = nowSec + maxOf(60L, workerResp.optLong("expires_in", 3600L) - 60L),
        )
    }

    private fun refreshGoogleDirect(refreshToken: String, clientId: String, existing: StoredToken): StoredToken {
        val nowSec = System.currentTimeMillis() / 1000L
        val resp = postForm(
            "https://oauth2.googleapis.com/token",
            mapOf(
                "client_id" to clientId,
                "grant_type" to "refresh_token",
                "refresh_token" to refreshToken,
            )
        )
        val access = resp.optString("access_token")
        require(access.isNotBlank()) { "Rinnovo token Google fallito." }
        return existing.copy(
            accessToken = access,
            refreshToken = resp.optString("refresh_token").ifBlank { existing.refreshToken },
            expiresAt = nowSec + maxOf(60L, resp.optLong("expires_in", 3600L) - 60L),
        )
    }

    private fun refreshGoogleWorker(workerUrl: String, existing: StoredToken): StoredToken {
        val nowSec = System.currentTimeMillis() / 1000L
        val base = workerUrl.trim().trimEnd('/')
        val resp = postJson("$base/oauth/refresh", JSONObject().apply {
            put("encrypted_session", existing.encryptedSession ?: "")
        })
        val access = resp.optString("access_token")
        require(access.isNotBlank()) { "Rinnovo Worker fallito." }
        return existing.copy(
            accessToken = access,
            encryptedSession = resp.optString("encrypted_session").ifBlank { existing.encryptedSession },
            expiresAt = nowSec + maxOf(60L, resp.optLong("expires_in", 3600L) - 60L),
        )
    }

    private fun exchangeMicrosoftCode(code: String, clientId: String, redirectUri: String, verifier: String): StoredToken {
        val nowSec = System.currentTimeMillis() / 1000L
        val resp = postForm(
            "https://login.microsoftonline.com/common/oauth2/v2.0/token",
            mapOf(
                "client_id" to clientId,
                "code" to code,
                "redirect_uri" to redirectUri,
                "code_verifier" to verifier,
                "grant_type" to "authorization_code",
                "scope" to msScopes,
            )
        )
        val access = resp.optString("access_token")
        require(access.isNotBlank()) { "Scambio token Microsoft fallito." }
        return StoredToken(
            accessToken = access,
            refreshToken = resp.optString("refresh_token").ifBlank { null },
            expiresAt = nowSec + maxOf(60L, resp.optLong("expires_in", 3600L) - 60L),
        )
    }

    private fun fetchGoogleProfile(accessToken: String): Pair<String?, String?> {
        val obj = getJson("https://www.googleapis.com/oauth2/v2/userinfo", accessToken)
        return obj.optString("email").ifBlank { null } to obj.optString("name").ifBlank { null }
    }

    private fun fetchMicrosoftProfile(accessToken: String): Pair<String?, String?> {
        val obj = getJson("https://graph.microsoft.com/v1.0/me", accessToken)
        val email = obj.optString("mail").ifBlank { obj.optString("userPrincipalName") }.ifBlank { null }
        val name = obj.optString("displayName").ifBlank { null }
        return email to name
    }

    private fun postForm(urlStr: String, params: Map<String, String>): JSONObject {
        val body = params.entries.joinToString("&") {
            "${URLEncoder.encode(it.key, "UTF-8")}=${URLEncoder.encode(it.value, "UTF-8")}"
        }
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
            connectTimeout = 15000
            readTimeout = 15000
        }
        conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
        val stream = if (conn.responseCode in 200..299) conn.inputStream else conn.errorStream
        val text = stream?.bufferedReader()?.readText().orEmpty()
        return JSONObject(text.ifBlank { "{}" })
    }

    private fun postJson(urlStr: String, payload: JSONObject): JSONObject {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            setRequestProperty("Content-Type", "application/json")
            connectTimeout = 15000
            readTimeout = 15000
        }
        conn.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
        val stream = if (conn.responseCode in 200..299) conn.inputStream else conn.errorStream
        val text = stream?.bufferedReader()?.readText().orEmpty()
        return JSONObject(text.ifBlank { "{}" })
    }

    private fun getJson(urlStr: String, bearer: String): JSONObject {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            setRequestProperty("Authorization", "Bearer $bearer")
            connectTimeout = 15000
            readTimeout = 15000
        }
        val text = conn.inputStream.bufferedReader().readText()
        return JSONObject(text)
    }

    private fun randomBase64Url(size: Int): String {
        val bytes = ByteArray(size)
        SecureRandom().nextBytes(bytes)
        return Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    }

    private fun sha256Base64Url(input: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(digest, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    }

    private fun reversedGoogleScheme(clientId: String): String? {
        val suffix = ".apps.googleusercontent.com"
        if (!clientId.endsWith(suffix)) return null
        val prefix = clientId.removeSuffix(suffix)
        return if (prefix.isNotEmpty()) "com.googleusercontent.apps.$prefix" else null
    }
}
