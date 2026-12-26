import Foundation

// MARK: - Section Colors & Sort Modes

public enum SectionColorKey: String, Codable, CaseIterable, Identifiable, Sendable {
    case sage, blue, terracotta, lavender, ochre, rose, teal
    case coral, amber, indigo, emerald, plum, slate, sky

    public var id: String { rawValue }
}

public enum SectionSortMode: String, Codable, CaseIterable, Sendable {
    case manual
    case nameAsc = "name-asc"
    case nameDesc = "name-desc"
    case createdAsc = "created-asc"
    case createdDesc = "created-desc"

    public var label: String {
        switch self {
        case .manual: return "Manuale"
        case .nameAsc: return "Nome (A → Z)"
        case .nameDesc: return "Nome (Z → A)"
        case .createdAsc: return "Meno recenti"
        case .createdDesc: return "Più recenti"
        }
    }
}

public typealias NoteSortMode = SectionSortMode

public enum Granularity: String, Codable, CaseIterable, Sendable {
    case day, week, month

    public var label: String {
        switch self {
        case .day: return "Giorno"
        case .week: return "Settimana"
        case .month: return "Mese"
        }
    }
}

public enum ThemeMode: String, Codable, CaseIterable, Sendable {
    case light, dark

    public var label: String {
        switch self {
        case .light: return "Chiaro"
        case .dark: return "Scuro"
        }
    }
}

public enum UiFontScale: String, Codable, CaseIterable, Sendable {
    case xsmall, small, `default`, large

    public var label: String {
        switch self {
        case .xsmall: return "Molto piccolo"
        case .small: return "Piccolo"
        case .default: return "Predefinito"
        case .large: return "Grande"
        }
    }
}

public enum UiDensity: String, Codable, CaseIterable, Sendable {
    case xcompact, compact, normal, comfortable

    public var label: String {
        switch self {
        case .xcompact: return "Ultra compatta"
        case .compact: return "Compatta"
        case .normal: return "Normale"
        case .comfortable: return "Ampia"
        }
    }
}

public enum SurfaceTintMode: String, Codable, CaseIterable, Sendable {
    case dynamic, `static`

    public var label: String {
        switch self {
        case .dynamic: return "Dinamico (per sezione)"
        case .static: return "Statico"
        }
    }
}

public enum TodoStatus: String, Codable, CaseIterable, Identifiable, Sendable {
    case todo
    case inProgress = "in_progress"
    case done

    public var id: String { rawValue }

    public var label: String {
        switch self {
        case .todo: return "Da fare"
        case .inProgress: return "In corso"
        case .done: return "Completato"
        }
    }

    public var systemImage: String {
        switch self {
        case .todo: return "circle"
        case .inProgress: return "clock.fill"
        case .done: return "checkmark.circle.fill"
        }
    }
}

public enum TodoPriority: String, Codable, CaseIterable, Identifiable, Sendable {
    case low, medium, high, urgent

    public var id: String { rawValue }

    public var label: String {
        switch self {
        case .low: return "Bassa"
        case .medium: return "Media"
        case .high: return "Alta"
        case .urgent: return "Urgente"
        }
    }

    public var rank: Int {
        switch self {
        case .urgent: return 0
        case .high: return 1
        case .medium: return 2
        case .low: return 3
        }
    }
}

// MARK: - Section

public struct SectionItem: Codable, Identifiable, Equatable, Sendable {
    public var id: String
    public var name: String
    public var color: SectionColorKey
    public var isDefault: Bool
    public var sortOrder: Int
    public var environmentId: String?
    public var createdAt: String
    public var updatedAt: String
    public var deleted: Bool?
    public var deletedAt: String?

    public init(
        id: String,
        name: String,
        color: SectionColorKey,
        isDefault: Bool = false,
        sortOrder: Int = 0,
        environmentId: String? = "env_lavoro",
        createdAt: String = DateHelpers.nowIso(),
        updatedAt: String = DateHelpers.nowIso(),
        deleted: Bool? = nil,
        deletedAt: String? = nil
    ) {
        self.id = id
        self.name = name
        self.color = color
        self.isDefault = isDefault
        self.sortOrder = sortOrder
        self.environmentId = environmentId
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.deleted = deleted
        self.deletedAt = deletedAt
    }

