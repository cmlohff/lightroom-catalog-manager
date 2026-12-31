use crate::models::{BackupFileMeta, PruneReport, RetentionReport};
use chrono::NaiveDateTime;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

/// Checks whether a filename matches the deterministic backup archive pattern for a specific catalog stem:
/// `<catalog_stem>_backup_*.tar.zst` (prevents prefix collisions such as `Master` matching `Master-2026_backup_...`).
pub fn matches_catalog_backup_filename(filename: &str, catalog_stem: &str) -> bool {
    let expected_prefix = format!("{}_backup_", catalog_stem);
    filename.starts_with(&expected_prefix) && filename.ends_with(".tar.zst")
}

/// Parses creation timestamp from deterministic filename format:
/// `<catalog_name>_backup_YYYY-MM-DD_HHMMSS.tar.zst`
pub fn parse_backup_timestamp(filename: &str) -> Option<NaiveDateTime> {
    if !filename.ends_with(".tar.zst") {
        return None;
    }
    let without_ext = filename.strip_suffix(".tar.zst")?;
    // Find "_backup_"
    let idx = without_ext.rfind("_backup_")?;
    let date_str = &without_ext[idx + 8..]; // YYYY-MM-DD_HHMMSS
    NaiveDateTime::parse_from_str(date_str, "%Y-%m-%d_%H%M%S").ok()
}

/// Discovers all backup files for a catalog in a target directory and evaluates retention.
pub fn evaluate_directory_retention(
    target_dir: &Path,
    catalog_stem: &str,
    max_copies: u32,
    is_nas: bool,
) -> Result<RetentionReport, String> {
    if !target_dir.exists() {
        return Ok(RetentionReport {
            catalog_dir: target_dir.to_string_lossy().to_string(),
            total_backups: 0,
            expired_candidates: Vec::new(),
            bytes_reclaimable: 0,
        });
    }

    let mut backups: Vec<(NaiveDateTime, BackupFileMeta)> = Vec::new();
    let mut filenames_in_dir: HashSet<String> = HashSet::new();
    let mut raw_entries: Vec<(PathBuf, String, u64)> = Vec::new();

    // Single fs::read_dir pass using entry.file_type() and entry.metadata() (batch SMB safe)
    for entry in fs::read_dir(target_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        if !entry.file_type().map(|ft| ft.is_file()).unwrap_or(false) {
            continue;
        }
        let Some(filename) = entry.file_name().to_str().map(|s| s.to_string()) else {
            continue;
        };
        filenames_in_dir.insert(filename.clone());
        if matches_catalog_backup_filename(&filename, catalog_stem) {
            let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
            raw_entries.push((entry.path(), filename, size_bytes));
        }
    }

    for (path, filename, size_bytes) in raw_entries {
        if let Some(dt) = parse_backup_timestamp(&filename) {
            let sidecar_exists = filenames_in_dir.contains(&format!("{}.blake3", filename));
            backups.push((
                dt,
                BackupFileMeta {
                    path: path.to_string_lossy().to_string(),
                    filename,
                    created_at: dt.format("%Y-%m-%d %H:%M:%S").to_string(),
                    size_bytes,
                    is_nas,
                    on_nas: is_nas,
                    blake3_available: sidecar_exists,
                },
            ));
        }
    }

    // Sort descending by date (newest first)
    backups.sort_by_key(|a| std::cmp::Reverse(a.0));

    let total_backups = backups.len();
    let mut expired_candidates = Vec::new();
    let mut bytes_reclaimable = 0;

    // Never allow retention_count == 0 to wipe all backups (always preserve at least 1 copy)
    let limit = (max_copies.max(1)) as usize;
    if total_backups > limit {
        for (_, meta) in &backups[limit..] {
            bytes_reclaimable += meta.size_bytes;
            expired_candidates.push(meta.clone());
        }
    }

    Ok(RetentionReport {
        catalog_dir: target_dir.to_string_lossy().to_string(),
        total_backups,
        expired_candidates,
        bytes_reclaimable,
    })
}

