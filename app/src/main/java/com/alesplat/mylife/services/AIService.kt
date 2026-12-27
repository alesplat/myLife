package com.alesplat.mylife.services

import com.alesplat.mylife.models.AIProvider
import com.alesplat.mylife.models.SyncedAiPreferences
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

enum class AIQuickAction(val label: String, val prompt: String) {
    SUMMARIZE("Riassumi", "Riassumi il seguente testo in italiano in modo chiaro, sintetico e strutturato:"),
    IMPROVE("Migliora e correggi", "Correggi eventuali errori grammaticali e migliora fluidità e chiarezza mantenendo il significato:"),
    BULLETS("Elenco puntato", "Trasforma il seguente testo in un elenco puntato chiaro e ben organizzato:"),
    TASKS("Estrai To-Do", "Estrai tutte le attività da fare dal seguente testo come elenco puntato conciso:"),
    TRANSLATE_EN("Traduci EN", "Translate the following text into natural, idiomatic English:"),
    TRANSLATE_IT("Traduci IT", "Traduci il seguente testo in italiano naturale e scorrevole:"),
}

class AIService(private val localStore: LocalStore) {

    suspend fun runPrompt(
        instruction: String,
        contextText: String,
        prefs: SyncedAiPreferences,
    ): String = withContext(Dispatchers.IO) {
        val apiKey = localStore.loadApiKey(prefs.provider)
        require(apiKey.isNotBlank()) {
            "Inserisci la chiave API ${prefs.provider.label} nelle Impostazioni AI."
        }
        val fullPrompt = if (contextText.isBlank()) instruction else "$instruction\n\n---\n$contextText"
        when (prefs.provider) {
            AIProvider.GEMINI -> callGemini(fullPrompt, prefs.geminiModel, apiKey)
            AIProvider.GROQ -> callGroq(fullPrompt, prefs.groqModel, apiKey)
        }
    }

    private fun callGemini(prompt: String, model: String, apiKey: String): String {
        val encModel = URLEncoder.encode(model.ifBlank { "gemini-2.5-flash" }, "UTF-8")
        val payload = JSONObject().put(
            "contents",
            JSONArray().put(
                JSONObject()
                    .put("role", "user")
                    .put("parts", JSONArray().put(JSONObject().put("text", prompt)))
            )
        )
        val conn = (URL("https://generativelanguage.googleapis.com/v1beta/models/$encModel:generateContent").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("x-goog-api-key", apiKey)
            connectTimeout = 25000
            readTimeout = 45000
        }
        conn.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
        val stream = if (conn.responseCode in 200..299) conn.inputStream else conn.errorStream
        val text = stream?.bufferedReader()?.readText().orEmpty()
        if (conn.responseCode !in 200..299) throw IllegalStateException("Errore Gemini: ${text.take(200)}")
        val root = JSONObject(text)
        val parts = root.optJSONArray("candidates")?.optJSONObject(0)?.optJSONObject("content")?.optJSONArray("parts")
        val sb = StringBuilder()
        if (parts != null) {
            for (i in 0 until parts.length()) {
                val t = parts.optJSONObject(i)?.optString("text")
                if (!t.isNullOrEmpty()) sb.appendLine(t)
            }
        }
        return sb.toString().trim()
    }

    private fun callGroq(prompt: String, model: String, apiKey: String): String {
        val payload = JSONObject()
            .put("model", model.ifBlank { "openai/gpt-oss-120b" })
            .put("temperature", 0.3)
            .put(
                "messages",
                JSONArray()
                    .put(JSONObject().put("role", "system").put("content", "Sei l'assistente integrato di myLife. Rispondi in modo chiaro, conciso e ben formattato."))
                    .put(JSONObject().put("role", "user").put("content", prompt))
            )
        val conn = (URL("https://api.groq.com/openai/v1/chat/completions").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("Authorization", "Bearer $apiKey")
            connectTimeout = 25000
            readTimeout = 45000
        }
        conn.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
        val stream = if (conn.responseCode in 200..299) conn.inputStream else conn.errorStream
        val text = stream?.bufferedReader()?.readText().orEmpty()
        if (conn.responseCode !in 200..299) throw IllegalStateException("Errore Groq: ${text.take(200)}")
        val root = JSONObject(text)
        return root.optJSONArray("choices")?.optJSONObject(0)?.optJSONObject("message")?.optString("content").orEmpty().trim()
    }
}
