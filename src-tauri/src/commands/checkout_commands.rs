use crate::commands::catalog_commands::normalize_windows_path;
use crate::core::archiver::{execute_snapshot_cancellable, SnapshotExecutionOptions};
use crate::core::checkout::{
    bundle_smart_previews_cancellable, check_checkin_conflicts as core_check_checkin_conflicts,
    ensure_not_checked_out_elsewhere, execute_checkin_cancellable, execute_checkout_cancellable,
    execute_pull_checkin_cancellable, force_release_lease as core_force_release_lease,
    CheckinOptions, CheckoutOptions,
};
use crate::core::config::load_settings;
use crate::core::media::{
    stage_catalog_media_cancellable, sync_catalog_media_to_nas_cancellable,
    write_nas_media_manifest, ReturnMediaOptions, StageMediaOptions,
};
use crate::core::progress::{OperationRegistry, OPERATION_CANCELLED};
use crate::core::retention::{evaluate_directory_retention, prune_backup_files};
use crate::models::{
    CheckinConflictReport, CheckinReport, CheckinRequest, CheckoutReport, CheckoutRequest,
    PrepareTravelBundleReport, PrepareTravelBundleRequest, ProgressEvent, PullCheckinReport,
    PullCheckinRequest,
};
use std::path::{Path, PathBuf};
use tauri::ipc::Channel;
use tauri::State;

