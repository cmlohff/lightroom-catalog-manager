use super::lease::{
    find_latest_nas_backup, find_newer_nas_backups, read_last_checkin, read_nas_lease,
    write_local_sync_state, LAST_CHECKIN_FILENAME, LEASE_FILENAME,
};
use super::smart_previews::{extract_smart_previews_cancellable, smart_previews_archive_name};
use crate::core::archiver::{execute_snapshot_cancellable, SnapshotExecutionOptions};
use crate::core::io_utils::{compute_file_blake3, read_sidecar_blake3, write_json_atomic};
use crate::core::process::{is_catalog_locked, is_lightroom_running};
use crate::core::progress::check_cancelled;
use crate::core::restorer::execute_restore_cancellable;
use crate::core::AutoCleanPath;
use crate::models::{
    CheckinReport, CheckoutLease, CheckoutReport, LastCheckin, LocalSyncState, ProgressEvent,
    PullCheckinReport,
};
use chrono::Utc;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;
use std::sync::atomic::AtomicBool;

#[derive(Debug, Clone, Copy)]
pub struct CheckoutOptions<'a> {
    pub catalog_name: &'a str,
    pub local_catalog_dir: &'a str,
    pub nas_target_root: &'a str,
    pub machine_id: &'a str,
    pub machine_name: &'a str,
    pub include_smart_previews: bool,
    pub note: Option<&'a str>,
    pub enforce_process_check: bool,
}

/// Checks out a catalog from the NAS onto this machine with atomic lease acquisition,
/// fresh-laptop or in-place restore, optional Smart Previews extraction, and automatic
/// lease rollback on any failure.
pub fn execute_checkout<F>(
    opts: &CheckoutOptions<'_>,
    progress_callback: F,
) -> Result<CheckoutReport, String>
where
    F: Fn(ProgressEvent),
{
    let cancel_flag = AtomicBool::new(false);
    execute_checkout_cancellable(opts, &cancel_flag, progress_callback)
}

