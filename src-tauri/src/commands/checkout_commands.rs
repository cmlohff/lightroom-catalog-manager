use crate::commands::catalog_commands::normalize_windows_path;
use crate::core::archiver::execute_snapshot;
use crate::core::checkout::{
    bundle_smart_previews, check_checkin_conflicts as core_check_checkin_conflicts,
    ensure_not_checked_out_elsewhere, execute_checkin, execute_checkout, execute_pull_checkin,
    force_release_lease as core_force_release_lease,
};
use crate::core::config::load_settings;
use crate::core::retention::{evaluate_directory_retention, prune_backup_files};
use crate::models::{
    CheckinConflictReport, CheckinReport, CheckinRequest, CheckoutReport, CheckoutRequest,
    PrepareTravelBundleReport, PrepareTravelBundleRequest, ProgressEvent, PullCheckinReport,
    PullCheckinRequest,
};
use std::path::{Path, PathBuf};
use tauri::ipc::Channel;

#[tauri::command]
pub async fn prepare_travel_bundle(
    request: PrepareTravelBundleRequest,
    on_progress: Channel<ProgressEvent>,
) -> Result<PrepareTravelBundleReport, String> {
    let settings = load_settings();
    let raw_nas_target = request
        .custom_nas_path
        .unwrap_or(settings.nas_target_path);
    let nas_target = normalize_windows_path(&raw_nas_target);
    let level = settings.zstd_compression_level;
    let machine_id = settings.machine_id.clone();

    tokio::task::spawn_blocking(move || {
        if let Some(stem) = crate::commands::backup_commands::resolve_catalog_stem_for_guard(
            &request.catalog_dir,
            request.catalog_name.as_deref(),
        ) {
            ensure_not_checked_out_elsewhere(Path::new(&nas_target), &stem, &machine_id)?;
        }

        let snapshot = execute_snapshot(
            &request.catalog_dir,
            request.catalog_name.as_deref(),
            true,
            &nas_target,
            level,
            true,
            |ev| {
                let _ = on_progress.send(ev);
            },
        )?;

        let mut smart_previews_bundled = false;
        let mut smart_previews_report = None;
        let mut warning = snapshot.warning.clone();

        if request.include_smart_previews {
            if snapshot.nas_replicated {
                let nas_catalog_dir = Path::new(&nas_target).join(&snapshot.catalog_name);
                let sp_res = bundle_smart_previews(
                    Path::new(&request.catalog_dir),
                    &snapshot.catalog_name,
                    &nas_catalog_dir,
                    |ev| {
                        let _ = on_progress.send(ev);
                    },
                )?;
                smart_previews_bundled = true;
                smart_previews_report = Some(sp_res);
            } else {
                let msg = "Skipped Smart Previews travel bundle because NAS replication did not succeed."
                    .to_string();
                warning = Some(match warning {
                    Some(w) => format!("{} {}", w, msg),
                    None => msg,
                });
            }
        }

        crate::core::scanner::clear_dir_size_cache();

        if settings.auto_prune_after_snapshot {
            let catalog_stem = &snapshot.catalog_name;
            let local_backups_dir = Path::new(&request.catalog_dir).join("Backups");
            if let Ok(ret) = evaluate_directory_retention(
                &local_backups_dir,
                catalog_stem,
                settings.retention_count,
                false,
            ) {
                let to_prune: Vec<String> =
                    ret.expired_candidates.into_iter().map(|c| c.path).collect();
                let _ = prune_backup_files(&to_prune);
            }
            if snapshot.nas_replicated {
                let nas_catalog_dir = Path::new(&nas_target).join(catalog_stem);
                if let Ok(ret) = evaluate_directory_retention(
                    &nas_catalog_dir,
                    catalog_stem,
                    settings.retention_count,
                    true,
                ) {
                    let to_prune: Vec<String> =
                        ret.expired_candidates.into_iter().map(|c| c.path).collect();
                    let _ = prune_backup_files(&to_prune);
                }
            }
        }

        let _ = on_progress.send(ProgressEvent {
            phase: "Complete".to_string(),
            bytes_processed: snapshot.compressed_bytes,
            total_bytes: snapshot.compressed_bytes,
            rate_mb_s: 0.0,
            message: if smart_previews_bundled {
                "Snapshot and Smart Previews travel bundle committed to NAS.".to_string()
            } else {
                "Snapshot committed to NAS.".to_string()
            },
        });

        Ok(PrepareTravelBundleReport {
            snapshot,
            smart_previews_bundled,
            smart_previews: smart_previews_report,
            warning,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn checkout_catalog(
    request: CheckoutRequest,
    on_progress: Channel<ProgressEvent>,
) -> Result<CheckoutReport, String> {
    let settings = load_settings();
    let nas_target = normalize_windows_path(&settings.nas_target_path);
    let scan_root = normalize_windows_path(&settings.scan_root);
    let local_catalog_dir = request
        .local_catalog_dir
        .map(|p| normalize_windows_path(&p))
        .filter(|p| !p.is_empty())
        .unwrap_or_else(|| {
            PathBuf::from(&scan_root)
                .join(&request.catalog_name)
                .to_string_lossy()
                .to_string()
        });

    tokio::task::spawn_blocking(move || {
        let report = execute_checkout(
            &request.catalog_name,
            &local_catalog_dir,
            &nas_target,
            &settings.machine_id,
            &settings.machine_name,
            request.include_smart_previews,
            request.note.as_deref(),
            true,
            |ev| {
                let _ = on_progress.send(ev);
            },
        )?;
        crate::core::scanner::clear_dir_size_cache();
        Ok(report)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn check_checkin_conflicts(catalog_name: String) -> Result<CheckinConflictReport, String> {
    let settings = load_settings();
    let nas_target = normalize_windows_path(&settings.nas_target_path);

    tokio::task::spawn_blocking(move || {
        let nas_catalog_dir = Path::new(&nas_target).join(&catalog_name);
        core_check_checkin_conflicts(&nas_catalog_dir, &catalog_name, &settings.machine_id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn checkin_catalog(
    request: CheckinRequest,
    on_progress: Channel<ProgressEvent>,
) -> Result<CheckinReport, String> {
    let settings = load_settings();
    let nas_target = normalize_windows_path(&settings.nas_target_path);

    tokio::task::spawn_blocking(move || {
        let report = execute_checkin(
            &request.catalog_dir,
            &request.catalog_name,
            &nas_target,
            &settings.machine_id,
            &settings.machine_name,
            settings.zstd_compression_level,
            request.force_overwrite,
            true,
            |ev| {
                let _ = on_progress.send(ev);
            },
        )?;

        crate::core::scanner::clear_dir_size_cache();

        if settings.auto_prune_after_snapshot {
            let catalog_stem = &report.catalog_name;
            let local_backups_dir = Path::new(&request.catalog_dir).join("Backups");
            if let Ok(ret) = evaluate_directory_retention(
                &local_backups_dir,
                catalog_stem,
                settings.retention_count,
                false,
            ) {
                let to_prune: Vec<String> =
                    ret.expired_candidates.into_iter().map(|c| c.path).collect();
                let _ = prune_backup_files(&to_prune);
            }
            let nas_catalog_dir = Path::new(&nas_target).join(catalog_stem);
            if let Ok(ret) = evaluate_directory_retention(
                &nas_catalog_dir,
                catalog_stem,
                settings.retention_count,
                true,
            ) {
                let to_prune: Vec<String> =
                    ret.expired_candidates.into_iter().map(|c| c.path).collect();
                let _ = prune_backup_files(&to_prune);
            }
        }

        Ok(report)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn pull_checkin(
    request: PullCheckinRequest,
    on_progress: Channel<ProgressEvent>,
) -> Result<PullCheckinReport, String> {
    let settings = load_settings();
    let nas_target = normalize_windows_path(&settings.nas_target_path);

    tokio::task::spawn_blocking(move || {
        let report = execute_pull_checkin(
            &request.catalog_dir,
            &request.catalog_name,
            &nas_target,
            true,
            |ev| {
                let _ = on_progress.send(ev);
            },
        )?;
        crate::core::scanner::clear_dir_size_cache();
        Ok(report)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn force_release_lease(catalog_name: String) -> Result<(), String> {
    let settings = load_settings();
    let nas_target = normalize_windows_path(&settings.nas_target_path);

    tokio::task::spawn_blocking(move || {
        let nas_catalog_dir = Path::new(&nas_target).join(&catalog_name);
        core_force_release_lease(&nas_catalog_dir)
    })
    .await
    .map_err(|e| e.to_string())?
}
