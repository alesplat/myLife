mod db;
mod models;
mod oauth;
mod sync;

use db::Database;
use models::{
    AuthStatus, CalendarEventLookup, CalendarFetchResult, GoogleCalendarInfo, Note, OAuthConfig, Section,
    SelectedGoogleCalendar, SyncResult,
};
use std::sync::Arc;
use tauri::{Manager, State};

struct AppState {
    db: Arc<Database>,
}

#[tauri::command]
fn list_sections(state: State<'_, AppState>) -> Result<Vec<Section>, String> {
    state.db.list_sections()
}

#[tauri::command]
fn list_all_sections(state: State<'_, AppState>) -> Result<Vec<Section>, String> {
    state.db.list_sections()
}

#[tauri::command]
fn upsert_section(state: State<'_, AppState>, section: Section) -> Result<Section, String> {
    state.db.upsert_section(&section)
}

#[tauri::command]
fn delete_section(state: State<'_, AppState>, section_id: String) -> Result<(), String> {
    state.db.delete_section(&section_id)
}

#[tauri::command]
fn restore_section(state: State<'_, AppState>, section_id: String) -> Result<(), String> {
    state.db.restore_section(&section_id)
}

#[tauri::command]
fn permanently_delete_section(state: State<'_, AppState>, section_id: String) -> Result<(), String> {
    state.db.permanently_delete_section(&section_id)
}

#[tauri::command]
fn list_notes(state: State<'_, AppState>) -> Result<Vec<Note>, String> {
    state.db.list_notes(false)
}

#[tauri::command]
fn list_all_notes(state: State<'_, AppState>) -> Result<Vec<Note>, String> {
    state.db.list_notes(true)
}

#[tauri::command]
fn upsert_note(state: State<'_, AppState>, note: Note) -> Result<Note, String> {
    state.db.upsert_note(&note)
}

#[tauri::command]
fn save_transferred_content(
    state: State<'_, AppState>,
    section: Option<Section>,
    notes: Vec<Note>,
) -> Result<(), String> {
    state.db.save_transferred_content(section.as_ref(), &notes)
}

#[tauri::command]
fn delete_note(state: State<'_, AppState>, note_id: String) -> Result<(), String> {
    state.db.soft_delete_note(&note_id)
}

#[tauri::command]
fn restore_note(state: State<'_, AppState>, note_id: String) -> Result<(), String> {
    state.db.restore_note(&note_id)
}

#[tauri::command]
fn permanently_delete_note(state: State<'_, AppState>, note_id: String) -> Result<(), String> {
    state.db.permanently_delete_note(&note_id)
}

#[tauri::command]
fn empty_trash(state: State<'_, AppState>) -> Result<(), String> {
    state.db.empty_trash()
}

#[tauri::command]
fn purge_expired_trash(state: State<'_, AppState>) -> Result<bool, String> {
    state.db.purge_expired_trash()
}

#[tauri::command]
fn get_oauth_config(state: State<'_, AppState>) -> Result<OAuthConfig, String> {
    state.db.load_oauth_config()
}

#[tauri::command]
fn save_oauth_config(state: State<'_, AppState>, config: OAuthConfig) -> Result<(), String> {
    state.db.save_oauth_config(&config)
}

#[tauri::command]
fn get_ui_settings(state: State<'_, AppState>) -> Result<Option<serde_json::Value>, String> {
    state.db.load_ui_settings()
}

#[tauri::command]
fn save_ui_settings(state: State<'_, AppState>, settings: serde_json::Value) -> Result<(), String> {
    state.db.save_ui_settings(&settings)
}

#[tauri::command]
fn get_auth_status(state: State<'_, AppState>) -> Result<AuthStatus, String> {
    state.db.get_auth_status()
}

#[tauri::command]
async fn login_google(state: State<'_, AppState>) -> Result<AuthStatus, String> {
    oauth::login_google(&state.db).await?;
    state.db.get_auth_status()
}

#[tauri::command]
async fn login_microsoft(state: State<'_, AppState>) -> Result<AuthStatus, String> {
    oauth::login_microsoft(&state.db).await?;
    state.db.get_auth_status()
}

#[tauri::command]
fn logout_provider(state: State<'_, AppState>, provider: String) -> Result<AuthStatus, String> {
    state.db.delete_token(&provider)?;
    state.db.get_auth_status()
}