pub fn execute_checkout_cancellable<F>(
    opts: &CheckoutOptions<'_>,
    cancel_flag: &AtomicBool,
    progress_callback: F,
) -> Result<CheckoutReport, String>
where
    F: Fn(ProgressEvent),
{
    let CheckoutOptions {
        catalog_name,
        local_catalog_dir: local_catalog_dir_str,
        nas_target_root: nas_target_root_str,
        machine_id,
        machine_name,
        include_smart_previews,
        note,
        enforce_process_check,
    } = *opts;
    check_cancelled(cancel_flag)?;
    let nas_root = Path::new(nas_target_root_str);
    if !nas_root.exists() {
        return Err(format!(
            "NAS target path '{}' is offline or unreachable. Connect to the NAS to check out a catalog.",
            nas_target_root_str
        ));
    }

    if enforce_process_check && is_lightroom_running() {
        return Err(
            "Adobe Lightroom is currently running. Please close Lightroom before checking out a catalog."
                .to_string(),
        );
    }

    let local_catalog_dir = Path::new(local_catalog_dir_str);
    if local_catalog_dir.exists() && is_catalog_locked(local_catalog_dir, catalog_name) {
        return Err(format!(
            "Local catalog '{}.lrcat' has an active .lock file. Ensure Lightroom has exited cleanly.",
            catalog_name
        ));
    }

    let nas_catalog_dir = nas_root.join(catalog_name);
    if !nas_catalog_dir.is_dir() {
        return Err(format!(
            "Catalog '{}' was not found on the NAS at {:?}.",
            catalog_name, nas_catalog_dir
        ));
    }

    let (latest_backup_path, latest_backup_filename, _) =
        find_latest_nas_backup(&nas_catalog_dir, catalog_name)?.ok_or_else(|| {
            format!(
                "No verified .tar.zst backups found on the NAS for catalog '{}'. Create a snapshot on your Desktop first.",
                catalog_name
            )
        })?;

    progress_callback(ProgressEvent {
        phase: "AcquiringLease".to_string(),
        bytes_processed: 0,
        total_bytes: 0,
        rate_mb_s: 0.0,
        message: format!("Acquiring atomic checkout lease for '{}'...", catalog_name),
    });

    let base_backup_blake3 = match read_sidecar_blake3(&latest_backup_path)? {
        Some(h) => h,
        None => compute_file_blake3(&latest_backup_path)?,
    };

    let sp_archive_name = smart_previews_archive_name(catalog_name);
    let nas_sp_path = nas_catalog_dir.join(&sp_archive_name);
    let (sp_filename, sp_blake3) = if nas_sp_path.is_file() {
        let hash = read_sidecar_blake3(&nas_sp_path)?;
        (Some(sp_archive_name), hash)
    } else {
        (None, None)
    };

    let now_rfc3339 = Utc::now().to_rfc3339();
    let cleaned_note = note
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    let lease = CheckoutLease {
        schema_version: 1,
        lease_id: uuid::Uuid::new_v4().to_string(),
        catalog_name: catalog_name.to_string(),
        checked_out_by_id: machine_id.to_string(),
        checked_out_by_name: machine_name.to_string(),
        checked_out_at: now_rfc3339.clone(),
        base_backup_filename: latest_backup_filename,
        base_backup_blake3: base_backup_blake3.clone(),
        smart_previews_filename: sp_filename,
        smart_previews_blake3: sp_blake3,
        note: cleaned_note,
    };

    // Atomic lease acquisition via create_new(true)
    let lease_path = nas_catalog_dir.join(LEASE_FILENAME);
    let lease_file_res = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&lease_path);

    let mut lease_file = match lease_file_res {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            if let Ok(Some(existing)) = read_nas_lease(&nas_catalog_dir) {
                return Err(format!(
                    "Catalog '{}' is already checked out to '{}' (since {}).",
                    catalog_name, existing.checked_out_by_name, existing.checked_out_at
                ));
            }
            return Err(format!(
                "Catalog '{}' already has an active checkout lease on the NAS.",
                catalog_name
            ));
        }
        Err(e) => {
            return Err(format!(
                "Failed to acquire checkout lease on NAS ({:?}): {}",
                lease_path, e
            ));
        }
    };

    // Guard the lease file so ANY failure below automatically rolls back (deletes) the NAS lease.
    let mut lease_guard = AutoCleanPath::file(lease_path.clone());

    let post_lease_res: Result<(crate::models::RestoreReport, bool, Option<String>), String> =
        (|| {
            let lease_json = serde_json::to_string_pretty(&lease)
                .map_err(|e| format!("Failed to serialize checkout lease: {}", e))?;
            lease_file
                .write_all(lease_json.as_bytes())
                .and_then(|_| lease_file.flush())
                .and_then(|_| lease_file.sync_all())
                .map_err(|e| format!("Failed to write checkout lease to NAS: {}", e))?;
            drop(lease_file);

            // Ensure local catalog directory exists (supports fresh laptop checkouts)
            if !local_catalog_dir.exists() {
                fs::create_dir_all(local_catalog_dir).map_err(|e| {
                    format!(
                        "Failed to create local catalog directory {:?}: {}",
                        local_catalog_dir, e
                    )
                })?;
            }

            let restore_report = execute_restore_cancellable(
                &latest_backup_path.to_string_lossy(),
                local_catalog_dir_str,
                Some(catalog_name),
                enforce_process_check,
                cancel_flag,
                &progress_callback,
            )?;

            let mut smart_previews_extracted = false;
            let mut warning = restore_report.warning.clone();

            if include_smart_previews {
                if nas_sp_path.is_file() {
                    extract_smart_previews_cancellable(
                        &nas_sp_path,
                        local_catalog_dir,
                        cancel_flag,
                        &progress_callback,
                    )?;
                    smart_previews_extracted = true;
                } else {
                    let msg = "No Smart Previews travel bundle was found on the NAS; catalog checked out without Smart Previews.".to_string();
                    warning = Some(match warning {
                        Some(w) => format!("{} {}", w, msg),
                        None => msg,
                    });
                }
            }

            let sync_state = LocalSyncState {
                last_synced_backup_blake3: Some(base_backup_blake3),
                last_synced_at: Some(now_rfc3339),
                active_lease: Some(lease.clone()),
            };
            write_local_sync_state(local_catalog_dir, &sync_state)?;

            Ok((restore_report, smart_previews_extracted, warning))
        })();

    let (restore_report, smart_previews_extracted, warning) = match post_lease_res {
        Ok(res) => {
            lease_guard.disarm();
            res
        }
        Err(err) => {
            lease_guard.disarm();
            if let Err(rm_err) = fs::remove_file(&lease_path) {
                if rm_err.kind() != std::io::ErrorKind::NotFound {
                    tracing::error!(
                        path = %lease_path.display(),
                        error = %rm_err,
                        "Failed to roll back NAS checkout lease after checkout error"
                    );
                    if err == crate::core::progress::OPERATION_CANCELLED {
                        return Err(format!(
                            "Checkout cancelled, but failed to remove NAS lease {:?} ({}). Use Force Release once the NAS is reachable.",
                            lease_path, rm_err
                        ));
                    }
                    return Err(format!(
                        "{} (Additionally, failed to roll back NAS lease {:?}: {}. Use Force Release once the NAS is reachable.)",
                        err, lease_path, rm_err
                    ));
                }
            }
            return Err(err);
        }
    };

    progress_callback(ProgressEvent {
        phase: "Complete".to_string(),
        bytes_processed: 0,
        total_bytes: 0,
        rate_mb_s: 0.0,
        message: format!("Catalog '{}' checked out successfully!", catalog_name),
    });

    Ok(CheckoutReport {
        catalog_name: catalog_name.to_string(),
        local_catalog_dir: local_catalog_dir_str.to_string(),
        lease,
        restore_report,
        smart_previews_extracted,
        media_stage_report: None,
        warning,
    })
}

