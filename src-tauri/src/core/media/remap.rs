use super::{normalize_lr_root, strip_lr_prefix};
use crate::core::integrity::verify_database_integrity;
use crate::core::io_utils::atomic_replace_file;
use crate::core::process::{is_catalog_locked, is_lightroom_running};
use chrono::Local;
use rusqlite::{params, Connection, OpenFlags};
use std::collections::HashSet;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};

const MAX_PRE_REMAP_BACKUPS: usize = 5;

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
    /// When `Some`, only the specified `AgLibraryFolder.id_local` rows are moved to the target root.
    /// If a root contains unselected sibling folders, the original `AgLibraryRootFolder` is kept
    /// intact and a target `AgLibraryRootFolder` is found or created for the selected folders.
    pub only_folder_ids: Option<&'a HashSet<i64>>,
    pub enforce_process_check: bool,
}

/// Safely rewrites matching `AgLibraryRootFolder.absolutePath` prefixes inside `lrcat_path`.
/// - Enforces Lightroom closed & no `.lrcat.lock` (when `enforce_process_check` is true).
/// - Runs `PRAGMA integrity_check` before and after mutation.
/// - Creates a safety copy in `<catalog_dir>/Backups/<catalog_name>.lrcat.pre_remap_<ts>` before writing.
/// - Automatically splits a shared `AgLibraryRootFolder` when only a subset of its child folders
///   is remapped, preserving unselected sibling folders on their original root.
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
        only_folder_ids,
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
    let candidates = find_matching_roots(lrcat_path, &from_prefix, &to_prefix, only_folder_ids)?;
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
                remove_sqlite_journal_sidecars(lrcat_path);
                let rollback_res = fs::copy(&backup_path, lrcat_path)
                    .map(|_| ())
                    .or_else(|_| atomic_replace_file(&backup_path, lrcat_path));
                match rollback_res {
                    Ok(()) => {
                        return Err(format!(
                            "Catalog path remap failed and was safely rolled back: {}",
                            err
                        ));
                    }
                    Err(rb_err) => {
                        return Err(format!(
                            "CRITICAL: Catalog path remap failed ({}) AND automatic rollback failed ({}). Your untouched pre-remap safety backup is preserved at: {}",
                            err,
                            rb_err,
                            backup_path.display()
                        ));
                    }
                }
            }
        };

    prune_pre_remap_backups(&backups_dir, catalog_name, MAX_PRE_REMAP_BACKUPS);

    Ok(RemapReport {
        roots_remapped,
        roots_merged,
        pre_remap_backup_path: Some(backup_path.to_string_lossy().to_string()),
    })
}

fn remove_sqlite_journal_sidecars(lrcat_path: &Path) {
    for suffix in ["-wal", "-shm", "-journal"] {
        let mut os = OsString::from(lrcat_path.as_os_str());
        os.push(suffix);
        let sidecar = PathBuf::from(os);
        if sidecar.exists() {
            if let Err(e) = fs::remove_file(&sidecar) {
                tracing::warn!(
                    path = %sidecar.display(),
                    error = %e,
                    "Failed to remove SQLite journal sidecar during remap rollback"
                );
            }
        }
    }
}

/// Keeps the newest `max_keep` `<catalog_name>.lrcat.pre_remap_*` backups in `backups_dir`
/// and prunes older ones so full `.lrcat` copies do not accumulate unboundedly.
fn prune_pre_remap_backups(backups_dir: &Path, catalog_name: &str, max_keep: usize) {
    let prefix = format!("{}.lrcat.pre_remap_", catalog_name);
    let Ok(entries) = fs::read_dir(backups_dir) else {
        return;
    };
    let mut matches: Vec<(String, PathBuf)> = Vec::new();
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if !ft.is_file() {
            continue;
        }
        let Some(name) = entry.file_name().to_str().map(|s| s.to_string()) else {
            continue;
        };
        if name.starts_with(&prefix) {
            matches.push((name, entry.path()));
        }
    }
    if matches.len() <= max_keep {
        return;
    }
    // Filenames contain YYYY-MM-DD_HHMMSS, so descending lexicographical sort puts newest first.
    matches.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, path) in matches.into_iter().skip(max_keep) {
        if let Err(e) = fs::remove_file(&path) {
            tracing::warn!(
                path = %path.display(),
                error = %e,
                "Failed to prune old pre-remap catalog backup"
            );
        }
    }
}

struct RootCandidate {
    id_local: i64,
    new_absolute_path: String,
    /// When `Some`, only these `AgLibraryFolder.id_local` rows under `id_local` should move;
    /// the original `AgLibraryRootFolder` must remain intact for unselected sibling folders.
    partial_folder_ids: Option<Vec<i64>>,
}

