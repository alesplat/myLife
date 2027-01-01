use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Section {
    pub id: String,
    pub name: String,
    pub color: String,
    pub is_default: bool,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub deleted: bool,
    #[serde(default)]
    pub deleted_at: Option<String>,
    #[serde(default)]
    pub environment_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEvent {
    pub id: String,
    pub provider: String, // "google" | "teams"
    pub title: String,
    pub date_iso: String, // YYYY-MM-DD
    pub start_time: String, // HH:MM
    pub end_time: String,   // HH:MM
    pub join_url: Option<String>,
    #[serde(default)]
    pub organizer: Option<String>,
    #[serde(default)]
    pub attendees: Vec<String>,
    #[serde(default)]
    pub optional_attendees: Vec<String>,
    #[serde(default)]
    pub calendar_id: Option<String>,
    #[serde(default)]
    pub calendar_name: Option<String>,
    #[serde(default)]
    pub calendar_color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleCalendarInfo {
    pub id: String,
    pub summary: String,
    #[serde(default)]
    pub primary: bool,
    #[serde(default)]
    pub background_color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectedGoogleCalendar {
    pub id: String,
    #[serde(default = "default_google_provider")]
    pub provider: String,
}

fn default_google_provider() -> String {
    "google".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: String,
    pub section_id: String,
    pub date_iso: String, // YYYY-MM-DD
    pub title: String,
    pub content_html: String,
    pub linked_event: Option<CalendarEvent>,
    #[serde(default)]
    pub sort_order: Option<i64>,
    #[serde(default)]
    pub sync_group_id: Option<String>,
    #[serde(default)]
    pub pinned: bool,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub deleted: bool,
    #[serde(default)]
    pub deleted_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub calendar_cancelled_at: Option<String>,
    #[serde(default)]
    pub environment_id: Option<String>,
    #[serde(default)]
    pub default_font_size: Option<i64>,
    #[serde(default)]
    pub default_font_family: Option<String>,
    #[serde(default)]
    pub default_line_height: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub todo_status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub todo_due_date: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub todo_priority: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub todo_bucket: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created_in_todo: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct OAuthConfig {
    pub google_client_id: String,
    pub google_client_secret: String,
    pub microsoft_client_id: String,
    #[serde(default)]
    pub oauth_worker_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderAccount {
    pub connected: bool,
    pub email: Option<String>,
    pub name: Option<String>,
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthStatus {
    pub google: ProviderAccount,
    pub microsoft: ProviderAccount,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredToken {
    pub provider: String,
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_at: i64,
    pub user_email: Option<String>,
    pub user_name: Option<String>,
    pub user_avatar: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncSnapshot {
    pub version: u32,
    pub synced_at: String,
    pub sections: Vec<Section>,
    pub notes: Vec<Note>,
    #[serde(default)]
    pub purged_section_ids: Vec<String>,
    #[serde(default)]
    pub purged_note_ids: Vec<String>,
    #[serde(default)]
    pub ui_settings: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEventLookup {
    pub id: String,
    pub provider: String,
    pub event_id: String,
    pub calendar_id: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarFetchResult {
    pub events: Vec<CalendarEvent>,
    pub succeeded_google_calendar_ids: Vec<String>,
    pub succeeded_teams: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncResult {
    pub synced_at: String,
    pub sections_count: usize,
    pub notes_count: usize,
    pub drive_file_id: String,
    pub remote_modified_time: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleDriveFolder {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub parents: Option<Vec<String>>,
    #[serde(default)]
    pub modified_time: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleDriveUploadResult {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub web_view_link: Option<String>,
}
