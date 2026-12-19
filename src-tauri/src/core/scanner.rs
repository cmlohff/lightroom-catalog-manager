use crate::core::checkout::{
    read_last_checkin, read_local_sync_state, read_nas_lease, smart_previews_archive_name,
    smart_previews_dir_name,
};
use crate::core::process::is_catalog_locked;
use crate::core::retention::{
    clean_orphaned_tmp_files, matches_catalog_backup_filename, parse_backup_timestamp,
};
use crate::models::{CatalogInfo, CheckoutStatus};
use chrono::{DateTime, Local, NaiveDateTime};
use std::collections::{HashMap, HashSet};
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

fn compute_checkout_status(
    catalog_dir: Option<&Path>,
    nas_catalog_dir: &Path,
    nas_reachable: bool,
    machine_id: &str,
) -> CheckoutStatus {
    let local_sync_state = catalog_dir
        .and_then(|d| read_local_sync_state(d).ok())
        .unwrap_or_default();

    if nas_reachable {
        if let Ok(Some(lease)) = read_nas_lease(nas_catalog_dir) {
            if lease.checked_out_by_id == machine_id {
                return CheckoutStatus::CheckedOutHere { lease };
            } else {
                return CheckoutStatus::CheckedOutElsewhere { lease };
            }
        }

        // No active lease on NAS: check if another machine checked in newer changes
        if catalog_dir.is_some() {
            if let Ok(Some(checkin)) = read_last_checkin(nas_catalog_dir) {
                if checkin.checked_in_by_id != machine_id
                    && local_sync_state.last_synced_backup_blake3.as_deref()
                        != Some(checkin.checkin_backup_blake3.as_str())
                {
                    return CheckoutStatus::CheckinPendingPull { checkin };
                }
            }
        }

        CheckoutStatus::Available
    } else {
        // Offline mode: honor locally recorded active_lease so laptop on the road sees CheckedOutHere
        if let Some(lease) = local_sync_state.active_lease {
            if lease.checked_out_by_id == machine_id {
                return CheckoutStatus::CheckedOutHere { lease };
            }
        }
        CheckoutStatus::Available
    }
}

