use crate::db::Database;
use crate::models::StoredToken;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use chrono::Utc;
use rand::RngCore;
use reqwest::Client;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::sync::OnceLock;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use url::Url;

const GOOGLE_AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL: &str = "https://www.googleapis.com/oauth2/v3/userinfo";

const DEFAULT_GOOGLE_CLIENT_ID: &str =
    "373246705745-6orft54279bn4n01uqvtfac5ql6qkend.apps.googleusercontent.com";
const DEFAULT_OAUTH_WORKER_URL: &str = "https://giorno-oauth-worker.alesplat98.workers.dev";
const WORKER_SESSION_PREFIX: &str = "worker:";

const MS_AUTH_URL: &str = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
const MS_TOKEN_URL: &str = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
const MS_ME_URL: &str = "https://graph.microsoft.com/v1.0/me";

fn oauth_http_client() -> Result<&'static Client, String> {
    static CLIENT: OnceLock<Client> = OnceLock::new();
    if let Some(c) = CLIENT.get() {
        return Ok(c);
    }
    let built = Client::builder()
        .timeout(std::time::Duration::from_secs(25))
        .build()
        .map_err(|e| e.to_string())?;
    let _ = CLIENT.set(built);
    CLIENT.get().ok_or_else(|| "Impossibile inizializzare il client HTTP OAuth.".to_string())
}

fn provider_refresh_lock(provider: &str) -> &'static tokio::sync::Mutex<()> {
    static GOOGLE_LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    static MS_LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    static OTHER_LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    match provider {
        "google" => GOOGLE_LOCK.get_or_init(|| tokio::sync::Mutex::new(())),
        "microsoft" => MS_LOCK.get_or_init(|| tokio::sync::Mutex::new(())),
        _ => OTHER_LOCK.get_or_init(|| tokio::sync::Mutex::new(())),
    }
}

fn resolve_google_client_id(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        DEFAULT_GOOGLE_CLIENT_ID.to_string()
    } else {
        trimmed.to_string()
    }
}

fn validate_worker_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    let parsed = Url::parse(trimmed)
        .map_err(|_| "URL Worker OAuth non valido.".to_string())?;
    let is_local_http = parsed.scheme() == "http"
        && matches!(parsed.host_str(), Some("localhost" | "127.0.0.1"));
    if parsed.scheme() != "https" && !is_local_http {
        return Err("URL Worker OAuth non valido: deve usare https://.".to_string());
    }
    Ok(trimmed.to_string())
}

fn resolve_oauth_worker_url(raw: &str, client_id: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        if client_id == DEFAULT_GOOGLE_CLIENT_ID {
            Ok(DEFAULT_OAUTH_WORKER_URL.to_string())
        } else {
            Ok(String::new())
        }
    } else {
        validate_worker_url(trimmed)
    }
}

