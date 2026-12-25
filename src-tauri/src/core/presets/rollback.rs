use super::allowlist::{
    resolve_allowlisted_local_path, resolve_staged_path,
};
use super::archive::{
    atomic_copy_file, extract_allowlisted_archive, parse_presets_archive_timestamp,
    prune_versioned_archives, unique_timestamped_archive_name, verify_archive_blake3,
    write_archive_sidecar, write_tar_zst_files, TarZstWriteOptions,
};
use super::diff::scan_local_presets;
use super::ROLLBACK_ARCHIVE_PREFIX;
use crate::core::io_utils::{atomic_replace_file, read_sidecar_blake3, sidecar_path_for};
use crate::core::process::is_adobe_editing_app_running;
use crate::core::AutoCleanPath;
use crate::models::BackupEntry;
use chrono::NaiveDateTime;
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;

/// Archives the current local allowlisted presets into `rollback_dir\presets_rollback_YYYY-MM-DD_HHMMSS.tar.zst`
/// + `.blake3` and prunes older rollbacks beyond `retention_count`.
pub fn create_local_presets_rollback(
    appdata_root: &Path,
    rollback_dir: &Path,
    retention_count: usize,
) -> Result<PathBuf, String> {
    create_local_presets_rollback_scoped(appdata_root, rollback_dir, retention_count, false)
}

pub fn create_local_presets_rollback_scoped(
    appdata_root: &Path,
    rollback_dir: &Path,
    retention_count: usize,
    include_modules: bool,
) -> Result<PathBuf, String> {
    fs::create_dir_all(rollback_dir).map_err(|e| {
        format!(
            "Failed to create local presets rollback directory {:?}: {}",
            rollback_dir, e
        )
    })?;

    let local_map = scan_local_presets(appdata_root, include_modules)?;
    let mut files_to_pack: Vec<(String, PathBuf)> = Vec::with_capacity(local_map.len());
    let mut total_bytes = 0u64;
    for (key, entry) in &local_map {
        let abs = resolve_allowlisted_local_path(appdata_root, key, include_modules)?;
        files_to_pack.push((key.clone(), abs));
        total_bytes += entry.size;
    }

    let tmp_path = rollback_dir.join(format!(".tmp_{}.tar.zst", uuid::Uuid::new_v4()));
    let mut tmp_guard = AutoCleanPath::file(tmp_path.clone());
    let cancel_flag = AtomicBool::new(false);

    let (digest, _) = write_tar_zst_files(
        TarZstWriteOptions {
            dest_tmp_path: &tmp_path,
            files: &files_to_pack,
            total_bytes,
            compression_level: 3,
            phase: "CreatingRollback",
            message: "Saving local presets rollback snapshot...",
            cancel_flag: &cancel_flag,
        },
        &|_| {},
    )?;

    let archive_name = unique_timestamped_archive_name(rollback_dir, ROLLBACK_ARCHIVE_PREFIX);
    let final_path = rollback_dir.join(&archive_name);
    atomic_replace_file(&tmp_path, &final_path).map_err(|e| {
        format!(
            "Failed to promote local presets rollback {:?}: {}",
            final_path, e
        )
    })?;
    tmp_guard.disarm();

    write_archive_sidecar(&final_path, &digest, &archive_name)?;

    let pruned = prune_versioned_archives(
        rollback_dir,
        ROLLBACK_ARCHIVE_PREFIX,
        retention_count,
        Some(&archive_name),
    );
    tracing::info!(
        rollback = %final_path.display(),
        file_count = files_to_pack.len(),
        pruned_count = pruned.len(),
        "Created local presets rollback snapshot"
    );

    Ok(final_path)
}

