use crate::commands::catalog_commands::normalize_windows_path;
use crate::core::archiver::{
    execute_snapshot_cancellable, replicate_archive_to_nas, SnapshotExecutionOptions,
};
use crate::core::checkout::ensure_not_checked_out_elsewhere;
use crate::core::config::load_settings;
use crate::core::media::write_nas_media_manifest;
use crate::core::progress::{OperationRegistry, OPERATION_CANCELLED};
use crate::core::restorer::execute_restore_cancellable;
use crate::core::retention::{
    delete_quarantined_files, evaluate_directory_retention, matches_catalog_backup_filename,
    prune_backup_files,
};
use crate::models::{
    BackupFileMeta, ProgressEvent, PruneReport, PushBackupToNasRequest, ReplicationReport,
    RestoreReport, RestoreRequest, RetentionReport, SnapshotReport, SnapshotRequest,
};
use std::collections::HashSet;
use std::fs;
use std::path::Path;
use std::sync::atomic::AtomicBool;
use tauri::ipc::Channel;
use tauri::State;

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

#[derive(Debug, Clone, Copy)]
pub struct GuardedSnapshotOptions<'a> {
    pub request: &'a SnapshotRequest,
    pub nas_target: &'a str,
    pub compression_level: i32,
    pub machine_id: &'a str,
    pub enforce_process_check: bool,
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
    let cancel_flag = AtomicBool::new(false);
    execute_guarded_snapshot_cancellable(
        &GuardedSnapshotOptions {
            request,
            nas_target,
            compression_level,
            machine_id,
            enforce_process_check,
        },
        &cancel_flag,
        progress_callback,
    )
}

pub fn execute_guarded_snapshot_cancellable<F>(
    opts: &GuardedSnapshotOptions<'_>,
    cancel_flag: &AtomicBool,
    progress_callback: F,
) -> Result<SnapshotReport, String>
where
    F: Fn(ProgressEvent),
{
    let GuardedSnapshotOptions {
        request,
        nas_target,
        compression_level,
        machine_id,
        enforce_process_check,
    } = *opts;
    if let Some(stem) =
        resolve_catalog_stem_for_guard(&request.catalog_dir, request.catalog_name.as_deref())
    {
        ensure_not_checked_out_elsewhere(Path::new(nas_target), &stem, machine_id)?;
    }

    execute_snapshot_cancellable(
        &SnapshotExecutionOptions {
            catalog_dir: &request.catalog_dir,
            catalog_name: request.catalog_name.as_deref(),
            replicate_to_nas: request.replicate_to_nas,
            nas_target_root: nas_target,
            compression_level,
            enforce_process_check,
        },
        cancel_flag,
        progress_callback,
    )
}

#[tauri::command]
pub fn cancel_operation(
    operation_id: String,
    registry: State<'_, OperationRegistry>,
) -> Result<bool, String> {
    let found = registry.cancel(&operation_id);
    tracing::info!(operation_id = %operation_id, found = found, "Cancellation requested");
    Ok(found)
}

