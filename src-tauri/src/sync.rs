use crate::db::Database;
use crate::models::{
    CalendarEvent, CalendarEventLookup, GoogleCalendarInfo, GoogleDriveFolder,
    GoogleDriveUploadResult, SelectedGoogleCalendar, SyncResult, SyncSnapshot,
};
use crate::oauth::{
    drive_temporary_error, ensure_valid_access_token, refresh_google_access_token,
    refresh_microsoft_access_token,
};
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use chrono::{DateTime, Duration, Local, NaiveDate, NaiveDateTime, Utc};
use reqwest::Client;
use serde::Deserialize;
use serde_json::json;
use std::collections::HashMap;
use std::sync::{Arc, OnceLock};
use std::time::Instant;

const DRIVE_SYNC_FILENAME: &str = "giorno-sync.json";
const OFFICIAL_TEAMS_COLOR: &str = "#6264A7";
const GOOGLE_CALENDARS_CACHE_TTL_SECS: u64 = 300;

fn drive_sync_lock() -> &'static tokio::sync::Mutex<()> {
    static LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

fn google_calendars_cache() -> &'static tokio::sync::Mutex<Option<(Instant, Vec<GoogleCalendarInfo>)>> {
    static CACHE: OnceLock<tokio::sync::Mutex<Option<(Instant, Vec<GoogleCalendarInfo>)>>> = OnceLock::new();
    CACHE.get_or_init(|| tokio::sync::Mutex::new(None))
}

pub async fn clear_google_calendars_cache() {
    let mut guard = google_calendars_cache().lock().await;
    *guard = None;
}

fn drive_client() -> Result<&'static Client, String> {
    static CLIENT: OnceLock<Client> = OnceLock::new();
    if let Some(c) = CLIENT.get() {
        return Ok(c);
    }
    let built = Client::builder()
        .connect_timeout(std::time::Duration::from_secs(15))
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;
    let _ = CLIENT.set(built);
    CLIENT.get().ok_or_else(|| "Impossibile inizializzare il client HTTP Drive.".to_string())
}

fn calendar_client() -> Result<&'static Client, String> {
    static CLIENT: OnceLock<Client> = OnceLock::new();
    if let Some(c) = CLIENT.get() {
        return Ok(c);
    }
    let built = Client::builder()
        .connect_timeout(std::time::Duration::from_secs(15))
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let _ = CLIENT.set(built);
    CLIENT.get().ok_or_else(|| "Impossibile inizializzare il client HTTP Calendario.".to_string())
}

fn shift_iso_date(iso: &str, days: i64) -> String {
    NaiveDate::parse_from_str(iso, "%Y-%m-%d")
        .ok()
        .and_then(|d| d.checked_add_signed(Duration::days(days)))
        .map(|d| d.format("%Y-%m-%d").to_string())
        .unwrap_or_else(|| iso.to_string())
}

#[derive(Deserialize)]
struct DriveFileList {
    files: Vec<DriveFileEntry>,
}

#[derive(Deserialize)]
struct DriveFileEntry {
    id: String,
    #[serde(rename = "modifiedTime")]
    modified_time: Option<String>,
}

async fn send_drive(
    db: &Database,
    access_token: &mut String,
    request: reqwest::RequestBuilder,
) -> Result<reqwest::Response, String> {
    let retry = request.try_clone().ok_or("Richiesta Drive non ripetibile")?;
    let mut res = request
        .bearer_auth(access_token.as_str())
        .send()
        .await
        .map_err(|_| drive_temporary_error(None))?;
    if res.status().as_u16() == 401 {
        *access_token = refresh_google_access_token(db).await?;
        res = retry
            .bearer_auth(access_token.as_str())
            .send()
            .await
            .map_err(|_| drive_temporary_error(None))?;
    }
    let status = res.status().as_u16();
    match status {
        200..=299 => Ok(res),
        401 => Err("GIORNO_AUTH_EXPIRED: Sessione Google non valida.".into()),
        408 | 429 | 500..=599 => Err(drive_temporary_error(Some(&res))),
        403 => {
            let temporary = drive_temporary_error(Some(&res));
            let body = res.text().await.map_err(|_| temporary.clone())?.to_lowercase();
            if body.contains("ratelimitexceeded") {
                Err(temporary)
            } else if body.contains("access_token_scope_insufficient")
                || body.contains("insufficientpermissions")
                || body.contains("insufficientfilepermissions")
                || body.contains("insufficient authentication scopes")
                || body.contains("granted scopes do not give access")
                || body.contains("requested spaces")
                || body.contains("permission_denied")
                || body.contains("appnotauthorizedtofile")
            {
                Err("MYLIFE_DRIVE_PERMISSION".into())
            } else {
                Err("Google Drive ha negato la richiesta (HTTP 403).".into())
            }
        }
        _ => Err(format!("Richiesta Google Drive fallita (HTTP {status}).")),
    }
}

fn list_drive_files(client: &Client) -> reqwest::RequestBuilder {
    client.get("https://www.googleapis.com/drive/v3/files").query(&[
        ("spaces", "appDataFolder"),
        ("orderBy", "modifiedTime desc"),
        ("fields", "files(id,modifiedTime)"),
        ("q", &format!("name = '{DRIVE_SYNC_FILENAME}' and trashed = false")),
    ])
}

pub async fn check_remote_drive_modified_time(db: &Database) -> Result<Option<String>, String> {
    let mut token = ensure_valid_access_token(db, "google").await?;
    let client = drive_client()?;
    let res = send_drive(db, &mut token, list_drive_files(client)).await?;
    let list: DriveFileList = res.json().await.map_err(|e| e.to_string())?;
    Ok(list.files.first().and_then(|f| f.modified_time.clone()))
}