    public var isDeleted: Bool { deleted == true }
    public var resolvedEnvironmentId: String { environmentId ?? "env_lavoro" }
}

// MARK: - Calendar Event

public enum CalendarProvider: String, Codable, Sendable {
    case google
    case teams
}

public struct CalendarEvent: Codable, Identifiable, Equatable, Sendable {
    public var id: String
    public var provider: CalendarProvider
    public var title: String
    public var dateIso: String
    public var startTime: String
    public var endTime: String
    public var joinUrl: String?
    public var organizer: String?
    public var attendees: [String]
    public var optionalAttendees: [String]?
    public var calendarId: String?
    public var calendarName: String?
    public var calendarColor: String?

    public init(
        id: String,
        provider: CalendarProvider,
        title: String,
        dateIso: String,
        startTime: String,
        endTime: String,
        joinUrl: String? = nil,
        organizer: String? = nil,
        attendees: [String] = [],
        optionalAttendees: [String]? = nil,
        calendarId: String? = nil,
        calendarName: String? = nil,
        calendarColor: String? = nil
    ) {
        self.id = id
        self.provider = provider
        self.title = title
        self.dateIso = dateIso
        self.startTime = startTime
        self.endTime = endTime
        self.joinUrl = joinUrl
        self.organizer = organizer
        self.attendees = attendees
        self.optionalAttendees = optionalAttendees
        self.calendarId = calendarId
        self.calendarName = calendarName
        self.calendarColor = calendarColor
    }
}

public struct GoogleCalendarInfo: Codable, Identifiable, Equatable, Sendable {
    public var id: String
    public var summary: String
    public var primary: Bool?
    public var backgroundColor: String?
}

public struct SelectedGoogleCalendar: Codable, Identifiable, Equatable, Sendable {
    public var id: String
    public var provider: CalendarProvider

    public init(id: String, provider: CalendarProvider = .google) {
        self.id = id
        self.provider = provider
    }
}

public struct EventTimeOverride: Codable, Equatable, Sendable {
    public var startTime: String
    public var endTime: String
}

// MARK: - Note

public struct NoteItem: Codable, Identifiable, Equatable, Sendable {
    public var id: String
    public var sectionId: String
    public var environmentId: String?
    public var dateIso: String
    public var title: String
    public var contentHtml: String
    public var linkedEvent: CalendarEvent?
    public var sortOrder: Int?
    public var syncGroupId: String?
    public var pinned: Bool?
    public var defaultFontSize: Double?
    public var defaultFontFamily: String?
    public var defaultLineHeight: String?
    public var todoStatus: TodoStatus?
    public var todoDueDate: String?
    public var todoPriority: TodoPriority?
    public var todoBucket: String?
    public var createdInTodo: Bool?
    public var createdAt: String
    public var updatedAt: String
    public var deleted: Bool?
    public var deletedAt: String?
    public var calendarCancelledAt: String?