fn escape_html(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

fn generate_pkce() -> (String, String) {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    let verifier = URL_SAFE_NO_PAD.encode(bytes);
    let mut hasher = Sha256::new();
    hasher.update(verifier.as_bytes());
    let challenge = URL_SAFE_NO_PAD.encode(hasher.finalize());
    (verifier, challenge)
}

fn generate_state() -> String {
    let mut bytes = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

async fn write_http_response(
    stream: &mut tokio::net::TcpStream,
    status_line: &str,
    html: &str,
) {
    let resp = format!(
        "{status_line}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        html.len(),
        html
    );
    let _ = stream.write_all(resp.as_bytes()).await;
    let _ = stream.flush().await;
    let _ = stream.shutdown().await;
}

async fn wait_for_oauth_callback(
    listener: TcpListener,
    expected_state: &str,
) -> Result<String, String> {
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(180);

    loop {
        let (mut stream, _) = tokio::time::timeout_at(deadline, listener.accept())
            .await
            .map_err(|_| "Timeout: accesso OAuth non completato entro 3 minuti.".to_string())?
            .map_err(|e| format!("Errore connessione loopback OAuth: {e}"))?;

        let mut raw_buf: Vec<u8> = Vec::with_capacity(4096);
        let mut chunk = [0u8; 2048];
        let read_deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
        while raw_buf.len() < 16384 {
            match tokio::time::timeout_at(read_deadline, stream.read(&mut chunk)).await {
                Ok(Ok(0)) => break,
                Ok(Ok(n)) => {
                    raw_buf.extend_from_slice(&chunk[..n]);
                    if raw_buf.windows(4).any(|w| w == b"\r\n\r\n") {
                        break;
                    }
                }
                _ => break,
            }
        }
        if raw_buf.is_empty() {
            continue;
        }

        let request = String::from_utf8_lossy(&raw_buf);
        let first_line = request.lines().next().unwrap_or("");
        let path = first_line.split_whitespace().nth(1).unwrap_or("/");
        let full_url = format!("http://127.0.0.1{path}");
        let Ok(parsed) = Url::parse(&full_url) else {
            write_http_response(&mut stream, "HTTP/1.1 400 Bad Request", "").await;
            continue;
        };

        // Ignore unrelated browser requests such as /favicon.ico
        if parsed.path() != "/callback" {
            let not_found = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
            let _ = stream.write_all(not_found.as_bytes()).await;
            let _ = stream.flush().await;
            let _ = stream.shutdown().await;
            continue;
        }

        let mut code: Option<String> = None;
        let mut state: Option<String> = None;
        let mut error: Option<String> = None;

        for (k, v) in parsed.query_pairs() {
            match k.as_ref() {
                "code" => code = Some(v.into_owned()),
                "state" => state = Some(v.into_owned()),
                "error" => error = Some(v.into_owned()),
                _ => {}
            }
        }

        if let Some(err) = error {
            let safe_err = escape_html(&err);
            let html = format!(
                "<!doctype html><html lang='it'><body style='font-family:Segoe UI,sans-serif;background:#F2F5F1;color:#1E2320;display:flex;align-items:center;justify-content:center;height:100vh;margin:0'><div style='background:#fff;padding:32px 40px;border-radius:24px;box-shadow:0 4px 24px rgba(0,0,0,.06);text-align:center'><h2>Accesso annullato</h2><p>Errore: {safe_err}. Puoi chiudere questa scheda.</p></div></body></html>"
            );
            write_http_response(&mut stream, "HTTP/1.1 200 OK", &html).await;
            return Err(format!("Autorizzazione negata: {err}"));
        }

        if state.as_deref() != Some(expected_state) {
            let html = "<!doctype html><html lang='it'><body style='font-family:Segoe UI,sans-serif;background:#F2F5F1;color:#1E2320;display:flex;align-items:center;justify-content:center;height:100vh;margin:0'><div style='background:#fff;padding:32px 40px;border-radius:24px;box-shadow:0 4px 24px rgba(0,0,0,.06);text-align:center'><h2>Verifica di sicurezza non valida</h2><p>Puoi chiudere questa scheda e riprovare dall'app <strong>myLife</strong>.</p></div></body></html>";
            write_http_response(&mut stream, "HTTP/1.1 400 Bad Request", html).await;
            return Err("Verifica di sicurezza (state OAuth) non corrispondente.".to_string());
        }

        if let Some(c) = code {
            let html = "<!doctype html><html lang='it'><body style='font-family:Segoe UI,sans-serif;background:#F2F5F1;color:#1E2320;display:flex;align-items:center;justify-content:center;height:100vh;margin:0'><div style='background:#fff;padding:32px 40px;border-radius:24px;box-shadow:0 4px 24px rgba(0,0,0,.06);text-align:center'><h2 style='color:#3E6A58;margin-top:0'>Accesso completato</h2><p>Puoi chiudere questa finestra del browser e tornare all'app <strong>myLife</strong>.</p></div></body></html>";
            write_http_response(&mut stream, "HTTP/1.1 200 OK", html).await;
            return Ok(c);
        }

        let html = "<!doctype html><html lang='it'><body style='font-family:Segoe UI,sans-serif;background:#F2F5F1;color:#1E2320;display:flex;align-items:center;justify-content:center;height:100vh;margin:0'><div style='background:#fff;padding:32px 40px;border-radius:24px;box-shadow:0 4px 24px rgba(0,0,0,.06);text-align:center'><h2>Accesso incompleto</h2><p>Nessun codice di autorizzazione ricevuto. Puoi chiudere questa scheda.</p></div></body></html>";
        write_http_response(&mut stream, "HTTP/1.1 400 Bad Request", html).await;
        return Err("Nessun codice di autorizzazione ricevuto.".to_string());
    }
}

#[derive(Deserialize)]
struct OAuthTokenResponse {
    access_token: String,
    refresh_token: Option<String>,
    expires_in: Option<i64>,
}

#[derive(Deserialize)]
struct WorkerTokenResponse {
    access_token: String,
    expires_in: Option<i64>,
    encrypted_session: Option<String>,
}

#[derive(Deserialize)]
struct GoogleUserInfo {
    email: Option<String>,
    name: Option<String>,
    picture: Option<String>,
}

#[derive(Deserialize)]
struct MicrosoftMe {
    #[serde(rename = "displayName")]
    display_name: Option<String>,
    mail: Option<String>,
    #[serde(rename = "userPrincipalName")]
    user_principal_name: Option<String>,
}

pub async fn login_google(db: &Database) -> Result<StoredToken, String> {
    let cfg = db.load_oauth_config()?;
    let client_id = resolve_google_client_id(&cfg.google_client_id);
    let client_secret = cfg.google_client_secret.trim().to_string();
    let worker_url = resolve_oauth_worker_url(&cfg.oauth_worker_url, &client_id)?;
    let use_worker = client_secret.is_empty() && !worker_url.is_empty();

    let listener = if use_worker {
        match TcpListener::bind("127.0.0.1:14285").await {
            Ok(l) => l,
            Err(_) => TcpListener::bind("127.0.0.1:0")
                .await
                .map_err(|e| format!("Impossibile avviare il server locale OAuth: {e}"))?,
        }
    } else {
        TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| format!("Impossibile avviare il server locale OAuth: {e}"))?
    };
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect_uri = format!("http://127.0.0.1:{port}/callback");

    let (verifier, challenge) = generate_pkce();
    let state = generate_state();

    let mut auth_url = Url::parse(GOOGLE_AUTH_URL).map_err(|e| e.to_string())?;
    auth_url
        .query_pairs_mut()
        .append_pair("client_id", &client_id)
        .append_pair("redirect_uri", &redirect_uri)
        .append_pair("response_type", "code")
        .append_pair(
            "scope",
            "openid email profile https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/calendar.readonly",
        )
        .append_pair("include_granted_scopes", "true")
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("access_type", "offline")
        .append_pair("prompt", "consent")
        .append_pair("state", &state);

    opener::open(auth_url.as_str())
        .map_err(|e| format!("Impossibile aprire il browser per l'accesso Google: {e}"))?;

    let code = wait_for_oauth_callback(listener, &state).await?;
    let client = oauth_http_client()?;

    let (access_token, refresh_token, expires_in) = if use_worker {
        let token_res = client
            .post(format!("{worker_url}/oauth/exchange"))
            .header("X-MyLife-Client", "desktop")
            .json(&serde_json::json!({
                "code": code,
                "redirect_uri": redirect_uri,
                "code_verifier": verifier,
            }))
            .send()
            .await
            .map_err(|e| format!("Errore scambio token Google tramite Worker: {e}"))?;

        if !token_res.status().is_success() {
            let err_body = token_res.text().await.unwrap_or_default();
            return Err(format!("Scambio token Google fallito: {err_body}"));
        }

        let parsed: WorkerTokenResponse = token_res
            .json()
            .await
            .map_err(|e| format!("Risposta token Worker non valida: {e}"))?;

        (
            parsed.access_token,
            parsed
                .encrypted_session
                .map(|s| format!("{WORKER_SESSION_PREFIX}{s}")),
            parsed.expires_in,
        )
    } else {
        let mut form = vec![
            ("client_id", client_id),
            ("code", code),
            ("code_verifier", verifier),
            ("grant_type", "authorization_code".to_string()),
            ("redirect_uri", redirect_uri),
        ];
        if !client_secret.is_empty() {
            form.push(("client_secret", client_secret));
        }

        let token_res = client
            .post(GOOGLE_TOKEN_URL)
            .form(&form)
            .send()
            .await
            .map_err(|e| format!("Errore scambio token Google: {e}"))?;

        if !token_res.status().is_success() {
            let err_body = token_res.text().await.unwrap_or_default();
            return Err(format!("Scambio token Google fallito: {err_body}"));
        }

        let parsed: OAuthTokenResponse = token_res
            .json()
            .await
            .map_err(|e| format!("Risposta token Google non valida: {e}"))?;
        (parsed.access_token, parsed.refresh_token, parsed.expires_in)
    };

    let profile = match client
        .get(GOOGLE_USERINFO_URL)
        .bearer_auth(&access_token)
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r.json::<GoogleUserInfo>().await.ok(),
        _ => None,
    };

    let expires_at = Utc::now().timestamp() + expires_in.unwrap_or(3600).max(60) - 60;
    let stored = StoredToken {
        provider: "google".to_string(),
        access_token,
        refresh_token,
        expires_at,
        user_email: profile.as_ref().and_then(|p| p.email.clone()),
        user_name: profile.as_ref().and_then(|p| p.name.clone()),
        user_avatar: profile.as_ref().and_then(|p| p.picture.clone()),
    };

    db.save_token(&stored)?;
    Ok(stored)
}