#[tauri::command]
pub async fn prepare_travel_bundle(
    request: PrepareTravelBundleRequest,
    on_progress: Channel<ProgressEvent>,
    registry: State<'_, OperationRegistry>,
) -> Result<PrepareTravelBundleReport, String> {
    let settings = load_settings();
    let raw_nas_target = request
        .custom_nas_path
        .unwrap_or(settings.nas_target_path);
    let nas_target = normalize_windows_path(&raw_nas_target);
    let level = settings.zstd_compression_level;
    let machine_id = settings.machine_id.clone();
    let op_id = request
        .operation_id
        .clone()
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let (cancel_flag, op_guard) = registry.register(&op_id);

    tracing::info!(
        operation_id = %op_id,
        catalog_dir = %request.catalog_dir,
        include_smart_previews = request.include_smart_previews,
        "Starting travel bundle preparation"
    );

    tokio::task::spawn_blocking(move || {
        let _op_guard = op_guard;
        if let Some(stem) = crate::commands::backup_commands::resolve_catalog_stem_for_guard(
            &request.catalog_dir,
            request.catalog_name.as_deref(),
        ) {
            ensure_not_checked_out_elsewhere(Path::new(&nas_target), &stem, &machine_id)?;
        }

        let snapshot = execute_snapshot_cancellable(
            &SnapshotExecutionOptions {
                catalog_dir: &request.catalog_dir,
                catalog_name: request.catalog_name.as_deref(),
                replicate_to_nas: true,
                nas_target_root: &nas_target,
                compression_level: level,
                enforce_process_check: true,
            },
            &cancel_flag,
            |ev| {
                let _ = on_progress.send(ev);
            },
        )
        .map_err(|e| {
            if e == OPERATION_CANCELLED {
                tracing::warn!(operation_id = %op_id, "Travel bundle cancelled during snapshot");
            } else {
                tracing::error!(operation_id = %op_id, error = %e, "Travel bundle snapshot failed");
            }
            e
        })?;

        let mut smart_previews_bundled = false;
        let mut smart_previews_report = None;
        let mut warning = snapshot.warning.clone();

        if request.include_smart_previews {
            if snapshot.nas_replicated {
                let nas_catalog_dir = Path::new(&nas_target).join(&snapshot.catalog_name);
                let sp_res = bundle_smart_previews_cancellable(
                    Path::new(&request.catalog_dir),
                    &snapshot.catalog_name,
                    &nas_catalog_dir,
                    &cancel_flag,
                    |ev| {
                        let _ = on_progress.send(ev);
                    },
                )
                .map_err(|e| {
                    if e == OPERATION_CANCELLED {
                        tracing::warn!(operation_id = %op_id, "Travel bundle cancelled during Smart Previews");
                    } else {
                        tracing::error!(operation_id = %op_id, error = %e, "Smart Previews bundling failed");
                    }
                    e
                })?;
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

        if snapshot.nas_replicated {
            let nas_photo_root = normalize_windows_path(&settings.nas_photo_root);
            let ssd_photo_root = normalize_windows_path(&settings.travel_ssd_photo_root);
            if !nas_photo_root.is_empty() || !ssd_photo_root.is_empty() {
                let lrcat = Path::new(&request.catalog_dir)
                    .join(format!("{}.lrcat", snapshot.catalog_name));
                let nas_catalog_dir = Path::new(&nas_target).join(&snapshot.catalog_name);
                if let Err(e) = write_nas_media_manifest(
                    &snapshot.catalog_name,
                    &lrcat,
                    &nas_catalog_dir,
                    &nas_photo_root,
                    &ssd_photo_root,
                ) {
                    tracing::warn!(
                        catalog = %snapshot.catalog_name,
                        error = %e,
                        "Failed to write NAS media_manifest.json after travel bundle"
                    );
                }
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

        tracing::info!(
            operation_id = %op_id,
            catalog = %snapshot.catalog_name,
            smart_previews_bundled = smart_previews_bundled,
            "Travel bundle preparation completed"
        );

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
    registry: State<'_, OperationRegistry>,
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
    let op_id = request
        .operation_id
        .clone()
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let (cancel_flag, op_guard) = registry.register(&op_id);

    tracing::info!(
        operation_id = %op_id,
        catalog = %request.catalog_name,
        local_dir = %local_catalog_dir,
        include_smart_previews = request.include_smart_previews,
        "Starting catalog checkout"
    );

    tokio::task::spawn_blocking(move || {
        let _op_guard = op_guard;
        let nas_photo_root = normalize_windows_path(&settings.nas_photo_root);
        let ssd_photo_root = normalize_windows_path(
            request
                .ssd_photo_root_override
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(&settings.travel_ssd_photo_root),
        );

        if !request.stage_folders.is_empty() {
            if nas_photo_root.is_empty() || !Path::new(&nas_photo_root).exists() {
                return Err(format!(
                    "NAS Photo Root '{}' is not configured or unreachable. Configure it in Settings before staging RAWs.",
                    nas_photo_root
                ));
            }
            if ssd_photo_root.is_empty() {
                return Err(
                    "Travel SSD Photo Root is not configured. Configure it in Settings or choose an override before staging RAWs."
                        .to_string(),
                );
            }
        }

        let mut report = match execute_checkout_cancellable(
            &CheckoutOptions {
                catalog_name: &request.catalog_name,
                local_catalog_dir: &local_catalog_dir,
                nas_target_root: &nas_target,
                machine_id: &settings.machine_id,
                machine_name: &settings.machine_name,
                include_smart_previews: request.include_smart_previews,
                note: request.note.as_deref(),
                enforce_process_check: true,
            },
            &cancel_flag,
            |ev| {
                let _ = on_progress.send(ev);
            },
        ) {
            Ok(rep) => rep,
            Err(e) if e == OPERATION_CANCELLED => {
                tracing::warn!(operation_id = %op_id, catalog = %request.catalog_name, "Catalog checkout cancelled by user");
                return Err(e);
            }
            Err(e) => {
                tracing::error!(operation_id = %op_id, catalog = %request.catalog_name, error = %e, "Catalog checkout failed");
                return Err(e);
            }
        };

        if !request.stage_folders.is_empty() {
            let stage_res = stage_catalog_media_cancellable(
                &StageMediaOptions {
                    catalog_dir: Path::new(&local_catalog_dir),
                    catalog_name: &request.catalog_name,
                    nas_photo_root: &nas_photo_root,
                    ssd_photo_root: &ssd_photo_root,
                    selected_folders: &request.stage_folders,
                    worker_count: settings.media_transfer_workers,
                    verify_blake3: request.verify_blake3,
                    skip_remap: false,
                    enforce_process_check: true,
                },
                &cancel_flag,
                |ev| {
                    let _ = on_progress.send(ev);
                },
            );
            match stage_res {
                Ok(stage_rep) => {
                    report.media_stage_report = Some(stage_rep);
                }
                Err(e) => {
                    let msg = format!(
                        "Catalog was checked out, but Travel RAW staging did not complete: {}. You can retry from the Travel RAWs button.",
                        e
                    );
                    report.warning = Some(match report.warning {
                        Some(w) => format!("{} {}", w, msg),
                        None => msg,
                    });
                }
            }
        }

        tracing::info!(
            operation_id = %op_id,
            catalog = %report.catalog_name,
            lease_id = %report.lease.lease_id,
            smart_previews_extracted = report.smart_previews_extracted,
            media_staged = report.media_stage_report.is_some(),
            "Catalog checkout completed"
        );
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
    registry: State<'_, OperationRegistry>,
) -> Result<CheckinReport, String> {
    let settings = load_settings();
    let nas_target = normalize_windows_path(&settings.nas_target_path);
    let op_id = request
        .operation_id
        .clone()
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let (cancel_flag, op_guard) = registry.register(&op_id);

    tracing::info!(
        operation_id = %op_id,
        catalog = %request.catalog_name,
        force_overwrite = request.force_overwrite,
        "Starting catalog check-in"
    );

    tokio::task::spawn_blocking(move || {
        let _op_guard = op_guard;
        let nas_photo_root = normalize_windows_path(&settings.nas_photo_root);
        let ssd_photo_root = normalize_windows_path(
            request
                .ssd_photo_root_override
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(&settings.travel_ssd_photo_root),
        );

        let media_return_report = if request.sync_raws_to_nas {
            // Pre-flight lease & conflict check BEFORE mutating local .lrcat roots
            let nas_catalog_dir = Path::new(&nas_target).join(&request.catalog_name);
            let conflict_check = crate::core::checkout::check_checkin_conflicts(
                &nas_catalog_dir,
                &request.catalog_name,
                &settings.machine_id,
            )?;
            if conflict_check.has_conflict && !request.force_overwrite {
                return Err(format!(
                    "CONFLICT_DETECTED: Newer backup(s) appeared on the NAS after checkout base '{}': {}. Resolve or confirm overwrite to proceed.",
                    conflict_check.base_backup_filename,
                    conflict_check.newer_nas_backups.join(", ")
                ));
            }

            let ret_rep = sync_catalog_media_to_nas_cancellable(
                &ReturnMediaOptions {
                    catalog_dir: Path::new(&request.catalog_dir),
                    catalog_name: &request.catalog_name,
                    nas_photo_root: &nas_photo_root,
                    ssd_photo_root: &ssd_photo_root,
                    worker_count: settings.media_transfer_workers,
                    verify_blake3: request.verify_blake3,
                    enforce_process_check: true,
                },
                &cancel_flag,
                |ev| {
                    let _ = on_progress.send(ev);
                },
            )?;
            Some(ret_rep)
        } else {
            None
        };

        let mut report = match execute_checkin_cancellable(
            &CheckinOptions {
                catalog_dir: &request.catalog_dir,
                catalog_name: &request.catalog_name,
                nas_target_root: &nas_target,
                machine_id: &settings.machine_id,
                machine_name: &settings.machine_name,
                compression_level: settings.zstd_compression_level,
                force_overwrite: request.force_overwrite,
                enforce_process_check: true,
            },
            &cancel_flag,
            |ev| {
                let _ = on_progress.send(ev);
            },
        ) {
            Ok(rep) => {
                tracing::info!(
                    operation_id = %op_id,
                    catalog = %rep.catalog_name,
                    blake3 = %rep.last_checkin.checkin_backup_blake3,
                    "Catalog check-in completed"
                );
                rep
            }
            Err(e) if e == OPERATION_CANCELLED => {
                tracing::warn!(operation_id = %op_id, catalog = %request.catalog_name, "Catalog check-in cancelled by user");
                return Err(e);
            }
            Err(e) => {
                tracing::error!(operation_id = %op_id, catalog = %request.catalog_name, error = %e, "Catalog check-in failed");
                return Err(e);
            }
        };

        report.media_return_report = media_return_report;

        if !nas_photo_root.is_empty() || !ssd_photo_root.is_empty() {
            let lrcat = Path::new(&request.catalog_dir)
                .join(format!("{}.lrcat", report.catalog_name));
            let nas_catalog_dir = Path::new(&nas_target).join(&report.catalog_name);
            if let Err(e) = write_nas_media_manifest(
                &report.catalog_name,
                &lrcat,
                &nas_catalog_dir,
                &nas_photo_root,
                &ssd_photo_root,
            ) {
                tracing::warn!(
                    catalog = %report.catalog_name,
                    error = %e,
                    "Failed to write NAS media_manifest.json after check-in"
                );
            }
        }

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
    registry: State<'_, OperationRegistry>,
) -> Result<PullCheckinReport, String> {
    let settings = load_settings();
    let nas_target = normalize_windows_path(&settings.nas_target_path);
    let op_id = request
        .operation_id
        .clone()
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let (cancel_flag, op_guard) = registry.register(&op_id);

    tracing::info!(
        operation_id = %op_id,
        catalog = %request.catalog_name,
        "Starting pull of latest check-in"
    );

    tokio::task::spawn_blocking(move || {
        let _op_guard = op_guard;
        let result = execute_pull_checkin_cancellable(
            &request.catalog_dir,
            &request.catalog_name,
            &nas_target,
            true,
            &cancel_flag,
            |ev| {
                let _ = on_progress.send(ev);
            },
        );
        match &result {
            Ok(rep) => {
                tracing::info!(
                    operation_id = %op_id,
                    catalog = %rep.catalog_name,
                    blake3 = %rep.last_checkin.checkin_backup_blake3,
                    "Pull check-in completed"
                );
                crate::core::scanner::clear_dir_size_cache();
            }
            Err(e) if e == OPERATION_CANCELLED => {
                tracing::warn!(operation_id = %op_id, catalog = %request.catalog_name, "Pull check-in cancelled by user");
            }
            Err(e) => {
                tracing::error!(operation_id = %op_id, catalog = %request.catalog_name, error = %e, "Pull check-in failed");
            }
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn force_release_lease(catalog_name: String) -> Result<(), String> {
    let settings = load_settings();
    let nas_target = normalize_windows_path(&settings.nas_target_path);

    tracing::warn!(catalog = %catalog_name, "Force-releasing NAS checkout lease");

    tokio::task::spawn_blocking(move || {
        let nas_catalog_dir = Path::new(&nas_target).join(&catalog_name);
        core_force_release_lease(&nas_catalog_dir)
    })
    .await
    .map_err(|e| e.to_string())?
}