async fn download_snapshot(
    db: &Database,
    client: &Client,
    token: &mut String,
    file_id: &str,
) -> Result<Option<SyncSnapshot>, String> {
    let res = send_drive(
        db,
        token,
        client.get(format!(
            "https://www.googleapis.com/drive/v3/files/{file_id}?alt=media"
        )),
    )
    .await?;
    let bytes = res.bytes().await.map_err(|_| drive_temporary_error(None))?;
    // A previous create may have succeeded before its content upload completed.
    if bytes.is_empty() {
        return Ok(None);
    }
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|_| "Il file di sincronizzazione Drive non è leggibile.".into())
}

pub async fn sync_with_google_drive(db: Arc<Database>, mode: &str) -> Result<SyncResult, String> {
    if !matches!(mode, "normal" | "force-pull" | "force-push") {
        return Err(format!("Modalità di sincronizzazione non valida: {mode}"));
    }
    let _guard = drive_sync_lock().lock().await;

    let mut token = ensure_valid_access_token(&db, "google").await?;
    let client = drive_client()?;
    let res = send_drive(&db, &mut token, list_drive_files(client)).await?;
    let list: DriveFileList = res.json().await.map_err(|e| e.to_string())?;
    let primary = list.files.first();

    if mode == "force-pull" {
        if list.files.is_empty() {
            return Err("Nessuna copia Google Drive da scaricare.".into());
        }
        let mut found: Option<(&DriveFileEntry, SyncSnapshot)> = None;
        for entry in &list.files {
            if let Some(remote) = download_snapshot(&db, client, &mut token, &entry.id).await? {
                found = Some((entry, remote));
                break;
            }
        }
        let (file, remote) = found.ok_or("La copia Google Drive è vuota.")?;
        let db_clone = Arc::clone(&db);
        let current = tokio::task::spawn_blocking(move || {
            let replaced = db_clone.replace_with_remote_snapshot(&remote)?;
            let hash = Database::snapshot_fingerprint(&replaced)?;
            db_clone.remember_drive_snapshot_hash(&hash)?;
            Ok::<SyncSnapshot, String>(replaced)
        })
        .await
        .map_err(|e| e.to_string())??;
        return Ok(sync_result(&current, file.id.clone(), file.modified_time.clone()));
    }

    let mut primary_fingerprint = None;
    let mut snapshots = Vec::new();
    if mode != "force-push" {
        // Obtain every remote snapshot before modifying local data or uploading a replacement.
        for entry in &list.files {
            if let Some(remote) = download_snapshot(&db, client, &mut token, &entry.id).await? {
                if primary_fingerprint.is_none() {
                    primary_fingerprint = Some(Database::snapshot_fingerprint(&remote)?);
                }
                snapshots.push(remote);
            }
        }
    }

    let db_merge = Arc::clone(&db);
    let (snapshot, fingerprint) = tokio::task::spawn_blocking(move || {
        let mut merged_snapshot: Option<SyncSnapshot> = None;
        for remote in snapshots {
            merged_snapshot = Some(db_merge.merge_remote_snapshot(&remote)?);
        }
        let snap = match merged_snapshot {
            Some(s) => s,
            None => db_merge.build_snapshot()?,
        };
        let fp = Database::snapshot_fingerprint(&snap)?;
        Ok::<(SyncSnapshot, String), String>((snap, fp))
    })
    .await
    .map_err(|e| e.to_string())??;

    let (file_id, modified_time) = match primary {
        Some(file) => {
            let mut mod_time = file.modified_time.clone();
            if primary_fingerprint.as_deref() != Some(fingerprint.as_str()) || list.files.len() > 1 {
                let payload = serde_json::to_vec(&snapshot).map_err(|e| e.to_string())?;
                let response = send_drive(
                    &db,
                    &mut token,
                    client
                        .patch(format!(
                            "https://www.googleapis.com/upload/drive/v3/files/{}?uploadType=media&fields=id,modifiedTime",
                            file.id
                        ))
                        .header("Content-Type", "application/json")
                        .body(payload),
                )
                .await?;
                mod_time = response
                    .json::<DriveFileEntry>()
                    .await
                    .ok()
                    .and_then(|f| f.modified_time);

                for duplicate in list.files.iter().skip(1) {
                    let _ = send_drive(
                        &db,
                        &mut token,
                        client.delete(format!(
                            "https://www.googleapis.com/drive/v3/files/{}",
                            duplicate.id
                        )),
                    )
                    .await;
                }
            }
            (file.id.clone(), mod_time)
        }
        None => {
            // Create file and upload content atomically via multipart/related so no 0-byte placeholder is left behind.
            let boundary = format!("mylife_boundary_{}", uuid::Uuid::new_v4().simple());
            let meta_json = json!({
                "name": DRIVE_SYNC_FILENAME,
                "parents": ["appDataFolder"],
                "mimeType": "application/json"
            })
            .to_string();
            let payload = serde_json::to_vec(&snapshot).map_err(|e| e.to_string())?;
            let mut body: Vec<u8> = Vec::with_capacity(meta_json.len() + payload.len() + 256);
            body.extend_from_slice(
                format!(
                    "--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{meta_json}\r\n--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n"
                )
                .as_bytes(),
            );
            body.extend_from_slice(&payload);
            body.extend_from_slice(format!("\r\n--{boundary}--").as_bytes());

            let response = send_drive(
                &db,
                &mut token,
                client
                    .post("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime")
                    .header("Content-Type", format!("multipart/related; boundary={boundary}"))
                    .body(body),
            )
            .await?;
            let created: DriveFileEntry = response.json().await.map_err(|e| e.to_string())?;
            (created.id, created.modified_time)
        }
    };

    let db_remember = Arc::clone(&db);
    let fp_save = fingerprint.clone();
    tokio::task::spawn_blocking(move || db_remember.remember_drive_snapshot_hash(&fp_save))
        .await
        .map_err(|e| e.to_string())??;
    Ok(sync_result(&snapshot, file_id, modified_time))
}

