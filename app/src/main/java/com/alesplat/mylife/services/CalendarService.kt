package com.alesplat.mylife.services

import com.alesplat.mylife.models.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.TimeZone
import java.util.UUID

class CalendarService(private val oauthService: OAuthService) {

    suspend fun listGoogleCalendars(config: OAuthConfig): List<GoogleCalendarInfo> = withContext(Dispatchers.IO) {
        val token = oauthService.ensureFreshGoogleToken(config)
        val json = getJson("https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=100", token.accessToken)
        val items = json.optJSONArray("items") ?: return@withContext emptyList()
        val list = mutableListOf<GoogleCalendarInfo>()
        for (i in 0 until items.length()) {
            val it = items.getJSONObject(i)
            val id = it.optString("id")
            if (id.isBlank()) continue
            list.add(
                GoogleCalendarInfo(
                    id = id,
                    summary = it.optString("summaryOverride").ifBlank { it.optString("summary").ifBlank { id } },
                    primary = it.optBoolean("primary", false),
                    backgroundColor = it.optString("backgroundColor").ifBlank { null },
                )
            )
        }
        list
    }

    suspend fun fetchEvents(
        startIso: String,
        endIso: String,
        selectedGoogleCalendars: List<SelectedGoogleCalendar>,
        includeTeams: Boolean,
        config: OAuthConfig,
    ): List<CalendarEvent> = withContext(Dispatchers.IO) {
        val all = mutableListOf<CalendarEvent>()

        // 1. Google Calendars
        if (selectedGoogleCalendars.isNotEmpty()) {
            val token = runCatching { oauthService.ensureFreshGoogleToken(config) }.getOrNull()
            if (token != null) {
                val metaMap = runCatching { listGoogleCalendars(config) }.getOrDefault(emptyList()).associateBy { it.id }
                for (cal in selectedGoogleCalendars) {
                    val encId = URLEncoder.encode(cal.id, "UTF-8")
                    val url = "https://www.googleapis.com/calendar/v3/calendars/$encId/events?timeMin=${startIso}T00:00:00Z&timeMax=${endIso}T23:59:59Z&singleEvents=true&orderBy=startTime&maxResults=250"
                    val obj = runCatching { getJson(url, token.accessToken) }.getOrNull() ?: continue
                    val items = obj.optJSONArray("items") ?: continue
                    val meta = metaMap[cal.id]
                    for (i in 0 until items.length()) {
                        val item = items.getJSONObject(i)
                        if (item.optString("status") == "cancelled") continue
                        val startObj = item.optJSONObject("start") ?: continue
                        val endObj = item.optJSONObject("end")
                        val isAllDay = startObj.has("date") && !startObj.has("dateTime")
                        val startParsed = parseDateTime(startObj.optString("dateTime").ifBlank { startObj.optString("date") })
                        val endParsed = parseDateTime(endObj?.optString("dateTime").orEmpty().ifBlank { endObj?.optString("date").orEmpty() })
                        if (startParsed.first.isBlank()) continue

                        val desc = item.optString("description")
                        val fromDesc = parsePeopleFromDescription(desc)
                        val nativeOrg = item.optJSONObject("organizer")?.let { o -> o.optString("displayName").ifBlank { o.optString("email") } }?.ifBlank { null }
                        val nativeReq = mutableListOf<String>()
                        val nativeOpt = mutableListOf<String>()
                        val attArr = item.optJSONArray("attendees")
                        if (attArr != null) {
                            for (a in 0 until attArr.length()) {
                                val ao = attArr.getJSONObject(a)
                                val label = ao.optString("displayName").ifBlank { ao.optString("email") }
                                if (label.isNotBlank()) {
                                    if (ao.optBoolean("optional", false)) nativeOpt.add(label) else nativeReq.add(label)
                                }
                            }
                        }
                        val reqPeople = dedupe(nativeReq + fromDesc.second)
                        val reqSet = reqPeople.map { it.lowercase() }.toSet()
                        val optPeople = dedupe(nativeOpt + fromDesc.third).filterNot { it.lowercase() in reqSet }

                        all.add(
                            CalendarEvent(
                                id = item.optString("id").ifBlank { UUID.randomUUID().toString() },
                                provider = cal.provider,
                                title = item.optString("summary").ifBlank { "(Senza titolo)" },
                                dateIso = startParsed.first,
                                startTime = if (isAllDay) "Tutto il giorno" else startParsed.second,
                                endTime = if (isAllDay) "" else endParsed.second,
                                joinUrl = item.optString("hangoutLink").ifBlank { extractJoinUrl(desc) },
                                organizer = fromDesc.first ?: nativeOrg,
                                attendees = reqPeople,
                                optionalAttendees = optPeople.ifEmpty { null },
                                calendarId = cal.id,
                                calendarName = meta?.summary ?: if (cal.id == "primary") "Calendario principale" else cal.id,
                                calendarColor = meta?.backgroundColor,
                            )
                        )
                    }
                }
            }
        }

        // 2. Microsoft Graph Outlook / Teams
        if (includeTeams) {
            val mTok = oauthService.ensureFreshMicrosoftToken(config)
            if (mTok != null) {
                val url = "https://graph.microsoft.com/v1.0/me/calendarView?startDateTime=${startIso}T00:00:00Z&endDateTime=${endIso}T23:59:59Z&\$top=250&\$orderby=start/dateTime"
                val obj = runCatching {
                    getJson(url, mTok.accessToken, mapOf("Prefer" to "outlook.timezone=\"${TimeZone.getDefault().id}\""))
                }.getOrNull()
                val arr = obj?.optJSONArray("value")
                if (arr != null) {
                    for (i in 0 until arr.length()) {
                        val item = arr.getJSONObject(i)
                        if (item.optBoolean("isCancelled", false)) continue
                        val startStr = item.optJSONObject("start")?.optString("dateTime").orEmpty()
                        val endStr = item.optJSONObject("end")?.optString("dateTime").orEmpty()
                        val dateIso = startStr.take(10)
                        if (dateIso.isBlank()) continue
                        val isAllDay = item.optBoolean("isAllDay", false)
                        val startTime = if (isAllDay) "Tutto il giorno" else if (startStr.length >= 16) startStr.substring(11, 16) else ""
                        val endTime = if (isAllDay) "" else if (endStr.length >= 16) endStr.substring(11, 16) else ""

                        val reqAtt = mutableListOf<String>()
                        val optAtt = mutableListOf<String>()
                        val attArr = item.optJSONArray("attendees")
                        if (attArr != null) {
                            for (a in 0 until attArr.length()) {
                                val ao = attArr.getJSONObject(a)
                                val ea = ao.optJSONObject("emailAddress")
                                val label = ea?.optString("name").orEmpty().ifBlank { ea?.optString("address").orEmpty() }
                                if (label.isNotBlank()) {
                                    if (ao.optString("type") == "optional") optAtt.add(label) else reqAtt.add(label)
                                }
                            }
                        }
                        val orgEa = item.optJSONObject("organizer")?.optJSONObject("emailAddress")
                        val org = orgEa?.optString("name").orEmpty().ifBlank { orgEa?.optString("address").orEmpty() }.ifBlank { null }

                        all.add(
                            CalendarEvent(
                                id = item.optString("id").ifBlank { UUID.randomUUID().toString() },
                                provider = CalendarProvider.TEAMS,
                                title = item.optString("subject").ifBlank { "(Senza titolo)" },
                                dateIso = dateIso,
                                startTime = startTime,
                                endTime = endTime,
                                joinUrl = item.optJSONObject("onlineMeeting")?.optString("joinUrl")?.ifBlank { null },
                                organizer = org,
                                attendees = dedupe(reqAtt),
                                optionalAttendees = dedupe(optAtt).ifEmpty { null },
                                calendarId = "microsoft",
                                calendarName = "Outlook / Teams",
                                calendarColor = "#5865B5",
                            )
                        )
                    }
                }
            }
        }

        all.sortedWith(compareBy<CalendarEvent> { it.dateIso }.thenBy { it.startTime })
    }