pub fn scan_catalogs_in_root(
    root_dir: &Path,
    nas_target_root: &Path,
    machine_id: &str,
) -> Result<Vec<CatalogInfo>, String> {
    let mut catalogs = Vec::new();
    let mut local_catalog_names_lower: HashSet<String> = HashSet::new();
    let nas_reachable = nas_target_root.exists();

    // 1. Scan local catalogs (if root_dir exists)
    if root_dir.exists() {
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

                            local_catalog_names_lower.insert(catalog_stem.to_ascii_lowercase());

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
                            let lrcat_data_path =
                                catalog_dir.join(format!("{}.lrcat-data", catalog_stem));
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

                            // Measure preview cache sizes and Smart Previews separately (both excluded from core DB)
                            let expected_sp_name = smart_previews_dir_name(&catalog_stem);
                            let mut preview_size_bytes = 0;
                            let mut smart_previews_size_bytes = 0;
                            for dir_entry in
                                fs::read_dir(catalog_dir).into_iter().flatten().flatten()
                            {
                                let p = dir_entry.path();
                                if p.is_dir() {
                                    if let Some(name) = p.file_name().and_then(|s| s.to_str()) {
                                        if name.eq_ignore_ascii_case(&expected_sp_name) {
                                            smart_previews_size_bytes += compute_cached_dir_size(&p);
                                        } else if name.ends_with(".lrdata") {
                                            preview_size_bytes += compute_cached_dir_size(&p);
                                        }
                                    }
                                }
                            }

                            let has_local_presets = catalog_dir.join("Lightroom Settings").is_dir();
                            let is_locked = is_catalog_locked(catalog_dir, &catalog_stem);

                            // Count local backups and track filenames for NAS sync comparison
                            let local_backups_dir = catalog_dir.join("Backups");
                            let mut local_backup_names: HashSet<String> = HashSet::new();
                            if local_backups_dir.exists() {
                                clean_orphaned_tmp_files(&local_backups_dir);
                                if let Ok(entries) = fs::read_dir(&local_backups_dir) {
                                    for b in entries.flatten() {
                                        if let Some(fname) = b.file_name().to_str() {
                                            if matches_catalog_backup_filename(fname, &catalog_stem)
                                            {
                                                local_backup_names.insert(fname.to_string());
                                            }
                                        }
                                    }
                                }
                            }
                            let local_backup_count = local_backup_names.len();

                            // Count NAS backups & inspect NAS Smart Previews bundle
                            let nas_catalog_dir = nas_target_root.join(&catalog_stem);
                            let mut nas_backup_names: HashSet<String> = HashSet::new();
                            let mut nas_smart_previews_available = false;
                            let mut nas_smart_previews_size_bytes = 0;

                            if nas_reachable && nas_catalog_dir.exists() {
                                clean_orphaned_tmp_files(&nas_catalog_dir);
                                if let Ok(entries) = fs::read_dir(&nas_catalog_dir) {
                                    for b in entries.flatten() {
                                        if let Some(fname) = b.file_name().to_str() {
                                            if matches_catalog_backup_filename(fname, &catalog_stem)
                                            {
                                                nas_backup_names.insert(fname.to_string());
                                            }
                                        }
                                    }
                                }
                                let nas_sp_path =
                                    nas_catalog_dir.join(smart_previews_archive_name(&catalog_stem));
                                if nas_sp_path.is_file() {
                                    nas_smart_previews_available = true;
                                    nas_smart_previews_size_bytes =
                                        fs::metadata(&nas_sp_path).map(|m| m.len()).unwrap_or(0);
                                }
                            }
                            let nas_backup_count = nas_backup_names.len();
                            let pending_nas_push_count = if nas_reachable {
                                local_backup_names
                                    .iter()
                                    .filter(|fname| !nas_backup_names.contains(*fname))
                                    .count()
                            } else {
                                0
                            };

                            let checkout_status = compute_checkout_status(
                                Some(catalog_dir),
                                &nas_catalog_dir,
                                nas_reachable,
                                machine_id,
                            );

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
                                smart_previews_size_bytes,
                                nas_smart_previews_available,
                                nas_smart_previews_size_bytes,
                                has_local_presets,
                                is_locked,
                                local_backup_count,
                                nas_backup_count,
                                pending_nas_push_count,
                                quarantined_files_exist,
                                last_modified: last_mod_dt,
                                checkout_status,
                                is_nas_only: false,
                            });
                        }
                    }
                }
            }
        }
    }

    // 2. Discover NAS-only catalogs (present on NAS with verified backups, not yet in local scan_root)
    if nas_reachable {
        if let Ok(entries) = fs::read_dir(nas_target_root) {
            for entry in entries.flatten() {
                let nas_catalog_dir = entry.path();
                if !nas_catalog_dir.is_dir() {
                    continue;
                }
                let catalog_stem = match nas_catalog_dir.file_name().and_then(|s| s.to_str()) {
                    Some(name)
                        if !name.is_empty()
                            && !name.starts_with('.')
                            && !name.starts_with('_') =>
                    {
                        name.to_string()
                    }
                    _ => continue,
                };

                if local_catalog_names_lower.contains(&catalog_stem.to_ascii_lowercase()) {
                    continue;
                }

                let mut nas_backup_count = 0;
                let mut latest_dt: Option<NaiveDateTime> = None;
                if let Ok(sub_entries) = fs::read_dir(&nas_catalog_dir) {
                    for b in sub_entries.flatten() {
                        if let Some(fname) = b.file_name().to_str() {
                            if matches_catalog_backup_filename(fname, &catalog_stem) {
                                nas_backup_count += 1;
                                if let Some(dt) = parse_backup_timestamp(fname) {
                                    if latest_dt.map_or(true, |cur| dt > cur) {
                                        latest_dt = Some(dt);
                                    }
                                }
                            }
                        }
                    }
                }

                if nas_backup_count == 0 {
                    continue;
                }

                let nas_sp_path = nas_catalog_dir.join(smart_previews_archive_name(&catalog_stem));
                let (nas_smart_previews_available, nas_smart_previews_size_bytes) =
                    if nas_sp_path.is_file() {
                        (
                            true,
                            fs::metadata(&nas_sp_path).map(|m| m.len()).unwrap_or(0),
                        )
                    } else {
                        (false, 0)
                    };

                let checkout_status =
                    compute_checkout_status(None, &nas_catalog_dir, true, machine_id);

                let target_local_dir = root_dir.join(&catalog_stem);
                let last_modified = latest_dt
                    .map(|dt| dt.format("%Y-%m-%d %H:%M:%S").to_string())
                    .unwrap_or_else(|| "Unknown".to_string());

                catalogs.push(CatalogInfo {
                    catalog_dir: target_local_dir.to_string_lossy().to_string(),
                    catalog_name: catalog_stem.clone(),
                    lrcat_file_path: format!("nas://{}", catalog_stem),
                    lrcat_size_bytes: 0,
                    lrcat_data_size_bytes: 0,
                    preview_size_bytes: 0,
                    smart_previews_size_bytes: 0,
                    nas_smart_previews_available,
                    nas_smart_previews_size_bytes,
                    has_local_presets: false,
                    is_locked: false,
                    local_backup_count: 0,
                    nas_backup_count,
                    pending_nas_push_count: 0,
                    quarantined_files_exist: false,
                    last_modified,
                    checkout_status,
                    is_nas_only: true,
                });
            }
        }
    }

    Ok(catalogs)
}