#[tauri::command]
pub async fn create_snapshot(
    request: SnapshotRequest,
    on_progress: Channel<ProgressEvent>,
    registry: State<'_, OperationRegistry>,
) -> Result<SnapshotReport, String> {
    let settings = load_settings();
    let raw_nas_target = request
        .custom_nas_path
        .clone()
        .unwrap_or(settings.nas_target_path);
    let nas_target = normalize_windows_path(&raw_nas_target);
    let level = settings.zstd_compression_level;
    let machine_id = settings.machine_id;
    let op_id = request
        .operation_id
        .clone()
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let (cancel_flag, op_guard) = registry.register(&op_id);

    tracing::info!(
        operation_id = %op_id,
        catalog_dir = %request.catalog_dir,
        catalog_name = ?request.catalog_name,
        replicate_to_nas = request.replicate_to_nas,
        "Starting snapshot"
    );

    tokio::task::spawn_blocking(move || {
        let _op_guard = op_guard;
        let result = execute_guarded_snapshot_cancellable(
            &GuardedSnapshotOptions {
                request: &request,
                nas_target: &nas_target,
                compression_level: level,
                machine_id: &machine_id,
                enforce_process_check: true,
            },
            &cancel_flag,
            |ev| {
                let _ = on_progress.send(ev);
            },
        );

        let report = match result {
            Ok(rep) => {
                if rep.nas_replicated {
                    let nas_photo_root = normalize_windows_path(&settings.nas_photo_root);
                    let ssd_photo_root = normalize_windows_path(&settings.travel_ssd_photo_root);
                    if !nas_photo_root.is_empty() || !ssd_photo_root.is_empty() {
                        let lrcat = Path::new(&request.catalog_dir)
                            .join(format!("{}.lrcat", rep.catalog_name));
                        let nas_catalog_dir = Path::new(&nas_target).join(&rep.catalog_name);
                        if let Err(e) = write_nas_media_manifest(
                            &rep.catalog_name,
                            &lrcat,
                            &nas_catalog_dir,
                            &nas_photo_root,
                            &ssd_photo_root,
                        ) {
                            tracing::warn!(
                                catalog = %rep.catalog_name,
                                error = %e,
                                "Failed to write NAS media_manifest.json after snapshot"
                            );
                        }
                    }
                }
                tracing::info!(
                    operation_id = %op_id,
                    catalog = %rep.catalog_name,
                    duration_secs = rep.duration_seconds,
                    compressed_bytes = rep.compressed_bytes,
                    blake3 = %rep.blake3_hash,
                    nas_replicated = rep.nas_replicated,
                    warning = ?rep.warning,
                    "Snapshot completed"
                );
                rep
            }
            Err(e) if e == OPERATION_CANCELLED => {
                tracing::warn!(operation_id = %op_id, "Snapshot cancelled by user");
                return Err(e);
            }
            Err(e) => {
                tracing::error!(operation_id = %op_id, error = %e, "Snapshot failed");
                return Err(e);
            }
        };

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
pub async fn push_backup_to_nas(
    request: PushBackupToNasRequest,
    on_progress: Channel<ProgressEvent>,
    registry: State<'_, OperationRegistry>,
) -> Result<ReplicationReport, String> {
    let settings = load_settings();
    let nas_target = normalize_windows_path(&settings.nas_target_path);
    let machine_id = settings.machine_id;
    let op_id = request
        .operation_id
        .clone()
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let (cancel_flag, op_guard) = registry.register(&op_id);

    tracing::info!(
        operation_id = %op_id,
        catalog = %request.catalog_name,
        local_backup = %request.local_backup_path,
        nas_target = %nas_target,
        "Starting deferred push to NAS"
    );

    tokio::task::spawn_blocking(move || {
        let _op_guard = op_guard;
        let nas_root = Path::new(&nas_target);
        if !nas_root.exists() {
            let msg = format!(
                "NAS target path '{}' is offline or unreachable. Connect to the NAS and try again.",
                nas_target
            );
            tracing::warn!(operation_id = %op_id, error = %msg, "Push to NAS aborted (offline)");
            return Err(msg);
        }

        // Guardrail: reject if another machine holds an active checkout lease
        ensure_not_checked_out_elsewhere(nas_root, &request.catalog_name, &machine_id)?;

        let nas_catalog_dir = nas_root.join(&request.catalog_name);
        let local_archive = Path::new(&request.local_backup_path);

        let report = match replicate_archive_to_nas(
            local_archive,
            None,
            &nas_catalog_dir,
            &cancel_flag,
            |ev| {
                let _ = on_progress.send(ev);
            },
        ) {
            Ok(rep) => {
                tracing::info!(
                    operation_id = %op_id,
                    catalog = %request.catalog_name,
                    nas_archive = %rep.nas_archive_path,
                    bytes_copied = rep.bytes_copied,
                    already_synced = rep.already_synced,
                    blake3 = %rep.blake3_hash,
                    duration_secs = rep.duration_seconds,
                    "Deferred push to NAS completed"
                );
                rep
            }
            Err(e) if e == OPERATION_CANCELLED => {
                tracing::warn!(operation_id = %op_id, catalog = %request.catalog_name, "Push to NAS cancelled by user");
                return Err(e);
            }
            Err(e) => {
                tracing::error!(operation_id = %op_id, catalog = %request.catalog_name, error = %e, "Push to NAS failed");
                return Err(e);
            }
        };

        // Run NAS auto-prune if configured
        if settings.auto_prune_after_snapshot {
            if let Ok(ret) = evaluate_directory_retention(
                &nas_catalog_dir,
                &request.catalog_name,
                settings.retention_count,
                true,
            ) {
                let to_prune: Vec<String> = ret.expired_candidates.into_iter().map(|c| c.path).collect();
                let _ = prune_backup_files(&to_prune);
            }
        }

        crate::core::scanner::clear_dir_size_cache();
        Ok(report)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn restore_snapshot(
    request: RestoreRequest,
    on_progress: Channel<ProgressEvent>,
    registry: State<'_, OperationRegistry>,
) -> Result<RestoreReport, String> {
    let settings = load_settings();
    let nas_target = normalize_windows_path(&settings.nas_target_path);
    let machine_id = settings.machine_id;
    let op_id = request
        .operation_id
        .clone()
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let (cancel_flag, op_guard) = registry.register(&op_id);

    tracing::info!(
        operation_id = %op_id,
        catalog_dir = %request.catalog_dir,
        backup = %request.backup_file_path,
        "Starting catalog restore"
    );

    tokio::task::spawn_blocking(move || {
        let _op_guard = op_guard;
        if let Some(stem) =
            resolve_catalog_stem_for_guard(&request.catalog_dir, request.catalog_name.as_deref())
        {
            ensure_not_checked_out_elsewhere(Path::new(&nas_target), &stem, &machine_id)?;
        }

        let res = execute_restore_cancellable(
            &request.backup_file_path,
            &request.catalog_dir,
            request.catalog_name.as_deref(),
            true, // enforce_process_check
            &cancel_flag,
            |ev| {
                let _ = on_progress.send(ev);
            },
        );
        match &res {
            Ok(rep) => {
                tracing::info!(
                    operation_id = %op_id,
                    catalog = %rep.catalog_name,
                    blake3_verified = rep.blake3_verified,
                    lrcat_verified = rep.lrcat_verified,
                    data_store_verified = rep.data_store_verified,
                    warning = ?rep.warning,
                    "Catalog restore completed"
                );
                crate::core::scanner::clear_dir_size_cache();
            }
            Err(e) if e == OPERATION_CANCELLED => {
                tracing::warn!(operation_id = %op_id, "Catalog restore cancelled by user");
            }
            Err(e) => {
                tracing::error!(operation_id = %op_id, error = %e, "Catalog restore failed");
            }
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

        // 1. Scan NAS backups first so we know which local backups are already replicated
        let nas_dir = Path::new(&nas_target).join(&catalog_name);
        let mut nas_filenames: HashSet<String> = HashSet::new();
        if nas_dir.exists() {
            if let Ok(entries) = fs::read_dir(&nas_dir) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if let Some(fname) = p.file_name().and_then(|s| s.to_str()) {
                        if matches_catalog_backup_filename(fname, &catalog_name) {
                            if let Some(dt) = crate::core::retention::parse_backup_timestamp(fname) {
                                let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                                let sidecar_exists = nas_dir.join(format!("{}.blake3", fname)).exists();
                                nas_filenames.insert(fname.to_string());
                                all_backups.push(BackupFileMeta {
                                    path: p.to_string_lossy().to_string(),
                                    filename: fname.to_string(),
                                    created_at: dt.format("%Y-%m-%d %H:%M:%S").to_string(),
                                    size_bytes: size,
                                    is_nas: true,
                                    on_nas: true,
                                    blake3_available: sidecar_exists,
                                });
                            }
                        }
                    }
                }
            }
        }

        // 2. Local Backups (cross-referenced with NAS set)
        let local_dir = Path::new(&catalog_dir).join("Backups");
        if local_dir.exists() {
            if let Ok(entries) = fs::read_dir(&local_dir) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if let Some(fname) = p.file_name().and_then(|s| s.to_str()) {
                        if matches_catalog_backup_filename(fname, &catalog_name) {
                            if let Some(dt) = crate::core::retention::parse_backup_timestamp(fname) {
                                let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                                let sidecar_exists = local_dir.join(format!("{}.blake3", fname)).exists();
                                let on_nas = nas_filenames.contains(fname);
                                all_backups.push(BackupFileMeta {
                                    path: p.to_string_lossy().to_string(),
                                    filename: fname.to_string(),
                                    created_at: dt.format("%Y-%m-%d %H:%M:%S").to_string(),
                                    size_bytes: size,
                                    is_nas: false,
                                    on_nas,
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
