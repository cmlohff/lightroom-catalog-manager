use crate::commands::catalog_commands::normalize_windows_path;
use crate::core::config::load_settings;
use crate::core::presets::{
    compute_presets_diff, list_presets_rollbacks as core_list_presets_rollbacks,
    pull_presets_from_nas, push_presets_to_nas,
    restore_presets_rollback as core_restore_presets_rollback, PRESETS_BACKUPS_DIR_NAME,
};
use crate::core::progress::{OperationRegistry, OPERATION_CANCELLED};
use crate::models::{
    BackupEntry, PresetsDiffSummary, PresetsPullReport, PresetsPushReport, ProgressEvent, PullMode,
};
use std::path::PathBuf;
use tauri::ipc::Channel;
use tauri::State;

fn resolve_presets_dirs() -> Result<(PathBuf, PathBuf, PathBuf), String> {
    let appdata = std::env::var("APPDATA")
        .map(|s| s.trim().to_string())
        .ok()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "APPDATA environment variable is not set.".to_string())?;
    let appdata_root = PathBuf::from(appdata);
    let state_dir = appdata_root.join("LightroomCatalogManager");
    let rollback_dir = state_dir.join(PRESETS_BACKUPS_DIR_NAME);
    Ok((appdata_root, state_dir, rollback_dir))
}

#[tauri::command]
pub async fn get_presets_sync_status() -> Result<PresetsDiffSummary, String> {
    let settings = load_settings();
    let nas_root = PathBuf::from(normalize_windows_path(&settings.nas_target_path));
    let include_modules = settings.sync_presets_include_modules;
    let (appdata_root, state_dir, _) = resolve_presets_dirs()?;

    tokio::task::spawn_blocking(move || {
        compute_presets_diff(&appdata_root, &nas_root, &state_dir, include_modules)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn push_global_presets(
    operation_id: String,
    on_progress: Channel<ProgressEvent>,
    registry: State<'_, OperationRegistry>,
) -> Result<PresetsPushReport, String> {
    let settings = load_settings();
    let nas_root = PathBuf::from(normalize_windows_path(&settings.nas_target_path));
    let (appdata_root, state_dir, _) = resolve_presets_dirs()?;
    let (cancel_flag, op_guard) = registry.register(&operation_id);

    tracing::info!(
        operation_id = %operation_id,
        nas_root = %nas_root.display(),
        include_modules = settings.sync_presets_include_modules,
        backup_machine_preferences = settings.backup_machine_preferences,
        "Starting global presets push to NAS"
    );

    tokio::task::spawn_blocking(move || {
        let _op_guard = op_guard;
        let result = push_presets_to_nas(
            &appdata_root,
            &nas_root,
            &state_dir,
            &settings,
            &cancel_flag,
            |ev| {
                let _ = on_progress.send(ev);
            },
        );
        match &result {
            Ok(rep) => {
                tracing::info!(
                    operation_id = %operation_id,
                    archive = %rep.archive_filename,
                    file_count = rep.file_count,
                    "Global presets push completed"
                );
            }
            Err(e) if e == OPERATION_CANCELLED => {
                tracing::warn!(operation_id = %operation_id, "Global presets push cancelled by user");
            }
            Err(e) => {
                tracing::error!(operation_id = %operation_id, error = %e, "Global presets push failed");
            }
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn pull_global_presets(
    operation_id: String,
    mirror_deletions: bool,
    on_progress: Channel<ProgressEvent>,
    registry: State<'_, OperationRegistry>,
) -> Result<PresetsPullReport, String> {
    let settings = load_settings();
    let nas_root = PathBuf::from(normalize_windows_path(&settings.nas_target_path));
    let (appdata_root, state_dir, _) = resolve_presets_dirs()?;
    let mode = if mirror_deletions {
        PullMode::MirrorNas
    } else {
        PullMode::SafeMerge
    };
    let (cancel_flag, op_guard) = registry.register(&operation_id);

    tracing::info!(
        operation_id = %operation_id,
        nas_root = %nas_root.display(),
        mirror_deletions = mirror_deletions,
        "Starting global presets pull from NAS"
    );

    tokio::task::spawn_blocking(move || {
        let _op_guard = op_guard;
        let result = pull_presets_from_nas(
            &appdata_root,
            &nas_root,
            &state_dir,
            mode,
            &settings,
            &cancel_flag,
            |ev| {
                let _ = on_progress.send(ev);
            },
        );
        match &result {
            Ok(rep) => {
                tracing::info!(
                    operation_id = %operation_id,
                    applied = rep.applied_count,
                    deleted = rep.deleted_count,
                    conflicts = rep.conflict_files.len(),
                    "Global presets pull completed"
                );
            }
            Err(e) if e == OPERATION_CANCELLED => {
                tracing::warn!(operation_id = %operation_id, "Global presets pull cancelled by user");
            }
            Err(e) => {
                tracing::error!(operation_id = %operation_id, error = %e, "Global presets pull failed");
            }
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn list_presets_rollbacks() -> Result<Vec<BackupEntry>, String> {
    let (_, _, rollback_dir) = resolve_presets_dirs()?;
    tokio::task::spawn_blocking(move || core_list_presets_rollbacks(&rollback_dir))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn restore_presets_rollback(rollback_path: String) -> Result<String, String> {
    let (appdata_root, _, rollback_dir) = resolve_presets_dirs()?;
    tokio::task::spawn_blocking(move || {
        let candidate = PathBuf::from(&rollback_path);
        let canonical_dir = std::fs::canonicalize(&rollback_dir)
            .map_err(|e| format!("Failed to access presets rollback directory: {}", e))?;
        let canonical_file = std::fs::canonicalize(&candidate)
            .map_err(|e| format!("Rollback archive not found: {}", e))?;
        if !canonical_file.starts_with(&canonical_dir) {
            return Err("Rollback archive must reside inside the local presets_backups directory.".to_string());
        }
        core_restore_presets_rollback(&canonical_file, &appdata_root)
    })
    .await
    .map_err(|e| e.to_string())?
}
