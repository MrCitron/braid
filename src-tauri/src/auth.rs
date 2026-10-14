use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    time::timeout,
};

use crate::{
    config::*,
    error::{coded, coded_with},
    settings,
};

const LOGIN_TIMEOUT: Duration = Duration::from_secs(300);
/// Refresh the token this long before it actually expires.
const EXPIRY_MARGIN_SECS: u64 = 60;

#[derive(Serialize, Deserialize)]
struct StoredTokens {
    /// Application the tokens were issued to: refreshing them must use the same one.
    #[serde(default)]
    client_id: String,
    access_token: String,
    refresh_token: Option<String>,
    expires_at: u64,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    refresh_token: Option<String>,
    expires_in: Option<u64>,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| e.to_string())
}

fn load() -> Option<StoredTokens> {
    let raw = entry().ok()?.get_password().ok()?;
    serde_json::from_str(&raw).ok()
}

fn save(tokens: &StoredTokens) -> Result<(), String> {
    let raw = serde_json::to_string(tokens).map_err(|e| e.to_string())?;
    entry()?.set_password(&raw).map_err(|e| e.to_string())
}

pub fn logout() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

fn random_url_safe() -> String {
    URL_SAFE_NO_PAD.encode(rand::random::<[u8; 32]>())
}

fn into_stored(
    client_id: &str,
    resp: TokenResponse,
    previous_refresh: Option<String>,
) -> StoredTokens {
    StoredTokens {
        client_id: client_id.to_string(),
        access_token: resp.access_token,
        // GitLab issues a new refresh token on every refresh.
        refresh_token: resp.refresh_token.or(previous_refresh),
        expires_at: now() + resp.expires_in.unwrap_or(7200),
    }
}

async fn token_request(params: &[(&str, &str)]) -> Result<TokenResponse, String> {
    let resp = reqwest::Client::new()
        .post(format!("{GITLAB_URL}/oauth/token"))
        .form(params)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("token request refused ({status}): {body}"));
    }
    resp.json().await.map_err(|e| e.to_string())
}

/// Text of the page shown in the browser once the OAuth redirect has been handled.
fn callback_messages(language: Option<&str>) -> (&'static str, &'static str) {
    match language {
        Some("fr") => (
            "Connexion réussie, vous pouvez fermer cet onglet.",
            "Connexion refusée, retournez dans l'application.",
        ),
        _ => (
            "Signed in, you can close this tab.",
            "Sign-in refused, go back to the application.",
        ),
    }
}

/// Waits for the OAuth redirect on the loopback port and returns `(code, state)`.
async fn wait_for_callback(
    listener: TcpListener,
    language: Option<String>,
) -> Result<(String, String), String> {
    let (ok_message, refused_message) = callback_messages(language.as_deref());
    loop {
        let (mut stream, _) = listener.accept().await.map_err(|e| e.to_string())?;
        let mut buf = [0u8; 4096];
        let n = stream.read(&mut buf).await.map_err(|e| e.to_string())?;
        let request = String::from_utf8_lossy(&buf[..n]);
        let target = request
            .lines()
            .next()
            .and_then(|l| l.split_whitespace().nth(1))
            .unwrap_or("");

        let Ok(url) = url::Url::parse(&format!("http://127.0.0.1{target}")) else {
            continue;
        };
        if url.path() != "/callback" {
            let _ = stream
                .write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n")
                .await;
            continue;
        }

        let param = |name: &str| {
            url.query_pairs()
                .find(|(k, _)| k == name)
                .map(|(_, v)| v.into_owned())
        };
        let (status, message, result) = match (param("code"), param("state"), param("error")) {
            (Some(code), Some(state), _) => ("200 OK", ok_message, Ok((code, state))),
            (_, _, err) => (
                "400 Bad Request",
                refused_message,
                Err(err.unwrap_or_else(|| "incomplete OAuth response".into())),
            ),
        };
        let body = format!(
            "<!doctype html><meta charset=utf-8><title>BrAId</title><body style=\"font-family:system-ui;text-align:center;margin-top:20vh\"><p>{message}</p>"
        );
        let response = format!(
            "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        let _ = stream.write_all(response.as_bytes()).await;
        return result;
    }
}

/// Authorization Code + PKCE flow with a loopback redirect.
pub async fn login(app: &AppHandle) -> Result<(), String> {
    let client_id = settings::load(app)
        .oauth_client_id
        .filter(|id| !id.is_empty())
        .ok_or_else(|| coded("errors.clientIdMissing"))?;
    let verifier = random_url_safe();
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let state = random_url_safe();

    let listener = TcpListener::bind(("127.0.0.1", OAUTH_REDIRECT_PORT))
        .await
        .map_err(|e| {
            coded_with(
                "errors.portUnavailable",
                json!({ "port": OAUTH_REDIRECT_PORT, "detail": e.to_string() }),
            )
        })?;

    let mut auth_url =
        url::Url::parse(&format!("{GITLAB_URL}/oauth/authorize")).map_err(|e| e.to_string())?;
    auth_url
        .query_pairs_mut()
        .append_pair("client_id", &client_id)
        .append_pair("redirect_uri", &redirect_uri())
        .append_pair("response_type", "code")
        .append_pair("state", &state)
        .append_pair("scope", OAUTH_SCOPES)
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256");

    app.opener()
        .open_url(auth_url.as_str(), None::<&str>)
        .map_err(|e| e.to_string())?;

    let language = settings::load(app).language;
    let (code, returned_state) = timeout(LOGIN_TIMEOUT, wait_for_callback(listener, language))
        .await
        .map_err(|_| coded("errors.loginTimeout"))??;
    if returned_state != state {
        return Err(coded("errors.invalidState"));
    }

    let resp = token_request(&[
        ("client_id", &client_id),
        ("code", &code),
        ("grant_type", "authorization_code"),
        ("redirect_uri", &redirect_uri()),
        ("code_verifier", &verifier),
    ])
    .await?;
    save(&into_stored(&client_id, resp, None))
}

/// Returns a valid access token, refreshing it when needed.
pub async fn access_token() -> Result<String, String> {
    let tokens = load().ok_or_else(|| coded("errors.notSignedIn"))?;
    if tokens.expires_at > now() + EXPIRY_MARGIN_SECS {
        return Ok(tokens.access_token);
    }

    let Some(refresh) = tokens.refresh_token.clone() else {
        return Err(coded("errors.sessionExpired"));
    };
    let resp = token_request(&[
        ("client_id", &tokens.client_id),
        ("refresh_token", &refresh),
        ("grant_type", "refresh_token"),
        ("redirect_uri", &redirect_uri()),
    ])
    .await
    .map_err(|_| {
        let _ = logout();
        coded("errors.sessionExpired")
    })?;
    let stored = into_stored(&tokens.client_id, resp, Some(refresh));
    let token = stored.access_token.clone();
    save(&stored)?;
    Ok(token)
}
