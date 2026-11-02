use crate::models::{BackupFileMeta, PruneReport, RetentionReport};
use chrono::NaiveDateTime;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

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

    for entry in fs::read_dir(target_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if path.is_file() {
            if let Some(filename) = path.file_name().and_then(|s| s.to_str()) {
                if filename.starts_with(catalog_stem) && filename.ends_with(".tar.zst") {
                    if let Some(dt) = parse_backup_timestamp(filename) {
                        let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
                        let sidecar_exists = target_dir.join(format!("{}.blake3", filename)).exists();
                        backups.push((
                            dt,
                            BackupFileMeta {
                                path: path.to_string_lossy().to_string(),
                                filename: filename.to_string(),
                                created_at: dt.format("%Y-%m-%d %H:%M:%S").to_string(),
                                size_bytes,
                                is_nas,
                                blake3_available: sidecar_exists,
                            },
                        ));
                    }
                }
            }
        }
    }

    // Sort descending by date (newest first)
    backups.sort_by(|a, b| b.0.cmp(&a.0));

    let total_backups = backups.len();
    let mut expired_candidates = Vec::new();
    let mut bytes_reclaimable = 0;

    let limit = max_copies as usize;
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

    for path_str in file_paths {
        let path = PathBuf::from(path_str);
        if path.exists() {
            if let Ok(m) = fs::metadata(&path) {
                freed += m.len();
            }
            if fs::remove_file(&path).is_ok() {
                deleted.push(path_str.clone());
            }
            // Also delete companion .blake3 sidecar if present
            let sidecar_path = PathBuf::from(format!("{}.blake3", path_str));
            if sidecar_path.exists() {
                if let Ok(m) = fs::metadata(&sidecar_path) {
                    freed += m.len();
                }
                let _ = fs::remove_file(&sidecar_path);
            }
        }
    }

    Ok(PruneReport {
        deleted_files: deleted,
        bytes_freed: freed,
    })
}

/// Deletes quarantined files (e.g. *.quarantined_*) to reclaim local disk space.
pub fn delete_quarantined_files(file_paths: &[String]) -> Result<PruneReport, String> {
    let mut deleted = Vec::new();
    let mut freed = 0;

    for path_str in file_paths {
        let path = PathBuf::from(path_str);
        if path.exists() && path.to_string_lossy().contains(".quarantined_") {
            if path.is_file() {
                if let Ok(m) = fs::metadata(&path) {
                    freed += m.len();
                }
                if fs::remove_file(&path).is_ok() {
                    deleted.push(path_str.clone());
                }
            } else if path.is_dir() {
                let dir_size: u64 = walkdir::WalkDir::new(&path)
                    .into_iter()
                    .filter_map(|e| e.ok())
                    .filter(|e| e.file_type().is_file())
                    .filter_map(|e| e.metadata().ok())
                    .map(|m| m.len())
                    .sum();
                if fs::remove_dir_all(&path).is_ok() {
                    freed += dir_size;
                    deleted.push(path_str.clone());
                }
            }
        }
    }

    Ok(PruneReport {
        deleted_files: deleted,
        bytes_freed: freed,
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
            if let Some(filename) = path.file_name().and_then(|s| s.to_str()) {
                if filename.starts_with(".tmp_") {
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
