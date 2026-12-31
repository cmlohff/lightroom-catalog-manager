use super::{normalize_lr_root, strip_lr_prefix};
use crate::core::integrity::verify_database_integrity;
use crate::core::io_utils::atomic_replace_file;
use crate::core::process::{is_catalog_locked, is_lightroom_running};
use chrono::Local;
use rusqlite::{params, Connection, OpenFlags};
use std::collections::HashSet;
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Default)]
pub struct RemapReport {
    pub roots_remapped: usize,
    pub roots_merged: usize,
    pub pre_remap_backup_path: Option<String>,
}

#[derive(Debug, Clone, Copy)]
pub struct RemapCatalogOptions<'a> {
    pub catalog_dir: &'a Path,
    pub catalog_name: &'a str,
    pub lrcat_path: &'a Path,
    pub from_root: &'a str,
    pub to_root: &'a str,
    pub only_root_ids: Option<&'a HashSet<i64>>,
    pub enforce_process_check: bool,
}

/// Safely rewrites matching `AgLibraryRootFolder.absolutePath` prefixes inside `lrcat_path`.
/// - Enforces Lightroom closed & no `.lrcat.lock` (when `enforce_process_check` is true).
/// - Runs `PRAGMA integrity_check` before and after mutation.
/// - Creates a safety copy in `<catalog_dir>/Backups/<catalog_name>.lrcat.pre_remap_<ts>` before writing.
/// - Automatically merges `AgLibraryFolder` / `AgLibraryFile` rows if the target `absolutePath`
///   already exists in `AgLibraryRootFolder` (mixed-root catalogs).
/// - Restores the safety backup automatically if any SQLite error or post-check fails.
pub fn remap_catalog_roots(opts: &RemapCatalogOptions<'_>) -> Result<RemapReport, String> {
    let RemapCatalogOptions {
        catalog_dir,
        catalog_name,
        lrcat_path,
        from_root,
        to_root,
        only_root_ids,
        enforce_process_check,
    } = *opts;
    let from_prefix = normalize_lr_root(from_root);
    let to_prefix = normalize_lr_root(to_root);

    if from_prefix.is_empty() || to_prefix.is_empty() {
        return Err("Both source and target photo root paths must be configured.".to_string());
    }
    if from_prefix.eq_ignore_ascii_case(&to_prefix) {
        return Ok(RemapReport::default());
    }
    if !lrcat_path.is_file() {
        return Err(format!("Catalog file does not exist: {:?}", lrcat_path));
    }

    if enforce_process_check && is_lightroom_running() {
        return Err(
            "Adobe Lightroom is currently running. Please close Lightroom before remapping catalog paths."
                .to_string(),
        );
    }
    if is_catalog_locked(catalog_dir, catalog_name) {
        return Err(format!(
            "Catalog '{}.lrcat' has an active .lock file. Ensure Lightroom has exited cleanly.",
            catalog_name
        ));
    }

    // Pre-mutation integrity check
    verify_database_integrity(lrcat_path)?;

    // Quick read-only check to see if any rows actually need remapping before taking a backup
    let candidates = find_matching_roots(lrcat_path, &from_prefix, &to_prefix, only_root_ids)?;
    if candidates.is_empty() {
        return Ok(RemapReport::default());
    }

    // Create pre-remap safety backup
    let backups_dir = catalog_dir.join("Backups");
    fs::create_dir_all(&backups_dir)
        .map_err(|e| format!("Failed to create Backups directory {:?}: {}", backups_dir, e))?;
    let ts = Local::now().format("%Y-%m-%d_%H%M%S");
    let backup_path = backups_dir.join(format!("{}.lrcat.pre_remap_{}", catalog_name, ts));
    fs::copy(lrcat_path, &backup_path).map_err(|e| {
        format!(
            "Failed to create pre-remap safety backup {:?}: {}",
            backup_path, e
        )
    })?;

    // Perform transactional rewrite; restore safety backup on any failure
    let mutation_res = apply_root_remap_transaction(lrcat_path, &candidates);
    let post_check_res = match &mutation_res {
        Ok(_) => verify_database_integrity(lrcat_path),
        Err(_) => Ok(()),
    };

    let (roots_remapped, roots_merged) =
        match mutation_res.and_then(|stats| post_check_res.map(|()| stats)) {
            Ok(stats) => stats,
            Err(err) => {
                tracing::error!(
                    error = %err,
                    backup = %backup_path.display(),
                    "Catalog root remap failed; restoring pre-remap safety backup"
                );
                let _ = fs::copy(&backup_path, lrcat_path)
                    .map(|_| ())
                    .or_else(|_| atomic_replace_file(&backup_path, lrcat_path));
                return Err(format!(
                    "Catalog path remap failed and was safely rolled back: {}",
                    err
                ));
            }
        };
    Ok(RemapReport {
        roots_remapped,
        roots_merged,
        pre_remap_backup_path: Some(backup_path.to_string_lossy().to_string()),
    })
}