#[derive(Debug, Clone, Copy)]
pub struct CheckinOptions<'a> {
    pub catalog_dir: &'a str,
    pub catalog_name: &'a str,
    pub nas_target_root: &'a str,
    pub machine_id: &'a str,
    pub machine_name: &'a str,
    pub compression_level: i32,
    pub force_overwrite: bool,
    pub enforce_process_check: bool,
}

/// Checks a leased catalog back into the NAS: verifies lease ownership, checks for
/// divergence conflicts, snapshots + replicates to NAS, writes `last_checkin.json`,
/// removes `checkout_lease.json`, and updates local sync state.
pub fn execute_checkin<F>(
    opts: &CheckinOptions<'_>,
    progress_callback: F,
) -> Result<CheckinReport, String>
where
    F: Fn(ProgressEvent),
{
    let cancel_flag = AtomicBool::new(false);
    execute_checkin_cancellable(opts, &cancel_flag, progress_callback)
}

pub fn execute_checkin_cancellable<F>(
    opts: &CheckinOptions<'_>,
    cancel_flag: &AtomicBool,
    progress_callback: F,
) -> Result<CheckinReport, String>
where
    F: Fn(ProgressEvent),
{
    let CheckinOptions {
        catalog_dir: catalog_dir_str,
        catalog_name,
        nas_target_root: nas_target_root_str,
        machine_id,
        machine_name,
        compression_level,
        force_overwrite,
        enforce_process_check,
    } = *opts;
    check_cancelled(cancel_flag)?;
    let nas_root = Path::new(nas_target_root_str);
    if !nas_root.exists() {
        return Err(format!(
            "NAS target path '{}' is offline or unreachable. Connect to the NAS to check in.",
            nas_target_root_str
        ));
    }

    if enforce_process_check && is_lightroom_running() {
        return Err(
            "Adobe Lightroom is currently running. Please close Lightroom before checking in."
                .to_string(),
        );
    }

    let catalog_dir = Path::new(catalog_dir_str);
    if is_catalog_locked(catalog_dir, catalog_name) {
        return Err(format!(
            "Catalog '{}.lrcat' has an active .lock file. Ensure Lightroom has exited cleanly.",
            catalog_name
        ));
    }

    let nas_catalog_dir = nas_root.join(catalog_name);
    let lease = read_nas_lease(&nas_catalog_dir)?.ok_or_else(|| {
        format!(
            "No active checkout lease found on NAS for catalog '{}'. Cannot check in.",
            catalog_name
        )
    })?;

    if lease.checked_out_by_id != machine_id {
        return Err(format!(
            "Cannot check in '{}': the active lease belongs to '{}' (not this machine).",
            catalog_name, lease.checked_out_by_name
        ));
    }

    let newer_backups =
        find_newer_nas_backups(&nas_catalog_dir, catalog_name, &lease.base_backup_filename)?;
    if !newer_backups.is_empty() && !force_overwrite {
        return Err(format!(
            "CONFLICT_DETECTED: Newer backup(s) appeared on the NAS after checkout base '{}': {}. Resolve or confirm overwrite to proceed.",
            lease.base_backup_filename,
            newer_backups.join(", ")
        ));
    }

    let snapshot_report = execute_snapshot_cancellable(
        &SnapshotExecutionOptions {
            catalog_dir: catalog_dir_str,
            catalog_name: Some(catalog_name),
            replicate_to_nas: true,
            nas_target_root: nas_target_root_str,
            compression_level,
            enforce_process_check,
        },
        cancel_flag,
        &progress_callback,
    )?;

    let nas_backup_path_str = if snapshot_report.nas_replicated {
        snapshot_report.nas_backup_path.as_deref()
    } else {
        None
    }
    .ok_or_else(|| {
        format!(
            "Check-in aborted because NAS replication failed ({}). Your checkout lease remains active.",
            snapshot_report
                .warning
                .as_deref()
                .unwrap_or("unknown NAS error")
        )
    })?;
    let checkin_backup_filename = Path::new(nas_backup_path_str)
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "Invalid NAS backup filename".to_string())?
        .to_string();

    let checked_in_at = Utc::now().to_rfc3339();
    let last_checkin = LastCheckin {
        schema_version: 1,
        checked_in_by_id: machine_id.to_string(),
        checked_in_by_name: machine_name.to_string(),
        checked_in_at: checked_in_at.clone(),
        checkin_backup_filename,
        checkin_backup_blake3: snapshot_report.blake3_hash.clone(),
    };

    progress_callback(ProgressEvent {
        phase: "ReleasingLease".to_string(),
        bytes_processed: snapshot_report.compressed_bytes,
        total_bytes: snapshot_report.compressed_bytes,
        rate_mb_s: 0.0,
        message: "Recording check-in manifest and releasing NAS lease...".to_string(),
    });

    let last_checkin_path = nas_catalog_dir.join(LAST_CHECKIN_FILENAME);
    write_json_atomic(&last_checkin_path, &last_checkin)?;

    let lease_path = nas_catalog_dir.join(LEASE_FILENAME);
    if lease_path.exists() {
        fs::remove_file(&lease_path)
            .map_err(|e| format!("Failed to remove NAS checkout lease {:?}: {}", lease_path, e))?;
    }

    let new_sync_state = LocalSyncState {
        last_synced_backup_blake3: Some(last_checkin.checkin_backup_blake3.clone()),
        last_synced_at: Some(checked_in_at),
        active_lease: None,
    };
    write_local_sync_state(catalog_dir, &new_sync_state)?;

    progress_callback(ProgressEvent {
        phase: "Complete".to_string(),
        bytes_processed: snapshot_report.compressed_bytes,
        total_bytes: snapshot_report.compressed_bytes,
        rate_mb_s: 0.0,
        message: format!("Catalog '{}' checked in successfully!", catalog_name),
    });

    Ok(CheckinReport {
        catalog_name: catalog_name.to_string(),
        snapshot_report,
        last_checkin,
        media_return_report: None,
    })
}