fn sync_result(snapshot: &SyncSnapshot, file_id: String, remote_modified_time: Option<String>) -> SyncResult {
    SyncResult {
        synced_at: snapshot.synced_at.clone(),
        sections_count: snapshot.sections.iter().filter(|s| !s.deleted).count(),
        notes_count: snapshot.notes.iter().filter(|n| !n.deleted).count(),
        drive_file_id: file_id,
        remote_modified_time,
    }
}

#[derive(Deserialize)]
struct GCalListResponse {
    items: Option<Vec<GCalListItem>>,
    #[serde(rename = "nextPageToken")]
    next_page_token: Option<String>,
}

#[derive(Deserialize)]
struct GCalListItem {
    id: Option<String>,
    summary: Option<String>,
    #[serde(rename = "summaryOverride")]
    summary_override: Option<String>,
    primary: Option<bool>,
    deleted: Option<bool>,
    #[serde(rename = "backgroundColor")]
    background_color: Option<String>,
}

pub async fn list_google_calendars(db: &Database) -> Result<Vec<GoogleCalendarInfo>, String> {
    let mut access_token = match ensure_valid_access_token(db, "google").await {
        Ok(t) => t,
        Err(_) => return Ok(Vec::new()),
    };

    let client = calendar_client()?;
    let mut list: Vec<GoogleCalendarInfo> = Vec::new();
    let mut page_token: Option<String> = None;

    for _ in 0..10 {
        let mut query_params: Vec<(&str, String)> = vec![("minAccessRole", "reader".to_string())];
        if let Some(ref pt) = page_token {
            query_params.push(("pageToken", pt.clone()));
        }

        let mut res = client
            .get("https://www.googleapis.com/calendar/v3/users/me/calendarList")
            .bearer_auth(&access_token)
            .query(&query_params)
            .send()
            .await
            .map_err(|e| format!("Errore lettura elenco calendari Google: {e}"))?;

        if res.status().as_u16() == 401 {
            if let Ok(fresh) = refresh_google_access_token(db).await {
                access_token = fresh;
                res = client
                    .get("https://www.googleapis.com/calendar/v3/users/me/calendarList")
                    .bearer_auth(&access_token)
                    .query(&query_params)
                    .send()
                    .await
                    .map_err(|e| format!("Errore lettura elenco calendari Google: {e}"))?;
            }
        }

        if !res.status().is_success() {
            break;
        }

        let parsed: GCalListResponse = match res.json().await {
            Ok(p) => p,
            Err(_) => break,
        };

        for item in parsed.items.unwrap_or_default() {
            if item.deleted.unwrap_or(false) {
                continue;
            }
            let Some(raw_id) = item.id else { continue };
            if raw_id.trim().is_empty() {
                continue;
            }
            let is_primary = item.primary.unwrap_or(false);
            let id = if is_primary {
                "primary".to_string()
            } else {
                raw_id.clone()
            };
            let summary = item
                .summary_override
                .filter(|s| !s.trim().is_empty())
                .or_else(|| item.summary.filter(|s| !s.trim().is_empty()))
                .unwrap_or(raw_id);
            list.push(GoogleCalendarInfo {
                id,
                summary,
                primary: is_primary,
                background_color: item.background_color,
            });
        }

        page_token = parsed.next_page_token.filter(|s| !s.is_empty());
        if page_token.is_none() {
            break;
        }
    }

    list.sort_by(|a, b| {
        b.primary
            .cmp(&a.primary)
            .then_with(|| a.summary.to_lowercase().cmp(&b.summary.to_lowercase()))
    });
    if !list.is_empty() {
        let mut guard = google_calendars_cache().lock().await;
        *guard = Some((Instant::now(), list.clone()));
    }
    Ok(list)
}

async fn list_google_calendars_cached(db: &Database) -> Vec<GoogleCalendarInfo> {
    {
        let guard = google_calendars_cache().lock().await;
        if let Some((ts, cached)) = guard.as_ref() {
            if ts.elapsed().as_secs() < GOOGLE_CALENDARS_CACHE_TTL_SECS {
                return cached.clone();
            }
        }
    }
    list_google_calendars(db).await.unwrap_or_default()
}

#[derive(Deserialize)]
struct GCalResponse {
    summary: Option<String>,
    #[serde(rename = "nextPageToken")]
    next_page_token: Option<String>,
    items: Option<Vec<GCalItem>>,
}

#[derive(Deserialize)]
struct GCalItem {
    id: String,
    status: Option<String>,
    summary: Option<String>,
    description: Option<String>,
    start: Option<GCalDateTime>,
    end: Option<GCalDateTime>,
    #[serde(rename = "hangoutLink")]
    hangout_link: Option<String>,
    organizer: Option<GCalAttendee>,
    attendees: Option<Vec<GCalAttendee>>,
}

#[derive(Deserialize)]
struct GCalDateTime {
    #[serde(rename = "dateTime")]
    date_time: Option<String>,
    date: Option<String>,
}

#[derive(Deserialize)]
struct GCalAttendee {
    email: Option<String>,
    #[serde(rename = "displayName")]
    display_name: Option<String>,
    optional: Option<bool>,
}

fn extract_date_and_time_local(dt: Option<&GCalDateTime>) -> (String, String, bool) {
    if let Some(d) = dt {
        if let Some(ref iso) = d.date_time {
            if let Ok(parsed) = DateTime::parse_from_rfc3339(iso) {
                let local_dt = parsed.with_timezone(&Local);
                return (
                    local_dt.format("%Y-%m-%d").to_string(),
                    local_dt.format("%H:%M").to_string(),
                    false,
                );
            }
            let date_part = iso.get(0..10).unwrap_or("").to_string();
            let time_part = iso.get(11..16).unwrap_or("09:00").to_string();
            return (date_part, time_part, false);
        }
        if let Some(ref date_only) = d.date {
            return (date_only.clone(), "Tutto il giorno".to_string(), true);
        }
    }
    (String::new(), "09:00".to_string(), false)
}