/// Prunes specified backup archive files and their associated .blake3 sidecars.
pub fn prune_backup_files(file_paths: &[String]) -> Result<PruneReport, String> {
    let mut deleted = Vec::new();
    let mut freed = 0;
    let mut warnings = Vec::new();

    for path_str in file_paths {
        let path = PathBuf::from(path_str);
        if path.exists() {
            let file_size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            match fs::remove_file(&path) {
                Ok(()) => {
                    freed += file_size;
                    deleted.push(path_str.clone());
                }
                Err(e) => {
                    tracing::warn!(path = %path_str, error = %e, "Failed to delete backup archive during prune");
                    warnings.push(format!("Failed to delete '{}': {}", path_str, e));
                }
            }
            // Also delete companion .blake3 sidecar if present
            let sidecar_path = PathBuf::from(format!("{}.blake3", path_str));
            if sidecar_path.exists() {
                let sidecar_size = fs::metadata(&sidecar_path).map(|m| m.len()).unwrap_or(0);
                match fs::remove_file(&sidecar_path) {
                    Ok(()) => {
                        freed += sidecar_size;
                    }
                    Err(e) => {
                        tracing::warn!(
                            path = %sidecar_path.display(),
                            error = %e,
                            "Failed to delete BLAKE3 sidecar during prune"
                        );
                        warnings.push(format!(
                            "Failed to delete sidecar '{}': {}",
                            sidecar_path.display(),
                            e
                        ));
                    }
                }
            }
        }
    }

    if !deleted.is_empty() || !warnings.is_empty() {
        tracing::info!(
            deleted_count = deleted.len(),
            bytes_freed = freed,
            warning_count = warnings.len(),
            "Backup prune completed"
        );
    }

    Ok(PruneReport {
        deleted_files: deleted,
        bytes_freed: freed,
        warnings,
    })
}

/// Deletes quarantined files (e.g. *.quarantined_*) to reclaim local disk space.
pub fn delete_quarantined_files(file_paths: &[String]) -> Result<PruneReport, String> {
    let mut deleted = Vec::new();
    let mut freed = 0;
    let mut warnings = Vec::new();

    for path_str in file_paths {
        let path = PathBuf::from(path_str);
        if path.exists() && path.to_string_lossy().contains(".quarantined_") {
            if path.is_file() {
                let file_size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                match fs::remove_file(&path) {
                    Ok(()) => {
                        freed += file_size;
                        deleted.push(path_str.clone());
                    }
                    Err(e) => {
                        warnings.push(format!("Failed to delete quarantined file '{}': {}", path_str, e));
                    }
                }
            } else if path.is_dir() {
                let dir_size: u64 = walkdir::WalkDir::new(&path)
                    .into_iter()
                    .filter_map(|e| e.ok())
                    .filter(|e| e.file_type().is_file())
                    .filter_map(|e| e.metadata().ok())
                    .map(|m| m.len())
                    .sum();
                match fs::remove_dir_all(&path) {
                    Ok(()) => {
                        freed += dir_size;
                        deleted.push(path_str.clone());
                    }
                    Err(e) => {
                        warnings.push(format!("Failed to delete quarantined directory '{}': {}", path_str, e));
                    }
                }
            }
        }
    }

    Ok(PruneReport {
        deleted_files: deleted,
        bytes_freed: freed,
        warnings,
    })
}

/// Cleans up orphaned .tmp_* files older than 24 hours in a directory.
pub fn clean_orphaned_tmp_files(dir: &Path) {
    if !dir.exists() {
        return;
    }
    let one_day_ago = SystemTime::now() - Duration::from_secs(24 * 60 * 60);

    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.filter_map(|e| e.ok()) {
            let path = entry.path();
            if let Some(filename) = entry.file_name().to_str() {
                if filename.starts_with(".tmp_") || filename.contains(".lcm_tmp_") {
                    if let Ok(m) = entry.metadata() {
                        if let Ok(created) = m.created().or_else(|_| m.modified()) {
                            if created < one_day_ago {
                                let _ = if path.is_dir() {
                                    fs::remove_dir_all(&path)
                                } else {
                                    fs::remove_file(&path)
                                };
                            }
                        }
                    }
                }
            }
        }
    }
}
