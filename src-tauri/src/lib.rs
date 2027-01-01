mod db;
mod models;
mod oauth;
mod sync;

use db::Database;
use models::{
    AuthStatus, CalendarEventLookup, CalendarFetchResult, GoogleCalendarInfo, GoogleDriveFolder,
    GoogleDriveUploadResult, Note, OAuthConfig, Section, SelectedGoogleCalendar, SyncResult,
};
use std::sync::Arc;
use tauri::{Manager, State};

struct AppState {
    db: Arc<Database>,
}

async fn run_db<T, F>(db: &Arc<Database>, f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce(&Database) -> Result<T, String> + Send + 'static,
{
    let db_clone = Arc::clone(db);
    tauri::async_runtime::spawn_blocking(move || f(&db_clone))
        .await
        .map_err(|e| format!("Errore esecuzione operazione database: {e}"))?
}

#[tauri::command]
async fn list_sections(state: State<'_, AppState>) -> Result<Vec<Section>, String> {
    run_db(&state.db, |db| db.list_sections()).await
}

#[tauri::command]
async fn list_all_sections(state: State<'_, AppState>) -> Result<Vec<Section>, String> {
    run_db(&state.db, |db| db.list_sections()).await
}

#[tauri::command]
async fn upsert_section(state: State<'_, AppState>, section: Section) -> Result<Section, String> {
    run_db(&state.db, move |db| db.upsert_section(&section)).await
}

#[tauri::command]
async fn delete_section(state: State<'_, AppState>, section_id: String) -> Result<(), String> {
    run_db(&state.db, move |db| db.delete_section(&section_id)).await
}

#[tauri::command]
async fn restore_section(state: State<'_, AppState>, section_id: String) -> Result<(), String> {
    run_db(&state.db, move |db| db.restore_section(&section_id)).await
}

#[tauri::command]
async fn permanently_delete_section(state: State<'_, AppState>, section_id: String) -> Result<(), String> {
    run_db(&state.db, move |db| db.permanently_delete_section(&section_id)).await
}

#[tauri::command]
async fn list_notes(state: State<'_, AppState>) -> Result<Vec<Note>, String> {
    run_db(&state.db, |db| db.list_notes(false)).await
}

#[tauri::command]
async fn list_all_notes(state: State<'_, AppState>) -> Result<Vec<Note>, String> {
    run_db(&state.db, |db| db.list_notes(true)).await
}

#[tauri::command]
async fn upsert_note(state: State<'_, AppState>, note: Note) -> Result<Note, String> {
    run_db(&state.db, move |db| db.upsert_note(&note)).await
}

#[tauri::command]
async fn save_transferred_content(
    state: State<'_, AppState>,
    sections: Vec<Section>,
    notes: Vec<Note>,
    expected_sections: Vec<(String, String)>,
    expected_notes: Vec<(String, String)>,
) -> Result<(), String> {
    run_db(&state.db, move |db| {
        db.save_transferred_content(&sections, &notes, &expected_sections, &expected_notes)
    }).await
}

#[tauri::command]
async fn delete_note(state: State<'_, AppState>, note_id: String) -> Result<(), String> {
    run_db(&state.db, move |db| db.soft_delete_note(&note_id)).await
}

#[tauri::command]
async fn restore_note(state: State<'_, AppState>, note_id: String) -> Result<(), String> {
    run_db(&state.db, move |db| db.restore_note(&note_id)).await
}

#[tauri::command]
async fn permanently_delete_note(state: State<'_, AppState>, note_id: String) -> Result<(), String> {
    run_db(&state.db, move |db| db.permanently_delete_note(&note_id)).await
}

#[tauri::command]
async fn empty_trash(state: State<'_, AppState>) -> Result<(), String> {
    run_db(&state.db, |db| db.empty_trash()).await
}

#[tauri::command]
async fn purge_expired_trash(state: State<'_, AppState>) -> Result<bool, String> {
    run_db(&state.db, |db| db.purge_expired_trash()).await
}

#[tauri::command]
async fn get_oauth_config(state: State<'_, AppState>) -> Result<OAuthConfig, String> {
    run_db(&state.db, |db| db.load_oauth_config()).await
}

#[tauri::command]
async fn save_oauth_config(state: State<'_, AppState>, config: OAuthConfig) -> Result<(), String> {
    run_db(&state.db, move |db| db.save_oauth_config(&config)).await
}

#[tauri::command]
async fn get_ui_settings(state: State<'_, AppState>) -> Result<Option<serde_json::Value>, String> {
    run_db(&state.db, |db| db.load_ui_settings()).await
}

#[tauri::command]
async fn save_ui_settings(state: State<'_, AppState>, settings: serde_json::Value) -> Result<(), String> {
    run_db(&state.db, move |db| db.save_ui_settings(&settings)).await
}

#[tauri::command]
async fn get_auth_status(state: State<'_, AppState>) -> Result<AuthStatus, String> {
    run_db(&state.db, |db| db.get_auth_status()).await
}

#[tauri::command]
async fn get_worker_session(state: State<'_, AppState>) -> Result<Option<String>, String> {
    run_db(&state.db, |db| oauth::get_worker_session(db)).await
}

#[tauri::command]
async fn login_google(state: State<'_, AppState>) -> Result<AuthStatus, String> {
    oauth::login_google(&state.db).await?;
    sync::clear_google_calendars_cache().await;
    run_db(&state.db, |db| db.get_auth_status()).await
}

#[tauri::command]
async fn login_microsoft(state: State<'_, AppState>) -> Result<AuthStatus, String> {
    oauth::login_microsoft(&state.db).await?;
    run_db(&state.db, |db| db.get_auth_status()).await
}

#[tauri::command]
async fn logout_provider(state: State<'_, AppState>, provider: String) -> Result<AuthStatus, String> {
    if provider == "google" {
        sync::clear_google_calendars_cache().await;
    }
    run_db(&state.db, move |db| {
        db.delete_token(&provider)?;
        db.get_auth_status()
    })
    .await
}

#[tauri::command]
async fn clear_local_account_data(state: State<'_, AppState>) -> Result<(), String> {
    sync::clear_google_calendars_cache().await;
    run_db(&state.db, |db| db.clear_local_account_data()).await
}

#[tauri::command]
async fn check_remote_drive_modified_time(
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    sync::check_remote_drive_modified_time(&state.db).await
}

#[tauri::command]
async fn has_pending_drive_changes(state: State<'_, AppState>) -> Result<bool, String> {
    run_db(&state.db, |db| db.has_pending_drive_changes()).await
}

#[tauri::command]
async fn sync_google_drive(
    state: State<'_, AppState>,
    mode: Option<String>,
) -> Result<SyncResult, String> {
    let m = mode.as_deref().unwrap_or("normal");
    sync::sync_with_google_drive(Arc::clone(&state.db), m).await
}

#[tauri::command]
async fn list_google_calendars(
    state: State<'_, AppState>,
) -> Result<Vec<GoogleCalendarInfo>, String> {
    sync::list_google_calendars(&state.db).await
}

#[tauri::command]
async fn list_purged_note_ids(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    run_db(&state.db, |db| db.list_purged_ids().map(|(_, notes)| notes)).await
}

#[tauri::command]
async fn check_calendar_cancellations(
    state: State<'_, AppState>,
    lookups: Vec<CalendarEventLookup>,
) -> Result<Vec<String>, String> {
    Ok(sync::check_calendar_cancellations(Arc::clone(&state.db), lookups).await)
}

#[tauri::command]
async fn fetch_calendar_events(
    state: State<'_, AppState>,
    start_iso: String,
    end_iso: String,
    selected_google_calendars: Option<Vec<SelectedGoogleCalendar>>,
    include_teams: Option<bool>,
) -> Result<CalendarFetchResult, String> {
    let google_fut = sync::fetch_google_calendar_events(
        Arc::clone(&state.db),
        &start_iso,
        &end_iso,
        selected_google_calendars,
    );
    let teams_fut = async {
        if include_teams.unwrap_or(true) {
            sync::fetch_microsoft_teams_events(&state.db, &start_iso, &end_iso).await
        } else {
            Ok((Vec::new(), false))
        }
    };
    let (google_res, teams_res) = tokio::join!(google_fut, teams_fut);
    let (mut all_events, succeeded_google_calendar_ids) = google_res?;
    let (teams_events, succeeded_teams) = teams_res?;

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
async fn list_google_drive_folders(
    state: State<'_, AppState>,
    parent_id: Option<String>,
    search_query: Option<String>,
) -> Result<Vec<GoogleDriveFolder>, String> {
    sync::list_google_drive_folders(
        &state.db,
        parent_id.as_deref().unwrap_or("root"),
        search_query.as_deref().unwrap_or(""),
    )
    .await
}

#[tauri::command]
async fn create_google_drive_folder(
    state: State<'_, AppState>,
    name: String,
    parent_id: Option<String>,
) -> Result<GoogleDriveFolder, String> {
    sync::create_google_drive_folder(
        &state.db,
        &name,
        parent_id.as_deref().unwrap_or("root"),
    )
    .await
}

#[tauri::command]
async fn upload_pdf_to_google_drive(
    state: State<'_, AppState>,
    name: String,
    parent_id: Option<String>,
    data_base64: String,
) -> Result<GoogleDriveUploadResult, String> {
    sync::upload_pdf_to_google_drive(
        &state.db,
        &name,
        parent_id.as_deref().unwrap_or("root"),
        &data_base64,
    )
    .await
}

#[tauri::command]
async fn upload_app_data_binary(
    state: State<'_, AppState>,
    name: String,
    mime_type: String,
    data_base64: String,
) -> Result<(), String> {
    sync::upload_app_data_binary(&state.db, &name, &mime_type, &data_base64).await
}

#[tauri::command]
async fn download_app_data_binary(
    state: State<'_, AppState>,
    name: String,
) -> Result<Option<String>, String> {
    sync::download_app_data_binary(&state.db, &name).await
}

#[tauri::command]
async fn delete_app_data_binary(
    state: State<'_, AppState>,
    name: String,
) -> Result<(), String> {
    sync::delete_app_data_binary(&state.db, &name).await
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
            get_worker_session,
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
            list_google_drive_folders,
            create_google_drive_folder,
            upload_pdf_to_google_drive,
            upload_app_data_binary,
            download_app_data_binary,
            delete_app_data_binary,
            open_external_url
        ])
        .run(tauri::generate_context!())
        .expect("Errore durante l'avvio di myLife");
}
