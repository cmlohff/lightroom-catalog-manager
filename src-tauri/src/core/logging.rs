use std::fs;
use std::path::{Path, PathBuf};
use tracing_appender::non_blocking::WorkerGuard;
use tracing_subscriber::EnvFilter;

pub const MAX_LOG_FILES: usize = 14;
pub const LOG_FILE_PREFIX: &str = "lcm.log";

/// Returns `%APPDATA%\LightroomCatalogManager\logs` (or `./logs` if `APPDATA` is unset).
pub fn get_logs_dir() -> PathBuf {
    if let Ok(appdata) = std::env::var("APPDATA") {
        PathBuf::from(appdata)
            .join("LightroomCatalogManager")
            .join("logs")
    } else {
        PathBuf::from("logs")
    }
}

/// Prunes rotating log files in `logs_dir` so at most `max_files` most recent `lcm.log*` files remain.
/// Returns the number of deleted log files.
pub fn prune_old_logs(logs_dir: &Path, max_files: usize) -> usize {
    if !logs_dir.is_dir() {
        return 0;
    }

    let mut log_files: Vec<(String, PathBuf)> = Vec::new();
    if let Ok(entries) = fs::read_dir(logs_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                if let Some(name) = path.file_name().and_then(|s| s.to_str()) {
                    if name.starts_with(LOG_FILE_PREFIX) {
                        log_files.push((name.to_string(), path));
                    }
                }
            }
        }
    }

    // Daily rotating names like `lcm.log.2026-12-17` sort chronologically in descending order.
    log_files.sort_by(|a, b| b.0.cmp(&a.0));

    let mut deleted = 0;
    if log_files.len() > max_files {
        for (_, path) in &log_files[max_files..] {
            if fs::remove_file(path).is_ok() {
                deleted += 1;
            }
        }
    }
    deleted
}

/// Initializes daily rotating structured file logging to `%APPDATA%\LightroomCatalogManager\logs\lcm.log.YYYY-MM-DD`.
/// Must keep the returned `WorkerGuard` alive for the duration of the application.
pub fn init_logging() -> Option<WorkerGuard> {
    let logs_dir = get_logs_dir();
    if fs::create_dir_all(&logs_dir).is_err() {
        return None;
    }

    let pruned = prune_old_logs(&logs_dir, MAX_LOG_FILES);

    let file_appender = tracing_appender::rolling::daily(&logs_dir, LOG_FILE_PREFIX);
    let (non_blocking, guard) = tracing_appender::non_blocking(file_appender);

    let env_filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));

    let init_res = tracing_subscriber::fmt()
        .with_env_filter(env_filter)
        .with_ansi(false)
        .with_target(true)
        .with_writer(non_blocking)
        .try_init();

    if init_res.is_ok() {
        tracing::info!(
            logs_dir = %logs_dir.display(),
            pruned_old_logs = pruned,
            "Logging initialized"
        );
        Some(guard)
    } else {
        None
    }
}

/// Reads up to `max_lines` most recent log lines from the newest log file(s) in `logs_dir`.
pub fn read_recent_logs(logs_dir: &Path, max_lines: usize) -> Result<Vec<String>, String> {
    if !logs_dir.is_dir() || max_lines == 0 {
        return Ok(Vec::new());
    }

    let mut log_files: Vec<(String, PathBuf)> = Vec::new();
    for entry in fs::read_dir(logs_dir).map_err(|e| format!("Failed to read logs dir: {}", e))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if path.is_file() {
            if let Some(name) = path.file_name().and_then(|s| s.to_str()) {
                if name.starts_with(LOG_FILE_PREFIX) {
                    log_files.push((name.to_string(), path));
                }
            }
        }
    }

    // Sort newest file first
    log_files.sort_by(|a, b| b.0.cmp(&a.0));

    let mut collected_reversed: Vec<String> = Vec::new();
    for (_, path) in log_files {
        if collected_reversed.len() >= max_lines {
            break;
        }
        if let Ok(content) = fs::read_to_string(&path) {
            for line in content.lines().rev() {
                collected_reversed.push(line.to_string());
                if collected_reversed.len() >= max_lines {
                    break;
                }
            }
        }
    }

    collected_reversed.reverse();
    Ok(collected_reversed)
}

/// Opens the logs directory in Windows Explorer (or platform file manager).
pub fn open_logs_folder_in_explorer(logs_dir: &Path) -> Result<(), String> {
    fs::create_dir_all(logs_dir)
        .map_err(|e| format!("Failed to create logs directory {:?}: {}", logs_dir, e))?;

    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg(logs_dir)
            .spawn()
            .map_err(|e| format!("Failed to open Explorer for {:?}: {}", logs_dir, e))?;
        Ok(())
    }

    #[cfg(not(windows))]
    {
        let _ = logs_dir;
        Err("Opening logs folder is only supported on Windows.".to_string())
    }
}
