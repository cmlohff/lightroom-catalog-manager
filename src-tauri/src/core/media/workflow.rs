use super::inspector::{
    build_catalog_media_summary, find_unreferenced_nas_files, read_catalog_folders_and_files,
    read_nas_media_manifest, scan_dir_entries,
};
use super::remap::{remap_catalog_roots, RemapCatalogOptions};
use super::transfer::{execute_parallel_transfer, TransferTask};
use super::{join_root_and_relative, lr_path_to_os_path, normalize_relative_key};
use crate::core::platform::get_available_space;
use crate::core::progress::check_cancelled;
use crate::models::{
    CatalogMediaSummary, MediaFolderInfo, MediaRootLocation, ProgressEvent, ReturnMediaReport,
    StageMediaReport, UnreferencedNasFolderNotice,
};
use std::collections::HashSet;
use std::fs;
use std::path::Path;
use std::sync::atomic::AtomicBool;

/// Inspects a catalog's media folders — from the local `.lrcat` if present, or falling back
/// to `<nas_catalog_dir>/media_manifest.json` for NAS-only (fresh laptop) catalogs.
pub fn inspect_catalog_media(
    catalog_dir: &Path,
    catalog_name: &str,
    nas_target_root: &Path,
    is_nas_only: bool,
    nas_photo_root: &str,
    ssd_photo_root: &str,
) -> Result<CatalogMediaSummary, String> {
    let lrcat_path = catalog_dir.join(format!("{}.lrcat", catalog_name));
    if !is_nas_only && lrcat_path.is_file() {
        return build_catalog_media_summary(
            catalog_name,
            &lrcat_path,
            nas_photo_root,
            ssd_photo_root,
        );
    }

    // Fallback to NAS manifest for fresh-laptop / NAS-only checkouts
    let nas_catalog_dir = nas_target_root.join(catalog_name);
    let nas_root_os = Path::new(nas_photo_root);
    let ssd_root_os = Path::new(ssd_photo_root);
    let nas_root_reachable = !nas_photo_root.trim().is_empty() && nas_root_os.exists();
    let ssd_root_reachable = !ssd_photo_root.trim().is_empty() && ssd_root_os.exists();

    let manifest = read_nas_media_manifest(&nas_catalog_dir)?;
    let Some(manifest) = manifest else {
        return Ok(CatalogMediaSummary {
            catalog_name: catalog_name.to_string(),
            source: "nas_manifest".to_string(),
            nas_photo_root: nas_photo_root.to_string(),
            ssd_photo_root: ssd_photo_root.to_string(),
            nas_root_reachable,
            ssd_root_reachable,
            ssd_free_bytes: if ssd_root_reachable {
                get_available_space(ssd_root_os)
            } else {
                None
            },
            nas_free_bytes: if nas_root_reachable {
                get_available_space(nas_root_os)
            } else {
                None
            },
            folders: Vec::new(),
            has_nas_folders: false,
            has_ssd_folders: false,
            total_files_to_return_to_nas: 0,
            total_bytes_to_return_to_nas: 0,
            total_unreferenced_nas_files: 0,
            warning: Some(
                "No NAS media manifest found yet. Create a fresh snapshot on your Desktop (or check out first and use Travel RAWs) to stage RAW folders."
                    .to_string(),
            ),
        });
    };

    let mut has_nas_folders = false;
    let mut has_ssd_folders = false;
    let mut folders = Vec::with_capacity(manifest.folders.len());
    for mf in manifest.folders {
        match mf.root_location {
            MediaRootLocation::Nas => has_nas_folders = true,
            MediaRootLocation::Ssd => has_ssd_folders = true,
            MediaRootLocation::Other => {}
        }
        folders.push(MediaFolderInfo {
            relative_path: mf.relative_path,
            root_location: mf.root_location,
            file_count: mf.file_count,
            total_bytes: mf.total_bytes,
            already_at_dest_count: 0,
            already_at_dest_bytes: 0,
            missing_at_dest_count: mf.file_count,
            missing_at_dest_bytes: mf.total_bytes,
            unreferenced_nas_count: 0,
        });
    }

    Ok(CatalogMediaSummary {
        catalog_name: catalog_name.to_string(),
        source: "nas_manifest".to_string(),
        nas_photo_root: nas_photo_root.to_string(),
        ssd_photo_root: ssd_photo_root.to_string(),
        nas_root_reachable,
        ssd_root_reachable,
        ssd_free_bytes: if ssd_root_reachable {
            get_available_space(ssd_root_os)
        } else {
            None
        },
        nas_free_bytes: if nas_root_reachable {
            get_available_space(nas_root_os)
        } else {
            None
        },
        folders,
        has_nas_folders,
        has_ssd_folders,
        total_files_to_return_to_nas: 0,
        total_bytes_to_return_to_nas: 0,
        total_unreferenced_nas_files: 0,
        warning: None,
    })
}