    public init(
        id: String = IdGenerator.make("note"),
        sectionId: String,
        environmentId: String? = "env_lavoro",
        dateIso: String = DateHelpers.todayIso(),
        title: String = "",
        contentHtml: String = "<p></p>",
        linkedEvent: CalendarEvent? = nil,
        sortOrder: Int? = nil,
        syncGroupId: String? = nil,
        pinned: Bool? = nil,
        defaultFontSize: Double? = nil,
        defaultFontFamily: String? = nil,
        defaultLineHeight: String? = nil,
        todoStatus: TodoStatus? = nil,
        todoDueDate: String? = nil,
        todoPriority: TodoPriority? = nil,
        todoBucket: String? = nil,
        createdInTodo: Bool? = nil,
        createdAt: String = DateHelpers.nowIso(),
        updatedAt: String = DateHelpers.nowIso(),
        deleted: Bool? = nil,
        deletedAt: String? = nil,
        calendarCancelledAt: String? = nil
    ) {
        self.id = id
        self.sectionId = sectionId
        self.environmentId = environmentId
        self.dateIso = dateIso
        self.title = title
        self.contentHtml = contentHtml
        self.linkedEvent = linkedEvent
        self.sortOrder = sortOrder
        self.syncGroupId = syncGroupId
        self.pinned = pinned
        self.defaultFontSize = defaultFontSize
        self.defaultFontFamily = defaultFontFamily
        self.defaultLineHeight = defaultLineHeight
        self.todoStatus = todoStatus
        self.todoDueDate = todoDueDate
        self.todoPriority = todoPriority
        self.todoBucket = todoBucket
        self.createdInTodo = createdInTodo
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.deleted = deleted
        self.deletedAt = deletedAt
        self.calendarCancelledAt = calendarCancelledAt
    }

    public var isDeleted: Bool { deleted == true }
    public var isPinned: Bool { pinned == true }
    public var resolvedEnvironmentId: String { environmentId ?? "env_lavoro" }
    public var displayTitle: String {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "Senza titolo" : trimmed
    }
}

// MARK: - AI Preferences (100% compatible with web SyncedAiPreferences)

public enum AIProvider: String, Codable, CaseIterable, Identifiable, Sendable {
    case gemini
    case groq

    public var id: String { rawValue }
    public var label: String {
        switch self {
        case .gemini: return "Google Gemini"
        case .groq: return "Groq"
        }
    }
}

public enum GeminiThinkingLevel: String, Codable, CaseIterable, Identifiable, Sendable {
    case low, medium, high, auto
    public var id: String { rawValue }
}

public struct SyncedAiPreferences: Codable, Equatable, Sendable {
    public var provider: AIProvider
    public var audioProvider: AIProvider
    public var groqModel: String
    public var groqAudioModel: String
    public var groqThinkingLevel: GeminiThinkingLevel
    public var geminiModel: String
    public var geminiAudioModel: String
    public var geminiThinkingLevel: GeminiThinkingLevel
    public var updatedAt: String

    public static let `default` = SyncedAiPreferences(
        provider: .gemini,
        audioProvider: .groq,
        groqModel: "openai/gpt-oss-120b",
        groqAudioModel: "whisper-large-v3-turbo",
        groqThinkingLevel: .low,
        geminiModel: "gemini-2.5-flash",
        geminiAudioModel: "gemini-2.5-flash",
        geminiThinkingLevel: .low,
        updatedAt: ""
    )
}

// MARK: - Workspace Environments & UI Settings

public struct EnvironmentPreferences: Codable, Equatable, Sendable {
    public var theme: ThemeMode?
    public var surfaceTintMode: SurfaceTintMode?
    public var staticSurfaceColor: String?
    public var uiFontScale: UiFontScale?
    public var uiDensity: UiDensity?
    public var defaultNoteFontSize: Double?
    public var defaultNoteFontFamily: String?
    public var defaultNoteLineHeight: String?
    public var sectionSortMode: SectionSortMode?
    public var hideGiornataDaysWithoutNotes: Bool?
    public var giornataColor: SectionColorKey?
    public var todoColor: SectionColorKey?
    public var todoBuckets: [String]?
    public var includeGiornataCalendarOnlyDays: Bool?

