import Foundation

public struct DriveSyncOutcome: Sendable {
    public let sections: [SectionItem]
    public let notes: [NoteItem]
    public let purged: PurgedIdsStore
    public let uiSettings: UiSettings
    public let result: SyncResult
}

/// Wire-compatible Google Drive appDataFolder sync service (`giorno-sync.json`).
/// Shares the exact JSON schema with the web app (`main`) and PC Tauri app (`pc`).
public final class GoogleDriveSyncService: @unchecked Sendable {
    public static let shared = GoogleDriveSyncService()
    private let syncFileName = "giorno-sync.json"
    private let filesEndpoint = "https://www.googleapis.com/drive/v3/files"
    private let uploadEndpoint = "https://www.googleapis.com/upload/drive/v3/files"

    private init() {}

    public func sync(
        localSections: [SectionItem],
        localNotes: [NoteItem],
        localPurged: PurgedIdsStore,
        localSettings: UiSettings,
        oauthConfig: OAuthConfig
    ) async throws -> DriveSyncOutcome {
        var token = try await OAuthService.shared.ensureFreshGoogleToken(config: oauthConfig)

        func driveRequest(_ url: URL, method: String = "GET", contentType: String? = nil, body: Data? = nil) async throws -> Data {
            func runOnce(with accessToken: String) async throws -> (Data, HTTPURLResponse) {
                var req = URLRequest(url: url)
                req.httpMethod = method
                req.cachePolicy = .reloadIgnoringLocalCacheData
                req.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
                if let contentType {
                    req.setValue(contentType, forHTTPHeaderField: "Content-Type")
                }
                req.httpBody = body
                let (data, resp) = try await URLSession.shared.data(for: req)
                guard let http = resp as? HTTPURLResponse else {
                    throw OAuthError.network("Risposta Google Drive non valida.")
                }
                return (data, http)
            }

            var (data, http) = try await runOnce(with: token.accessToken)
            if http.statusCode == 401 {
                token = try await OAuthService.shared.ensureFreshGoogleToken(config: oauthConfig, forceRefresh: true)
                (data, http) = try await runOnce(with: token.accessToken)
            }
            guard (200..<300).contains(http.statusCode) else {
                if http.statusCode == 401 {
                    throw OAuthError.authExpired("Sessione Google scaduta. Riconnetti Google Drive.")
                }
                throw OAuthError.network("Errore Google Drive (HTTP \(http.statusCode)).")
            }
            return data
        }

        // 1. Find existing giorno-sync.json in appDataFolder
        var listComps = URLComponents(string: filesEndpoint)!
        listComps.queryItems = [
            URLQueryItem(name: "q", value: "trashed = false and name = '\(syncFileName)'"),
            URLQueryItem(name: "spaces", value: "appDataFolder"),
            URLQueryItem(name: "orderBy", value: "modifiedTime desc"),
            URLQueryItem(name: "pageSize", value: "10"),
            URLQueryItem(name: "fields", value: "files(id,name,modifiedTime)")
        ]
        let listData = try await driveRequest(listComps.url!)
        let listResp = try JSONDecoder().decode(DriveFileListResponse.self, from: listData)
        let existingFile = listResp.files?.first

        // 2. Download remote payload if present
        var remotePayload: DriveSyncPayload?
        if let existingFile {
            let dlURL = URL(string: "\(filesEndpoint)/\(existingFile.id)?alt=media")!
            let dlData = try await driveRequest(dlURL)
            if !dlData.isEmpty {
                remotePayload = try? JSONDecoder().decode(DriveSyncPayload.self, from: dlData)
            }
        }

        // 3. Merge sections, notes, purged IDs, and UI settings monotonically by updatedAt
        let mergedPurgedSections = Set(localPurged.sections).union(remotePayload?.purgedSectionIds ?? []).subtracting(["giornata"])
        let mergedPurgedNotes = Set(localPurged.notes).union(remotePayload?.purgedNoteIds ?? [])

        let mergedSections = Self.mergeSections(
            local: localSections,
            remote: remotePayload?.sections ?? [],
            purged: mergedPurgedSections
        )

        var mergedNotes = Self.mergeNotes(
            local: localNotes,
            remote: remotePayload?.notes ?? [],
            purged: mergedPurgedNotes
        )

        // Reconcile synced note copies sharing syncGroupId (latest updatedAt wins)
        mergedNotes = Self.reconcileSyncedCopies(mergedNotes)

        let mergedSettings = Self.mergeSettings(local: localSettings, remote: remotePayload?.uiSettings)
        let syncedAt = LocalStore.shared.nextUpdatedAt(remotePayload?.syncedAt, localSettings.updatedAt)

        let outPayload = DriveSyncPayload(
            syncedAt: syncedAt,
            sections: mergedSections,
            notes: mergedNotes,
            purgedSectionIds: Array(mergedPurgedSections),
            purgedNoteIds: Array(mergedPurgedNotes),
            uiSettings: mergedSettings
        )
        let payloadData = try JSONEncoder().encode(outPayload)

        // 4. Upload back to appDataFolder
        let uploadedId: String
        let remoteMod: String?
        if let existingFile {
            let patchURL = URL(string: "\(uploadEndpoint)/\(existingFile.id)?uploadType=media&fields=id,modifiedTime")!
            let resData = try await driveRequest(patchURL, method: "PATCH", contentType: "application/json", body: payloadData)
            let meta = try? JSONDecoder().decode(DriveFileMeta.self, from: resData)
            uploadedId = meta?.id ?? existingFile.id
            remoteMod = meta?.modifiedTime ?? existingFile.modifiedTime
        } else {
            let boundary = "mylife-\(UUID().uuidString)"
            let metadata = #"{"name":"\#(syncFileName)","parents":["appDataFolder"],"mimeType":"application/json"}"#
            var body = Data()
            body.append("--\(boundary)\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n\(metadata)\r\n".data(using: .utf8)!)
            body.append("--\(boundary)\r\nContent-Type: application/json\r\n\r\n".data(using: .utf8)!)
            body.append(payloadData)
            body.append("\r\n--\(boundary)--\r\n".data(using: .utf8)!)

            let postURL = URL(string: "\(uploadEndpoint)?uploadType=multipart&fields=id,modifiedTime")!
            let resData = try await driveRequest(postURL, method: "POST", contentType: "multipart/related; boundary=\(boundary)", body: body)
            let meta = try JSONDecoder().decode(DriveFileMeta.self, from: resData)
            uploadedId = meta.id
            remoteMod = meta.modifiedTime
        }

        let purgedOut = PurgedIdsStore(sections: Array(mergedPurgedSections), notes: Array(mergedPurgedNotes))
        let result = SyncResult(
            syncedAt: syncedAt,
            sectionsCount: mergedSections.count,
            notesCount: mergedNotes.count,
            driveFileId: uploadedId,
            remoteModifiedTime: remoteMod
        )

        return DriveSyncOutcome(
            sections: mergedSections,
            notes: mergedNotes,
            purged: purgedOut,
            uiSettings: mergedSettings,
            result: result
        )
    }