fn find_matching_roots(
    lrcat_path: &Path,
    from_prefix: &str,
    to_prefix: &str,
    only_folder_ids: Option<&HashSet<i64>>,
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

        let partial_folder_ids = if let Some(filter) = only_folder_ids {
            let mut fstmt = conn
                .prepare("SELECT id_local FROM AgLibraryFolder WHERE rootFolder = ?1")
                .map_err(|e| format!("Failed to query folders for root {}: {}", id_local, e))?;
            let frows = fstmt
                .query_map(params![id_local], |r| r.get::<_, i64>(0))
                .map_err(|e| format!("Failed to iterate folders for root {}: {}", id_local, e))?;
            let mut all_ids = Vec::new();
            let mut selected_ids = Vec::new();
            for r in frows {
                let fid = r.map_err(|e| format!("Failed to read folder id: {}", e))?;
                all_ids.push(fid);
                if filter.contains(&fid) {
                    selected_ids.push(fid);
                }
            }
            if selected_ids.is_empty() {
                continue;
            }
            if selected_ids.len() < all_ids.len() {
                Some(selected_ids)
            } else {
                None
            }
        } else {
            None
        };

        let norm_abs = normalize_lr_root(&abs_path);
        if let Some(suffix) = strip_lr_prefix(&norm_abs, from_prefix) {
            let new_abs = format!("{}{}", to_prefix, suffix);
            if !new_abs.eq_ignore_ascii_case(&norm_abs) {
                candidates.push(RootCandidate {
                    id_local,
                    new_absolute_path: new_abs,
                    partial_folder_ids,
                });
            }
        }
    }
    Ok(candidates)
}

fn root_display_name(abs_path: &str) -> String {
    abs_path
        .trim_end_matches('/')
        .rsplit('/')
        .find(|s| !s.is_empty())
        .unwrap_or("root")
        .to_string()
}

fn find_existing_root_by_path(
    tx: &rusqlite::Transaction<'_>,
    exclude_root_id: i64,
    target_abs_path: &str,
) -> Result<Option<i64>, String> {
    let mut stmt = tx
        .prepare("SELECT id_local, absolutePath FROM AgLibraryRootFolder WHERE id_local != ?1")
        .map_err(|e| format!("Failed to check target root collision: {}", e))?;
    let mut found = None;
    let rows = stmt
        .query_map(params![exclude_root_id], |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|e| format!("Failed to iterate root collision check: {}", e))?;
    for r in rows {
        let (other_id, other_abs) =
            r.map_err(|e| format!("Failed reading root collision row: {}", e))?;
        if normalize_lr_root(&other_abs).eq_ignore_ascii_case(target_abs_path) {
            found = Some(other_id);
            break;
        }
    }
    Ok(found)
}

fn move_folders_to_target_root(
    tx: &rusqlite::Transaction<'_>,
    src_folders: &[(i64, String)],
    target_root_id: i64,
) -> Result<(), String> {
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
                .map_err(|e| {
                    format!(
                        "Failed to count remaining AgLibraryFile rows for folder {}: {}",
                        src_folder_id, e
                    )
                })?;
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
    Ok(())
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
        let existing_target_id =
            find_existing_root_by_path(&tx, cand.id_local, &cand.new_absolute_path)?;

        if let Some(ref partial_ids) = cand.partial_folder_ids {
            // Partial-folder split: keep cand.id_local intact for unselected sibling folders,
            // and move only the selected AgLibraryFolder rows into a target root.
            let (target_root_id, created_new) = match existing_target_id {
                Some(id) => (id, false),
                None => {
                    let id_global = uuid::Uuid::new_v4().to_string().to_uppercase();
                    let name = root_display_name(&cand.new_absolute_path);
                    tx.execute(
                        "INSERT INTO AgLibraryRootFolder (id_global, absolutePath, name, relativePathFromCatalog)
                         VALUES (?1, ?2, ?3, NULL)",
                        params![id_global, cand.new_absolute_path, name],
                    )
                    .map_err(|e| {
                        format!(
                            "Failed to create target AgLibraryRootFolder '{}': {}",
                            cand.new_absolute_path, e
                        )
                    })?;
                    (tx.last_insert_rowid(), true)
                }
            };

            let selected_set: HashSet<i64> = partial_ids.iter().copied().collect();
            let src_folders: Vec<(i64, String)> = {
                let mut stmt = tx
                    .prepare(
                        "SELECT id_local, pathFromRoot FROM AgLibraryFolder WHERE rootFolder = ?1",
                    )
                    .map_err(|e| format!("Failed to query source folders for partial split: {}", e))?;
                let mapped = stmt
                    .query_map(params![cand.id_local], |row| {
                        Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
                    })
                    .map_err(|e| format!("Failed to iterate source folders for partial split: {}", e))?;
                let mut list = Vec::new();
                for r in mapped {
                    let (fid, pfr) =
                        r.map_err(|e| format!("Failed reading source folder: {}", e))?;
                    if selected_set.contains(&fid) {
                        list.push((fid, pfr));
                    }
                }
                list
            };

            move_folders_to_target_root(&tx, &src_folders, target_root_id)?;
            if created_new {
                remapped += 1;
            } else {
                merged += 1;
            }
            continue;
        }

        if let Some(target_root_id) = existing_target_id {
            // Merge all AgLibraryFolder rows from cand.id_local into target_root_id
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

            move_folders_to_target_root(&tx, &src_folders, target_root_id)?;

            // Delete source root only if no folders remain referencing it
            let remaining_folders: i64 = tx
                .query_row(
                    "SELECT COUNT(*) FROM AgLibraryFolder WHERE rootFolder = ?1",
                    params![cand.id_local],
                    |row| row.get(0),
                )
                .map_err(|e| {
                    format!(
                        "Failed to count remaining AgLibraryFolder rows for root {}: {}",
                        cand.id_local, e
                    )
                })?;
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
