//! Opt-in smoke test against a disposable copy of a real Lightroom Classic catalog.
//!
//! Never modifies the original catalog: copies `.lrcat` (and `.lrcat-data` if present,
//! excluding rebuildable `*.lrdata` preview caches) into a temporary directory, then runs:
//!   1. `PRAGMA integrity_check`
//!   2. Full snapshot (`VACUUM INTO` + tar.zst + BLAKE3 + mock NAS replication)
//!   3. Surgical in-place restore + post-restore integrity check
//!   4. Real `.lrcat` media folder inspection (`read_catalog_folders_and_files`)
//!   5. Real `.lrcat` root remap (partial-folder split if a root has >= 2 folders, else full root)
//!      + round-trip merge back to original root + post-remap integrity check
//!
//! Usage (PowerShell):
//! ```powershell
//! $env:LCM_SMOKE_CATALOG = "C:\Path\To\TestCatalog\TestCatalog.lrcat"
//! cargo test --manifest-path src-tauri/Cargo.toml --test real_catalog_smoke -- --ignored --nocapture
//! ```

use lightroom_catalog_manager_lib::core::archiver::{
    execute_snapshot_cancellable, SnapshotExecutionOptions,
};
use lightroom_catalog_manager_lib::core::integrity::verify_database_integrity;
use lightroom_catalog_manager_lib::core::media::inspector::read_catalog_folders_and_files;
use lightroom_catalog_manager_lib::core::media::{
    normalize_lr_root, remap_catalog_roots, RemapCatalogOptions,
};
use lightroom_catalog_manager_lib::core::restorer::execute_restore_cancellable;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use tempfile::TempDir;

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| format!("create {:?}: {}", dst, e))?;
    for entry in fs::read_dir(src).map_err(|e| format!("read_dir {:?}: {}", src, e))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let ty = entry.file_type().map_err(|e| e.to_string())?;
        let target = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_recursive(&entry.path(), &target)?;
        } else if ty.is_file() {
            fs::copy(entry.path(), &target)
                .map_err(|e| format!("copy {:?} -> {:?}: {}", entry.path(), target, e))?;
        }
    }
    Ok(())
}

fn resolve_source_lrcat(raw: &str) -> (PathBuf, PathBuf, String) {
    let p = PathBuf::from(raw.trim());
    assert!(
        p.exists(),
        "LCM_SMOKE_CATALOG path does not exist: {:?}",
        p
    );
    if p.is_file() {
        assert_eq!(
            p.extension().and_then(|e| e.to_str()),
            Some("lrcat"),
            "LCM_SMOKE_CATALOG file must have .lrcat extension: {:?}",
            p
        );
        let dir = p.parent().expect("lrcat parent dir").to_path_buf();
        let stem = p
            .file_stem()
            .and_then(|s| s.to_str())
            .expect("lrcat stem")
            .to_string();
        (dir, p, stem)
    } else {
        let mut found = Vec::new();
        for entry in fs::read_dir(&p).expect("read catalog dir").flatten() {
            let ep = entry.path();
            if ep.is_file() && ep.extension().and_then(|e| e.to_str()) == Some("lrcat") {
                found.push(ep);
            }
        }
        assert!(
            !found.is_empty(),
            "No .lrcat file found in LCM_SMOKE_CATALOG directory {:?}",
            p
        );
        found.sort();
        let lrcat = found.remove(0);
        let stem = lrcat
            .file_stem()
            .and_then(|s| s.to_str())
            .expect("lrcat stem")
            .to_string();
        (p, lrcat, stem)
    }
}