    // MARK: - Merge Logic (matches webOAuth.ts)

    private static func mergeSections(local: [SectionItem], remote: [SectionItem], purged: Set<String>) -> [SectionItem] {
        var map: [String: SectionItem] = [:]
        for s in remote where !purged.contains(s.id) {
            map[s.id] = s
        }
        for s in local where !purged.contains(s.id) {
            if let existing = map[s.id] {
                if s.updatedAt >= existing.updatedAt { map[s.id] = s }
            } else {
                map[s.id] = s
            }
        }
        if map["giornata"] == nil {
            let now = DateHelpers.nowIso()
            map["giornata"] = SectionItem(id: "giornata", name: "Giornata", color: .sage, isDefault: true, sortOrder: 0, environmentId: "env_lavoro", createdAt: now, updatedAt: now)
        }
        return Array(map.values).sorted { $0.sortOrder < $1.sortOrder }
    }

    private static func mergeNotes(local: [NoteItem], remote: [NoteItem], purged: Set<String>) -> [NoteItem] {
        var map: [String: NoteItem] = [:]
        for n in remote where !purged.contains(n.id) {
            map[n.id] = n
        }
        for n in local where !purged.contains(n.id) {
            if let existing = map[n.id] {
                // Calendar cancellation priority: newer calendarCancelledAt wins if timestamps are close
                let lCancel = n.calendarCancelledAt ?? ""
                let rCancel = existing.calendarCancelledAt ?? ""
                if lCancel != rCancel {
                    map[n.id] = lCancel > rCancel ? n : existing
                } else if n.updatedAt >= existing.updatedAt {
                    map[n.id] = n
                }
            } else {
                map[n.id] = n
            }
        }
        return Array(map.values)
    }

    private static func reconcileSyncedCopies(_ notes: [NoteItem]) -> [NoteItem] {
        var latestByGroup: [String: NoteItem] = [:]
        for n in notes where !n.isDeleted {
            guard let gid = n.syncGroupId, !gid.isEmpty else { continue }
            if let existing = latestByGroup[gid] {
                if n.updatedAt > existing.updatedAt { latestByGroup[gid] = n }
            } else {
                latestByGroup[gid] = n
            }
        }
        return notes.map { note in
            guard !note.isDeleted,
                  let gid = note.syncGroupId,
                  let master = latestByGroup[gid],
                  master.id != note.id,
                  master.updatedAt > note.updatedAt else {
                return note
            }
            var copy = note
            copy.title = master.title
            copy.contentHtml = master.contentHtml
            copy.updatedAt = master.updatedAt
            return copy
        }
    }

    private static func mergeSettings(local: UiSettings, remote: UiSettings?) -> UiSettings {
        guard let remote else { return local }
        var preferred = local.updatedAt >= remote.updatedAt ? local : remote
        // Merge AI preferences by their own updatedAt
        let lAi = local.aiPreferences
        let rAi = remote.aiPreferences
        if let lAi, let rAi {
            preferred.aiPreferences = lAi.updatedAt >= rAi.updatedAt ? lAi : rAi
        } else {
            preferred.aiPreferences = lAi ?? rAi
        }
        // Preserve union of environments
        var envById: [String: WorkspaceEnvironment] = [:]
        for env in remote.environments { envById[env.id] = env }
        for env in local.environments {
            if let rEnv = envById[env.id] {
                let lTs = env.preferencesUpdatedAt ?? ""
                let rTs = rEnv.preferencesUpdatedAt ?? ""
                envById[env.id] = lTs >= rTs ? env : rEnv
            } else {
                envById[env.id] = env
            }
        }
        preferred.environments = Array(envById.values)
        return preferred
    }
}

private struct DriveFileListResponse: Decodable {
    let files: [DriveFileMeta]?
}

private struct DriveFileMeta: Decodable {
    let id: String
    let name: String?
    let modifiedTime: String?
}