    public init(
        theme: ThemeMode? = nil,
        surfaceTintMode: SurfaceTintMode? = nil,
        staticSurfaceColor: String? = nil,
        uiFontScale: UiFontScale? = nil,
        uiDensity: UiDensity? = nil,
        defaultNoteFontSize: Double? = nil,
        defaultNoteFontFamily: String? = nil,
        defaultNoteLineHeight: String? = nil,
        sectionSortMode: SectionSortMode? = nil,
        hideGiornataDaysWithoutNotes: Bool? = nil,
        giornataColor: SectionColorKey? = nil,
        todoColor: SectionColorKey? = nil,
        todoBuckets: [String]? = nil,
        includeGiornataCalendarOnlyDays: Bool? = nil
    ) {
        self.theme = theme
        self.surfaceTintMode = surfaceTintMode
        self.staticSurfaceColor = staticSurfaceColor
        self.uiFontScale = uiFontScale
        self.uiDensity = uiDensity
        self.defaultNoteFontSize = defaultNoteFontSize
        self.defaultNoteFontFamily = defaultNoteFontFamily
        self.defaultNoteLineHeight = defaultNoteLineHeight
        self.sectionSortMode = sectionSortMode
        self.hideGiornataDaysWithoutNotes = hideGiornataDaysWithoutNotes
        self.giornataColor = giornataColor
        self.todoColor = todoColor
        self.todoBuckets = todoBuckets
        self.includeGiornataCalendarOnlyDays = includeGiornataCalendarOnlyDays
    }
}

public struct WorkspaceEnvironment: Codable, Identifiable, Equatable, Sendable {
    public var id: String
    public var name: String
    public var preferences: EnvironmentPreferences?
    public var preferencesUpdatedAt: String?
    public var googleCalendars: [SelectedGoogleCalendar]?
    public var includeTeams: Bool?
    public var hiddenEventIds: [String]?
    public var eventTitleOverrides: [String: String]?
    public var eventTimeOverrides: [String: EventTimeOverride]?

    public init(
        id: String,
        name: String,
        preferences: EnvironmentPreferences? = nil,
        preferencesUpdatedAt: String? = nil,
        googleCalendars: [SelectedGoogleCalendar]? = nil,
        includeTeams: Bool? = nil,
        hiddenEventIds: [String]? = nil,
        eventTitleOverrides: [String: String]? = nil,
        eventTimeOverrides: [String: EventTimeOverride]? = nil
    ) {
        self.id = id
        self.name = name
        self.preferences = preferences
        self.preferencesUpdatedAt = preferencesUpdatedAt
        self.googleCalendars = googleCalendars
        self.includeTeams = includeTeams
        self.hiddenEventIds = hiddenEventIds
        self.eventTitleOverrides = eventTitleOverrides
        self.eventTimeOverrides = eventTimeOverrides
    }

    public static let defaultEnvironments: [WorkspaceEnvironment] = [
        WorkspaceEnvironment(id: "env_lavoro", name: "Lavoro", includeTeams: true),
        WorkspaceEnvironment(id: "env_casa", name: "Casa", googleCalendars: [], includeTeams: false)
    ]
}

public struct UiSettings: Codable, Equatable, Sendable {
    public var updatedAt: String
    public var hideGiornataDaysWithoutNotes: Bool
    public var aiPreferences: SyncedAiPreferences?
    public var theme: ThemeMode
    public var surfaceTintMode: SurfaceTintMode?
    public var staticSurfaceColor: String?
    public var uiFontScale: UiFontScale
    public var uiDensity: UiDensity?
    public var defaultNoteFontSize: Double
    public var defaultNoteFontFamily: String
    public var defaultNoteLineHeight: String
    public var sectionSortMode: SectionSortMode
    public var noteSortModesBySection: [String: NoteSortMode]
    public var sidebarWidth: Double
    public var notesColWidth: Double
    public var eventTitleOverrides: [String: String]
    public var eventTimeOverrides: [String: EventTimeOverride]
    public var hiddenEventIds: [String]
    public var googleCalendars: [SelectedGoogleCalendar]
    public var environments: [WorkspaceEnvironment]
    public var activeEnvironmentId: String
    public var defaultDesktopEnvironmentId: String?
    public var defaultMobileEnvironmentId: String?