#[derive(Debug, Clone, Copy)]
pub struct StageMediaOptions<'a> {
    pub catalog_dir: &'a Path,
    pub catalog_name: &'a str,
    pub nas_photo_root: &'a str,
    pub ssd_photo_root: &'a str,
    pub selected_folders: &'a [String],
    pub worker_count: u32,
    pub verify_blake3: bool,
    pub skip_remap: bool,
    pub enforce_process_check: bool,
}

/// Copies selected NAS-rooted folders (tracked files + sidecars) from `NAS -> SSD` in parallel
/// and remaps ONLY the `AgLibraryRootFolder` rows belonging to those staged folders.
pub fn stage_catalog_media_cancellable<F>(
    opts: &StageMediaOptions<'_>,
    cancel_flag: &AtomicBool,
    progress_callback: F,
) -> Result<StageMediaReport, String>
where
    F: Fn(ProgressEvent) + Sync,
{
    let StageMediaOptions {
        catalog_dir,
        catalog_name,
        nas_photo_root,
        ssd_photo_root,
        selected_folders,
        worker_count,
        verify_blake3,
        skip_remap,
        enforce_process_check,
    } = *opts;
    check_cancelled(cancel_flag)?;
    if selected_folders.is_empty() {
        return Ok(StageMediaReport {
            catalog_name: catalog_name.to_string(),
            folders_staged: 0,
            files_copied: 0,
            files_skipped: 0,
            bytes_copied: 0,
            roots_remapped: 0,
            pre_remap_backup_path: None,
            verified_blake3: verify_blake3,
            warning: None,
        });
    }

    let nas_root_os = Path::new(nas_photo_root);
    let ssd_root_os = Path::new(ssd_photo_root);
    if nas_photo_root.trim().is_empty() || !nas_root_os.exists() {
        return Err(format!(
            "NAS Photo Root '{}' is not configured or unreachable.",
            nas_photo_root
        ));
    }
    if ssd_photo_root.trim().is_empty() {
        return Err("Travel SSD Photo Root is not configured.".to_string());
    }
    if !ssd_root_os.exists() {
        fs::create_dir_all(ssd_root_os).map_err(|e| {
            format!(
                "Travel SSD Photo Root '{}' is unreachable or could not be created: {}",
                ssd_photo_root, e
            )
        })?;
    }

    let lrcat_path = catalog_dir.join(format!("{}.lrcat", catalog_name));
    let all_folders = read_catalog_folders_and_files(&lrcat_path, nas_photo_root, ssd_photo_root)?;

    let selected_keys: HashSet<String> = selected_folders
        .iter()
        .map(|s| normalize_relative_key(s))
        .collect();

    let mut tasks = Vec::new();
    let mut staged_folder_ids: HashSet<i64> = HashSet::new();
    let mut folders_staged = 0usize;

    for folder in &all_folders {
        if folder.root_location != MediaRootLocation::Nas {
            continue;
        }
        if !selected_keys.contains(&normalize_relative_key(&folder.relative_path)) {
            continue;
        }
        folders_staged += 1;
        staged_folder_ids.insert(folder.folder_id);

        let src_dir = lr_path_to_os_path(&folder.full_lr_path);
        let dest_dir = join_root_and_relative(ssd_root_os, &folder.relative_path);
        let src_entries = scan_dir_entries(&src_dir);

        for f in &folder.files {
            let src = src_dir.join(&f.filename);
            let dest = dest_dir.join(&f.filename);
            let size = src_entries
                .get(&f.filename.to_ascii_lowercase())
                .map(|m| m.size)
                .unwrap_or(0);
            tasks.push(TransferTask {
                src,
                dest,
                size,
                is_sidecar: f.is_sidecar,
            });
        }
    }

    if folders_staged == 0 {
        return Ok(StageMediaReport {
            catalog_name: catalog_name.to_string(),
            folders_staged: 0,
            files_copied: 0,
            files_skipped: 0,
            bytes_copied: 0,
            roots_remapped: 0,
            pre_remap_backup_path: None,
            verified_blake3: verify_blake3,
            warning: Some("None of the selected folders matched NAS-rooted catalog folders.".to_string()),
        });
    }

    let transfer_stats = execute_parallel_transfer(
        &tasks,
        ssd_root_os,
        worker_count,
        verify_blake3,
        "StagingRAWs",
        cancel_flag,
        &progress_callback,
    )?;

    check_cancelled(cancel_flag)?;
    let (roots_remapped, pre_remap_backup_path) = if skip_remap {
        (0, None)
    } else {
        progress_callback(ProgressEvent {
            phase: "RemappingCatalog".to_string(),
            bytes_processed: transfer_stats.bytes_copied,
            total_bytes: transfer_stats.bytes_copied,
            rate_mb_s: 0.0,
            message: "Updating catalog root paths to Travel SSD...".to_string(),
        });

        let remap_report = remap_catalog_roots(&RemapCatalogOptions {
            catalog_dir,
            catalog_name,
            lrcat_path: &lrcat_path,
            from_root: nas_photo_root,
            to_root: ssd_photo_root,
            only_folder_ids: Some(&staged_folder_ids),
            enforce_process_check,
        })?;
        (
            remap_report.roots_remapped + remap_report.roots_merged,
            remap_report.pre_remap_backup_path,
        )
    };

    Ok(StageMediaReport {
        catalog_name: catalog_name.to_string(),
        folders_staged,
        files_copied: transfer_stats.files_copied,
        files_skipped: transfer_stats.files_skipped,
        bytes_copied: transfer_stats.bytes_copied,
        roots_remapped,
        pre_remap_backup_path,
        verified_blake3: verify_blake3,
        warning: None,
    })
}