async fn fetch_single_google_calendar(
    db: Arc<Database>,
    cal: SelectedGoogleCalendar,
    cal_meta: Option<GoogleCalendarInfo>,
    mut access_token: String,
    start_iso: String,
    end_iso: String,
    time_min: String,
    time_max: String,
) -> (Vec<CalendarEvent>, Option<String>) {
    let Ok(client) = calendar_client() else {
        return (Vec::new(), None);
    };
    let encoded_cal_id: String =
        url::form_urlencoded::byte_serialize(cal.id.as_bytes()).collect();
    let endpoint = format!(
        "https://www.googleapis.com/calendar/v3/calendars/{encoded_cal_id}/events"
    );

    let mut events = Vec::new();
    let mut page_token: Option<String> = None;
    let mut page_count: u8 = 0;

    loop {
        let mut query_params: Vec<(&str, String)> = vec![
            ("timeMin", time_min.clone()),
            ("timeMax", time_max.clone()),
            ("singleEvents", "true".to_string()),
            ("orderBy", "startTime".to_string()),
            ("maxResults", "2500".to_string()),
        ];
        if let Some(ref pt) = page_token {
            query_params.push(("pageToken", pt.clone()));
        }

        let res = client
            .get(&endpoint)
            .bearer_auth(&access_token)
            .query(&query_params)
            .send()
            .await;
        let Ok(mut res) = res else { return (events, None) };

        if res.status().as_u16() == 401 {
            if let Ok(fresh) = refresh_google_access_token(&db).await {
                access_token = fresh;
                match client
                    .get(&endpoint)
                    .bearer_auth(&access_token)
                    .query(&query_params)
                    .send()
                    .await
                {
                    Ok(retried) => res = retried,
                    Err(_) => return (events, None),
                }
            }
        }

        if !res.status().is_success() {
            return (events, None);
        }

        let parsed: GCalResponse = match res.json().await {
            Ok(p) => p,
            Err(_) => return (events, None),
        };

        let resolved_cal_name = cal_meta
            .as_ref()
            .map(|m| m.summary.clone())
            .or_else(|| parsed.summary.filter(|s| !s.trim().is_empty()))
            .unwrap_or_else(|| {
                if cal.id == "primary" {
                    "Calendario principale".to_string()
                } else {
                    cal.id.clone()
                }
            });
        let resolved_cal_color = cal_meta.as_ref().and_then(|m| m.background_color.clone());
        let cal_prefix: String = cal.id.chars().take(10).collect();

        for item in parsed.items.unwrap_or_default() {
            if item.status.as_deref() == Some("cancelled") {
                continue;
            }
            let (date_iso, start_time, is_all_day) =
                extract_date_and_time_local(item.start.as_ref());
            let (_, raw_end_time, _) = extract_date_and_time_local(item.end.as_ref());
            if date_iso.is_empty()
                || date_iso.as_str() < start_iso.as_str()
                || date_iso.as_str() > end_iso.as_str()
            {
                continue;
            }
            let end_time = if is_all_day {
                String::new()
            } else {
                raw_end_time
            };
            let event_id = if cal.id == "primary" {
                format!("gcal_{}", item.id)
            } else {
                format!("gcal_{}_{}", cal_prefix, item.id)
            };

            let native_org = item.organizer.and_then(|o| o.display_name.or(o.email));
            let mut desc_org: Option<String> = None;
            let mut desc_attendees: Vec<String> = Vec::new();
            let mut desc_optional: Vec<String> = Vec::new();
            if let Some(ref raw_desc) = item.description {
                for line in raw_desc
                    .replace("<br>", "\n")
                    .replace("<br/>", "\n")
                    .replace("<br />", "\n")
                    .lines()
                {
                    let trimmed = line.trim();
                    let lower = trimmed.to_lowercase();
                    if lower.starts_with("organizzatore:") || lower.starts_with("organizer:") {
                        if let Some((_, val)) = trimmed.split_once(':') {
                            let v = val.trim().trim_end_matches(&[';', ','][..]).trim();
                            if !v.is_empty() && desc_org.is_none() {
                                desc_org = Some(v.to_string());
                            }
                        }
                    } else if lower.starts_with("opzionali:")
                        || lower.starts_with("facoltativi:")
                        || lower.starts_with("invitati opzionali:")
                        || lower.starts_with("invitati facoltativi:")
                        || lower.starts_with("optional attendees:")
                    {
                        if let Some((_, val)) = trimmed.split_once(':') {
                            for part in val.split(&[';', ','][..]) {
                                let p = part.trim();
                                if !p.is_empty() {
                                    desc_optional.push(p.to_string());
                                }
                            }
                        }
                    } else if lower.starts_with("invitati:")
                        || lower.starts_with("invitati obbligatori:")
                        || lower.starts_with("partecipanti:")
                        || lower.starts_with("attendees:")
                        || lower.starts_with("required attendees:")
                    {
                        if let Some((_, val)) = trimmed.split_once(':') {
                            for part in val.split(&[';', ','][..]) {
                                let p = part.trim();
                                if !p.is_empty() {
                                    desc_attendees.push(p.to_string());
                                }
                            }
                        }
                    }
                }
            }
            let mut attendees: Vec<String> = Vec::new();
            let mut optional_attendees: Vec<String> = Vec::new();
            for a in item.attendees.unwrap_or_default() {
                let is_opt = a.optional.unwrap_or(false);
                if let Some(label) = a.display_name.or(a.email) {
                    if is_opt {
                        optional_attendees.push(label);
                    } else {
                        attendees.push(label);
                    }
                }
            }
            for a in desc_attendees {
                if !attendees.iter().any(|x| x.eq_ignore_ascii_case(&a)) {
                    attendees.push(a);
                }
            }
            for a in desc_optional {
                if !attendees.iter().any(|x| x.eq_ignore_ascii_case(&a))
                    && !optional_attendees.iter().any(|x| x.eq_ignore_ascii_case(&a))
                {
                    optional_attendees.push(a);
                }
            }
            events.push(CalendarEvent {
                id: event_id,
                provider: if cal.provider == "teams" {
                    "teams".to_string()
                } else {
                    "google".to_string()
                },
                title: item.summary.unwrap_or_else(|| "(Senza titolo)".to_string()),
                date_iso,
                start_time,
                end_time,
                join_url: item.hangout_link,
                organizer: desc_org.or(native_org),
                attendees,
                optional_attendees,
                calendar_id: Some(cal.id.clone()),
                calendar_name: Some(resolved_cal_name.clone()),
                calendar_color: resolved_cal_color.clone(),
            });
        }

        page_token = parsed.next_page_token.filter(|s| !s.is_empty());
        page_count += 1;
        if page_token.is_none() {
            return (events, Some(cal.id));
        }
        if page_count >= 20 {
            return (events, None);
        }
    }
}