#[test]
#[ignore = "Opt-in smoke test against a real Lightroom catalog copy; set LCM_SMOKE_CATALOG"]
fn test_real_catalog_end_to_end_smoke() {
    let raw_path = std::env::var("LCM_SMOKE_CATALOG").expect(
        "Set LCM_SMOKE_CATALOG to your test catalog .lrcat file or directory before running",
    );
    let (src_dir, src_lrcat, catalog_name) = resolve_source_lrcat(&raw_path);

    let tmp = TempDir::new().expect("create temp workspace");
    let work_catalog_dir = tmp.path().join(&catalog_name);
    let mock_nas_root = tmp.path().join("mock_nas");
    fs::create_dir_all(&work_catalog_dir).expect("create work catalog dir");
    fs::create_dir_all(&mock_nas_root).expect("create mock nas dir");

    let work_lrcat = work_catalog_dir.join(format!("{}.lrcat", catalog_name));
    fs::copy(&src_lrcat, &work_lrcat).expect("copy .lrcat to temp workspace");

    // Copy .lrcat-data if present (may be a directory or a file)
    let src_data = src_dir.join(format!("{}.lrcat-data", catalog_name));
    if src_data.is_dir() {
        let dst_data = work_catalog_dir.join(format!("{}.lrcat-data", catalog_name));
        copy_dir_recursive(&src_data, &dst_data).expect("copy .lrcat-data dir");
    } else if src_data.is_file() {
        let dst_data = work_catalog_dir.join(format!("{}.lrcat-data", catalog_name));
        fs::copy(&src_data, &dst_data).expect("copy .lrcat-data file");
    }

    println!("[smoke] Cloned '{}' into {:?}", catalog_name, work_catalog_dir);

    // 1. Pre-check SQLite integrity
    verify_database_integrity(&work_lrcat).expect("pre-check PRAGMA integrity_check failed");
    println!("[smoke] 1/5 Pre-check integrity OK");

    // 2. Snapshot + mock NAS replication
    let cancel = AtomicBool::new(false);
    let snap = execute_snapshot_cancellable(
        &SnapshotExecutionOptions {
            catalog_dir: work_catalog_dir.to_str().expect("utf8 catalog dir"),
            catalog_name: Some(&catalog_name),
            replicate_to_nas: true,
            nas_target_root: mock_nas_root.to_str().expect("utf8 nas root"),
            compression_level: 1,
            enforce_process_check: false,
        },
        &cancel,
        |_| {},
    )
    .expect("snapshot on real catalog copy failed");
    assert!(snap.nas_replicated, "snapshot should replicate to mock NAS");
    println!(
        "[smoke] 2/5 Snapshot OK ({} bytes compressed, blake3={})",
        snap.compressed_bytes,
        &snap.blake3_hash[..12]
    );

    // 3. Surgical restore
    let restore = execute_restore_cancellable(
        &snap.local_backup_path,
        work_catalog_dir.to_str().expect("utf8 catalog dir"),
        Some(&catalog_name),
        false,
        &cancel,
        |_| {},
    )
    .expect("restore on real catalog copy failed");
    assert!(restore.integrity_verified);
    println!(
        "[smoke] 3/5 Surgical restore OK ({} quarantined item(s))",
        restore.quarantined_files.len()
    );

    // 4. Read real AgLibraryRootFolder / AgLibraryFolder / AgLibraryFile
    let folders = read_catalog_folders_and_files(&work_lrcat, "", "")
        .expect("read_catalog_folders_and_files failed on real catalog");
    let total_files: usize = folders.iter().map(|f| f.files.len()).sum();
    println!(
        "[smoke] 4/5 Inspected real .lrcat: {} folder(s), {} tracked file(s)",
        folders.len(),
        total_files
    );

    if folders.is_empty() {
        println!("[smoke] 5/5 Skipped remap check (catalog has 0 AgLibraryFolder rows)");
        return;
    }

    // 5. Exercise real .lrcat root remap (prefer partial-folder split if any root has >= 2 folders)
    let mut by_root: HashMap<i64, Vec<usize>> = HashMap::new();
    for (idx, f) in folders.iter().enumerate() {
        by_root.entry(f.root_id).or_default().push(idx);
    }

    let (target_root_abs, selected_folder_ids, is_partial) = if let Some((_rid, indices)) =
        by_root.iter().find(|(_, idxs)| idxs.len() >= 2)
    {
        let first = &folders[indices[0]];
        let mut set = HashSet::new();
        set.insert(first.folder_id);
        (first.root_absolute_path.clone(), Some(set), true)
    } else {
        let first = &folders[0];
        let mut set = HashSet::new();
        set.insert(first.folder_id);
        (first.root_absolute_path.clone(), Some(set), false)
    };

    let from_root = std::env::var("LCM_SMOKE_NAS_PHOTO_ROOT")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| normalize_lr_root(&target_root_abs));
    let mock_ssd_root = "X:/LCM_Smoke_TravelSSD/";

    let forward = remap_catalog_roots(&RemapCatalogOptions {
        catalog_dir: &work_catalog_dir,
        catalog_name: &catalog_name,
        lrcat_path: &work_lrcat,
        from_root: &from_root,
        to_root: mock_ssd_root,
        only_folder_ids: selected_folder_ids.as_ref(),
        enforce_process_check: false,
    })
    .expect("forward remap on real catalog copy failed");
    assert!(
        forward.roots_remapped + forward.roots_merged >= 1,
        "forward remap should modify at least 1 root"
    );
    verify_database_integrity(&work_lrcat).expect("post-forward-remap integrity failed");

    let backward = remap_catalog_roots(&RemapCatalogOptions {
        catalog_dir: &work_catalog_dir,
        catalog_name: &catalog_name,
        lrcat_path: &work_lrcat,
        from_root: mock_ssd_root,
        to_root: &from_root,
        only_folder_ids: None,
        enforce_process_check: false,
    })
    .expect("round-trip return remap on real catalog copy failed");
    assert!(
        backward.roots_remapped + backward.roots_merged >= 1,
        "return remap should modify/merge at least 1 root"
    );
    verify_database_integrity(&work_lrcat).expect("post-return-remap integrity failed");

    println!(
        "[smoke] 5/5 Real .lrcat remap round-trip OK (mode={}, forward: {} remapped / {} merged, return: {} remapped / {} merged)",
        if is_partial { "partial-folder-split" } else { "full-root" },
        forward.roots_remapped,
        forward.roots_merged,
        backward.roots_remapped,
        backward.roots_merged
    );
}