#[derive(Debug, Clone, Copy)]
pub struct ReturnMediaOptions<'a> {
    pub catalog_dir: &'a Path,
    pub catalog_name: &'a str,
    pub nas_photo_root: &'a str,
    pub ssd_photo_root: &'a str,
    pub worker_count: u32,
    pub verify_blake3: bool,
    pub enforce_process_check: bool,
}

/// Scans all SSD-rooted folders in `catalog_name.lrcat`, copies missing RAWs + newer sidecars
/// from `SSD -> NAS` in parallel, detects any unreferenced NAS files (non-destructive),
/// and remaps/merges all SSD roots back to the NAS root.
pub fn sync_catalog_media_to_nas_cancellable<F>(
    opts: &ReturnMediaOptions<'_>,
    cancel_flag: &AtomicBool,
    progress_callback: F,
) -> Result<ReturnMediaReport, String>
where
    F: Fn(ProgressEvent) + Sync,
{
    let ReturnMediaOptions {
        catalog_dir,
        catalog_name,
        nas_photo_root,
        ssd_photo_root,
        worker_count,
        verify_blake3,
        enforce_process_check,
    } = *opts;
    check_cancelled(cancel_flag)?;

    let nas_root_os = Path::new(nas_photo_root);
    let ssd_root_os = Path::new(ssd_photo_root);
    if nas_photo_root.trim().is_empty() || !nas_root_os.exists() {
        return Err(format!(
            "NAS Photo Root '{}' is not configured or unreachable.",
            nas_photo_root
        ));
    }
    if ssd_photo_root.trim().is_empty() || !ssd_root_os.exists() {
        return Err(format!(
            "Travel SSD Photo Root '{}' is not configured or unreachable.",
            ssd_photo_root
        ));
    }

    let lrcat_path = catalog_dir.join(format!("{}.lrcat", catalog_name));
    let all_folders = read_catalog_folders_and_files(&lrcat_path, nas_photo_root, ssd_photo_root)?;

    let mut tasks = Vec::new();
    let mut unreferenced_notices = Vec::new();
    let mut has_ssd_folders = false;

    for folder in &all_folders {
        if folder.root_location != MediaRootLocation::Ssd {
            continue;
        }
        has_ssd_folders = true;

        let src_dir = lr_path_to_os_path(&folder.full_lr_path);
        let dest_dir = join_root_and_relative(nas_root_os, &folder.relative_path);
        let src_entries = scan_dir_entries(&src_dir);

        let mut tracked_lower = HashSet::with_capacity(folder.files.len());
        for f in &folder.files {
            let lower = f.filename.to_ascii_lowercase();
            let size = src_entries.get(&lower).map(|m| m.size).unwrap_or(0);
            tracked_lower.insert(lower);
            let src = src_dir.join(&f.filename);
            let dest = dest_dir.join(&f.filename);
            tasks.push(TransferTask {
                src,
                dest,
                size,
                is_sidecar: f.is_sidecar,
            });
        }

        let unreferenced = find_unreferenced_nas_files(&dest_dir, &tracked_lower);
        if !unreferenced.is_empty() {
            let sample_filenames = unreferenced.iter().take(5).cloned().collect();
            unreferenced_notices.push(UnreferencedNasFolderNotice {
                relative_path: folder.relative_path.clone(),
                unreferenced_count: unreferenced.len(),
                sample_filenames,
            });
        }
    }

    if !has_ssd_folders {
        return Ok(ReturnMediaReport {
            catalog_name: catalog_name.to_string(),
            files_copied: 0,
            files_skipped: 0,
            bytes_copied: 0,
            roots_remapped: 0,
            roots_merged: 0,
            pre_remap_backup_path: None,
            verified_blake3: verify_blake3,
            unreferenced_nas_folders: Vec::new(),
            warning: None,
        });
    }

    let transfer_stats = execute_parallel_transfer(
        &tasks,
        nas_root_os,
        worker_count,
        verify_blake3,
        "SyncingRAWsToNAS",
        cancel_flag,
        &progress_callback,
    )?;

    check_cancelled(cancel_flag)?;
    progress_callback(ProgressEvent {
        phase: "RemappingCatalog".to_string(),
        bytes_processed: transfer_stats.bytes_copied,
        total_bytes: transfer_stats.bytes_copied,
        rate_mb_s: 0.0,
        message: "Remapping catalog root paths back to NAS...".to_string(),
    });

    let remap_report = remap_catalog_roots(&RemapCatalogOptions {
        catalog_dir,
        catalog_name,
        lrcat_path: &lrcat_path,
        from_root: ssd_photo_root,
        to_root: nas_photo_root,
        only_folder_ids: None,
        enforce_process_check,
    })?;

    Ok(ReturnMediaReport {
        catalog_name: catalog_name.to_string(),
        files_copied: transfer_stats.files_copied,
        files_skipped: transfer_stats.files_skipped,
        bytes_copied: transfer_stats.bytes_copied,
        roots_remapped: remap_report.roots_remapped,
        roots_merged: remap_report.roots_merged,
        pre_remap_backup_path: remap_report.pre_remap_backup_path,
        verified_blake3: verify_blake3,
        unreferenced_nas_folders: unreferenced_notices,
        warning: None,
    })
}