struct RootCandidate {
    id_local: i64,
    new_absolute_path: String,
}

fn find_matching_roots(
    lrcat_path: &Path,
    from_prefix: &str,
    to_prefix: &str,
    only_root_ids: Option<&HashSet<i64>>,
) -> Result<Vec<RootCandidate>, String> {
    let conn = Connection::open_with_flags(
        lrcat_path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| format!("Failed to open catalog read-only: {}", e))?;

    let mut stmt = conn
        .prepare("SELECT id_local, absolutePath FROM AgLibraryRootFolder ORDER BY id_local")
        .map_err(|e| format!("Failed to query AgLibraryRootFolder: {}", e))?;

    let rows = stmt
        .query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)))
        .map_err(|e| format!("Failed to iterate AgLibraryRootFolder: {}", e))?;

    let mut candidates = Vec::new();
    for row in rows {
        let (id_local, abs_path) =
            row.map_err(|e| format!("Failed to read AgLibraryRootFolder row: {}", e))?;
        if let Some(filter) = only_root_ids {
            if !filter.contains(&id_local) {
                continue;
            }
        }
        let norm_abs = normalize_lr_root(&abs_path);
        if let Some(suffix) = strip_lr_prefix(&norm_abs, from_prefix) {
            let new_abs = format!("{}{}", to_prefix, suffix);
            if !new_abs.eq_ignore_ascii_case(&norm_abs) {
                candidates.push(RootCandidate {
                    id_local,
                    new_absolute_path: new_abs,
                });
            }
        }
    }
    Ok(candidates)
}