/// Pulls the latest checked-in catalog backup from the NAS onto the Desktop (or another machine),
/// verifying no active lease exists, restoring the check-in archive, and updating local sync state.
pub fn execute_pull_checkin<F>(
    catalog_dir_str: &str,
    catalog_name: &str,
    nas_target_root_str: &str,
    enforce_process_check: bool,
    progress_callback: F,
) -> Result<PullCheckinReport, String>
where
    F: Fn(ProgressEvent),
{
    let cancel_flag = AtomicBool::new(false);
    execute_pull_checkin_cancellable(
        catalog_dir_str,
        catalog_name,
        nas_target_root_str,
        enforce_process_check,
        &cancel_flag,
        progress_callback,
    )
}

pub fn execute_pull_checkin_cancellable<F>(
    catalog_dir_str: &str,
    catalog_name: &str,
    nas_target_root_str: &str,
    enforce_process_check: bool,
    cancel_flag: &AtomicBool,
    progress_callback: F,
) -> Result<PullCheckinReport, String>
where
    F: Fn(ProgressEvent),
{
    check_cancelled(cancel_flag)?;
    let nas_root = Path::new(nas_target_root_str);
    if !nas_root.exists() {
        return Err(format!(
            "NAS target path '{}' is offline or unreachable.",
            nas_target_root_str
        ));
    }

    if enforce_process_check && is_lightroom_running() {
        return Err(
            "Adobe Lightroom is currently running. Please close Lightroom before pulling a check-in."
                .to_string(),
        );
    }

    let catalog_dir = Path::new(catalog_dir_str);
    if is_catalog_locked(catalog_dir, catalog_name) {
        return Err(format!(
            "Catalog '{}.lrcat' has an active .lock file. Ensure Lightroom has exited cleanly.",
            catalog_name
        ));
    }

    let nas_catalog_dir = nas_root.join(catalog_name);
    if let Some(lease) = read_nas_lease(&nas_catalog_dir)? {
        return Err(format!(
            "Cannot pull check-in: catalog '{}' is currently checked out to '{}' (since {}).",
            catalog_name, lease.checked_out_by_name, lease.checked_out_at
        ));
    }

    let last_checkin = read_last_checkin(&nas_catalog_dir)?.ok_or_else(|| {
        format!(
            "No check-in manifest (last_checkin.json) found on NAS for catalog '{}'.",
            catalog_name
        )
    })?;

    let backup_path = nas_catalog_dir.join(&last_checkin.checkin_backup_filename);
    if !backup_path.is_file() {
        return Err(format!(
            "Checked-in backup archive '{}' is missing on the NAS at {:?}.",
            last_checkin.checkin_backup_filename, backup_path
        ));
    }

    let restore_report = execute_restore_cancellable(
        &backup_path.to_string_lossy(),
        catalog_dir_str,
        Some(catalog_name),
        enforce_process_check,
        cancel_flag,
        progress_callback,
    )?;

    let new_sync_state = LocalSyncState {
        last_synced_backup_blake3: Some(last_checkin.checkin_backup_blake3.clone()),
        last_synced_at: Some(Utc::now().to_rfc3339()),
        active_lease: None,
    };
    write_local_sync_state(catalog_dir, &new_sync_state)?;

    Ok(PullCheckinReport {
        catalog_name: catalog_name.to_string(),
        restore_report,
        last_checkin,
    })
}