    public static func makeDefault() -> UiSettings {
        UiSettings(
            updatedAt: DateHelpers.nowIso(),
            hideGiornataDaysWithoutNotes: false,
            aiPreferences: .default,
            theme: .light,
            surfaceTintMode: .dynamic,
            staticSurfaceColor: "neutral",
            uiFontScale: .default,
            uiDensity: .normal,
            defaultNoteFontSize: 15,
            defaultNoteFontFamily: "system",
            defaultLineHeight: "1.6",
            sectionSortMode: .manual,
            noteSortModesBySection: [:],
            sidebarWidth: 230,
            notesColWidth: 280,
            eventTitleOverrides: [:],
            eventTimeOverrides: [:],
            hiddenEventIds: [],
            googleCalendars: [SelectedGoogleCalendar(id: "primary", provider: .google)],
            environments: WorkspaceEnvironment.defaultEnvironments,
            activeEnvironmentId: "env_lavoro",
            defaultDesktopEnvironmentId: "env_lavoro",
            defaultMobileEnvironmentId: "env_casa"
        )
    }

    public init(
        updatedAt: String,
        hideGiornataDaysWithoutNotes: Bool,
        aiPreferences: SyncedAiPreferences?,
        theme: ThemeMode,
        surfaceTintMode: SurfaceTintMode?,
        staticSurfaceColor: String?,
        uiFontScale: UiFontScale,
        uiDensity: UiDensity?,
        defaultNoteFontSize: Double,
        defaultNoteFontFamily: String,
        defaultLineHeight: String,
        sectionSortMode: SectionSortMode,
        noteSortModesBySection: [String: NoteSortMode],
        sidebarWidth: Double,
        notesColWidth: Double,
        eventTitleOverrides: [String: String],
        eventTimeOverrides: [String: EventTimeOverride],
        hiddenEventIds: [String],
        googleCalendars: [SelectedGoogleCalendar],
        environments: [WorkspaceEnvironment],
        activeEnvironmentId: String,
        defaultDesktopEnvironmentId: String?,
        defaultMobileEnvironmentId: String?
    ) {
        self.updatedAt = updatedAt
        self.hideGiornataDaysWithoutNotes = hideGiornataDaysWithoutNotes
        self.aiPreferences = aiPreferences
        self.theme = theme
        self.surfaceTintMode = surfaceTintMode
        self.staticSurfaceColor = staticSurfaceColor
        self.uiFontScale = uiFontScale
        self.uiDensity = uiDensity
        self.defaultNoteFontSize = defaultNoteFontSize
        self.defaultNoteFontFamily = defaultNoteFontFamily
        self.defaultNoteLineHeight = defaultLineHeight
        self.sectionSortMode = sectionSortMode
        self.noteSortModesBySection = noteSortModesBySection
        self.sidebarWidth = sidebarWidth
        self.notesColWidth = notesColWidth
        self.eventTitleOverrides = eventTitleOverrides
        self.eventTimeOverrides = eventTimeOverrides
        self.hiddenEventIds = hiddenEventIds
        self.googleCalendars = googleCalendars
        self.environments = environments
        self.activeEnvironmentId = activeEnvironmentId
        self.defaultDesktopEnvironmentId = defaultDesktopEnvironmentId
        self.defaultMobileEnvironmentId = defaultMobileEnvironmentId
    }
}

// MARK: - Auth, Sync, History & OAuth Config

public struct OAuthConfig: Codable, Equatable, Sendable {
    public var googleClientId: String
    public var microsoftClientId: String
    public var oauthWorkerUrl: String
    public var customRedirectScheme: String

    public static let `default` = OAuthConfig(
        googleClientId: "373246705745-6orft54279bn4n01uqvtfac5ql6qkend.apps.googleusercontent.com",
        microsoftClientId: "",
        oauthWorkerUrl: "https://giorno-oauth-worker.alesplat98.workers.dev",
        customRedirectScheme: "mylife"
    )
}

public struct ProviderAccount: Codable, Equatable, Sendable {
    public var connected: Bool
    public var email: String?
    public var name: String?
    public var avatarUrl: String?

    public static let disconnected = ProviderAccount(connected: false, email: nil, name: nil, avatarUrl: nil)
}

public struct AuthStatus: Codable, Equatable, Sendable {
    public var google: ProviderAccount
    public var microsoft: ProviderAccount

