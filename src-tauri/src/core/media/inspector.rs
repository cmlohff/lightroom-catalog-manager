use super::{
    join_root_and_relative, lr_path_to_os_path, normalize_lr_root, normalize_relative_display,
    normalize_relative_key, strip_lr_prefix,
};
use crate::core::io_utils::write_json_atomic;
use crate::core::platform::get_available_space;
use crate::models::{
    CatalogMediaSummary, MediaFolderInfo, MediaManifest, MediaManifestFolder, MediaRootLocation,
};
use chrono::Utc;
use rusqlite::{Connection, OpenFlags};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::Path;
use std::time::Duration;

pub const MEDIA_MANIFEST_FILENAME: &str = "media_manifest.json";

#[derive(Debug, Clone)]
pub struct TrackedFileEntry {
    pub filename: String,
    pub is_sidecar: bool,
}

#[derive(Debug, Clone)]
pub struct CatalogFolderEntries {
    pub root_id: i64,
    pub folder_id: i64,
    pub root_absolute_path: String,
    pub path_from_root: String,
    pub full_lr_path: String,
    pub relative_path: String,
    pub root_location: MediaRootLocation,
    pub files: Vec<TrackedFileEntry>,
}

/// Returns true if two files should be considered up-to-date and skippable.
/// For RAWs: matching byte size is sufficient.
/// For sidecars (e.g. `.xmp`): requires matching size AND destination mtime >= source mtime (within 2s SMB/FAT tolerance).
pub fn is_file_up_to_date(src: &Path, dest: &Path, is_sidecar: bool) -> bool {
    let Ok(src_meta) = fs::metadata(src) else {
        return false;
    };
    let Ok(dest_meta) = fs::metadata(dest) else {
        return false;
    };
    if src_meta.len() != dest_meta.len() {
        return false;
    }
    if is_sidecar {
        if let (Ok(src_mod), Ok(dest_mod)) = (src_meta.modified(), dest_meta.modified()) {
            // If source is newer than dest by more than 2 seconds, copy the updated sidecar.
            if let Ok(diff) = src_mod.duration_since(dest_mod) {
                if diff > Duration::from_secs(2) {
                    return false;
                }
            }
        }
    }
    true
}

/// Opens `.lrcat` strictly read-only and extracts every folder with its tracked files & sidecars.
pub fn read_catalog_folders_and_files(
    lrcat_path: &Path,
    nas_photo_root: &str,
    ssd_photo_root: &str,
) -> Result<Vec<CatalogFolderEntries>, String> {
    if !lrcat_path.is_file() {
        return Err(format!("Catalog file does not exist: {:?}", lrcat_path));
    }

    let nas_lr = normalize_lr_root(nas_photo_root);
    let ssd_lr = normalize_lr_root(ssd_photo_root);

    let conn = Connection::open_with_flags(
        lrcat_path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| format!("Failed to open catalog {:?} read-only: {}", lrcat_path, e))?;

    let mut folder_stmt = conn
        .prepare(
            "SELECT r.id_local, f.id_local, r.absolutePath, f.pathFromRoot
             FROM AgLibraryFolder f
             JOIN AgLibraryRootFolder r ON f.rootFolder = r.id_local
             ORDER BY r.absolutePath, f.pathFromRoot",
        )
        .map_err(|e| format!("Failed to query catalog folders: {}", e))?;

    let folder_rows = folder_stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
            ))
        })
        .map_err(|e| format!("Failed to iterate catalog folders: {}", e))?;

    let mut folders_by_id: BTreeMap<i64, CatalogFolderEntries> = BTreeMap::new();
    for row in folder_rows {
        let (root_id, folder_id, raw_abs, raw_sub) =
            row.map_err(|e| format!("Failed to read folder row: {}", e))?;
        let norm_abs = normalize_lr_root(&raw_abs);
        let norm_sub = normalize_relative_display(&raw_sub);
        let full_lr_path = if norm_sub.is_empty() {
            norm_abs.clone()
        } else {
            format!("{}{}/", norm_abs, norm_sub)
        };

        let (root_location, relative_path) = if let Some(rel) = strip_lr_prefix(&full_lr_path, &nas_lr) {
            (MediaRootLocation::Nas, normalize_relative_display(rel))
        } else if let Some(rel) = strip_lr_prefix(&full_lr_path, &ssd_lr) {
            (MediaRootLocation::Ssd, normalize_relative_display(rel))
        } else {
            (
                MediaRootLocation::Other,
                normalize_relative_display(&full_lr_path),
            )
        };

        folders_by_id.insert(
            folder_id,
            CatalogFolderEntries {
                root_id,
                folder_id,
                root_absolute_path: norm_abs,
                path_from_root: raw_sub,
                full_lr_path,
                relative_path,
                root_location,
                files: Vec::new(),
            },
        );
    }
    drop(folder_stmt);

    let mut file_stmt = conn
        .prepare(
            "SELECT folder, baseName, extension, COALESCE(sidecarExtensions, '')
             FROM AgLibraryFile
             ORDER BY folder, baseName",
        )
        .map_err(|e| format!("Failed to query catalog files: {}", e))?;

    let file_rows = file_stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
            ))
        })
        .map_err(|e| format!("Failed to iterate catalog files: {}", e))?;

    // Track per-folder lowercase filenames to avoid duplicate sidecars
    let mut seen_per_folder: BTreeMap<i64, HashSet<String>> = BTreeMap::new();

    for row in file_rows {
        let (folder_id, base_name, extension, sidecar_csv) =
            row.map_err(|e| format!("Failed to read file row: {}", e))?;
        let Some(entry) = folders_by_id.get_mut(&folder_id) else {
            continue;
        };
        let seen = seen_per_folder.entry(folder_id).or_default();

        let primary_name = if extension.trim().is_empty() {
            base_name.clone()
        } else {
            format!("{}.{}", base_name, extension.trim())
        };
        if seen.insert(primary_name.to_ascii_lowercase()) {
            entry.files.push(TrackedFileEntry {
                filename: primary_name,
                is_sidecar: false,
            });
        }

        // Declared sidecars in Lightroom's sidecarExtensions column (comma-separated, e.g. "xmp")
        for raw_ext in sidecar_csv.split(',') {
            let ext = raw_ext.trim().trim_start_matches('.');
            if ext.is_empty() {
                continue;
            }
            let sc_name = format!("{}.{}", base_name, ext);
            if seen.insert(sc_name.to_ascii_lowercase()) {
                entry.files.push(TrackedFileEntry {
                    filename: sc_name,
                    is_sidecar: true,
                });
            }
        }

        // Also detect undeclared `.xmp` sidecar sitting next to the RAW on disk
        let xmp_name = format!("{}.xmp", base_name);
        if !seen.contains(&xmp_name.to_ascii_lowercase()) {
            let folder_os = lr_path_to_os_path(&entry.full_lr_path);
            let candidate = folder_os.join(&xmp_name);
            if candidate.is_file() {
                seen.insert(xmp_name.to_ascii_lowercase());
                entry.files.push(TrackedFileEntry {
                    filename: xmp_name,
                    is_sidecar: true,
                });
            }
        }
    }
    drop(file_stmt);
    drop(conn);

    // Filter out empty parent folders with 0 tracked files
    let result: Vec<CatalogFolderEntries> = folders_by_id
        .into_values()
        .filter(|f| !f.files.is_empty())
        .collect();

    Ok(result)
}

