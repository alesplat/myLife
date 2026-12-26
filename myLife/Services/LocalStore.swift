import Foundation
import Security

/// Atomic local JSON storage + iOS Keychain helper for sensitive tokens and API keys.
public final class LocalStore: @unchecked Sendable {
    public static let shared = LocalStore()

    private let fm = FileManager.default
    private let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.outputFormatting = [.sortedKeys]
        return e
    }()
    private let decoder = JSONDecoder()
    private let queue = DispatchQueue(label: "com.alesplat.mylife.localstore", qos: .userInitiated)

    private var lastIssuedTimestampMs: Int64 = 0

    private lazy var appSupportDir: URL = {
        let base = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        let dir = base.appendingPathComponent("myLife", isDirectory: true)
        try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }()

    private init() {}

    // MARK: - Monotonic UTC Timestamp

    public func nextUpdatedAt(_ previousIsos: String?...) -> String {
        queue.sync {
            let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
            var candidate = max(nowMs, lastIssuedTimestampMs + 1)
            let isoParser = ISO8601DateFormatter()
            isoParser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            let fallbackParser = ISO8601DateFormatter()
            for iso in previousIsos {
                guard let iso, !iso.isEmpty else { continue }
                let parsed = isoParser.date(from: iso) ?? fallbackParser.date(from: iso)
                if let parsed {
                    let ms = Int64(parsed.timeIntervalSince1970 * 1000)
                    if ms >= candidate { candidate = ms + 1 }
                }
            }
            lastIssuedTimestampMs = candidate
            let date = Date(timeIntervalSince1970: Double(candidate) / 1000.0)
            return isoParser.string(from: date)
        }
    }

    // MARK: - Generic File Persistence

    private func fileURL(for name: String) -> URL {
        appSupportDir.appendingPathComponent("\(name).json")
    }

    public func save<T: Encodable>(_ value: T, as name: String) {
        queue.sync {
            do {
                let data = try encoder.encode(value)
                try data.write(to: fileURL(for: name), options: .atomic)
            } catch {
                print("[LocalStore] Failed saving \(name): \(error)")
            }
        }
    }

    public func load<T: Decodable>(_ type: T.Type, from name: String) -> T? {
        queue.sync {
            let url = fileURL(for: name)
            guard fm.fileExists(atPath: url.path) else { return nil }
            do {
                let data = try Data(contentsOf: url)
                return try decoder.decode(type, from: data)
            } catch {
                print("[LocalStore] Failed loading \(name): \(error)")
                return nil
            }
        }
    }

    // MARK: - Domain Loaders & Savers

    public func loadSections() -> [SectionItem] {
        load([SectionItem].self, from: "sections_v1") ?? Self.defaultSections()
    }

    public func saveSections(_ sections: [SectionItem]) {
        save(sections, as: "sections_v1")
    }

    public func loadNotes() -> [NoteItem] {
        load([NoteItem].self, from: "notes_v1") ?? Self.defaultNotes()
    }

    public func saveNotes(_ notes: [NoteItem]) {
        save(notes, as: "notes_v1")
    }

    public func loadPurged() -> PurgedIdsStore {
        load(PurgedIdsStore.self, from: "purged_v1") ?? PurgedIdsStore()
    }

    public func savePurged(_ purged: PurgedIdsStore) {
        save(purged, as: "purged_v1")
    }

    public func loadUiSettings() -> UiSettings {
        load(UiSettings.self, from: "ui_settings_v1") ?? UiSettings.makeDefault()
    }

    public func saveUiSettings(_ settings: UiSettings) {
        save(settings, as: "ui_settings_v1")
    }

    public func loadOAuthConfig() -> OAuthConfig {
        load(OAuthConfig.self, from: "oauth_cfg_v1") ?? .default
    }

    public func saveOAuthConfig(_ cfg: OAuthConfig) {
        save(cfg, as: "oauth_cfg_v1")
    }

    public func loadRevisions(for noteId: String) -> [NoteRevisionSnapshot] {
        let all = load([String: [NoteRevisionSnapshot]].self, from: "revisions_v1") ?? [:]
        return all[noteId] ?? []
    }

    public func appendRevision(for note: NoteItem) {
        var all = load([String: [NoteRevisionSnapshot]].self, from: "revisions_v1") ?? [:]
        var list = all[note.id] ?? []
        if let latest = list.first, latest.title == note.title, latest.contentHtml == note.contentHtml {
            return
        }
        let snap = NoteRevisionSnapshot(noteId: note.id, title: note.title, contentHtml: note.contentHtml)
        list.insert(snap, at: 0)
        if list.count > 25 { list = Array(list.prefix(25)) }
        all[note.id] = list
        save(all, as: "revisions_v1")
    }

    public var lastSyncedAt: String? {
        get { UserDefaults.standard.string(forKey: "mylife_last_synced_at") }
        set { UserDefaults.standard.set(newValue, forKey: "mylife_last_synced_at") }
    }

    // MARK: - Keychain (Tokens & API Keys)

    private let keychainService = "com.alesplat.mylife.ios"

    public func saveSecret(_ data: Data, account: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: account
        ]
        SecItemDelete(query as CFDictionary)
        var addQuery = query
        addQuery[kSecValueData as String] = data
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(addQuery as CFDictionary, nil)
    }

    public func loadSecret(account: String) -> Data? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess else { return nil }
        return result as? Data
    }

    public func deleteSecret(account: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: account
        ]
        SecItemDelete(query as CFDictionary)
    }

    public func saveToken(_ token: StoredToken, provider: String) {
        if let data = try? encoder.encode(token) {
            saveSecret(data, account: "oauth_token_\(provider)")
        }
    }

    public func loadToken(provider: String) -> StoredToken? {
        guard let data = loadSecret(account: "oauth_token_\(provider)") else { return nil }
        return try? decoder.decode(StoredToken.self, from: data)
    }

    public func deleteToken(provider: String) {
        deleteSecret(account: "oauth_token_\(provider)")
    }

    public func saveAPIKey(_ key: String, provider: AIProvider) {
        let trimmed = key.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            deleteSecret(account: "ai_key_\(provider.rawValue)")
        } else if let data = trimmed.data(using: .utf8) {
            saveSecret(data, account: "ai_key_\(provider.rawValue)")
        }
    }

    public func loadAPIKey(provider: AIProvider) -> String {
        guard let data = loadSecret(account: "ai_key_\(provider.rawValue)"),
              let str = String(data: data, encoding: .utf8) else {
            return ""
        }
        return str
    }

    // MARK: - Default Seed Data

    public static func defaultSections() -> [SectionItem] {
        let now = DateHelpers.nowIso()
        return [
            SectionItem(id: "giornata", name: "Giornata", color: .sage, isDefault: true, sortOrder: 0, environmentId: "env_lavoro", createdAt: now, updatedAt: now),
            SectionItem(id: "progetto-alpha", name: "Progetti", color: .blue, isDefault: false, sortOrder: 1, environmentId: "env_lavoro", createdAt: now, updatedAt: now),
            SectionItem(id: "personale", name: "Personale", color: .lavender, isDefault: false, sortOrder: 1, environmentId: "env_casa", createdAt: now, updatedAt: now)
        ]
    }

    public static func defaultNotes() -> [NoteItem] {
        let today = DateHelpers.todayIso()
        let now = DateHelpers.nowIso()
        return [
            NoteItem(
                id: "note-welcome-ios",
                sectionId: "giornata",
                environmentId: "env_lavoro",
                dateIso: today,
                title: "Benvenuto su myLife iOS",
                contentHtml: "<p>Accedi con <strong>Google Drive</strong> dalle Impostazioni per sincronizzare tutte le tue note, sezioni, To-Do e calendari con la web app e la versione PC.</p>",
                createdAt: now,
                updatedAt: now
            )
        ]
    }
}
