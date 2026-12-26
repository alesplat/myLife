import Foundation

/// Fetches Google Calendar and Microsoft Graph Outlook/Teams events with full Power Automate description parsing.
public final class CalendarService: @unchecked Sendable {
    public static let shared = CalendarService()
    private init() {}

    public func listGoogleCalendars(oauthConfig: OAuthConfig) async throws -> [GoogleCalendarInfo] {
        let token = try await OAuthService.shared.ensureFreshGoogleToken(config: oauthConfig)
        var req = URLRequest(url: URL(string: "https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=100")!)
        req.setValue("Bearer \(token.accessToken)", forHTTPHeaderField: "Authorization")
        let (data, resp) = try await URLSession.shared.data(for: req)
        guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw OAuthError.network("Impossibile elencare i calendari Google.")
        }
        let decoded = try JSONDecoder().decode(GCalListResponse.self, from: data)
        return (decoded.items ?? []).map {
            GoogleCalendarInfo(id: $0.id, summary: $0.summaryOverride ?? $0.summary ?? $0.id, primary: $0.primary, backgroundColor: $0.backgroundColor)
        }
    }

    public func fetchEvents(
        startIso: String,
        endIso: String,
        selectedGoogleCalendars: [SelectedGoogleCalendar],
        includeTeams: Bool,
        oauthConfig: OAuthConfig
    ) async -> [CalendarEvent] {
        var all: [CalendarEvent] = []

        // 1. Google Calendars
        if !selectedGoogleCalendars.isEmpty,
           let token = try? await OAuthService.shared.ensureFreshGoogleToken(config: oauthConfig) {
            let metaList = (try? await listGoogleCalendars(oauthConfig: oauthConfig)) ?? []
            let metaMap = Dictionary(uniqueKeysWithValues: metaList.map { ($0.id, $0) })

            for cal in selectedGoogleCalendars {
                let encodedId = cal.id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? cal.id
                var comps = URLComponents(string: "https://www.googleapis.com/calendar/v3/calendars/\(encodedId)/events")!
                comps.queryItems = [
                    URLQueryItem(name: "timeMin", value: "\(startIso)T00:00:00Z"),
                    URLQueryItem(name: "timeMax", value: "\(endIso)T23:59:59Z"),
                    URLQueryItem(name: "singleEvents", value: "true"),
                    URLQueryItem(name: "orderBy", value: "startTime"),
                    URLQueryItem(name: "maxResults", value: "250")
                ]
                var req = URLRequest(url: comps.url!)
                req.setValue("Bearer \(token.accessToken)", forHTTPHeaderField: "Authorization")
                guard let (data, resp) = try? await URLSession.shared.data(for: req),
                      let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                      let decoded = try? JSONDecoder().decode(GCalEventsResponse.self, from: data) else {
                    continue
                }
                let meta = metaMap[cal.id]
                for item in decoded.items ?? [] {
                    if item.status == "cancelled" { continue }
                    let startRaw = item.start?.dateTime ?? item.start?.date ?? ""
                    let endRaw = item.end?.dateTime ?? item.end?.date ?? ""
                    let isAllDay = item.start?.date != nil && item.start?.dateTime == nil
                    let parsedStart = Self.parseDateTime(startRaw)
                    let parsedEnd = Self.parseDateTime(endRaw)
                    guard !parsedStart.dateIso.isEmpty else { continue }

                    let fromDesc = Self.parsePeopleFromDescription(item.description)
                    let nativeOrg = item.organizer?.displayName ?? item.organizer?.email
                    let nativeReq = (item.attendees ?? []).filter { $0.optional != true }.compactMap { $0.displayName ?? $0.email }
                    let nativeOpt = (item.attendees ?? []).filter { $0.optional == true }.compactMap { $0.displayName ?? $0.email }

                    let reqPeople = Self.dedupePeople(nativeReq + fromDesc.attendees)
                    let reqLower = Set(reqPeople.map { $0.lowercased() })
                    let optPeople = Self.dedupePeople(nativeOpt + fromDesc.optionalAttendees).filter { !reqLower.contains($0.lowercased()) }

                    all.append(CalendarEvent(
                        id: item.id ?? UUID().uuidString,
                        provider: cal.provider,
                        title: item.summary ?? "(Senza titolo)",
                        dateIso: parsedStart.dateIso,
                        startTime: isAllDay ? "Tutto il giorno" : parsedStart.time,
                        endTime: isAllDay ? "" : parsedEnd.time,
                        joinUrl: item.hangoutLink ?? Self.extractJoinUrl(from: item.description),
                        organizer: fromDesc.organizer ?? nativeOrg,
                        attendees: reqPeople,
                        optionalAttendees: optPeople.isEmpty ? nil : optPeople,
                        calendarId: cal.id,
                        calendarName: meta?.summary ?? (cal.id == "primary" ? "Calendario principale" : cal.id),
                        calendarColor: meta?.backgroundColor
                    ))
                }
            }
        }

        // 2. Microsoft Graph Outlook / Teams
        if includeTeams,
           let mTok = await OAuthService.shared.ensureFreshMicrosoftToken(config: oauthConfig) {
            var comps = URLComponents(string: "https://graph.microsoft.com/v1.0/me/calendarView")!
            comps.queryItems = [
                URLQueryItem(name: "startDateTime", value: "\(startIso)T00:00:00Z"),
                URLQueryItem(name: "endDateTime", value: "\(endIso)T23:59:59Z"),
                URLQueryItem(name: "$top", value: "250"),
                URLQueryItem(name: "$orderby", value: "start/dateTime")
            ]
            var req = URLRequest(url: comps.url!)
            req.setValue("Bearer \(mTok.accessToken)", forHTTPHeaderField: "Authorization")
            req.setValue("outlook.timezone=\"\(TimeZone.current.identifier)\"", forHTTPHeaderField: "Prefer")
            if let (data, resp) = try? await URLSession.shared.data(for: req),
               let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
               let decoded = try? JSONDecoder().decode(MSCalendarResponse.self, from: data) {
                for item in decoded.value ?? [] {
                    if item.isCancelled == true { continue }
                    let startStr = item.start?.dateTime ?? ""
                    let endStr = item.end?.dateTime ?? ""
                    let dateIso = String(startStr.prefix(10))
                    guard !dateIso.isEmpty else { continue }
                    let isAllDay = item.isAllDay == true
                    let startTime = isAllDay ? "Tutto il giorno" : (startStr.count >= 16 ? String(startStr.dropFirst(11).prefix(5)) : "")
                    let endTime = isAllDay ? "" : (endStr.count >= 16 ? String(endStr.dropFirst(11).prefix(5)) : "")

                    let reqAtt = Self.dedupePeople((item.attendees ?? []).filter { $0.type != "optional" }.compactMap { $0.emailAddress?.name ?? $0.emailAddress?.address })
                    let optAtt = Self.dedupePeople((item.attendees ?? []).filter { $0.type == "optional" }.compactMap { $0.emailAddress?.name ?? $0.emailAddress?.address })

                    all.append(CalendarEvent(
                        id: item.id ?? UUID().uuidString,
                        provider: .teams,
                        title: item.subject ?? "(Senza titolo)",
                        dateIso: dateIso,
                        startTime: startTime,
                        endTime: endTime,
                        joinUrl: item.onlineMeeting?.joinUrl,
                        organizer: item.organizer?.emailAddress?.name ?? item.organizer?.emailAddress?.address,
                        attendees: reqAtt,
                        optionalAttendees: optAtt.isEmpty ? nil : optAtt,
                        calendarId: "microsoft",
                        calendarName: "Outlook / Teams",
                        calendarColor: "#5865B5"
                    ))
                }
            }
        }

        return all.sorted { ($0.dateIso, $0.startTime) < ($1.dateIso, $1.startTime) }
    }

    // MARK: - Parsing Helpers (matching webOAuth.ts)

    private static func parseDateTime(_ raw: String) -> (dateIso: String, time: String) {
        if raw.isEmpty { return ("", "") }
        if raw.count == 10 { return (raw, "Tutto il giorno") }
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let fallback = ISO8601DateFormatter()
        if let d = iso.date(from: raw) ?? fallback.date(from: raw) {
            let df = DateFormatter()
            df.dateFormat = "yyyy-MM-dd"
            let tf = DateFormatter()
            tf.dateFormat = "HH:mm"
            return (df.string(from: d), tf.string(from: d))
        }
        return (String(raw.prefix(10)), raw.count >= 16 ? String(raw.dropFirst(11).prefix(5)) : "Tutto il giorno")
    }

    private static func parsePeopleFromDescription(_ rawDesc: String?) -> (organizer: String?, attendees: [String], optionalAttendees: [String]) {
        guard let rawDesc, !rawDesc.isEmpty else { return (nil, [], []) }
        let plain = rawDesc
            .replacingOccurrences(of: "<br\\s*/?>", with: "\n", options: .regularExpression)
            .replacingOccurrences(of: "</(p|div|li|tr)>", with: "\n", options: .regularExpression)
            .replacingOccurrences(of: "<[^>]+>", with: " ", options: .regularExpression)
            .replacingOccurrences(of: "&nbsp;", with: " ")
            .replacingOccurrences(of: "&amp;", with: "&")

        var organizer: String?
        var attendees: [String] = []
        var optional: [String] = []

        for rawLine in plain.components(separatedBy: .newlines) {
            let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            if line.isEmpty { continue }
            let lower = line.lowercased()
            if lower.hasPrefix("organizzatore:") || lower.hasPrefix("organizer:") {
                if let val = line.split(separator: ":", maxSplits: 1).last {
                    let clean = val.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: ";,"))
                    if !clean.isEmpty && organizer == nil { organizer = clean }
                }
            } else if lower.hasPrefix("opzionali:") || lower.hasPrefix("facoltativi:") || lower.hasPrefix("optional attendees:") {
                if let val = line.split(separator: ":", maxSplits: 1).last {
                    optional.append(contentsOf: val.split(whereSeparator: { $0 == ";" || $0 == "," }).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty })
                }
            } else if lower.hasPrefix("invitati:") || lower.hasPrefix("partecipanti:") || lower.hasPrefix("attendees:") || lower.hasPrefix("required attendees:") {
                if let val = line.split(separator: ":", maxSplits: 1).last {
                    attendees.append(contentsOf: val.split(whereSeparator: { $0 == ";" || $0 == "," }).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty })
                }
            }
        }
        return (organizer, attendees, optional)
    }

    private static func extractJoinUrl(from text: String?) -> String? {
        guard let text else { return nil }
        let patterns = ["https://teams.microsoft.com/l/meetup-join/[^\\s\"<>]+", "https://meet.google.com/[a-z0-9\\-]+"]
        for p in patterns {
            if let range = text.range(of: p, options: .regularExpression) {
                return String(text[range])
            }
        }
        return nil
    }

    private static func dedupePeople(_ list: [String]) -> [String] {
        var seen = Set<String>()
        var out: [String] = []
        for item in list {
            let trimmed = item.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { continue }
            let key = trimmed.lowercased()
            if !seen.contains(key) {
                seen.insert(key)
                out.append(trimmed)
            }
        }
        return out
    }
}