/// Counts files on disk in `nas_folder_dir` that are not present in `tracked_filenames_lower`.
/// Ignores hidden temp files (`.lcm_tmp_*`) and subdirectories.
pub fn find_unreferenced_nas_files(
    nas_folder_dir: &Path,
    tracked_filenames_lower: &HashSet<String>,
) -> Vec<String> {
    if !nas_folder_dir.is_dir() {
        return Vec::new();
    }
    let mut unreferenced = Vec::new();
    if let Ok(entries) = fs::read_dir(nas_folder_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if name.starts_with('.') || name.contains(".lcm_tmp_") {
                continue;
            }
            if !tracked_filenames_lower.contains(&name.to_ascii_lowercase()) {
                unreferenced.push(name.to_string());
            }
        }
    }
    unreferenced.sort();
    unreferenced
}

/// Builds a rich `CatalogMediaSummary` from a local `.lrcat` file, checking disk sizes and
/// destination presence on NAS / SSD.
pub fn build_catalog_media_summary(
    catalog_name: &str,
    lrcat_path: &Path,
    nas_photo_root: &str,
    ssd_photo_root: &str,
) -> Result<CatalogMediaSummary, String> {
    let entries = read_catalog_folders_and_files(lrcat_path, nas_photo_root, ssd_photo_root)?;
    let nas_root_os = Path::new(nas_photo_root);
    let ssd_root_os = Path::new(ssd_photo_root);
    let nas_root_reachable = !nas_photo_root.trim().is_empty() && nas_root_os.exists();
    let ssd_root_reachable = !ssd_photo_root.trim().is_empty() && ssd_root_os.exists();

    let mut folders = Vec::with_capacity(entries.len());
    let mut has_nas_folders = false;
    let mut has_ssd_folders = false;
    let mut total_files_to_return_to_nas = 0usize;
    let mut total_bytes_to_return_to_nas = 0u64;
    let mut total_unreferenced_nas_files = 0usize;

    for entry in entries {
        let mut total_bytes = 0u64;
        let mut already_at_dest_count = 0usize;
        let mut already_at_dest_bytes = 0u64;
        let mut missing_at_dest_count = 0usize;
        let mut missing_at_dest_bytes = 0u64;

        let src_dir = lr_path_to_os_path(&entry.full_lr_path);
        let dest_dir = match entry.root_location {
            MediaRootLocation::Nas => {
                has_nas_folders = true;
                if ssd_root_reachable {
                    Some(join_root_and_relative(ssd_root_os, &entry.relative_path))
                } else {
                    None
                }
            }
            MediaRootLocation::Ssd => {
                has_ssd_folders = true;
                if nas_root_reachable {
                    Some(join_root_and_relative(nas_root_os, &entry.relative_path))
                } else {
                    None
                }
            }
            MediaRootLocation::Other => None,
        };

        let mut tracked_lower = HashSet::with_capacity(entry.files.len());
        for f in &entry.files {
            tracked_lower.insert(f.filename.to_ascii_lowercase());
            let src_file = src_dir.join(&f.filename);
            let file_size = fs::metadata(&src_file).map(|m| m.len()).unwrap_or(0);
            total_bytes = total_bytes.saturating_add(file_size);

            if let Some(ref d_dir) = dest_dir {
                let dest_file = d_dir.join(&f.filename);
                if is_file_up_to_date(&src_file, &dest_file, f.is_sidecar) {
                    already_at_dest_count += 1;
                    already_at_dest_bytes = already_at_dest_bytes.saturating_add(file_size);
                } else {
                    missing_at_dest_count += 1;
                    missing_at_dest_bytes = missing_at_dest_bytes.saturating_add(file_size);
                }
            } else {
                missing_at_dest_count += 1;
                missing_at_dest_bytes = missing_at_dest_bytes.saturating_add(file_size);
            }
        }

        let unreferenced_nas_count = if entry.root_location == MediaRootLocation::Ssd && nas_root_reachable {
            let nas_folder = join_root_and_relative(nas_root_os, &entry.relative_path);
            find_unreferenced_nas_files(&nas_folder, &tracked_lower).len()
        } else {
            0
        };

        if entry.root_location == MediaRootLocation::Ssd {
            total_files_to_return_to_nas += missing_at_dest_count;
            total_bytes_to_return_to_nas =
                total_bytes_to_return_to_nas.saturating_add(missing_at_dest_bytes);
            total_unreferenced_nas_files += unreferenced_nas_count;
        }

        folders.push(MediaFolderInfo {
            relative_path: entry.relative_path,
            root_location: entry.root_location,
            file_count: entry.files.len(),
            total_bytes,
            already_at_dest_count,
            already_at_dest_bytes,
            missing_at_dest_count,
            missing_at_dest_bytes,
            unreferenced_nas_count,
        });
    }

    // Merge duplicate relative_path entries if any (e.g. multiple folder rows sharing display path)
    folders.sort_by_key(|a| normalize_relative_key(&a.relative_path));

    Ok(CatalogMediaSummary {
        catalog_name: catalog_name.to_string(),
        source: "local_lrcat".to_string(),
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
        total_files_to_return_to_nas,
        total_bytes_to_return_to_nas,
        total_unreferenced_nas_files,
        warning: None,
    })
}