pub async fn fetch_google_calendar_events(
    db: Arc<Database>,
    start_iso: &str,
    end_iso: &str,
    selected_calendars: Option<Vec<SelectedGoogleCalendar>>,
) -> Result<(Vec<CalendarEvent>, Vec<String>), String> {
    let calendars_to_fetch: Vec<SelectedGoogleCalendar> = match selected_calendars {
        Some(list) => list,
        None => vec![SelectedGoogleCalendar {
            id: "primary".to_string(),
            provider: "google".to_string(),
        }],
    };
    if calendars_to_fetch.is_empty() {
        return Ok((Vec::new(), Vec::new()));
    }

    let access_token = match ensure_valid_access_token(&db, "google").await {
        Ok(t) => t,
        Err(_) => return Ok((Vec::new(), Vec::new())),
    };

    let cal_meta_list = list_google_calendars_cached(&db).await;
    let cal_meta_map: HashMap<String, GoogleCalendarInfo> = cal_meta_list
        .into_iter()
        .map(|c| (c.id.clone(), c))
        .collect();

    // Pad UTC boundaries by ±1 day so non-UTC local timezones never lose events near midnight.
    let padded_start = shift_iso_date(start_iso, -1);
    let padded_end = shift_iso_date(end_iso, 1);
    let time_min = format!("{padded_start}T00:00:00Z");
    let time_max = format!("{padded_end}T23:59:59Z");
    let mut events = Vec::new();
    let mut succeeded_ids = Vec::new();

    const MAX_CONCURRENT_CALS: usize = 6;
    let mut join_set = tokio::task::JoinSet::new();
    let mut pending = calendars_to_fetch.into_iter();

    let spawn_next = |join_set: &mut tokio::task::JoinSet<(Vec<CalendarEvent>, Option<String>)>,
                      cal: SelectedGoogleCalendar| {
        let db_c = Arc::clone(&db);
        let meta_c = cal_meta_map.get(&cal.id).cloned();
        let tok_c = access_token.clone();
        let start_c = start_iso.to_string();
        let end_c = end_iso.to_string();
        let min_c = time_min.clone();
        let max_c = time_max.clone();
        join_set.spawn(async move {
            fetch_single_google_calendar(db_c, cal, meta_c, tok_c, start_c, end_c, min_c, max_c).await
        });
    };

    for _ in 0..MAX_CONCURRENT_CALS {
        if let Some(cal) = pending.next() {
            spawn_next(&mut join_set, cal);
        }
    }

    while let Some(res) = join_set.join_next().await {
        if let Ok((cal_events, maybe_id)) = res {
            events.extend(cal_events);
            if let Some(id) = maybe_id {
                succeeded_ids.push(id);
            }
        }
        if let Some(cal) = pending.next() {
            spawn_next(&mut join_set, cal);
        }
    }

    Ok((events, succeeded_ids))
}

#[derive(Deserialize)]
struct MsCalendarResponse {
    value: Option<Vec<MsEventItem>>,
    #[serde(rename = "@odata.nextLink")]
    next_link: Option<String>,
}

#[derive(Deserialize)]
struct MsEventItem {
    id: String,
    subject: Option<String>,
    #[serde(rename = "isCancelled")]
    is_cancelled: Option<bool>,
    #[serde(rename = "isAllDay", default)]
    is_all_day: Option<bool>,
    start: Option<MsDateTime>,
    end: Option<MsDateTime>,
    #[serde(rename = "onlineMeeting")]
    online_meeting: Option<MsOnlineMeeting>,
    organizer: Option<MsAttendee>,
    attendees: Option<Vec<MsAttendee>>,
}

#[derive(Deserialize)]
struct MsDateTime {
    #[serde(rename = "dateTime")]
    date_time: Option<String>,
}

#[derive(Deserialize)]
struct MsOnlineMeeting {
    #[serde(rename = "joinUrl")]
    join_url: Option<String>,
}

#[derive(Deserialize)]
struct MsAttendee {
    #[serde(rename = "type")]
    attendee_type: Option<String>,
    #[serde(rename = "emailAddress")]
    email_address: Option<MsEmailAddress>,
}

#[derive(Deserialize)]
struct MsEmailAddress {
    name: Option<String>,
    address: Option<String>,
}

fn parse_ms_utc_to_local(raw: &str) -> Option<(String, String)> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(dt) = DateTime::parse_from_rfc3339(trimmed) {
        let local_dt = dt.with_timezone(&Local);
        return Some((
            local_dt.format("%Y-%m-%d").to_string(),
            local_dt.format("%H:%M").to_string(),
        ));
    }
    let clean = trimmed.trim_end_matches('Z');
    let naive = NaiveDateTime::parse_from_str(clean, "%Y-%m-%dT%H:%M:%S%.f")
        .or_else(|_| NaiveDateTime::parse_from_str(clean, "%Y-%m-%dT%H:%M:%S"))
        .ok()?;
    let local_dt = DateTime::<Utc>::from_naive_utc_and_offset(naive, Utc).with_timezone(&Local);
    Some((
        local_dt.format("%Y-%m-%d").to_string(),
        local_dt.format("%H:%M").to_string(),
    ))
}