private struct GCalListResponse: Decodable {
    struct Item: Decodable {
        let id: String
        let summary: String?
        let summaryOverride: String?
        let primary: Bool?
        let backgroundColor: String?
    }
    let items: [Item]?
}

private struct GCalEventsResponse: Decodable {
    struct DateTimeBox: Decodable {
        let date: String?
        let dateTime: String?
    }
    struct Person: Decodable {
        let displayName: String?
        let email: String?
        let optional: Bool?
    }
    struct Item: Decodable {
        let id: String?
        let status: String?
        let summary: String?
        let description: String?
        let hangoutLink: String?
        let start: DateTimeBox?
        let end: DateTimeBox?
        let organizer: Person?
        let attendees: [Person]?
    }
    let items: [Item]?
}

private struct MSCalendarResponse: Decodable {
    struct DT: Decodable { let dateTime: String? }
    struct EmailAddr: Decodable { let name: String?; let address: String? }
    struct Org: Decodable { let emailAddress: EmailAddr? }
    struct Att: Decodable { let type: String?; let emailAddress: EmailAddr? }
    struct Meeting: Decodable { let joinUrl: String? }
    struct Item: Decodable {
        let id: String?
        let subject: String?
        let isAllDay: Bool?
        let isCancelled: Bool?
        let start: DT?
        let end: DT?
        let organizer: Org?
        let attendees: [Att]?
        let onlineMeeting: Meeting?
    }
    let value: [Item]?
}