pub async fn login_microsoft(db: &Database) -> Result<StoredToken, String> {
    let cfg = db.load_oauth_config()?;
    if cfg.microsoft_client_id.trim().is_empty() {
        return Err(
            "Inserisci prima il tuo Microsoft Azure Client ID nelle Impostazioni OAuth."
                .to_string(),
        );
    }

    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("Impossibile avviare il server locale OAuth: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect_uri = format!("http://127.0.0.1:{port}/callback");

    let (verifier, challenge) = generate_pkce();
    let state = generate_state();

    let mut auth_url = Url::parse(MS_AUTH_URL).map_err(|e| e.to_string())?;
    auth_url
        .query_pairs_mut()
        .append_pair("client_id", cfg.microsoft_client_id.trim())
        .append_pair("redirect_uri", &redirect_uri)
        .append_pair("response_type", "code")
        .append_pair("scope", "openid profile email offline_access User.Read Calendars.Read")
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("response_mode", "query")
        .append_pair("state", &state);

    opener::open(auth_url.as_str())
        .map_err(|e| format!("Impossibile aprire il browser per l'accesso Microsoft: {e}"))?;

    let code = wait_for_oauth_callback(listener, &state).await?;

    let client = oauth_http_client()?;
    let form = [
        ("client_id", cfg.microsoft_client_id.trim().to_string()),
        ("code", code),
        ("code_verifier", verifier),
        ("grant_type", "authorization_code".to_string()),
        ("redirect_uri", redirect_uri),
    ];

    let token_res = client
        .post(MS_TOKEN_URL)
        .form(&form)
        .send()
        .await
        .map_err(|e| format!("Errore scambio token Microsoft: {e}"))?;

    if !token_res.status().is_success() {
        let err_body = token_res.text().await.unwrap_or_default();
        return Err(format!("Scambio token Microsoft fallito: {err_body}"));
    }

    let parsed: OAuthTokenResponse = token_res
        .json()
        .await
        .map_err(|e| format!("Risposta token Microsoft non valida: {e}"))?;

    let profile = match client
        .get(MS_ME_URL)
        .bearer_auth(&parsed.access_token)
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r.json::<MicrosoftMe>().await.ok(),
        _ => None,
    };

    let expires_at = Utc::now().timestamp() + parsed.expires_in.unwrap_or(3600).max(60) - 60;
    let stored = StoredToken {
        provider: "microsoft".to_string(),
        access_token: parsed.access_token,
        refresh_token: parsed.refresh_token,
        expires_at,
        user_email: profile
            .as_ref()
            .and_then(|p| p.mail.clone().or_else(|| p.user_principal_name.clone())),
        user_name: profile.as_ref().and_then(|p| p.display_name.clone()),
        user_avatar: None,
    };

    db.save_token(&stored)?;
    Ok(stored)
}

