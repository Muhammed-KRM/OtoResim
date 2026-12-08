#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::env;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Manager, RunEvent};

const SIDECAR_HOST: &str = "127.0.0.1";
const SIDECAR_PORT: u16 = 8010;
const SIDECAR_HEALTH_PATH: &str = "/api/health";
const DEFAULT_SQLITE_WAL_URL: &str = "sqlite+aiosqlite:///./data/otoresim_local.db?mode=rwc";

struct SidecarState {
    child: Mutex<Option<Child>>,
    database_url: String,
    database_source: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SidecarHealthResponse {
    reachable: bool,
    healthy: bool,
    target: String,
    status_code: Option<u16>,
    database_url_source: String,
    sqlite_wal_enabled: bool,
    detail: String,
}

fn resolve_database_url() -> (String, String) {
    if let Ok(value) = env::var("ORESIM_DATABASE_URL") {
        let trimmed = value.trim();
        if !trimmed.is_empty() {
            return (trimmed.to_string(), "ORESIM_DATABASE_URL".to_string());
        }
    }

    if let Ok(value) = env::var("DATABASE_URL") {
        let trimmed = value.trim();
        if !trimmed.is_empty() {
            return (trimmed.to_string(), "DATABASE_URL".to_string());
        }
    }

    (
        DEFAULT_SQLITE_WAL_URL.to_string(),
        "sqlite_wal_fallback".to_string(),
    )
}

fn is_sqlite_url(url: &str) -> bool {
    url.to_ascii_lowercase().starts_with("sqlite")
}

fn probe_sidecar_health(database_url: &str, database_source: &str) -> SidecarHealthResponse {
    let target = format!("http://{}:{}{}", SIDECAR_HOST, SIDECAR_PORT, SIDECAR_HEALTH_PATH);
    let sqlite_wal_enabled = is_sqlite_url(database_url);
    let addr: SocketAddr = format!("{}:{}", SIDECAR_HOST, SIDECAR_PORT)
        .parse()
        .expect("invalid sidecar loopback address");

    let timeout = Duration::from_secs(2);
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, timeout) else {
        return SidecarHealthResponse {
            reachable: false,
            healthy: false,
            target,
            status_code: None,
            database_url_source: database_source.to_string(),
            sqlite_wal_enabled,
            detail: "Python API sidecar henuz 127.0.0.1:8010 portunda dinlemiyor.".to_string(),
        };
    };

    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));

    let request = format!(
        "GET {} HTTP/1.1\r\nHost: {}:{}\r\nConnection: close\r\nAccept: application/json\r\n\r\n",
        SIDECAR_HEALTH_PATH, SIDECAR_HOST, SIDECAR_PORT
    );

    if let Err(err) = stream.write_all(request.as_bytes()) {
        return SidecarHealthResponse {
            reachable: true,
            healthy: false,
            target,
            status_code: None,
            database_url_source: database_source.to_string(),
            sqlite_wal_enabled,
            detail: format!("Saglik istegi gonderilemedi: {}", err),
        };
    }

    let mut response_buf = Vec::new();
    let _ = stream.read_to_end(&mut response_buf);
    let response_text = String::from_utf8_lossy(&response_buf);
    let status_code = response_text
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|code| code.parse::<u16>().ok());

    let healthy = matches!(status_code, Some(200..=299));
    let detail = if healthy {
        "Python API sidecar saglikli.".to_string()
    } else {
        format!("Sidecar beklenmeyen durum kodu dondu: {:?}", status_code)
    };

    SidecarHealthResponse {
        reachable: true,
        healthy,
        target,
        status_code,
        database_url_source: database_source.to_string(),
        sqlite_wal_enabled,
        detail,
    }
}

fn spawn_python_sidecar(database_url: &str) -> Result<Child, String> {
    let python_bin = env::var("ORESIM_PYTHON_BIN")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "python".to_string());

    let mut cmd = Command::new(&python_bin);
    cmd.args([
        "-m",
        "uvicorn",
        "api.main:app",
        "--host",
        SIDECAR_HOST,
        "--port",
        &SIDECAR_PORT.to_string(),
    ])
    .env("ORESIM_DATABASE_URL", database_url)
    .env("DATABASE_URL", database_url)
    .env("ORESIM_SQLITE_WAL", if is_sqlite_url(database_url) { "1" } else { "0" })
    .env("SQLITE_JOURNAL_MODE", "WAL")
    .stdin(Stdio::null())
    .stdout(Stdio::null())
    .stderr(Stdio::null());

    cmd.spawn()
        .map_err(|err| format!("Python sidecar baslatilamadi ({}): {}", python_bin, err))
}

#[tauri::command]
fn sidecar_health(state: tauri::State<'_, SidecarState>) -> SidecarHealthResponse {
    probe_sidecar_health(&state.database_url, &state.database_source)
}

#[tauri::command]
fn ensure_sidecar_running(
    state: tauri::State<'_, SidecarState>,
) -> Result<SidecarHealthResponse, String> {
    let current = probe_sidecar_health(&state.database_url, &state.database_source);
    if current.reachable {
        return Ok(current);
    }

    let mut guard = state
        .child
        .lock()
        .map_err(|_| "Sidecar durum kilidi alinamadi.".to_string())?;

    let should_spawn = match guard.as_mut() {
        Some(child) => child.try_wait().map(|status| status.is_some()).unwrap_or(true),
        None => true,
    };

    if should_spawn {
        let child = spawn_python_sidecar(&state.database_url)?;
        *guard = Some(child);
    }

    Ok(probe_sidecar_health(
        &state.database_url,
        &state.database_source,
    ))
}

fn main() {
    let (database_url, database_source) = resolve_database_url();
    let autostart_enabled = env::var("ORESIM_AUTOSTART_SIDECAR")
        .map(|v| v.trim() != "0")
        .unwrap_or(true);

    let app = tauri::Builder::default()
        .manage(SidecarState {
            child: Mutex::new(None),
            database_url: database_url.clone(),
            database_source: database_source.clone(),
        })
        .setup(move |app| {
            if autostart_enabled {
                let initial = probe_sidecar_health(&database_url, &database_source);
                if !initial.reachable {
                    if let Ok(child) = spawn_python_sidecar(&database_url) {
                        let state = app.state::<SidecarState>();
                        if let Ok(mut guard) = state.child.lock() {
                            *guard = Some(child);
                        }
                    }
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            sidecar_health,
            ensure_sidecar_running
        ])
        .build(tauri::generate_context!())
        .expect("OtoResim Tauri uygulamasi olusturulurken hata olustu");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            let state = app_handle.state::<SidecarState>();
            if let Ok(mut guard) = state.child.lock() {
                if let Some(mut child) = guard.take() {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            }
        }
    });
}
