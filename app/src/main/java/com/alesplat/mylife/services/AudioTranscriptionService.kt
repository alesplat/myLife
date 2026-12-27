package com.alesplat.mylife.services

import android.content.Context
import android.media.MediaRecorder
import android.os.Build
import android.util.Base64
import com.alesplat.mylife.models.AIProvider
import com.alesplat.mylife.models.SyncedAiPreferences
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.UUID

class AudioTranscriptionService(
    private val context: Context,
    private val localStore: LocalStore,
) {
    private var recorder: MediaRecorder? = null
    private var outputFile: File? = null

    fun startRecording(): File {
        stopRecording()
        val file = File(context.cacheDir, "mylife-rec-${UUID.randomUUID()}.m4a")
        val rec = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            MediaRecorder(context)
        } else {
            @Suppress("DEPRECATION")
            MediaRecorder()
        }
        rec.apply {
            setAudioSource(MediaRecorder.AudioSource.MIC)
            setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            setAudioSamplingRate(16000)
            setAudioEncodingBitRate(64000)
            setOutputFile(file.absolutePath)
            prepare()
            start()
        }
        recorder = rec
        outputFile = file
        return file
    }

    fun stopRecording(): File? {
        runCatching {
            recorder?.stop()
            recorder?.release()
        }
        recorder = null
        return outputFile
    }

    suspend fun transcribe(file: File, prefs: SyncedAiPreferences): String = withContext(Dispatchers.IO) {
        val bytes = file.readBytes()
        val apiKey = localStore.loadApiKey(prefs.audioProvider)
        require(apiKey.isNotBlank()) {
            "Inserisci la chiave API ${prefs.audioProvider.label} nelle Impostazioni AI per trascrivere l'audio."
        }
        when (prefs.audioProvider) {
            AIProvider.GROQ -> transcribeGroq(bytes, file.name, prefs.groqAudioModel, apiKey)
            AIProvider.GEMINI -> transcribeGemini(bytes, prefs.geminiAudioModel, apiKey)
        }
    }

    private fun transcribeGroq(bytes: ByteArray, fileName: String, model: String, apiKey: String): String {
        val boundary = "mylife-audio-${UUID.randomUUID()}"
        val out = ByteArrayOutputStream()
        fun field(name: String, value: String) {
            out.write("--$boundary\r\nContent-Disposition: form-data; name=\"$name\"\r\n\r\n$value\r\n".toByteArray(Charsets.UTF_8))
        }
        field("model", model.ifBlank { "whisper-large-v3-turbo" })
        field("language", "it")
        out.write("--$boundary\r\nContent-Disposition: form-data; name=\"file\"; filename=\"$fileName\"\r\nContent-Type: audio/mp4\r\n\r\n".toByteArray(Charsets.UTF_8))
        out.write(bytes)
        out.write("\r\n--$boundary--\r\n".toByteArray(Charsets.UTF_8))

        val conn = (URL("https://api.groq.com/openai/v1/audio/transcriptions").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            setRequestProperty("Authorization", "Bearer $apiKey")
            setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
            connectTimeout = 25000
            readTimeout = 60000
        }
        conn.outputStream.use { it.write(out.toByteArray()) }
        val stream = if (conn.responseCode in 200..299) conn.inputStream else conn.errorStream
        val text = stream?.bufferedReader()?.readText().orEmpty()
        if (conn.responseCode !in 200..299) throw IllegalStateException("Trascrizione Groq fallita.")
        return JSONObject(text).optString("text").trim()
    }

    private fun transcribeGemini(bytes: ByteArray, model: String, apiKey: String): String {
        val encModel = URLEncoder.encode(model.ifBlank { "gemini-2.5-flash" }, "UTF-8")
        val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
        val payload = JSONObject().put(
            "contents",
            JSONArray().put(
                JSONObject()
                    .put("role", "user")
                    .put(
                        "parts",
                        JSONArray()
                            .put(JSONObject().put("text", "Trascrivi fedelmente questo audio in italiano con punteggiatura corretta. Restituisci solo la trascrizione."))
                            .put(JSONObject().put("inlineData", JSONObject().put("mimeType", "audio/mp4").put("data", b64)))
                    )
            )
        )
        val conn = (URL("https://generativelanguage.googleapis.com/v1beta/models/$encModel:generateContent").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("x-goog-api-key", apiKey)
            connectTimeout = 25000
            readTimeout = 60000
        }
        conn.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
        val stream = if (conn.responseCode in 200..299) conn.inputStream else conn.errorStream
        val text = stream?.bufferedReader()?.readText().orEmpty()
        if (conn.responseCode !in 200..299) throw IllegalStateException("Trascrizione Gemini fallita.")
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
}
