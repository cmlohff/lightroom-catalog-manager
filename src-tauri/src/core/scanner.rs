use crate::core::process::is_catalog_locked;
use crate::core::retention::{clean_orphaned_tmp_files, matches_catalog_backup_filename};
use crate::models::CatalogInfo;
use chrono::{DateTime, Local};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, RwLock};
use std::time::SystemTime;
use walkdir::WalkDir;

#[derive(Debug, Clone)]
struct CachedDirSize {
    mtime: Option<SystemTime>,
    size: u64,
}

static DIR_SIZE_CACHE: LazyLock<RwLock<HashMap<PathBuf, CachedDirSize>>> =
    LazyLock::new(|| RwLock::new(HashMap::new()));

/// Clears cached directory sizes to force a recalculation on subsequent scans.
pub fn clear_dir_size_cache() {
    if let Ok(mut cache) = DIR_SIZE_CACHE.write() {
        cache.clear();
    }
}

/// Computes the total recursive size of files in a directory with mtime-based in-memory caching.
/// Avoids re-crawling hundreds of thousands of preview files if the directory has not changed.
fn compute_cached_dir_size(dir_path: &Path) -> u64 {
    let current_mtime = fs::metadata(dir_path).ok().and_then(|m| m.modified().ok());

    if let Ok(cache) = DIR_SIZE_CACHE.read() {
        if let Some(entry) = cache.get(dir_path) {
            if entry.mtime.is_some() && entry.mtime == current_mtime {
                return entry.size;
            }
        }
    }

    let calculated_size: u64 = WalkDir::new(dir_path)
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| e.metadata().ok())
        .map(|m| m.len())
        .sum();

    if let Ok(mut cache) = DIR_SIZE_CACHE.write() {
        cache.insert(
            dir_path.to_path_buf(),
            CachedDirSize {
                mtime: current_mtime,
                size: calculated_size,
            },
        );
    }

    calculated_size
}

pub fn scan_catalogs_in_root(root_dir: &Path, nas_target_root: &Path) -> Result<Vec<CatalogInfo>, String> {
    if !root_dir.exists() {
        return Ok(Vec::new());
    }

    let mut catalogs = Vec::new();

    // Scan up to depth 3 to find catalog directories
    for entry in WalkDir::new(root_dir)
        .max_depth(3)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        if entry.file_type().is_file() {
            let path = entry.path();
            if let Some(ext) = path.extension() {
                if ext.eq_ignore_ascii_case("lrcat") {
                    if let Some(catalog_dir) = path.parent() {
                        let catalog_stem = path
                            .file_stem()
                            .and_then(|s| s.to_str())
                            .unwrap_or_default()
                            .to_string();

                        if catalog_stem.is_empty() {
                            continue;
                        }

                        // Avoid processing backups, temp staging, or temp restore directories as active catalogs
                        let path_str = path.to_string_lossy();
                        if path_str.contains(r"\Backups\")
                            || path_str.contains("/Backups/")
                            || path_str.contains(".tmp_staging_")
                            || path_str.contains(".tmp_restore_")
                            || path_str.contains(r"\.tmp_")
                            || path_str.contains("/.tmp_")
                        {
                            continue;
                        }

                        let lrcat_size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
                        let last_mod_dt = entry
                            .metadata()
                            .ok()
                            .and_then(|m| m.modified().ok())
                            .map(|t| {
                                let dt: DateTime<Local> = t.into();
                                dt.format("%Y-%m-%d %H:%M:%S").to_string()
                            })
                            .unwrap_or_else(|| "Unknown".to_string());

                        // Measure lrcat-data size (file or directory)
                        let lrcat_data_path = catalog_dir.join(format!("{}.lrcat-data", catalog_stem));
                        let lrcat_data_size_bytes = if lrcat_data_path.exists() {
                            if lrcat_data_path.is_file() {
                                fs::metadata(&lrcat_data_path).map(|m| m.len()).unwrap_or(0)
                            } else if lrcat_data_path.is_dir() {
                                compute_cached_dir_size(&lrcat_data_path)
                            } else {
                                0
                            }
                        } else {
                            0
                        };

                        // Measure preview cache sizes on disk using mtime-cached directory sizing
                        let mut preview_size_bytes = 0;
                        for dir_entry in fs::read_dir(catalog_dir).into_iter().flatten().flatten() {
                            let p = dir_entry.path();
                            if p.is_dir() {
                                if let Some(name) = p.file_name().and_then(|s| s.to_str()) {
                                    if name.ends_with(".lrdata") {
                                        preview_size_bytes += compute_cached_dir_size(&p);
                                    }
                                }
                            }
                        }

                        let has_local_presets = catalog_dir.join("Lightroom Settings").is_dir();
                        let is_locked = is_catalog_locked(catalog_dir, &catalog_stem);

                        // Count local backups
                        let local_backups_dir = catalog_dir.join("Backups");
                        let mut local_backup_count = 0;
                        if local_backups_dir.exists() {
                            clean_orphaned_tmp_files(&local_backups_dir);
                            if let Ok(entries) = fs::read_dir(&local_backups_dir) {
                                for b in entries.flatten() {
                                    if let Some(fname) = b.file_name().to_str() {
                                        if matches_catalog_backup_filename(fname, &catalog_stem) {
                                            local_backup_count += 1;
                                        }
                                    }
                                }
                            }
                        }

                        // Count NAS backups
                        let nas_catalog_dir = nas_target_root.join(&catalog_stem);
                        let mut nas_backup_count = 0;
                        if nas_catalog_dir.exists() {
                            clean_orphaned_tmp_files(&nas_catalog_dir);
                            if let Ok(entries) = fs::read_dir(&nas_catalog_dir) {
                                for b in entries.flatten() {
                                    if let Some(fname) = b.file_name().to_str() {
                                        if matches_catalog_backup_filename(fname, &catalog_stem) {
                                            nas_backup_count += 1;
                                        }
                                    }
                                }
                            }
                        }

                        // Check for quarantined files
                        let mut quarantined_files_exist = false;
                        if let Ok(entries) = fs::read_dir(catalog_dir) {
                            for e in entries.flatten() {
                                if let Some(fname) = e.file_name().to_str() {
                                    if fname.contains(".quarantined_") {
                                        quarantined_files_exist = true;
                                        break;
                                    }
                                }
                            }
                        }

                        catalogs.push(CatalogInfo {
                            catalog_dir: catalog_dir.to_string_lossy().to_string(),
                            catalog_name: catalog_stem,
                            lrcat_file_path: path.to_string_lossy().to_string(),
                            lrcat_size_bytes,
                            lrcat_data_size_bytes,
                            preview_size_bytes,
                            has_local_presets,
                            is_locked,
                            local_backup_count,
                            nas_backup_count,
                            quarantined_files_exist,
                            last_modified: last_mod_dt,
                        });
                    }
                }
            }
        }
    }

    Ok(catalogs)
}