pub fn get_worker_session(db: &Database) -> Result<Option<String>, String> {
    let Some(token) = db.get_token("google")? else {
        return Ok(None);
    };
    let Some(rt) = token.refresh_token else {
        return Ok(None);
    };
    Ok(rt.strip_prefix(WORKER_SESSION_PREFIX).map(|s| s.to_string()))
}

pub async fn ensure_valid_access_token(db: &Database, provider: &str) -> Result<String, String> {
    access_token(db, provider, false).await
}

pub async fn refresh_google_access_token(db: &Database) -> Result<String, String> {
    access_token(db, "google", true).await
}

pub async fn refresh_microsoft_access_token(db: &Database) -> Result<String, String> {
    access_token(db, "microsoft", true).await
}

async fn access_token(db: &Database, provider: &str, force: bool) -> Result<String, String> {
    let initial = db
        .get_token(provider)?
        .ok_or_else(|| format!("GIORNO_AUTH_EXPIRED: Account {provider} non connesso."))?;

    if !force && Utc::now().timestamp() < initial.expires_at {
        return Ok(initial.access_token);
    }
    let initial_access_token = initial.access_token;

    let _guard = provider_refresh_lock(provider).lock().await;

    let token = db
        .get_token(provider)?
        .ok_or_else(|| format!("GIORNO_AUTH_EXPIRED: Account {provider} non connesso."))?;

    // If another concurrent caller already refreshed the token while we waited for the lock, reuse it.
    if Utc::now().timestamp() < token.expires_at
        && (!force || token.access_token != initial_access_token)
    {
        return Ok(token.access_token);
    }

    let refresh_token = token
        .refresh_token
        .clone()
        .ok_or_else(|| format!("GIORNO_AUTH_EXPIRED: Sessione {provider} scaduta."))?;

    let cfg = db.load_oauth_config()?;
    let client = oauth_http_client()?;

    if provider == "google" {
        if let Some(encrypted_session) = refresh_token.strip_prefix(WORKER_SESSION_PREFIX) {
            let client_id = resolve_google_client_id(&cfg.google_client_id);
            let worker_url = resolve_oauth_worker_url(&cfg.oauth_worker_url, &client_id)?;
            if worker_url.is_empty() {
                return Err("GIORNO_AUTH_EXPIRED: Worker OAuth non configurato per il rinnovo sessione.".into());
            }
            let res = client
                .post(format!("{worker_url}/oauth/refresh"))
                .header("X-MyLife-Client", "desktop")
                .json(&serde_json::json!({
                    "encrypted_session": encrypted_session,
                }))
                .send()
                .await
                .map_err(|_| drive_temporary_error(None))?;
            let res = check_google_refresh_response(res).await?;

            let parsed: WorkerTokenResponse = res.json().await.map_err(|e| e.to_string())?;
            let next_refresh = parsed
                .encrypted_session
                .map(|s| format!("{WORKER_SESSION_PREFIX}{s}"))
                .or(token.refresh_token);
            let updated = StoredToken {
                provider: provider.to_string(),
                access_token: parsed.access_token.clone(),
                refresh_token: next_refresh,
                expires_at: Utc::now().timestamp() + parsed.expires_in.unwrap_or(3600).max(60) - 60,
                user_email: token.user_email,
                user_name: token.user_name,
                user_avatar: token.user_avatar,
            };
            db.save_token(&updated)?;
            return Ok(parsed.access_token);
        }
    }

    let (token_url, form) = match provider {
        "google" => {
            let mut f = vec![
                ("client_id", resolve_google_client_id(&cfg.google_client_id)),
                ("refresh_token", refresh_token),
                ("grant_type", "refresh_token".to_string()),
            ];
            if !cfg.google_client_secret.trim().is_empty() {
                f.push(("client_secret", cfg.google_client_secret.trim().to_string()));
            }
            (GOOGLE_TOKEN_URL, f)
        }
        "microsoft" => (
            MS_TOKEN_URL,
            vec![
                ("client_id", cfg.microsoft_client_id.trim().to_string()),
                ("refresh_token", refresh_token),
                ("grant_type", "refresh_token".to_string()),
                ("scope", "openid profile email offline_access User.Read Calendars.Read".to_string()),
            ],
        ),
        _ => return Err(format!("Provider sconosciuto: {provider}")),
    };

    let res = client
        .post(token_url)
        .form(&form)
        .send()
        .await
        .map_err(|e| {
            if provider == "google" {
                drive_temporary_error(None)
            } else {
                format!("Errore di rete durante il rinnovo sessione {provider}: {e}")
            }
        })?;
    let res = if provider == "google" {
        check_google_refresh_response(res).await?
    } else {
        check_microsoft_refresh_response(res).await?
    };

    let parsed: OAuthTokenResponse = res.json().await.map_err(|e| e.to_string())?;
    let updated = StoredToken {
        provider: provider.to_string(),
        access_token: parsed.access_token.clone(),
        refresh_token: parsed.refresh_token.or(token.refresh_token),
        expires_at: Utc::now().timestamp() + parsed.expires_in.unwrap_or(3600).max(60) - 60,
        user_email: token.user_email,
        user_name: token.user_name,
        user_avatar: token.user_avatar,
    };
    db.save_token(&updated)?;
    Ok(parsed.access_token)
}