pub async fn fetch_microsoft_teams_events(
    db: &Database,
    start_iso: &str,
    end_iso: &str,
) -> Result<(Vec<CalendarEvent>, bool), String> {
    let mut access_token = match ensure_valid_access_token(db, "microsoft").await {
        Ok(t) => t,
        Err(_) => return Ok((Vec::new(), false)),
    };

    let client = calendar_client()?;
    let padded_start = shift_iso_date(start_iso, -1);
    let padded_end = shift_iso_date(end_iso, 1);
    let start_dt = format!("{padded_start}T00:00:00Z");
    let end_dt = format!("{padded_end}T23:59:59Z");
    let initial_url = format!(
        "https://graph.microsoft.com/v1.0/me/calendarView?startDateTime={}&endDateTime={}&$top=250&$orderby=start/dateTime",
        url::form_urlencoded::byte_serialize(start_dt.as_bytes()).collect::<String>(),
        url::form_urlencoded::byte_serialize(end_dt.as_bytes()).collect::<String>()
    );

    let mut events = Vec::new();
    let mut next_url: Option<String> = Some(initial_url);
    let mut page_count: u8 = 0;

    while let Some(url) = next_url.take() {
        if !url.starts_with("https://graph.microsoft.com/") {
            return Ok((events, false));
        }

        let res = client
            .get(&url)
            .bearer_auth(&access_token)
            .header("Prefer", "outlook.timezone=\"UTC\"")
            .send()
            .await;
        let Ok(mut res) = res else { return Ok((events, false)) };

        if res.status().as_u16() == 401 {
            if let Ok(fresh) = refresh_microsoft_access_token(db).await {
                access_token = fresh;
                match client
                    .get(&url)
                    .bearer_auth(&access_token)
                    .header("Prefer", "outlook.timezone=\"UTC\"")
                    .send()
                    .await
                {
                    Ok(retried) => res = retried,
                    Err(_) => return Ok((events, false)),
                }
            }
        }

        if !res.status().is_success() {
            return Ok((events, false));
        }

        let parsed: MsCalendarResponse = match res.json().await {
            Ok(p) => p,
            Err(_) => return Ok((events, false)),
        };
        for item in parsed.value.unwrap_or_default() {
            if item.is_cancelled == Some(true) {
                continue;
            }
            let start_str = item
                .start
                .as_ref()
                .and_then(|s| s.date_time.as_deref())
                .unwrap_or("");
            let end_str = item
                .end
                .as_ref()
                .and_then(|e| e.date_time.as_deref())
                .unwrap_or("");

            let is_all_day = item.is_all_day == Some(true);
            let (date_iso, start_time, end_time) = if is_all_day {
                let d = start_str.get(0..10).unwrap_or("").to_string();
                (d, "Tutto il giorno".to_string(), String::new())
            } else {
                let (d, st) = parse_ms_utc_to_local(start_str).unwrap_or_else(|| {
                    (
                        start_str.get(0..10).unwrap_or("").to_string(),
                        start_str.get(11..16).unwrap_or("09:00").to_string(),
                    )
                });
                let et = parse_ms_utc_to_local(end_str)
                    .map(|(_, t)| t)
                    .unwrap_or_else(|| end_str.get(11..16).unwrap_or("10:00").to_string());
                if st == "00:00" && et == "00:00" {
                    (d, "Tutto il giorno".to_string(), String::new())
                } else {
                    (d, st, et)
                }
            };

            if date_iso.is_empty()
                || date_iso.as_str() < start_iso
                || date_iso.as_str() > end_iso
            {
                continue;
            }

            let mut attendees = Vec::new();
            let mut optional_attendees = Vec::new();
            for a in item.attendees.unwrap_or_default() {
                let is_opt = a.attendee_type.as_deref() == Some("optional");
                if let Some(label) = a.email_address.and_then(|ea| ea.name.or(ea.address)) {
                    if is_opt {
                        optional_attendees.push(label);
                    } else {
                        attendees.push(label);
                    }
                }
            }

            let ms_org = item
                .organizer
                .and_then(|o| o.email_address)
                .and_then(|ea| ea.name.or(ea.address));
            events.push(CalendarEvent {
                id: format!("teams_{}", item.id),
                provider: "teams".to_string(),
                title: item.subject.unwrap_or_else(|| "(Senza titolo)".to_string()),
                date_iso,
                start_time,
                end_time,
                join_url: item.online_meeting.and_then(|m| m.join_url),
                organizer: ms_org,
                attendees,
                optional_attendees,
                calendar_id: Some("ms_teams".to_string()),
                calendar_name: Some("Microsoft Teams".to_string()),
                calendar_color: Some(OFFICIAL_TEAMS_COLOR.to_string()),
            });
        }

        next_url = parsed
            .next_link
            .filter(|s| !s.is_empty() && s.starts_with("https://graph.microsoft.com/"));
        page_count += 1;
        if page_count >= 20 {
            break;
        }
    }

    Ok((events, next_url.is_none()))
}

