use crate::commands::catalog_commands::normalize_windows_path;
use crate::core::archiver::execute_snapshot;
use crate::core::checkout::ensure_not_checked_out_elsewhere;
use crate::core::config::load_settings;
use crate::core::restorer::execute_restore;
use crate::core::retention::{
    delete_quarantined_files, evaluate_directory_retention, matches_catalog_backup_filename,
    prune_backup_files,
};
use crate::models::{
    BackupFileMeta, ProgressEvent, PruneReport, RestoreReport, RestoreRequest, RetentionReport,
    SnapshotReport, SnapshotRequest,
};
use std::fs;
use std::path::Path;
use tauri::ipc::Channel;

/// Resolves the catalog stem from either an explicit `catalog_name` or a single `.lrcat` file
/// in `catalog_dir`, so checkout lease guardrails apply reliably before snapshot or restore.
pub fn resolve_catalog_stem_for_guard(
    catalog_dir: &str,
    catalog_name: Option<&str>,
) -> Option<String> {
    if let Some(raw) = catalog_name.map(str::trim).filter(|s| !s.is_empty()) {
        return Some(raw.strip_suffix(".lrcat").unwrap_or(raw).to_string());
    }
    let dir = Path::new(catalog_dir);
    let mut stems = Vec::new();
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file() {
                if let Some(ext) = p.extension() {
                    if ext.eq_ignore_ascii_case("lrcat") {
                        if let Some(stem) = p.file_stem().and_then(|s| s.to_str()) {
                            stems.push(stem.to_string());
                        }
                    }
                }
            }
        }
    }
    if stems.len() == 1 {
        stems.into_iter().next()
    } else {
        None
    }
}

/// Core snapshot orchestration with checkout-lease guardrail (also directly testable without Tauri IPC).
pub fn execute_guarded_snapshot<F>(
    request: &SnapshotRequest,
    nas_target: &str,
    compression_level: i32,
    machine_id: &str,
    enforce_process_check: bool,
    progress_callback: F,
) -> Result<SnapshotReport, String>
where
    F: Fn(ProgressEvent),
{
    if let Some(stem) =
        resolve_catalog_stem_for_guard(&request.catalog_dir, request.catalog_name.as_deref())
    {
        ensure_not_checked_out_elsewhere(Path::new(nas_target), &stem, machine_id)?;
    }

    execute_snapshot(
        &request.catalog_dir,
        request.catalog_name.as_deref(),
        request.replicate_to_nas,
        nas_target,
        compression_level,
        enforce_process_check,
        progress_callback,
    )
}

