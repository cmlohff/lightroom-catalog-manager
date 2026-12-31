use crate::core::io_utils::write_json_atomic;
use crate::core::retention::{matches_catalog_backup_filename, parse_backup_timestamp};
use crate::models::{CheckinConflictReport, CheckoutLease, LastCheckin, LocalSyncState};
use chrono::NaiveDateTime;
use std::fs;
use std::path::{Path, PathBuf};

pub const LEASE_FILENAME: &str = "checkout_lease.json";
pub const LAST_CHECKIN_FILENAME: &str = "last_checkin.json";
pub const LOCAL_SYNC_STATE_FILENAME: &str = ".lcm_sync_state.json";

pub fn read_nas_lease(nas_catalog_dir: &Path) -> Result<Option<CheckoutLease>, String> {
    let path = nas_catalog_dir.join(LEASE_FILENAME);
    if !path.exists() {
        return Ok(None);
    }
    let content = fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read NAS checkout lease {:?}: {}", path, e))?;
    if content.trim().is_empty() {
        return Err(format!(
            "NAS checkout lease {:?} is empty/corrupted (likely from an interrupted checkout). Use Force Release to clear it.",
            path
        ));
    }
    let lease: CheckoutLease = serde_json::from_str(&content).map_err(|e| {
        format!(
            "Failed to parse NAS checkout lease {:?} ({}). Use Force Release if the lease was corrupted.",
            path, e
        )
    })?;
    Ok(Some(lease))
}

pub fn read_last_checkin(nas_catalog_dir: &Path) -> Result<Option<LastCheckin>, String> {
    let path = nas_catalog_dir.join(LAST_CHECKIN_FILENAME);
    if !path.exists() {
        return Ok(None);
    }
    let content = fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read NAS last check-in {:?}: {}", path, e))?;
    let checkin: LastCheckin = serde_json::from_str(&content)
        .map_err(|e| format!("Failed to parse NAS last check-in {:?}: {}", path, e))?;
    Ok(Some(checkin))
}

pub fn read_local_sync_state(catalog_dir: &Path) -> Result<LocalSyncState, String> {
    let path = catalog_dir.join(LOCAL_SYNC_STATE_FILENAME);
    if !path.exists() {
        return Ok(LocalSyncState::default());
    }
    let content = fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read local sync state {:?}: {}", path, e))?;
    let state: LocalSyncState = serde_json::from_str(&content)
        .map_err(|e| format!("Failed to parse local sync state {:?}: {}", path, e))?;
    Ok(state)
}

pub fn write_local_sync_state(catalog_dir: &Path, state: &LocalSyncState) -> Result<(), String> {
    let path = catalog_dir.join(LOCAL_SYNC_STATE_FILENAME);
    write_json_atomic(&path, state)
}

/// Hard guardrail: rejects snapshot/restore operations if the catalog is currently leased by another machine on the NAS.
pub fn ensure_not_checked_out_elsewhere(
    nas_target_root: &Path,
    catalog_stem: &str,
    machine_id: &str,
) -> Result<(), String> {
    let nas_catalog_dir = nas_target_root.join(catalog_stem);
    if !nas_catalog_dir.exists() {
        return Ok(());
    }
    if let Some(lease) = read_nas_lease(&nas_catalog_dir)? {
        if lease.checked_out_by_id != machine_id {
            return Err(format!(
                "Catalog '{}' is currently checked out to '{}' (since {}). Check it in from that machine or force-release the lease before modifying it here.",
                catalog_stem, lease.checked_out_by_name, lease.checked_out_at
            ));
        }
    }
    Ok(())
}

/// Finds the newest verified `.tar.zst` backup for `catalog_stem` in `nas_catalog_dir`.
pub fn find_latest_nas_backup(
    nas_catalog_dir: &Path,
    catalog_stem: &str,
) -> Result<Option<(PathBuf, String, NaiveDateTime)>, String> {
    if !nas_catalog_dir.exists() {
        return Ok(None);
    }

    let mut backups: Vec<(NaiveDateTime, PathBuf, String)> = Vec::new();
    for entry in fs::read_dir(nas_catalog_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        if entry.file_type().map(|ft| ft.is_file()).unwrap_or(false) {
            let path = entry.path();
            if let Some(fname) = entry.file_name().to_str().map(|s| s.to_string()) {
                if matches_catalog_backup_filename(&fname, catalog_stem) {
                    if let Some(dt) = parse_backup_timestamp(&fname) {
                        backups.push((dt, path, fname));
                    }
                }
            }
        }
    }

    backups.sort_by_key(|a| std::cmp::Reverse(a.0));
    Ok(backups.into_iter().next().map(|(dt, p, f)| (p, f, dt)))
}

/// Finds any NAS backup archives for `catalog_stem` that are newer than `base_backup_filename`.
pub fn find_newer_nas_backups(
    nas_catalog_dir: &Path,
    catalog_stem: &str,
    base_backup_filename: &str,
) -> Result<Vec<String>, String> {
    if !nas_catalog_dir.exists() {
        return Ok(Vec::new());
    }

    let base_dt = parse_backup_timestamp(base_backup_filename);
    let mut newer: Vec<(NaiveDateTime, String)> = Vec::new();

    for entry in fs::read_dir(nas_catalog_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        if entry.file_type().map(|ft| ft.is_file()).unwrap_or(false) {
            if let Some(fname) = entry.file_name().to_str() {
                if matches_catalog_backup_filename(fname, catalog_stem) {
                    if let Some(dt) = parse_backup_timestamp(fname) {
                        let is_newer = match base_dt {
                            Some(bdt) => dt > bdt,
                            None => fname != base_backup_filename,
                        };
                        if is_newer {
                            newer.push((dt, fname.to_string()));
                        }
                    }
                }
            }
        }
    }

    newer.sort_by_key(|a| std::cmp::Reverse(a.0));
    Ok(newer.into_iter().map(|(_, f)| f).collect())
}

/// Pre-flight check for check-in divergence conflicts.
pub fn check_checkin_conflicts(
    nas_catalog_dir: &Path,
    catalog_stem: &str,
    machine_id: &str,
) -> Result<CheckinConflictReport, String> {
    let lease = read_nas_lease(nas_catalog_dir)?.ok_or_else(|| {
        format!(
            "No active checkout lease found on NAS for catalog '{}'.",
            catalog_stem
        )
    })?;

    if lease.checked_out_by_id != machine_id {
        return Err(format!(
            "Catalog '{}' is checked out to '{}', not this machine.",
            catalog_stem, lease.checked_out_by_name
        ));
    }

    let newer =
        find_newer_nas_backups(nas_catalog_dir, catalog_stem, &lease.base_backup_filename)?;
    Ok(CheckinConflictReport {
        has_conflict: !newer.is_empty(),
        base_backup_filename: lease.base_backup_filename,
        newer_nas_backups: newer,
    })
}

/// Emergency recovery: deletes `<nas_catalog_dir>\checkout_lease.json` if a travel laptop
/// is lost, damaged, or unavailable.
pub fn force_release_lease(nas_catalog_dir: &Path) -> Result<(), String> {
    let lease_path = nas_catalog_dir.join(LEASE_FILENAME);
    if !lease_path.exists() {
        return Ok(());
    }
    fs::remove_file(&lease_path).map_err(|e| {
        format!(
            "Failed to force-release checkout lease {:?}: {}",
            lease_path, e
        )
    })
}
