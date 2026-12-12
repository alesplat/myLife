use crate::models::{
    AuthStatus, CalendarEvent, Note, OAuthConfig, ProviderAccount, Section, StoredToken,
    SyncSnapshot,
};
use chrono::{DateTime, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Mutex;

fn keep_local_note(local: &Note, incoming: &Note) -> bool {
    match (local.calendar_cancelled_at.is_some(), incoming.calendar_cancelled_at.is_some()) {
        (true, false) => return true,
        (false, true) => return false,
        (true, true) => {
            if let (Ok(local_time), Ok(incoming_time)) = (
                DateTime::parse_from_rfc3339(&local.updated_at),
                DateTime::parse_from_rfc3339(&incoming.updated_at),
            ) {
                if local_time != incoming_time {
                    return local_time > incoming_time;
                }
            }
            if local.deleted != incoming.deleted {
                return local.deleted;
            }
        }
        (false, false) => {}
    }
    local.updated_at > incoming.updated_at
        || (local.updated_at == incoming.updated_at &&
            local.content_html.trim().len() >= incoming.content_html.trim().len())
}

pub struct Database {
    conn: Mutex<Connection>,
}

impl Database {
    pub fn open(db_path: PathBuf) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let conn = Connection::open(db_path).map_err(|e| e.to_string())?;
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.init_schema()?;
        db.seed_default_section()?;
        Ok(db)
    }

    fn init_schema(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            CREATE TABLE IF NOT EXISTS sections (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                color TEXT NOT NULL,
                is_default INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                deleted INTEGER NOT NULL DEFAULT 0,
                deleted_at TEXT
            );

            CREATE TABLE IF NOT EXISTS notes (
                id TEXT PRIMARY KEY,
                section_id TEXT NOT NULL,
                date_iso TEXT NOT NULL,
                title TEXT NOT NULL,
                content_html TEXT NOT NULL,
                linked_event_json TEXT,
                sort_order INTEGER,
                sync_group_id TEXT,
                pinned INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                deleted INTEGER NOT NULL DEFAULT 0,
                deleted_at TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_notes_section_date ON notes(section_id, date_iso);

            CREATE TABLE IF NOT EXISTS purged_items (
                id TEXT NOT NULL,
                kind TEXT NOT NULL,
                PRIMARY KEY (id, kind)
            );

            CREATE TABLE IF NOT EXISTS oauth_tokens (
                provider TEXT PRIMARY KEY,
                access_token TEXT NOT NULL,
                refresh_token TEXT,
                expires_at INTEGER NOT NULL,
                user_email TEXT,
                user_name TEXT,
                user_avatar TEXT
            );

            CREATE TABLE IF NOT EXISTS oauth_config (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            ",
        )
        .map_err(|e| e.to_string())?;

        // Safe additive migrations for existing SQLite databases
        let _ = conn.execute("ALTER TABLE sections ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0", []);
        let _ = conn.execute("ALTER TABLE sections ADD COLUMN deleted_at TEXT", []);
        let _ = conn.execute("ALTER TABLE sections ADD COLUMN environment_id TEXT", []);
        let _ = conn.execute("ALTER TABLE notes ADD COLUMN deleted_at TEXT", []);
        let _ = conn.execute("ALTER TABLE notes ADD COLUMN sort_order INTEGER", []);
        let _ = conn.execute("ALTER TABLE notes ADD COLUMN sync_group_id TEXT", []);
        let _ = conn.execute("ALTER TABLE notes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0", []);
        let _ = conn.execute("ALTER TABLE notes ADD COLUMN environment_id TEXT", []);
        let _ = conn.execute("ALTER TABLE notes ADD COLUMN default_font_size INTEGER", []);
        let _ = conn.execute("ALTER TABLE notes ADD COLUMN default_font_family TEXT", []);
        let _ = conn.execute("ALTER TABLE notes ADD COLUMN default_line_height TEXT", []);

        let _ = conn.execute("ALTER TABLE notes ADD COLUMN calendar_cancelled_at TEXT", []);

        Ok(())
    }

    fn seed_default_section(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let exists: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sections WHERE id = 'giornata' OR is_default = 1",
                [],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if exists == 0 {
            let epoch = "1970-01-01T00:00:00.000Z";
            conn.execute(
                "INSERT INTO sections (id, name, color, is_default, sort_order, created_at, updated_at, deleted, deleted_at, environment_id)
                 VALUES (?1, ?2, ?3, 1, 0, ?4, ?4, 0, NULL, NULL)",
                params!["giornata", "Giornata", "slate", epoch],
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub fn list_sections(&self) -> Result<Vec<Section>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, color, is_default, sort_order, created_at, updated_at, deleted, deleted_at, environment_id
                 FROM sections ORDER BY is_default DESC, sort_order ASC, created_at ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(Section {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    color: row.get(2)?,
                    is_default: row.get::<_, i64>(3)? != 0,
                    sort_order: row.get(4)?,
                    created_at: row.get(5)?,
                    updated_at: row.get(6)?,
                    deleted: row.get::<_, i64>(7).unwrap_or(0) != 0,
                    deleted_at: row.get(8).ok().flatten(),
                    environment_id: row.get(9).ok().flatten(),
                })
            })
            .map_err(|e| e.to_string())?;

        let mut sections = Vec::new();
        for r in rows {
            sections.push(r.map_err(|e| e.to_string())?);
        }
        Ok(sections)
    }

    pub fn upsert_section(&self, section: &Section) -> Result<Section, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        Self::upsert_section_on(&conn, section)
    }

    fn upsert_section_on(conn: &rusqlite::Connection, section: &Section) -> Result<Section, String> {
        let is_pinned = section.is_default || section.id == "giornata";
        let deleted = if is_pinned { false } else { section.deleted };
        let deleted_at = if is_pinned {
            None
        } else {
            section.deleted_at.clone()
        };
        let env_id = if is_pinned {
            None
        } else {
            section.environment_id.clone()
        };
        conn.execute(
            "INSERT INTO sections (id, name, color, is_default, sort_order, created_at, updated_at, deleted, deleted_at, environment_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(id) DO UPDATE SET
               name = excluded.name,
               color = excluded.color,
               sort_order = excluded.sort_order,
               updated_at = excluded.updated_at,
               deleted = excluded.deleted,
               deleted_at = excluded.deleted_at,
               environment_id = excluded.environment_id",
            params![
                section.id,
                section.name,
                section.color,
                if is_pinned { 1 } else { 0 },
                if is_pinned { 0 } else { section.sort_order },
                section.created_at,
                section.updated_at,
                if deleted { 1 } else { 0 },
                deleted_at,
                env_id
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(Section {
            is_default: is_pinned,
            deleted,
            deleted_at,
            environment_id: env_id,
            ..section.clone()
        })
    }

    pub fn delete_section(&self, section_id: &str) -> Result<(), String> {
        if section_id == "giornata" {
            return Err("Non è possibile eliminare la sezione predefinita Giornata".to_string());
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE sections SET deleted = 1, deleted_at = ?1, updated_at = ?1 WHERE id = ?2 AND is_default = 0",
            params![now, section_id],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE notes SET deleted = 1, deleted_at = ?1, updated_at = ?1 WHERE section_id = ?2 AND deleted = 0",
            params![now, section_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn restore_section(&self, section_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let target_deleted_at: Option<String> = conn
            .query_row(
                "SELECT deleted_at FROM sections WHERE id = ?1",
                params![section_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .flatten();

        let now = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE sections SET deleted = 0, deleted_at = NULL, updated_at = ?1 WHERE id = ?2",
            params![now, section_id],
        )
        .map_err(|e| e.to_string())?;

        if let Some(del_at) = target_deleted_at {
            conn.execute(
                "UPDATE notes SET deleted = 0, deleted_at = NULL, updated_at = ?1 WHERE section_id = ?2 AND deleted = 1 AND deleted_at = ?3",
                params![now, section_id, del_at],
            )
            .map_err(|e| e.to_string())?;
        } else {
            conn.execute(
                "UPDATE notes SET deleted = 0, deleted_at = NULL, updated_at = ?1 WHERE section_id = ?2 AND deleted = 1",
                params![now, section_id],
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub fn permanently_delete_section(&self, section_id: &str) -> Result<(), String> {
        if section_id == "giornata" {
            return Ok(());
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT id FROM notes WHERE section_id = ?1")
            .map_err(|e| e.to_string())?;
        let note_ids: Vec<String> = stmt
            .query_map(params![section_id], |r| r.get(0))
            .map_err(|e| e.to_string())?
            .filter_map(Result::ok)
            .collect();
        drop(stmt);

        for nid in note_ids {
            conn.execute(
                "INSERT OR IGNORE INTO purged_items (id, kind) VALUES (?1, 'note')",
                params![nid],
            )
            .map_err(|e| e.to_string())?;
        }
        conn.execute(
            "INSERT OR IGNORE INTO purged_items (id, kind) VALUES (?1, 'section')",
            params![section_id],
        )
        .map_err(|e| e.to_string())?;

        conn.execute("DELETE FROM notes WHERE section_id = ?1", params![section_id])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM sections WHERE id = ?1", params![section_id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_notes(&self, include_deleted: bool) -> Result<Vec<Note>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let sql = if include_deleted {
            "SELECT id, section_id, date_iso, title, content_html, linked_event_json, sort_order, sync_group_id, created_at, updated_at, deleted, deleted_at, pinned, environment_id, default_font_size, default_font_family, default_line_height, calendar_cancelled_at
             FROM notes ORDER BY created_at DESC, id ASC"
        } else {
            "SELECT id, section_id, date_iso, title, content_html, linked_event_json, sort_order, sync_group_id, created_at, updated_at, deleted, deleted_at, pinned, environment_id, default_font_size, default_font_family, default_line_height, calendar_cancelled_at
             FROM notes WHERE deleted = 0 ORDER BY created_at DESC, id ASC"
        };
        let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                let linked_json: Option<String> = row.get(5)?;
                let linked_event: Option<CalendarEvent> = linked_json
                    .as_deref()
                    .and_then(|j| serde_json::from_str(j).ok());
                Ok(Note {
                    id: row.get(0)?,
                    section_id: row.get(1)?,
                    date_iso: row.get(2)?,
                    title: row.get(3)?,
                    content_html: row.get(4)?,
                    linked_event,
                    sort_order: row.get(6).ok().flatten(),
                    sync_group_id: row.get(7).ok().flatten(),
                    created_at: row.get(8)?,
                    updated_at: row.get(9)?,
                    deleted: row.get::<_, i64>(10)? != 0,
                    deleted_at: row.get(11).ok().flatten(),
                    pinned: row.get::<_, Option<i64>>(12).ok().flatten().unwrap_or(0) != 0,
                    environment_id: row.get(13).ok().flatten(),
                    default_font_size: row.get(14).ok().flatten(),
                    default_font_family: row.get(15).ok().flatten(),
                    default_line_height: row.get(16).ok().flatten(),
                    calendar_cancelled_at: row.get(17)?,
                })
            })
            .map_err(|e| e.to_string())?;

        let mut notes = Vec::new();
        for r in rows {
            notes.push(r.map_err(|e| e.to_string())?);
        }
        Ok(notes)
    }

    pub fn upsert_note(&self, note: &Note) -> Result<Note, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        Self::upsert_note_on(&conn, note)
    }

    fn upsert_note_on(conn: &rusqlite::Connection, note: &Note) -> Result<Note, String> {
        let linked_json = note
            .linked_event
            .as_ref()
            .and_then(|ev| serde_json::to_string(ev).ok());
        conn.execute(
            "INSERT INTO notes (id, section_id, date_iso, title, content_html, linked_event_json, sort_order, sync_group_id, created_at, updated_at, deleted, deleted_at, pinned, environment_id, default_font_size, default_font_family, default_line_height, calendar_cancelled_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
             ON CONFLICT(id) DO UPDATE SET
               section_id = excluded.section_id,
               date_iso = excluded.date_iso,
               title = excluded.title,
               content_html = excluded.content_html,
               linked_event_json = excluded.linked_event_json,
               sort_order = excluded.sort_order,
               sync_group_id = excluded.sync_group_id,
               updated_at = excluded.updated_at,
               deleted = excluded.deleted,
               deleted_at = excluded.deleted_at,
               pinned = excluded.pinned,
               environment_id = excluded.environment_id,
               default_font_size = excluded.default_font_size,
               default_font_family = excluded.default_font_family,
               default_line_height = excluded.default_line_height,
               calendar_cancelled_at = excluded.calendar_cancelled_at",
            params![
                note.id,
                note.section_id,
                note.date_iso,
                note.title,
                note.content_html,
                linked_json,
                note.sort_order,
                note.sync_group_id,
                note.created_at,
                note.updated_at,
                if note.deleted { 1 } else { 0 },
                note.deleted_at,
                if note.pinned { 1 } else { 0 },
                note.environment_id,
                note.default_font_size,
                note.default_font_family,
                note.default_line_height,
                note.calendar_cancelled_at
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(note.clone())
    }

    pub fn save_transferred_content(&self, section: Option<&Section>, notes: &[Note]) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        if let Some(section) = section {
            Self::upsert_section_on(&tx, section)?;
        }
        for note in notes {
            Self::upsert_note_on(&tx, note)?;
        }
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn soft_delete_note(&self, note_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE notes SET deleted = 1, deleted_at = ?1, updated_at = ?1 WHERE id = ?2",
            params![now, note_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn restore_note(&self, note_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let existing: Option<(String, String)> = conn
            .query_row(
                "SELECT section_id, updated_at FROM notes WHERE id = ?1",
                params![note_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        let Some((sec_id, updated_at)) = existing else {
            return Ok(());
        };

        let sec_active: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sections WHERE id = ?1 AND deleted = 0",
                params![sec_id],
                |r| r.get(0),
            )
            .unwrap_or(0);

        let target_sec = if sec_active > 0 {
            sec_id
        } else {
            "giornata".to_string()
        };
        let current_time = Utc::now();
        let now = DateTime::parse_from_rfc3339(&updated_at)
            .ok()
            .and_then(|previous| previous.checked_add_signed(chrono::Duration::milliseconds(1)))
            .map(|previous| current_time.max(previous.with_timezone(&Utc)))
            .unwrap_or(current_time)
            .to_rfc3339();
        conn.execute(
            "UPDATE notes SET section_id = ?1, deleted = 0, deleted_at = NULL, updated_at = ?2,
              linked_event_json = CASE
                WHEN calendar_cancelled_at IS NOT NULL AND json_valid(linked_event_json)
                THEN json_remove(json_set(linked_event_json, '$.id', 'local_' || id),
                     '$.calendarId', '$.calendarName', '$.calendarColor')
                ELSE linked_event_json END
              WHERE id = ?3",
            params![target_sec, now, note_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn permanently_delete_note(&self, note_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO purged_items (id, kind) VALUES (?1, 'note')",
            params![note_id],
        )
        .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM notes WHERE id = ?1", params![note_id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn empty_trash(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO purged_items (id, kind)
             SELECT id, 'section' FROM sections WHERE deleted = 1 AND is_default = 0 AND id != 'giornata'",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO purged_items (id, kind)
             SELECT id, 'note' FROM notes WHERE deleted = 1",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM notes WHERE deleted = 1", [])
            .map_err(|e| e.to_string())?;
        conn.execute(
            "DELETE FROM sections WHERE deleted = 1 AND is_default = 0 AND id != 'giornata'",
            [],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn purge_expired_trash(&self) -> Result<bool, String> {
        let cutoff = (Utc::now() - chrono::Duration::days(30)).to_rfc3339();
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO purged_items (id, kind)
             SELECT id, 'section' FROM sections
             WHERE deleted = 1 AND is_default = 0 AND id != 'giornata' AND COALESCE(deleted_at, updated_at) <= ?1",
            params![cutoff],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO purged_items (id, kind)
             SELECT id, 'note' FROM notes
             WHERE deleted = 1 AND COALESCE(deleted_at, updated_at) <= ?1",
            params![cutoff],
        )
        .map_err(|e| e.to_string())?;
        let del_notes = conn
            .execute(
                "DELETE FROM notes WHERE deleted = 1 AND COALESCE(deleted_at, updated_at) <= ?1",
                params![cutoff],
            )
            .map_err(|e| e.to_string())?;
        let del_secs = conn
            .execute(
                "DELETE FROM sections WHERE deleted = 1 AND is_default = 0 AND id != 'giornata' AND COALESCE(deleted_at, updated_at) <= ?1",
                params![cutoff],
            )
            .map_err(|e| e.to_string())?;
        Ok(del_notes > 0 || del_secs > 0)
    }

    pub fn list_purged_ids(&self) -> Result<(Vec<String>, Vec<String>), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT id, kind FROM purged_items")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| e.to_string())?;
        let mut secs = Vec::new();
        let mut notes = Vec::new();
        for row in rows {
            let (id, kind) = row.map_err(|e| e.to_string())?;
            if kind == "section" && id != "giornata" {
                secs.push(id);
            } else if kind == "note" {
                notes.push(id);
            }
        }
        Ok((secs, notes))
    }

    pub fn save_oauth_config(&self, cfg: &OAuthConfig) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let pairs = [
            ("google_client_id", cfg.google_client_id.trim()),
            ("google_client_secret", cfg.google_client_secret.trim()),
            ("microsoft_client_id", cfg.microsoft_client_id.trim()),
            ("oauth_worker_url", cfg.oauth_worker_url.trim()),
        ];
        for (k, v) in pairs {
            conn.execute(
                "INSERT INTO oauth_config (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![k, v],
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub fn load_oauth_config(&self) -> Result<OAuthConfig, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut cfg = OAuthConfig::default();
        let mut stmt = conn
            .prepare("SELECT key, value FROM oauth_config")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
            .map_err(|e| e.to_string())?;
        for r in rows {
            let (k, v) = r.map_err(|e| e.to_string())?;
            match k.as_str() {
                "google_client_id" => cfg.google_client_id = v,
                "google_client_secret" => cfg.google_client_secret = v,
                "microsoft_client_id" => cfg.microsoft_client_id = v,
                "oauth_worker_url" => cfg.oauth_worker_url = v,
                _ => {}
            }
        }
        Ok(cfg)
    }

    pub fn save_token(&self, token: &StoredToken) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO oauth_tokens (provider, access_token, refresh_token, expires_at, user_email, user_name, user_avatar)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(provider) DO UPDATE SET
               access_token = excluded.access_token,
               refresh_token = COALESCE(excluded.refresh_token, oauth_tokens.refresh_token),
               expires_at = excluded.expires_at,
               user_email = COALESCE(excluded.user_email, oauth_tokens.user_email),
               user_name = COALESCE(excluded.user_name, oauth_tokens.user_name),
               user_avatar = COALESCE(excluded.user_avatar, oauth_tokens.user_avatar)",
            params![
                token.provider,
                token.access_token,
                token.refresh_token,
                token.expires_at,
                token.user_email,
                token.user_name,
                token.user_avatar
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn get_token(&self, provider: &str) -> Result<Option<StoredToken>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT provider, access_token, refresh_token, expires_at, user_email, user_name, user_avatar
             FROM oauth_tokens WHERE provider = ?1",
            params![provider],
            |row| {
                Ok(StoredToken {
                    provider: row.get(0)?,
                    access_token: row.get(1)?,
                    refresh_token: row.get(2)?,
                    expires_at: row.get(3)?,
                    user_email: row.get(4)?,
                    user_name: row.get(5)?,
                    user_avatar: row.get(6)?,
                })
            },
        )
        .optional()
        .map_err(|e| e.to_string())
    }

    pub fn delete_token(&self, provider: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM oauth_tokens WHERE provider = ?1", params![provider])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn get_auth_status(&self) -> Result<AuthStatus, String> {
        let google_tok = self.get_token("google")?;
        let ms_tok = self.get_token("microsoft")?;
        Ok(AuthStatus {
            google: match google_tok {
                Some(t) => ProviderAccount {
                    connected: true,
                    email: t.user_email,
                    name: t.user_name,
                    avatar_url: t.user_avatar,
                },
                None => ProviderAccount {
                    connected: false,
                    email: None,
                    name: None,
                    avatar_url: None,
                },
            },
            microsoft: match ms_tok {
                Some(t) => ProviderAccount {
                    connected: true,
                    email: t.user_email,
                    name: t.user_name,
                    avatar_url: t.user_avatar,
                },
                None => ProviderAccount {
                    connected: false,
                    email: None,
                    name: None,
                    avatar_url: None,
                },
            },
        })
    }

    pub fn load_ui_settings(&self) -> Result<Option<serde_json::Value>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let raw: Option<String> = conn
            .query_row(
                "SELECT value FROM oauth_config WHERE key = 'ui_settings_json'",
                [],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        match raw {
            Some(s) => Ok(serde_json::from_str(&s).ok()),
            None => Ok(None),
        }
    }

    pub fn save_ui_settings(&self, settings: &serde_json::Value) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let raw = serde_json::to_string(settings).map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO oauth_config (key, value) VALUES ('ui_settings_json', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![raw],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn build_snapshot(&self) -> Result<SyncSnapshot, String> {
        let sections = self.list_sections()?;
        let notes = self.list_notes(true)?;
        let (purged_section_ids, purged_note_ids) = self.list_purged_ids()?;
        let ui_settings = self.load_ui_settings().ok().flatten();
        Ok(SyncSnapshot {
            version: 3,
            synced_at: Utc::now().to_rfc3339(),
            sections,
            notes,
            purged_section_ids,
            purged_note_ids,
            ui_settings,
        })
    }

    pub fn snapshot_fingerprint(snapshot: &SyncSnapshot) -> Result<String, String> {
        let mut stable = snapshot.clone();
        stable.synced_at.clear();
        stable.notes.sort_by(|a, b| a.id.cmp(&b.id));
        stable.sections.sort_by(|a, b| a.id.cmp(&b.id));
        stable.purged_note_ids.sort();
        stable.purged_section_ids.sort();
        let data = serde_json::to_vec(&stable).map_err(|e| e.to_string())?;
        Ok(format!("{:x}", Sha256::digest(data)))
    }

    pub fn remember_drive_snapshot(&self, snapshot: &SyncSnapshot) -> Result<(), String> {
        let hash = Self::snapshot_fingerprint(snapshot)?;
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO oauth_config (key, value) VALUES ('drive_snapshot_hash', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![hash],
        ).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn has_pending_drive_changes(&self) -> Result<bool, String> {
        let stored_hash: Option<String> = {
            let conn = self.conn.lock().map_err(|e| e.to_string())?;
            conn.query_row(
                "SELECT value FROM oauth_config WHERE key = 'drive_snapshot_hash'",
                [],
                |row| row.get(0),
            ).optional().map_err(|e| e.to_string())?
        };
        let snapshot = self.build_snapshot()?;
        match stored_hash {
            Some(hash) => Ok(Self::snapshot_fingerprint(&snapshot)? != hash),
            None => Ok(!snapshot.notes.is_empty() || snapshot.sections.iter().any(|s| !s.is_default)
                || snapshot.ui_settings.is_some() || !snapshot.purged_note_ids.is_empty()
                || !snapshot.purged_section_ids.is_empty()),
        }
    }

    /// Merges remote Google Drive snapshot(s) into local SQLite using last-write-wins by updated_at
    /// while respecting permanent deletion tombstones and UI settings.
    pub fn merge_remote_snapshot(&self, remote: &SyncSnapshot) -> Result<SyncSnapshot, String> {
        {
            let conn = self.conn.lock().map_err(|e| e.to_string())?;
            for sec_id in &remote.purged_section_ids {
                if sec_id != "giornata" && !sec_id.is_empty() {
                    conn.execute(
                        "INSERT OR IGNORE INTO purged_items (id, kind) VALUES (?1, 'section')",
                        params![sec_id],
                    )
                    .map_err(|e| e.to_string())?;
                    conn.execute("DELETE FROM notes WHERE section_id = ?1", params![sec_id])
                        .map_err(|e| e.to_string())?;
                    conn.execute(
                        "DELETE FROM sections WHERE id = ?1 AND is_default = 0",
                        params![sec_id],
                    )
                    .map_err(|e| e.to_string())?;
                }
            }
            for note_id in &remote.purged_note_ids {
                if !note_id.is_empty() {
                    conn.execute(
                        "INSERT OR IGNORE INTO purged_items (id, kind) VALUES (?1, 'note')",
                        params![note_id],
                    )
                    .map_err(|e| e.to_string())?;
                    conn.execute("DELETE FROM notes WHERE id = ?1", params![note_id])
                        .map_err(|e| e.to_string())?;
                }
            }
        }

        let (purged_secs, purged_notes) = self.list_purged_ids()?;
        let purged_sec_set: HashSet<String> = purged_secs.into_iter().collect();
        let purged_note_set: HashSet<String> = purged_notes.into_iter().collect();

        let local_sections = self.list_sections()?;
        let mut sec_map: HashMap<String, Section> = local_sections
            .into_iter()
            .map(|s| (s.id.clone(), s))
            .collect();

        for r_sec in &remote.sections {
            if purged_sec_set.contains(&r_sec.id) {
                continue;
            }
            match sec_map.get(&r_sec.id) {
                Some(l_sec) if l_sec.updated_at >= r_sec.updated_at => {}
                _ => {
                    let saved = self.upsert_section(r_sec)?;
                    sec_map.insert(saved.id.clone(), saved);
                }
            }
        }

        let local_notes = self.list_notes(true)?;
        let mut note_map: HashMap<String, Note> = local_notes
            .into_iter()
            .map(|n| (n.id.clone(), n))
            .collect();

        for r_note in &remote.notes {
            if purged_note_set.contains(&r_note.id) || purged_sec_set.contains(&r_note.section_id) {
                continue;
            }
            if note_map.get(&r_note.id).is_some_and(|local| keep_local_note(local, r_note)) {
                continue;
            }
            self.upsert_note(r_note)?;
            note_map.insert(r_note.id.clone(), r_note.clone());
        }

        if let Some(ref remote_ui) = remote.ui_settings {
            let local_ui = self.load_ui_settings()?;
            let timestamp = |value: &serde_json::Value| {
                value.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("").to_owned()
            };
            let (preferred, alternate) = match local_ui.as_ref() {
                Some(local) if timestamp(local) > timestamp(remote_ui) => (local, Some(remote_ui)),
                other => (remote_ui, other),
            };
            let mut merged = preferred.clone();
            if let (Some(environments), Some(alternate_environments)) = (
                merged.get_mut("environments").and_then(|value| value.as_array_mut()),
                alternate.and_then(|value| value.get("environments")).and_then(|value| value.as_array()),
            ) {
                let by_id: HashMap<_, _> = alternate_environments.iter()
                    .filter_map(|environment| Some((environment.get("id")?.as_str()?, environment)))
                    .collect();
                for environment in environments {
                    let Some(alternate_env) = environment.get("id").and_then(|id| id.as_str())
                        .and_then(|id| by_id.get(id)) else { continue };
                    let Some(preferences) = alternate_env.get("preferences").filter(|value| value.is_object())
                        else { continue };
                    let alternate_time = alternate_env.get("preferencesUpdatedAt");
                    let alternate_stamp = alternate_time.and_then(|value| value.as_str()).unwrap_or("");
                    let current_stamp = environment.get("preferencesUpdatedAt")
                        .and_then(|value| value.as_str()).unwrap_or("");
                    if environment.get("preferences").is_some() && alternate_stamp <= current_stamp {
                        continue;
                    }
                    if let Some(fields) = environment.as_object_mut() {
                        fields.insert("preferences".to_string(), preferences.clone());
                        if let Some(time) = alternate_time {
                            fields.insert("preferencesUpdatedAt".to_string(), time.clone());
                        }
                    }
                }
            }
            let local_ai = local_ui.as_ref().and_then(|local| local.get("aiPreferences"))
                .filter(|value| value.is_object());
            let remote_ai = remote_ui.get("aiPreferences").filter(|value| value.is_object());
            let ai = match (local_ai, remote_ai) {
                (Some(local), Some(remote)) if timestamp(local) > timestamp(remote) => Some(local),
                (_, Some(remote)) => Some(remote),
                (local, None) => local,
            };
            if let (Some(settings), Some(ai)) = (merged.as_object_mut(), ai) {
                settings.insert("aiPreferences".to_string(), ai.clone());
            }
            if local_ui.as_ref() != Some(&merged) {
                self.save_ui_settings(&merged)?;
            }
        }

        self.build_snapshot()
    }

    /// Replaces local SQLite contents with the authoritative remote Google Drive snapshot (force-pull).
    pub fn replace_with_remote_snapshot(&self, remote: &SyncSnapshot) -> Result<SyncSnapshot, String> {
        {
            let conn = self.conn.lock().map_err(|e| e.to_string())?;
            conn.execute("DELETE FROM notes", [])
                .map_err(|e| e.to_string())?;
            conn.execute("DELETE FROM sections", [])
                .map_err(|e| e.to_string())?;
            conn.execute("DELETE FROM purged_items", [])
                .map_err(|e| e.to_string())?;

            for sec_id in &remote.purged_section_ids {
                if sec_id != "giornata" && !sec_id.is_empty() {
                    conn.execute(
                        "INSERT OR IGNORE INTO purged_items (id, kind) VALUES (?1, 'section')",
                        params![sec_id],
                    )
                    .map_err(|e| e.to_string())?;
                }
            }
            for note_id in &remote.purged_note_ids {
                if !note_id.is_empty() {
                    conn.execute(
                        "INSERT OR IGNORE INTO purged_items (id, kind) VALUES (?1, 'note')",
                        params![note_id],
                    )
                    .map_err(|e| e.to_string())?;
                }
            }
        }

        let purged_sec_set: HashSet<String> = remote.purged_section_ids.iter().cloned().collect();
        let purged_note_set: HashSet<String> = remote.purged_note_ids.iter().cloned().collect();

        for r_sec in &remote.sections {
            if purged_sec_set.contains(&r_sec.id) && r_sec.id != "giornata" {
                continue;
            }
            self.upsert_section(r_sec)?;
        }

        self.seed_default_section()?;

        for r_note in &remote.notes {
            if purged_note_set.contains(&r_note.id) || purged_sec_set.contains(&r_note.section_id) {
                continue;
            }
            self.upsert_note(r_note)?;
        }

        if let Some(ref r_ui) = remote.ui_settings {
            let _ = self.save_ui_settings(r_ui);
        }

        self.build_snapshot()
    }
}