#[tauri::command]
pub async fn create_snapshot(
    request: SnapshotRequest,
    on_progress: Channel<ProgressEvent>,
) -> Result<SnapshotReport, String> {
    let settings = load_settings();
    let raw_nas_target = request
        .custom_nas_path
        .clone()
        .unwrap_or(settings.nas_target_path);
    let nas_target = normalize_windows_path(&raw_nas_target);
    let level = settings.zstd_compression_level;
    let machine_id = settings.machine_id;

    tokio::task::spawn_blocking(move || {
        let report = execute_guarded_snapshot(
            &request,
            &nas_target,
            level,
            &machine_id,
            true, // enforce_process_check
            |ev| {
                let _ = on_progress.send(ev);
            },
        )?;

        crate::core::scanner::clear_dir_size_cache();

        // Auto prune if configured
        if settings.auto_prune_after_snapshot {
            let catalog_stem = &report.catalog_name;
            let local_backups_dir = Path::new(&request.catalog_dir).join("Backups");
            if let Ok(ret) = evaluate_directory_retention(
                &local_backups_dir,
                catalog_stem,
                settings.retention_count,
                false,
            ) {
                let to_prune: Vec<String> = ret.expired_candidates.into_iter().map(|c| c.path).collect();
                let _ = prune_backup_files(&to_prune);
            }

            if report.nas_replicated {
                let nas_catalog_dir = Path::new(&nas_target).join(catalog_stem);
                if let Ok(ret) = evaluate_directory_retention(
                    &nas_catalog_dir,
                    catalog_stem,
                    settings.retention_count,
                    true,
                ) {
                    let to_prune: Vec<String> = ret.expired_candidates.into_iter().map(|c| c.path).collect();
                    let _ = prune_backup_files(&to_prune);
                }
            }
        }

        Ok(report)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn restore_snapshot(
    request: RestoreRequest,
    on_progress: Channel<ProgressEvent>,
) -> Result<RestoreReport, String> {
    let settings = load_settings();
    let nas_target = normalize_windows_path(&settings.nas_target_path);
    let machine_id = settings.machine_id;

    tokio::task::spawn_blocking(move || {
        if let Some(stem) =
            resolve_catalog_stem_for_guard(&request.catalog_dir, request.catalog_name.as_deref())
        {
            ensure_not_checked_out_elsewhere(Path::new(&nas_target), &stem, &machine_id)?;
        }

        let res = execute_restore(
            &request.backup_file_path,
            &request.catalog_dir,
            request.catalog_name.as_deref(),
            true, // enforce_process_check
            |ev| {
                let _ = on_progress.send(ev);
            },
        );
        if res.is_ok() {
            crate::core::scanner::clear_dir_size_cache();
        }
        res
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_catalog_backups(
    catalog_dir: String,
    catalog_name: String,
) -> Result<Vec<BackupFileMeta>, String> {
    let settings = load_settings();
    let nas_target = normalize_windows_path(&settings.nas_target_path);

    tokio::task::spawn_blocking(move || {
        let mut all_backups = Vec::new();

        // 1. Local Backups
        let local_dir = Path::new(&catalog_dir).join("Backups");
        if local_dir.exists() {
            // Read all backups
            if let Ok(entries) = fs::read_dir(&local_dir) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if let Some(fname) = p.file_name().and_then(|s| s.to_str()) {
                        if matches_catalog_backup_filename(fname, &catalog_name) {
                            if let Some(dt) = crate::core::retention::parse_backup_timestamp(fname) {
                                let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                                let sidecar_exists = local_dir.join(format!("{}.blake3", fname)).exists();
                                all_backups.push(BackupFileMeta {
                                    path: p.to_string_lossy().to_string(),
                                    filename: fname.to_string(),
                                    created_at: dt.format("%Y-%m-%d %H:%M:%S").to_string(),
                                    size_bytes: size,
                                    is_nas: false,
                                    blake3_available: sidecar_exists,
                                });
                            }
                        }
                    }
                }
            }
        }

        // 2. NAS Backups
        let nas_dir = Path::new(&nas_target).join(&catalog_name);
        if nas_dir.exists() {
            if let Ok(entries) = fs::read_dir(&nas_dir) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if let Some(fname) = p.file_name().and_then(|s| s.to_str()) {
                        if matches_catalog_backup_filename(fname, &catalog_name) {
                            if let Some(dt) = crate::core::retention::parse_backup_timestamp(fname) {
                                let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                                let sidecar_exists = nas_dir.join(format!("{}.blake3", fname)).exists();
                                all_backups.push(BackupFileMeta {
                                    path: p.to_string_lossy().to_string(),
                                    filename: fname.to_string(),
                                    created_at: dt.format("%Y-%m-%d %H:%M:%S").to_string(),
                                    size_bytes: size,
                                    is_nas: true,
                                    blake3_available: sidecar_exists,
                                });
                            }
                        }
                    }
                }
            }
        }

        // Sort descending
        all_backups.sort_by(|a, b| b.created_at.cmp(&a.created_at));

        Ok(all_backups)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn evaluate_retention(
    catalog_dir: String,
    catalog_name: String,
    max_copies: u32,
) -> Result<RetentionReport, String> {
    tokio::task::spawn_blocking(move || {
        let local_dir = Path::new(&catalog_dir).join("Backups");
        evaluate_directory_retention(&local_dir, &catalog_name, max_copies, false)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn prune_backups(backup_file_paths: Vec<String>) -> Result<PruneReport, String> {
    tokio::task::spawn_blocking(move || prune_backup_files(&backup_file_paths))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_quarantined_files(catalog_dir: String) -> Result<Vec<String>, String> {
    tokio::task::spawn_blocking(move || {
        let mut results = Vec::new();
        let dir = Path::new(&catalog_dir);
        if let Ok(entries) = fs::read_dir(dir) {
            for entry in entries.flatten() {
                if let Some(fname) = entry.file_name().to_str() {
                    if fname.contains(".quarantined_") {
                        results.push(entry.path().to_string_lossy().to_string());
                    }
                }
            }
        }
        Ok(results)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn delete_quarantine(quarantine_file_paths: Vec<String>) -> Result<PruneReport, String> {
    tokio::task::spawn_blocking(move || delete_quarantined_files(&quarantine_file_paths))
        .await
        .map_err(|e| e.to_string())?
}