pub(crate) fn drive_temporary_error(response: Option<&reqwest::Response>) -> String {
    let retry_after_ms = response
        .and_then(|res| res.headers().get("retry-after"))
        .and_then(|value| value.to_str().ok())
        .and_then(|value| {
            value.parse::<u64>().ok().map(|seconds| seconds.saturating_mul(1000)).or_else(|| {
                chrono::DateTime::parse_from_rfc2822(value).ok().map(|date| {
                    (date.timestamp_millis() - Utc::now().timestamp_millis()).max(0) as u64
                })
            })
        })
        .unwrap_or(0);
    format!("MYLIFE_DRIVE_TEMPORARY:{retry_after_ms}")
}

async fn check_microsoft_refresh_response(res: reqwest::Response) -> Result<reqwest::Response, String> {
    let status = res.status().as_u16();
    if res.status().is_success() {
        return Ok(res);
    }
    let body = res.text().await.unwrap_or_default().to_lowercase();
    if status == 401
        || ["invalid_grant", "interaction_required", "consent_required", "login_required"]
            .iter()
            .any(|code| body.contains(*code))
    {
        return Err("GIORNO_AUTH_EXPIRED: Sessione Microsoft scaduta.".into());
    }
    Err(format!("Rinnovo token Microsoft fallito (HTTP {status})."))
}

async fn check_google_refresh_response(res: reqwest::Response) -> Result<reqwest::Response, String> {
    let status = res.status().as_u16();
    if res.status().is_success() {
        return Ok(res);
    }
    let temporary = drive_temporary_error(Some(&res));
    let body = res.text().await.unwrap_or_default().to_lowercase();
    if matches!(status, 408 | 429 | 500..=599)
        || ["temporarily_unavailable", "server_error", "rate limit"].iter().any(|code| body.contains(*code))
    {
        return Err(temporary);
    }
    if ["invalid_grant", "missing_session", "invalid_session", "expired or revoked",
        "nessuna sessione salvata", "sessione cifrata non valida", "refresh token mancante"]
        .iter().any(|code| body.contains(*code))
    {
        return Err("GIORNO_AUTH_EXPIRED: Sessione Google non valida.".into());
    }
    if body.contains("invalid_scope") {
        return Err("MYLIFE_DRIVE_PERMISSION".into());
    }
    if status == 401 && !body.contains("invalid_client") {
        return Err("GIORNO_AUTH_EXPIRED: Sessione Google non valida.".into());
    }
    Err(format!("Il servizio di accesso Google Drive ha rifiutato il rinnovo (HTTP {status})."))
}