    private fun parseDateTime(raw: String): Pair<String, String> {
        if (raw.isBlank()) return "" to ""
        if (raw.length == 10) return raw to "Tutto il giorno"
        val instant = runCatching { Instant.parse(raw) }.getOrNull()
        if (instant != null) {
            val zdt = instant.atZone(ZoneId.systemDefault())
            return zdt.format(DateTimeFormatter.ISO_LOCAL_DATE) to zdt.format(DateTimeFormatter.ofPattern("HH:mm"))
        }
        return raw.take(10) to (if (raw.length >= 16) raw.substring(11, 16) else "Tutto il giorno")
    }

    private fun parsePeopleFromDescription(rawDesc: String?): Triple<String?, List<String>, List<String>> {
        if (rawDesc.isNullOrBlank()) return Triple(null, emptyList(), emptyList())
        val plain = rawDesc
            .replace(Regex("<br\\s*/?>", RegexOption.IGNORE_CASE), "\n")
            .replace(Regex("</(p|div|li|tr)>", RegexOption.IGNORE_CASE), "\n")
            .replace(Regex("<[^>]+>"), " ")
            .replace("&nbsp;", " ")
            .replace("&amp;", "&")

        var org: String? = null
        val req = mutableListOf<String>()
        val opt = mutableListOf<String>()
        for (rawLine in plain.lines()) {
            val line = rawLine.trim()
            if (line.isEmpty()) continue
            val lower = line.lowercase()
            when {
                lower.startsWith("organizzatore:") || lower.startsWith("organizer:") -> {
                    val v = line.substringAfter(":").trim().trimEnd(';', ',').trim()
                    if (v.isNotEmpty() && org == null) org = v
                }
                lower.startsWith("opzionali:") || lower.startsWith("facoltativi:") || lower.startsWith("optional attendees:") -> {
                    opt.addAll(line.substringAfter(":").split(';', ',').map { it.trim() }.filter { it.isNotEmpty() })
                }
                lower.startsWith("invitati:") || lower.startsWith("partecipanti:") || lower.startsWith("attendees:") || lower.startsWith("required attendees:") -> {
                    req.addAll(line.substringAfter(":").split(';', ',').map { it.trim() }.filter { it.isNotEmpty() })
                }
            }
        }
        return Triple(org, req, opt)
    }

    private fun extractJoinUrl(text: String?): String? {
        if (text.isNullOrBlank()) return null
        val patterns = listOf(
            Regex("""https://teams\.microsoft\.com/l/meetup-join/[^\s"<>]+"""),
            Regex("""https://meet\.google\.com/[a-z0-9\-]+"""),
        )
        return patterns.firstNotNullOfOrNull { it.find(text)?.value }
    }

    private fun dedupe(list: List<String>): List<String> {
        val seen = mutableSetOf<String>()
        return list.map { it.trim() }.filter { it.isNotEmpty() && seen.add(it.lowercase()) }
    }

    private fun getJson(urlStr: String, bearer: String, extraHeaders: Map<String, String> = emptyMap()): JSONObject {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            setRequestProperty("Authorization", "Bearer $bearer")
            extraHeaders.forEach { (k, v) -> setRequestProperty(k, v) }
            connectTimeout = 15000
            readTimeout = 15000
        }
        val text = conn.inputStream.bufferedReader().readText()
        return JSONObject(text)
    }
}