#[tauri::command]
fn clear_local_account_data(state: State<'_, AppState>) -> Result<(), String> {
    state.db.clear_local_account_data()
}

#[tauri::command]
async fn check_remote_drive_modified_time(
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    sync::check_remote_drive_modified_time(&state.db).await
}

#[tauri::command]
fn has_pending_drive_changes(state: State<'_, AppState>) -> Result<bool, String> {
    state.db.has_pending_drive_changes()
}

#[tauri::command]
async fn sync_google_drive(
    state: State<'_, AppState>,
    mode: Option<String>,
) -> Result<SyncResult, String> {
    let m = mode.as_deref().unwrap_or("normal");
    sync::sync_with_google_drive(&state.db, m).await
}

#[tauri::command]
async fn list_google_calendars(
    state: State<'_, AppState>,
) -> Result<Vec<GoogleCalendarInfo>, String> {
    sync::list_google_calendars(&state.db).await
}

#[tauri::command]
fn list_purged_note_ids(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    state.db.list_purged_ids().map(|(_, notes)| notes)
}

#[tauri::command]
async fn check_calendar_cancellations(
    state: State<'_, AppState>,
    lookups: Vec<CalendarEventLookup>,
) -> Result<Vec<String>, String> {
    Ok(sync::check_calendar_cancellations(&state.db, lookups).await)
}

#[tauri::command]
async fn fetch_calendar_events(
    state: State<'_, AppState>,
    start_iso: String,
    end_iso: String,
    selected_google_calendars: Option<Vec<SelectedGoogleCalendar>>,
    include_teams: Option<bool>,
) -> Result<CalendarFetchResult, String> {
    let (mut all_events, succeeded_google_calendar_ids) =
        sync::fetch_google_calendar_events(&state.db, &start_iso, &end_iso, selected_google_calendars)
            .await?;
    let (teams_events, succeeded_teams) = if include_teams.unwrap_or(true) {
        sync::fetch_microsoft_teams_events(&state.db, &start_iso, &end_iso).await?
    } else {
        (Vec::new(), false)
    };
    all_events.extend(teams_events);
    all_events.sort_by(|a, b| {
        a.date_iso
            .cmp(&b.date_iso)
            .then_with(|| {
                let a_all_day = a.start_time == "Tutto il giorno";
                let b_all_day = b.start_time == "Tutto il giorno";
                b_all_day.cmp(&a_all_day)
            })
            .then_with(|| a.start_time.cmp(&b.start_time))
    });
    Ok(CalendarFetchResult { events: all_events, succeeded_google_calendar_ids, succeeded_teams })
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    let parsed = url::Url::parse(trimmed).map_err(|_| "URL non valido.".to_string())?;
    if !matches!(parsed.scheme(), "https" | "http" | "mailto" | "msteams") {
        return Err("Protocollo URL non consentito.".to_string());
    }
    opener::open(parsed.as_str()).map_err(|e| format!("Impossibile aprire il link nel browser: {e}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let app_data = app
                .path()
                .app_data_dir()
                .expect("Impossibile determinare la cartella dati dell'applicazione");
            let db_path = app_data.join("giorno.sqlite");
            let db = Database::open(db_path).expect("Impossibile aprire il database SQLite");
            app.manage(AppState { db: Arc::new(db) });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_sections,
            list_all_sections,
            upsert_section,
            delete_section,
            restore_section,
            permanently_delete_section,
            list_notes,
            list_all_notes,
            upsert_note,
            save_transferred_content,
            delete_note,
            restore_note,
            permanently_delete_note,
            empty_trash,
            purge_expired_trash,
            get_oauth_config,
            save_oauth_config,
            get_ui_settings,
            save_ui_settings,
            get_auth_status,
            login_google,
            login_microsoft,
            logout_provider,
            clear_local_account_data,
            check_remote_drive_modified_time,
            sync_google_drive,
            has_pending_drive_changes,
            list_google_calendars,
            fetch_calendar_events,
            check_calendar_cancellations,
            list_purged_note_ids,
            open_external_url
        ])
        .run(tauri::generate_context!())
        .expect("Errore durante l'avvio di myLife");
}