pub async fn check_calendar_cancellations(db: Arc<Database>, lookups: Vec<CalendarEventLookup>) -> Vec<String> {
    let mut confirmed = Vec::new();
    if lookups.is_empty() {
        return confirmed;
    }
    if calendar_client().is_err() {
        return confirmed;
    }

    let need_google = lookups.iter().any(|lookup| lookup.provider == "google");
    let need_teams = lookups.iter().any(|lookup| lookup.provider == "teams");
    let (google, teams) = tokio::join!(
        async {
            if need_google {
                ensure_valid_access_token(&db, "google").await.ok()
            } else {
                None
            }
        },
        async {
            if need_teams {
                ensure_valid_access_token(&db, "microsoft").await.ok()
            } else {
                None
            }
        }
    );

    const MAX_CONCURRENT_CHECKS: usize = 8;
    let mut join_set = tokio::task::JoinSet::new();
    let mut pending = lookups.into_iter();

    let spawn_check = |join_set: &mut tokio::task::JoinSet<Option<String>>,
                       lookup: CalendarEventLookup| {
        let db_c = Arc::clone(&db);
        let g_tok = google.clone();
        let t_tok = teams.clone();
        join_set.spawn(async move {
            let Ok(client) = calendar_client() else {
                return None;
            };
            let event_id: String =
                url::form_urlencoded::byte_serialize(lookup.event_id.as_bytes()).collect();
            let (endpoint, is_google, token_val) = match lookup.provider.as_str() {
                "google" => {
                    let tok = g_tok?;
                    let calendar = lookup.calendar_id.as_deref().unwrap_or("primary");
                    let calendar: String =
                        url::form_urlencoded::byte_serialize(calendar.as_bytes()).collect();
                    (
                        format!(
                            "https://www.googleapis.com/calendar/v3/calendars/{calendar}/events/{event_id}"
                        ),
                        true,
                        tok,
                    )
                }
                "teams" => {
                    let tok = t_tok?;
                    (
                        format!(
                            "https://graph.microsoft.com/v1.0/me/events/{event_id}?$select=isCancelled"
                        ),
                        false,
                        tok,
                    )
                }
                _ => return None,
            };

            let Ok(mut response) = client.get(&endpoint).bearer_auth(&token_val).send().await else {
                return None;
            };

            if response.status().as_u16() == 401 {
                let refreshed = if is_google {
                    refresh_google_access_token(&db_c).await.ok()
                } else {
                    refresh_microsoft_access_token(&db_c).await.ok()
                };
                if let Some(fresh) = refreshed {
                    if let Ok(retried) = client.get(&endpoint).bearer_auth(&fresh).send().await {
                        response = retried;
                    }
                }
            }

            if matches!(response.status().as_u16(), 404 | 410) {
                return Some(lookup.id);
            }
            if response.status().is_success() {
                if let Ok(event) = response.json::<serde_json::Value>().await {
                    if event["status"].as_str() == Some("cancelled")
                        || event["isCancelled"].as_bool() == Some(true)
                    {
                        return Some(lookup.id);
                    }
                }
            }
            None
        });
    };

    for _ in 0..MAX_CONCURRENT_CHECKS {
        if let Some(lookup) = pending.next() {
            spawn_check(&mut join_set, lookup);
        }
    }

    while let Some(res) = join_set.join_next().await {
        if let Ok(Some(id)) = res {
            confirmed.push(id);
        }
        if let Some(lookup) = pending.next() {
            spawn_check(&mut join_set, lookup);
        }
    }

    confirmed
}

fn escape_drive_query(raw: &str) -> String {
    raw.replace('\\', "\\\\").replace('\'', "\\'")
}

#[derive(Deserialize)]
struct DriveFolderListResponse {
    #[serde(default)]
    files: Vec<GoogleDriveFolder>,
    #[serde(rename = "nextPageToken")]
    next_page_token: Option<String>,
}

pub async fn list_google_drive_folders(
    db: &Database,
    parent_id: &str,
    search_query: &str,
) -> Result<Vec<GoogleDriveFolder>, String> {
    let mut token = ensure_valid_access_token(db, "google").await?;
    let client = drive_client()?;
    let trimmed = search_query.trim();
    let q = if !trimmed.is_empty() {
        format!(
            "mimeType = 'application/vnd.google-apps.folder' and trashed = false and name contains '{}'",
            escape_drive_query(trimmed)
        )
    } else {
        let parent = if parent_id.trim().is_empty() { "root" } else { parent_id.trim() };
        format!(
            "mimeType = 'application/vnd.google-apps.folder' and trashed = false and '{}' in parents",
            escape_drive_query(parent)
        )
    };

    let mut folders = Vec::new();
    let mut page_token: Option<String> = None;
    for _ in 0..5 {
        let mut query = vec![
            ("q", q.clone()),
            ("spaces", "drive".to_string()),
            ("orderBy", "name_natural".to_string()),
            ("pageSize", "100".to_string()),
            (
                "fields",
                "nextPageToken,files(id,name,parents,modifiedTime)".to_string(),
            ),
            ("includeItemsFromAllDrives", "true".to_string()),
            ("supportsAllDrives", "true".to_string()),
        ];
        if let Some(ref pt) = page_token {
            query.push(("pageToken", pt.clone()));
        }
        let res = send_drive(
            db,
            &mut token,
            client
                .get("https://www.googleapis.com/drive/v3/files")
                .query(&query),
        )
        .await?;
        let parsed: DriveFolderListResponse = res.json().await.map_err(|e| e.to_string())?;
        folders.extend(parsed.files);
        match parsed.next_page_token {
            Some(next) if !next.is_empty() => page_token = Some(next),
            _ => break,
        }
    }
    Ok(folders)
}

pub async fn create_google_drive_folder(
    db: &Database,
    name: &str,
    parent_id: &str,
) -> Result<GoogleDriveFolder, String> {
    let clean = name.trim();
    if clean.is_empty() {
        return Err("Inserisci un nome valido per la cartella.".into());
    }
    let parent = if parent_id.trim().is_empty() { "root" } else { parent_id.trim() };
    let mut token = ensure_valid_access_token(db, "google").await?;
    let client = drive_client()?;
    let body = json!({
        "name": clean,
        "mimeType": "application/vnd.google-apps.folder",
        "parents": [parent],
    });
    let res = send_drive(
        db,
        &mut token,
        client
            .post("https://www.googleapis.com/drive/v3/files")
            .query(&[
                ("fields", "id,name,parents,modifiedTime"),
                ("supportsAllDrives", "true"),
            ])
            .json(&body),
    )
    .await?;
    res.json::<GoogleDriveFolder>()
        .await
        .map_err(|e| e.to_string())
}