    public static let disconnected = AuthStatus(google: .disconnected, microsoft: .disconnected)
}

public struct StoredToken: Codable, Equatable, Sendable {
    public var accessToken: String
    public var refreshToken: String?
    public var encryptedSession: String?
    public var expiresAt: TimeInterval // unix seconds
    public var email: String?
    public var name: String?
    public var avatarUrl: String?
}

public struct PurgedIdsStore: Codable, Equatable, Sendable {
    public var sections: [String]
    public var notes: [String]

    public init(sections: [String] = [], notes: [String] = []) {
        self.sections = sections
        self.notes = notes
    }
}

public struct DriveSyncPayload: Codable, Sendable {
    public var syncedAt: String
    public var sections: [SectionItem]
    public var notes: [NoteItem]
    public var purgedSectionIds: [String]?
    public var purgedNoteIds: [String]?
    public var uiSettings: UiSettings?
}

public struct SyncResult: Equatable, Sendable {
    public var syncedAt: String
    public var sectionsCount: Int
    public var notesCount: Int
    public var driveFileId: String
    public var remoteModifiedTime: String?
}

public struct NoteRevisionSnapshot: Codable, Identifiable, Equatable, Sendable {
    public var id: String
    public var noteId: String
    public var title: String
    public var contentHtml: String
    public var savedAt: String

    public init(id: String = UUID().uuidString, noteId: String, title: String, contentHtml: String, savedAt: String = DateHelpers.nowIso()) {
        self.id = id
        self.noteId = noteId
        self.title = title
        self.contentHtml = contentHtml
        self.savedAt = savedAt
    }
}

// MARK: - Helpers

public enum IdGenerator {
    public static func make(_ prefix: String) -> String {
        let short = UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(12).lowercased()
        return "\(prefix)-\(short)"
    }
}

public enum DateHelpers {
    private static let isoFormatter: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    private static let dayFormatter: DateFormatter = {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    private static let italianLongFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "it_IT")
        f.dateFormat = "EEEE d MMMM yyyy"
        return f
    }()

    private static let italianShortFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "it_IT")
        f.dateFormat = "EEE d MMM"
        return f
    }()

    private static let timeFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "it_IT")
        f.dateFormat = "HH:mm"
        return f
    }()

    public static func nowIso() -> String {
        isoFormatter.string(from: Date())
    }

    public static func todayIso() -> String {
        dayFormatter.string(from: Date())
    }

    public static func iso(from date: Date) -> String {
        dayFormatter.string(from: date)
    }

    public static func date(fromIso iso: String) -> Date? {
        dayFormatter.date(from: String(iso.prefix(10)))
    }

    public static func italianLongDate(fromIso iso: String) -> String {
        guard let d = date(fromIso: iso) else { return iso }
        return italianLongFormatter.string(from: d).capitalized
    }

    public static func italianShortDate(fromIso iso: String) -> String {
        guard let d = date(fromIso: iso) else { return iso }
        return italianShortFormatter.string(from: d).capitalized
    }

    public static func formattedTime(fromIsoTimestamp iso: String) -> String {
        if let d = isoFormatter.date(from: iso) {
            return timeFormatter.string(from: d)
        }
        let fallback = ISO8601DateFormatter()
        if let d = fallback.date(from: iso) {
            return timeFormatter.string(from: d)
        }
        return ""
    }

    public static func addingDays(_ days: Int, to iso: String) -> String {
        guard let d = date(fromIso: iso),
              let next = Calendar.current.date(byAdding: .day, value: days, to: d) else {
            return iso
        }
        return self.iso(from: next)
    }

    public static func daysRange(from startIso: String, to endIso: String) -> [String] {
        guard let start = date(fromIso: startIso),
              let end = date(fromIso: endIso),
              start <= end else { return [] }
        var result: [String] = []
        var cursor = start
        let cal = Calendar.current
        while cursor <= end {
            result.append(iso(from: cursor))
            guard let next = cal.date(byAdding: .day, value: 1, to: cursor) else { break }
            cursor = next
        }
        return result
    }
}