/// Lists available local pre-pull rollback snapshots in `rollback_dir`, newest first.
pub fn list_presets_rollbacks(rollback_dir: &Path) -> Result<Vec<BackupEntry>, String> {
    if !rollback_dir.is_dir() {
        return Ok(Vec::new());
    }

    let mut entries: Vec<((NaiveDateTime, u32), BackupEntry)> = Vec::new();
    for entry in fs::read_dir(rollback_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(filename) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        let Some((dt, seq)) = parse_presets_archive_timestamp(filename, ROLLBACK_ARCHIVE_PREFIX)
        else {
            continue;
        };
        let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
        let blake3_available = sidecar_path_for(&path).is_file();
        entries.push((
            (dt, seq),
            BackupEntry {
                path: path.to_string_lossy().to_string(),
                filename: filename.to_string(),
                created_at: dt.format("%Y-%m-%d %H:%M:%S").to_string(),
                size_bytes,
                blake3_available,
            },
        ));
    }

    entries.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.filename.cmp(&a.1.filename)));
    Ok(entries.into_iter().map(|(_, e)| e).collect())
}

/// Restores a local pre-pull rollback archive into `<appdata_root>\Adobe\`.
/// Refuses to run if Lightroom Classic or Photoshop is running, and requires a valid `.blake3` sidecar.
pub fn restore_presets_rollback(
    rollback_archive: &Path,
    appdata_root: &Path,
) -> Result<String, String> {
    restore_presets_rollback_with_guard(rollback_archive, appdata_root, true)
}

pub fn restore_presets_rollback_with_guard(
    rollback_archive: &Path,
    appdata_root: &Path,
    enforce_process_check: bool,
) -> Result<String, String> {
    if enforce_process_check {
        if let Some(app) = is_adobe_editing_app_running() {
            return Err(format!(
                "{} is currently running. Please close {} before restoring a presets rollback.",
                app, app
            ));
        }
    }

    if !rollback_archive.is_file() {
        return Err(format!(
            "Rollback archive does not exist: {:?}",
            rollback_archive
        ));
    }

    let expected_hash = read_sidecar_blake3(rollback_archive)?.ok_or_else(|| {
        format!(
            "Missing .blake3 checksum sidecar for rollback archive {:?}",
            rollback_archive
        )
    })?;

    let cancel_flag = AtomicBool::new(false);
    verify_archive_blake3(
        rollback_archive,
        &expected_hash,
        "VerifyingRollback",
        "Verifying rollback archive BLAKE3 checksum...",
        &cancel_flag,
        &|_| {},
    )?;

    let parent_dir = rollback_archive
        .parent()
        .ok_or_else(|| format!("Invalid rollback archive path: {:?}", rollback_archive))?;
    let staging_dir = parent_dir.join(format!(".tmp_presets_restore_{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&staging_dir)
        .map_err(|e| format!("Failed creating rollback staging dir {:?}: {}", staging_dir, e))?;
    let _staging_guard = AutoCleanPath::dir(staging_dir.clone());

    let extracted_keys = extract_allowlisted_archive(
        rollback_archive,
        &staging_dir,
        true,
        &cancel_flag,
        &|_| {},
    )?;

    let archive_has_modules = extracted_keys
        .iter()
        .any(|k| k.starts_with("Lightroom/Modules/"));
    let restored_set: BTreeSet<String> = extracted_keys.iter().cloned().collect();

    if enforce_process_check {
        if let Some(app) = is_adobe_editing_app_running() {
            return Err(format!(
                "{} was launched during rollback verification. Restore aborted.",
                app
            ));
        }
    }

    let current_local = scan_local_presets(appdata_root, archive_has_modules)?;
    for key in current_local.keys() {
        if !restored_set.contains(key) {
            let local_path =
                resolve_allowlisted_local_path(appdata_root, key, archive_has_modules)?;
            if local_path.is_file() {
                let _ = fs::remove_file(&local_path);
            }
        }
    }

    for key in &extracted_keys {
        let staged = resolve_staged_path(&staging_dir, key, true)?;
        let target = resolve_allowlisted_local_path(appdata_root, key, true)?;
        atomic_copy_file(&staged, &target)?;
    }

    let archive_name = rollback_archive
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("rollback");
    tracing::info!(
        archive = %archive_name,
        restored_count = extracted_keys.len(),
        "Restored local presets rollback snapshot"
    );

    Ok(format!(
        "Restored {} preset file(s) from {}.",
        extracted_keys.len(),
        archive_name
    ))
}
