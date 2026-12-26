import Foundation

public enum AIQuickAction: String, CaseIterable, Identifiable, Sendable {
    case summarize = "Riassumi"
    case improve = "Migliora e correggi"
    case bulletPoints = "Elenco puntato"
    case extractTasks = "Estrai attività (To-Do)"
    case translateEnglish = "Traduci in inglese"
    case translateItalian = "Traduci in italiano"

    public var id: String { rawValue }

    public var systemImage: String {
        switch self {
        case .summarize: return "text.alignleft"
        case .improve: return "wand.and.stars"
        case .bulletPoints: return "list.bullet"
        case .extractTasks: return "checklist"
        case .translateEnglish: return "globe"
        case .translateItalian: return "globe.europe.africa"
        }
    }

    public var prompt: String {
        switch self {
        case .summarize:
            return "Riassumi il seguente testo in italiano in modo chiaro, sintetico e strutturato:"
        case .improve:
            return "Correggi eventuali errori grammaticali e migliora fluidità e chiarezza del seguente testo mantenendo il significato originale:"
        case .bulletPoints:
            return "Trasforma il seguente testo in un elenco puntato chiaro e ben organizzato:"
        case .extractTasks:
            return "Estrai tutte le attività/azioni da fare dal seguente testo come elenco puntato conciso:"
        case .translateEnglish:
            return "Translate the following text into natural, idiomatic English:"
        case .translateItalian:
            return "Traduci il seguente testo in italiano naturale e scorrevole:"
        }
    }
}

/// Native AI assistant service calling Google Gemini or Groq directly with Keychain API keys.
public final class AIService: @unchecked Sendable {
    public static let shared = AIService()
    private init() {}

    public func runPrompt(
        instruction: String,
        contextText: String,
        preferences: SyncedAiPreferences
    ) async throws -> String {
        let apiKey = LocalStore.shared.loadAPIKey(provider: preferences.provider)
        guard !apiKey.isEmpty else {
            throw OAuthError.missingClientId("Inserisci la chiave API \(preferences.provider.label) nelle Impostazioni AI.")
        }

        let fullPrompt = contextText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            ? instruction
            : "\(instruction)\n\n---\n\(contextText)"

        switch preferences.provider {
        case .gemini:
            return try await callGemini(prompt: fullPrompt, model: preferences.geminiModel, apiKey: apiKey)
        case .groq:
            return try await callGroq(prompt: fullPrompt, model: preferences.groqModel, apiKey: apiKey)
        }
    }

    private func callGemini(prompt: String, model: String, apiKey: String) async throws -> String {
        let encodedModel = model.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? "gemini-2.5-flash"
        let url = URL(string: "https://generativelanguage.googleapis.com/v1beta/models/\(encodedModel):generateContent")!
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(apiKey, forHTTPHeaderField: "x-goog-api-key")

        let payload: [String: Any] = [
            "contents": [
                ["role": "user", "parts": [["text": prompt]]]
            ]
        ]
        req.httpBody = try JSONSerialization.data(withJSONObject: payload)

        let (data, resp) = try await URLSession.shared.data(for: req)
        guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            let msg = String(data: data, encoding: .utf8) ?? "Errore Gemini"
            throw OAuthError.network("Errore Gemini: \(msg.prefix(200))")
        }
        let decoded = try JSONDecoder().decode(GeminiResponse.self, from: data)
        let text = decoded.candidates?.first?.content?.parts?.compactMap(\.text).joined(separator: "\n") ?? ""
        return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func callGroq(prompt: String, model: String, apiKey: String) async throws -> String {
        let url = URL(string: "https://api.groq.com/openai/v1/chat/completions")!
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")

        let payload: [String: Any] = [
            "model": model,
            "messages": [
                ["role": "system", "content": "Sei l'assistente integrato di myLife. Rispondi in modo chiaro, conciso e ben formattato."],
                ["role": "user", "content": prompt]
            ],
            "temperature": 0.3
        ]
        req.httpBody = try JSONSerialization.data(withJSONObject: payload)

        let (data, resp) = try await URLSession.shared.data(for: req)
        guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            let msg = String(data: data, encoding: .utf8) ?? "Errore Groq"
            throw OAuthError.network("Errore Groq: \(msg.prefix(200))")
        }
        let decoded = try JSONDecoder().decode(GroqChatResponse.self, from: data)
        return (decoded.choices?.first?.message?.content ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

private struct GeminiResponse: Decodable {
    struct Part: Decodable { let text: String? }
    struct Content: Decodable { let parts: [Part]? }
    struct Candidate: Decodable { let content: Content? }
    let candidates: [Candidate]?
}

private struct GroqChatResponse: Decodable {
    struct Message: Decodable { let content: String? }
    struct Choice: Decodable { let message: Message? }
    let choices: [Choice]?
}