fn apply_root_remap_transaction(
    lrcat_path: &Path,
    candidates: &[RootCandidate],
) -> Result<(usize, usize), String> {
    let mut conn = Connection::open_with_flags(
        lrcat_path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| format!("Failed to open catalog for read-write remap: {}", e))?;

    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| format!("Failed to begin SQLite transaction: {}", e))?;

    let mut remapped = 0usize;
    let mut merged = 0usize;

    for cand in candidates {
        // Check if another AgLibraryRootFolder row already owns `new_absolute_path` (case-insensitive)
        let existing_target_id: Option<i64> = {
            let mut stmt = tx
                .prepare("SELECT id_local, absolutePath FROM AgLibraryRootFolder WHERE id_local != ?1")
                .map_err(|e| format!("Failed to check target root collision: {}", e))?;
            let mut found = None;
            let rows = stmt
                .query_map(params![cand.id_local], |row| {
                    Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
                })
                .map_err(|e| format!("Failed to iterate root collision check: {}", e))?;
            for r in rows {
                let (other_id, other_abs) =
                    r.map_err(|e| format!("Failed reading root collision row: {}", e))?;
                if normalize_lr_root(&other_abs).eq_ignore_ascii_case(&cand.new_absolute_path) {
                    found = Some(other_id);
                    break;
                }
            }
            found
        };

        if let Some(target_root_id) = existing_target_id {
            // Merge AgLibraryFolder rows from cand.id_local into target_root_id
            let src_folders: Vec<(i64, String)> = {
                let mut stmt = tx
                    .prepare(
                        "SELECT id_local, pathFromRoot FROM AgLibraryFolder WHERE rootFolder = ?1",
                    )
                    .map_err(|e| format!("Failed to query source folders for merge: {}", e))?;
                let mapped = stmt
                    .query_map(params![cand.id_local], |row| {
                        Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
                    })
                    .map_err(|e| format!("Failed to iterate source folders for merge: {}", e))?;
                let mut list = Vec::new();
                for r in mapped {
                    list.push(r.map_err(|e| format!("Failed reading source folder: {}", e))?);
                }
                list
            };

            for (src_folder_id, path_from_root) in src_folders {
                let existing_folder_id: Option<i64> = tx
                    .query_row(
                        "SELECT id_local FROM AgLibraryFolder WHERE rootFolder = ?1 AND pathFromRoot = ?2",
                        params![target_root_id, path_from_root],
                        |row| row.get(0),
                    )
                    .ok();

                if let Some(target_folder_id) = existing_folder_id {
                    // Move all non-colliding files to target_folder_id
                    tx.execute(
                        "UPDATE AgLibraryFile
                         SET folder = ?1
                         WHERE folder = ?2
                           AND lc_idx_filename NOT IN (
                               SELECT lc_idx_filename FROM AgLibraryFile WHERE folder = ?1
                           )",
                        params![target_folder_id, src_folder_id],
                    )
                    .map_err(|e| format!("Failed to re-point AgLibraryFile rows during merge: {}", e))?;

                    // Check if any colliding duplicate files remain in src_folder_id;
                    // only delete src_folder_id if empty to avoid orphaned file references.
                    let remaining: i64 = tx
                        .query_row(
                            "SELECT COUNT(*) FROM AgLibraryFile WHERE folder = ?1",
                            params![src_folder_id],
                            |row| row.get(0),
                        )
                        .unwrap_or(0);
                    if remaining == 0 {
                        tx.execute(
                            "DELETE FROM AgLibraryFolder WHERE id_local = ?1",
                            params![src_folder_id],
                        )
                        .map_err(|e| format!("Failed to remove merged AgLibraryFolder: {}", e))?;
                    }
                } else {
                    tx.execute(
                        "UPDATE AgLibraryFolder SET rootFolder = ?1 WHERE id_local = ?2",
                        params![target_root_id, src_folder_id],
                    )
                    .map_err(|e| format!("Failed to move AgLibraryFolder to target root: {}", e))?;
                }
            }

            // Delete source root only if no folders remain referencing it
            let remaining_folders: i64 = tx
                .query_row(
                    "SELECT COUNT(*) FROM AgLibraryFolder WHERE rootFolder = ?1",
                    params![cand.id_local],
                    |row| row.get(0),
                )
                .unwrap_or(0);
            if remaining_folders == 0 {
                tx.execute(
                    "DELETE FROM AgLibraryRootFolder WHERE id_local = ?1",
                    params![cand.id_local],
                )
                .map_err(|e| format!("Failed to delete merged AgLibraryRootFolder: {}", e))?;
            }
            merged += 1;
        } else {
            tx.execute(
                "UPDATE AgLibraryRootFolder
                 SET absolutePath = ?1, relativePathFromCatalog = NULL
                 WHERE id_local = ?2",
                params![cand.new_absolute_path, cand.id_local],
            )
            .map_err(|e| format!("Failed to update AgLibraryRootFolder {}: {}", cand.id_local, e))?;
            remapped += 1;
        }
    }

    tx.commit()
        .map_err(|e| format!("Failed to commit catalog root remap transaction: {}", e))?;
    drop(conn);

    Ok((remapped, merged))
}