fn build_multipart_related_body(
    metadata_json: &str,
    mime_type: &str,
    bytes: &[u8],
) -> (String, Vec<u8>) {
    let boundary = format!("mylife-bin-{}", Utc::now().timestamp_millis());
    let mut body = Vec::with_capacity(metadata_json.len() + bytes.len() + 256);
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{metadata_json}\r\n--{boundary}\r\nContent-Type: {mime_type}\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    (format!("multipart/related; boundary={boundary}"), body)
}

pub async fn upload_pdf_to_google_drive(
    db: &Database,
    name: &str,
    parent_id: &str,
    data_base64: &str,
) -> Result<GoogleDriveUploadResult, String> {
    let bytes = BASE64_STANDARD
        .decode(data_base64)
        .map_err(|_| "Dati PDF non validi.".to_string())?;
    let parent = if parent_id.trim().is_empty() { "root" } else { parent_id.trim() };
    let metadata = json!({
        "name": name,
        "mimeType": "application/pdf",
        "parents": [parent],
    })
    .to_string();
    let (content_type, body) = build_multipart_related_body(&metadata, "application/pdf", &bytes);

    let mut token = ensure_valid_access_token(db, "google").await?;
    let client = drive_client()?;
    let res = send_drive(
        db,
        &mut token,
        client
            .post("https://www.googleapis.com/upload/drive/v3/files")
            .query(&[
                ("uploadType", "multipart"),
                ("fields", "id,name,webViewLink"),
                ("supportsAllDrives", "true"),
            ])
            .header("Content-Type", content_type)
            .body(body),
    )
    .await?;
    res.json::<GoogleDriveUploadResult>()
        .await
        .map_err(|e| e.to_string())
}

pub async fn upload_app_data_binary(
    db: &Database,
    name: &str,
    mime_type: &str,
    data_base64: &str,
) -> Result<(), String> {
    let bytes = BASE64_STANDARD
        .decode(data_base64)
        .map_err(|_| "Dati binari non validi.".to_string())?;
    let mut token = ensure_valid_access_token(db, "google").await?;
    let client = drive_client()?;
    let list_res = send_drive(
        db,
        &mut token,
        client
            .get("https://www.googleapis.com/drive/v3/files")
            .query(&[
                ("spaces", "appDataFolder".to_string()),
                ("fields", "files(id)".to_string()),
                (
                    "q",
                    format!("name = '{}' and trashed = false", escape_drive_query(name)),
                ),
            ]),
    )
    .await?;
    let list: DriveFileList = list_res.json().await.map_err(|e| e.to_string())?;
    if let Some(existing) = list.files.first() {
        send_drive(
            db,
            &mut token,
            client
                .patch(format!(
                    "https://www.googleapis.com/upload/drive/v3/files/{}?uploadType=media&fields=id",
                    existing.id
                ))
                .header("Content-Type", mime_type)
                .body(bytes),
        )
        .await?;
        return Ok(());
    }

    let metadata = json!({
        "name": name,
        "parents": ["appDataFolder"],
        "mimeType": mime_type,
    })
    .to_string();
    let (content_type, body) = build_multipart_related_body(&metadata, mime_type, &bytes);
    send_drive(
        db,
        &mut token,
        client
            .post("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id")
            .header("Content-Type", content_type)
            .body(body),
    )
    .await?;
    Ok(())
}

pub async fn download_app_data_binary(
    db: &Database,
    name: &str,
) -> Result<Option<String>, String> {
    let mut token = ensure_valid_access_token(db, "google").await?;
    let client = drive_client()?;
    let list_res = send_drive(
        db,
        &mut token,
        client
            .get("https://www.googleapis.com/drive/v3/files")
            .query(&[
                ("spaces", "appDataFolder".to_string()),
                ("orderBy", "modifiedTime desc".to_string()),
                ("fields", "files(id)".to_string()),
                (
                    "q",
                    format!("name = '{}' and trashed = false", escape_drive_query(name)),
                ),
            ]),
    )
    .await?;
    let list: DriveFileList = list_res.json().await.map_err(|e| e.to_string())?;
    let Some(entry) = list.files.first() else {
        return Ok(None);
    };
    let dl_res = send_drive(
        db,
        &mut token,
        client.get(format!(
            "https://www.googleapis.com/drive/v3/files/{}?alt=media",
            entry.id
        )),
    )
    .await?;
    let bytes = dl_res
        .bytes()
        .await
        .map_err(|_| drive_temporary_error(None))?;
    Ok(Some(BASE64_STANDARD.encode(&bytes)))
}

pub async fn delete_app_data_binary(db: &Database, name: &str) -> Result<(), String> {
    let mut token = ensure_valid_access_token(db, "google").await?;
    let client = drive_client()?;
    let list_res = send_drive(
        db,
        &mut token,
        client
            .get("https://www.googleapis.com/drive/v3/files")
            .query(&[
                ("spaces", "appDataFolder".to_string()),
                ("fields", "files(id)".to_string()),
                (
                    "q",
                    format!("name = '{}' and trashed = false", escape_drive_query(name)),
                ),
            ]),
    )
    .await?;
    let list: DriveFileList = list_res.json().await.map_err(|e| e.to_string())?;
    for entry in list.files {
        let _ = send_drive(
            db,
            &mut token,
            client.delete(format!(
                "https://www.googleapis.com/drive/v3/files/{}",
                entry.id
            )),
        )
        .await;
    }
    Ok(())
}