/// Writes `<nas_catalog_dir>/media_manifest.json` from a local `.lrcat` so fresh laptops
/// can preview selectable folders in CheckoutModal before extracting `.tar.zst`.
pub fn write_nas_media_manifest(
    catalog_name: &str,
    lrcat_path: &Path,
    nas_catalog_dir: &Path,
    nas_photo_root: &str,
    ssd_photo_root: &str,
) -> Result<(), String> {
    if nas_photo_root.trim().is_empty() && ssd_photo_root.trim().is_empty() {
        return Ok(());
    }
    let summary = build_catalog_media_summary(catalog_name, lrcat_path, nas_photo_root, ssd_photo_root)?;
    let manifest = MediaManifest {
        schema_version: 1,
        catalog_name: catalog_name.to_string(),
        generated_at: Utc::now().to_rfc3339(),
        nas_photo_root: nas_photo_root.to_string(),
        folders: summary
            .folders
            .into_iter()
            .map(|f| MediaManifestFolder {
                relative_path: f.relative_path,
                root_location: f.root_location,
                file_count: f.file_count,
                total_bytes: f.total_bytes,
            })
            .collect(),
    };
    let manifest_path = nas_catalog_dir.join(MEDIA_MANIFEST_FILENAME);
    write_json_atomic(&manifest_path, &manifest)
}

pub fn read_nas_media_manifest(nas_catalog_dir: &Path) -> Result<Option<MediaManifest>, String> {
    let manifest_path = nas_catalog_dir.join(MEDIA_MANIFEST_FILENAME);
    if !manifest_path.is_file() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("Failed to read {:?}: {}", manifest_path, e))?;
    let parsed: MediaManifest = serde_json::from_str(&raw)
        .map_err(|e| format!("Failed to parse {:?}: {}", manifest_path, e))?;
    Ok(Some(parsed))
}
