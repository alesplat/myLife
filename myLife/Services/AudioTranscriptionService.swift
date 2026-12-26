import AVFoundation
import Foundation

/// Records voice notes via AVAudioRecorder and transcribes audio via Groq Whisper or Google Gemini.
@MainActor
@Observable
public final class AudioTranscriptionService: NSObject {
    public var isRecording = false
    public var recordingDuration: TimeInterval = 0
    public var isTranscribing = false
    public var errorMessage: String?

    private var recorder: AVAudioRecorder?
    private var recordingURL: URL?
    private var timer: Timer?

    public func startRecording() async -> Bool {
        errorMessage = nil
        let granted = await withCheckedContinuation { cont in
            AVAudioApplication.requestRecordPermission { ok in
                cont.resume(returning: ok)
            }
        }
        guard granted else {
            errorMessage = "Permesso microfono negato. Abilitalo nelle Impostazioni di iOS."
            return false
        }

        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
            try session.setActive(true)

            let url = FileManager.default.temporaryDirectory.appendingPathComponent("mylife-rec-\(UUID().uuidString).m4a")
            let settings: [String: Any] = [
                AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
                AVSampleRateKey: 16000,
                AVNumberOfChannelsKey: 1,
                AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue
            ]
            let rec = try AVAudioRecorder(url: url, settings: settings)
            rec.record()
            self.recorder = rec
            self.recordingURL = url
            self.recordingDuration = 0
            self.isRecording = true

            timer?.invalidate()
            timer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in
                Task { @MainActor [weak self] in
                    guard let self, let r = self.recorder, r.isRecording else { return }
                    self.recordingDuration = r.currentTime
                }
            }
            return true
        } catch {
            errorMessage = "Impossibile avviare la registrazione: \(error.localizedDescription)"
            return false
        }
    }

    public func stopRecording() -> URL? {
        timer?.invalidate()
        timer = nil
        recorder?.stop()
        recorder = nil
        isRecording = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        return recordingURL
    }

    public func transcribe(fileURL: URL, preferences: SyncedAiPreferences) async throws -> String {
        isTranscribing = true
        defer { isTranscribing = false }

        let audioData = try Data(contentsOf: fileURL)
        let provider = preferences.audioProvider
        let apiKey = LocalStore.shared.loadAPIKey(provider: provider)
        guard !apiKey.isEmpty else {
            throw OAuthError.missingClientId("Inserisci la chiave API \(provider.label) nelle Impostazioni AI per trascrivere l'audio.")
        }

        switch provider {
        case .groq:
            return try await transcribeWithGroq(data: audioData, filename: fileURL.lastPathComponent, model: preferences.groqAudioModel, apiKey: apiKey)
        case .gemini:
            return try await transcribeWithGemini(data: audioData, mimeType: Self.mimeType(for: fileURL), model: preferences.geminiAudioModel, apiKey: apiKey)
        }
    }

    private func transcribeWithGroq(data: Data, filename: String, model: String, apiKey: String) async throws -> String {
        let boundary = "mylife-audio-\(UUID().uuidString)"
        var req = URLRequest(url: URL(string: "https://api.groq.com/openai/v1/audio/transcriptions")!)
        req.httpMethod = "POST"
        req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        req.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")

        var body = Data()
        func appendField(_ name: String, _ value: String) {
            body.append("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n".data(using: .utf8)!)
        }
        appendField("model", model)
        appendField("language", "it")
        body.append("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(filename)\"\r\nContent-Type: audio/mp4\r\n\r\n".data(using: .utf8)!)
        body.append(data)
        body.append("\r\n--\(boundary)--\r\n".data(using: .utf8)!)
        req.httpBody = body

        let (respData, resp) = try await URLSession.shared.data(for: req)
        guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw OAuthError.network("Trascrizione Groq fallita.")
        }
        let decoded = try JSONDecoder().decode(WhisperResponse.self, from: respData)
        return decoded.text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func transcribeWithGemini(data: Data, mimeType: String, model: String, apiKey: String) async throws -> String {
        let encodedModel = model.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? "gemini-2.5-flash"
        var req = URLRequest(url: URL(string: "https://generativelanguage.googleapis.com/v1beta/models/\(encodedModel):generateContent")!)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(apiKey, forHTTPHeaderField: "x-goog-api-key")

        let payload: [String: Any] = [
            "contents": [[
                "role": "user",
                "parts": [
                    ["text": "Trascrivi fedelmente questo audio in italiano con punteggiatura corretta. Restituisci solo la trascrizione."],
                    ["inlineData": ["mimeType": mimeType, "data": data.base64EncodedString()]]
                ]
            ]]
        ]
        req.httpBody = try JSONSerialization.data(withJSONObject: payload)
        let (respData, resp) = try await URLSession.shared.data(for: req)
        guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw OAuthError.network("Trascrizione Gemini fallita.")
        }
        struct GResp: Decodable {
            struct P: Decodable { let text: String? }
            struct C: Decodable { let parts: [P]? }
            struct Cand: Decodable { let content: C? }
            let candidates: [Cand]?
        }
        let decoded = try JSONDecoder().decode(GResp.self, from: respData)
        return (decoded.candidates?.first?.content?.parts?.compactMap(\.text).joined(separator: "\n") ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func mimeType(for url: URL) -> String {
        switch url.pathExtension.lowercased() {
        case "mp3": return "audio/mpeg"
        case "wav": return "audio/wav"
        case "ogg": return "audio/ogg"
        case "webm": return "audio/webm"
        default: return "audio/mp4"
        }
    }
}

private struct WhisperResponse: Decodable {
    let text: String
}
