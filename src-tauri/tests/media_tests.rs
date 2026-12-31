use lightroom_catalog_manager_lib::core::integrity::verify_database_integrity;
use lightroom_catalog_manager_lib::core::media::{
    build_catalog_media_summary, inspect_catalog_media, normalize_lr_root, remap_catalog_roots,
    stage_catalog_media_cancellable, sync_catalog_media_to_nas_cancellable,
    write_nas_media_manifest, RemapCatalogOptions, ReturnMediaOptions, StageMediaOptions,
};
use lightroom_catalog_manager_lib::models::MediaRootLocation;
use rusqlite::{params, Connection};
use std::fs;
use std::path::Path;
use std::sync::atomic::AtomicBool;
use tempfile::TempDir;

/// Creates a realistic synthetic Lightroom `.lrcat` matching the verified Lightroom 1504001 schema.
fn create_synthetic_lrcat(lrcat_path: &Path) -> Connection {
    let conn = Connection::open(lrcat_path).expect("create synthetic lrcat");
    conn.execute_batch(
        "CREATE TABLE AgLibraryRootFolder (
            id_local INTEGER PRIMARY KEY,
            id_global UNIQUE NOT NULL,
            absolutePath UNIQUE NOT NULL DEFAULT '',
            name NOT NULL DEFAULT '',
            relativePathFromCatalog
        );
        CREATE TABLE AgLibraryFolder (
            id_local INTEGER PRIMARY KEY,
            id_global UNIQUE NOT NULL,
            parentId INTEGER,
            pathFromRoot NOT NULL DEFAULT '',
            rootFolder INTEGER NOT NULL DEFAULT 0,
            visibility INTEGER
        );
        CREATE UNIQUE INDEX index_AgLibraryFolder_rootFolderAndPath
            ON AgLibraryFolder( rootFolder, pathFromRoot );
        CREATE TABLE AgLibraryFile (
            id_local INTEGER PRIMARY KEY,
            id_global UNIQUE NOT NULL,
            baseName NOT NULL DEFAULT '',
            extension NOT NULL DEFAULT '',
            folder INTEGER NOT NULL DEFAULT 0,
            idx_filename NOT NULL DEFAULT '',
            lc_idx_filename NOT NULL DEFAULT '',
            sidecarExtensions
        );
        CREATE UNIQUE INDEX index_AgLibraryFile_nameAndFolder
            ON AgLibraryFile( lc_idx_filename, folder );",
    )
    .expect("create Lightroom folder/file tables");
    conn
}

fn add_root_folder_file(
    conn: &Connection,
    root_id: i64,
    abs_path: &str,
    folder_id: i64,
    path_from_root: &str,
    files: &[(i64, &str, &str, &str)],
) {
    conn.execute(
        "INSERT OR IGNORE INTO AgLibraryRootFolder (id_local, id_global, absolutePath, name, relativePathFromCatalog)
         VALUES (?1, ?2, ?3, 'raw', NULL)",
        params![root_id, format!("root-guid-{}", root_id), abs_path],
    )
    .expect("insert root");

    conn.execute(
        "INSERT OR IGNORE INTO AgLibraryFolder (id_local, id_global, parentId, pathFromRoot, rootFolder, visibility)
         VALUES (?1, ?2, NULL, ?3, ?4, NULL)",
        params![
            folder_id,
            format!("folder-guid-{}", folder_id),
            path_from_root,
            root_id
        ],
    )
    .expect("insert folder");

    for (file_id, base_name, ext, sidecars) in files {
        let idx_name = format!("{}.{}", base_name, ext);
        conn.execute(
            "INSERT INTO AgLibraryFile (id_local, id_global, baseName, extension, folder, idx_filename, lc_idx_filename, sidecarExtensions)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                file_id,
                format!("file-guid-{}", file_id),
                base_name,
                ext,
                folder_id,
                idx_name,
                idx_name.to_ascii_lowercase(),
                sidecars
            ],
        )
        .expect("insert file");
    }
}

#[test]
fn test_partial_stage_and_return_sync_with_road_imports_and_deleted_photo_notice() {
    let tmp = TempDir::new().unwrap();
    let catalog_dir = tmp.path().join("Catalog");
    let nas_photos = tmp.path().join("NAS_Photos");
    let ssd_photos = tmp.path().join("SSD_Photos");
    let nas_backups = tmp.path().join("NAS_Backups");
    fs::create_dir_all(&catalog_dir).unwrap();
    fs::create_dir_all(&nas_backups).unwrap();

    let shoot_a_nas = nas_photos.join("2026").join("2026-03-13_Backyard").join("raw");
    let shoot_b_nas = nas_photos.join("2026").join("2026-12-04_E-4B").join("raw");
    fs::create_dir_all(&shoot_a_nas).unwrap();
    fs::create_dir_all(&shoot_b_nas).unwrap();

    fs::write(shoot_a_nas.join("IMG_001.NEF"), vec![1u8; 4096]).unwrap();
    fs::write(shoot_a_nas.join("IMG_001.xmp"), b"<xmp>v1</xmp>").unwrap();
    fs::write(shoot_a_nas.join("IMG_002.NEF"), vec![2u8; 8192]).unwrap();
    fs::write(shoot_b_nas.join("IMG_100.NEF"), vec![3u8; 6144]).unwrap();

    let lrcat_path = catalog_dir.join("TravelTest.lrcat");
    let nas_lr = normalize_lr_root(&nas_photos.to_string_lossy());
    let ssd_lr = normalize_lr_root(&ssd_photos.to_string_lossy());

    {
        let conn = create_synthetic_lrcat(&lrcat_path);
        add_root_folder_file(
            &conn,
            10,
            &format!("{}2026/2026-03-13_Backyard/raw/", nas_lr),
            100,
            "",
            &[
                (1001, "IMG_001", "NEF", "xmp"),
                (1002, "IMG_002", "NEF", ""),
            ],
        );
        add_root_folder_file(
            &conn,
            20,
            &format!("{}2026/2026-12-04_E-4B/raw/", nas_lr),
            200,
            "",
            &[(2001, "IMG_100", "NEF", "")],
        );
    }

    // 1. Write NAS media manifest & verify fresh-laptop NAS-only inspection
    let nas_cat_dir = nas_backups.join("TravelTest");
    fs::create_dir_all(&nas_cat_dir).unwrap();
    write_nas_media_manifest(
        "TravelTest",
        &lrcat_path,
        &nas_cat_dir,
        &nas_photos.to_string_lossy(),
        &ssd_photos.to_string_lossy(),
    )
    .expect("write manifest");

    let manifest_summary = inspect_catalog_media(
        &catalog_dir,
        "TravelTest",
        &nas_backups,
        true, // simulate fresh laptop NAS-only catalog
        &nas_photos.to_string_lossy(),
        &ssd_photos.to_string_lossy(),
    )
    .expect("inspect from manifest");
    assert_eq!(manifest_summary.source, "nas_manifest");
    assert_eq!(manifest_summary.folders.len(), 2);

    // 2a. Pre-stage test (`skip_remap = true`): copies files without remapping catalog
    let cancel = AtomicBool::new(false);
    let prestage_report = stage_catalog_media_cancellable(
        &StageMediaOptions {
            catalog_dir: &catalog_dir,
            catalog_name: "TravelTest",
            nas_photo_root: &nas_photos.to_string_lossy(),
            ssd_photo_root: &ssd_photos.to_string_lossy(),
            selected_folders: &["2026/2026-03-13_Backyard/raw".to_string()],
            worker_count: 4,
            verify_blake3: false,
            skip_remap: true, // skip_remap = true (Desktop wired pre-stage)
            enforce_process_check: false,
        },
        &cancel,
        |_| {},
    )
    .expect("pre-stage without remap");
    assert_eq!(prestage_report.files_copied, 3);
    assert_eq!(prestage_report.roots_remapped, 0);
    assert!(prestage_report.pre_remap_backup_path.is_none());

    // 2b. Partial Stage on Laptop (`skip_remap = false`): skips all 3 pre-staged files and remaps!
    let stage_report = stage_catalog_media_cancellable(
        &StageMediaOptions {
            catalog_dir: &catalog_dir,
            catalog_name: "TravelTest",
            nas_photo_root: &nas_photos.to_string_lossy(),
            ssd_photo_root: &ssd_photos.to_string_lossy(),
            selected_folders: &["2026/2026-03-13_Backyard/raw".to_string()],
            worker_count: 4,
            verify_blake3: true, // exercise BLAKE3 verify path
            skip_remap: false,
            enforce_process_check: false,
        },
        &cancel,
        |_| {},
    )
    .expect("stage partial folder");

    assert_eq!(stage_report.folders_staged, 1);
    assert_eq!(stage_report.files_copied, 0); // all 3 already pre-staged on SSD!
    assert_eq!(stage_report.files_skipped, 3);
    assert_eq!(stage_report.roots_remapped, 1);
    assert!(stage_report.pre_remap_backup_path.is_some());
    assert!(ssd_photos
        .join("2026/2026-03-13_Backyard/raw/IMG_001.NEF")
        .is_file());
    assert!(!ssd_photos
        .join("2026/2026-12-04_E-4B/raw/IMG_100.NEF")
        .exists());

    // Verify only Backyard was remapped to SSD; E-4B remains on NAS
    let post_stage_summary = build_catalog_media_summary(
        "TravelTest",
        &lrcat_path,
        &nas_photos.to_string_lossy(),
        &ssd_photos.to_string_lossy(),
    )
    .unwrap();
    assert!(post_stage_summary.has_nas_folders);
    assert!(post_stage_summary.has_ssd_folders);
    let backyard = post_stage_summary
        .folders
        .iter()
        .find(|f| f.relative_path.contains("Backyard"))
        .unwrap();
    let e4b = post_stage_summary
        .folders
        .iter()
        .find(|f| f.relative_path.contains("E-4B"))
        .unwrap();
    assert_eq!(backyard.root_location, MediaRootLocation::Ssd);
    assert_eq!(e4b.root_location, MediaRootLocation::Nas);

    // 3. Simulate road edits:
    //    - Delete IMG_002.NEF from catalog & SSD (remains orphaned on NAS)
    //    - Import brand-new road shoot onto SSD (2026/2026-07-04_RoadTrip/raw/ROAD_001.NEF)
    let road_shoot_ssd = ssd_photos.join("2026/2026-07-04_RoadTrip/raw");
    fs::create_dir_all(&road_shoot_ssd).unwrap();
    fs::write(road_shoot_ssd.join("ROAD_001.NEF"), vec![9u8; 5000]).unwrap();
    fs::remove_file(ssd_photos.join("2026/2026-03-13_Backyard/raw/IMG_002.NEF")).unwrap();

    {
        let conn = Connection::open(&lrcat_path).unwrap();
        conn.execute("DELETE FROM AgLibraryFile WHERE id_local = 1002", [])
            .unwrap();
        add_root_folder_file(
            &conn,
            30,
            &format!("{}2026/2026-07-04_RoadTrip/raw/", ssd_lr),
            300,
            "",
            &[(3001, "ROAD_001", "NEF", "")],
        );
    }

    // 4. Return sync (SSD -> NAS) & remap all SSD roots back to NAS
    let return_report = sync_catalog_media_to_nas_cancellable(
        &ReturnMediaOptions {
            catalog_dir: &catalog_dir,
            catalog_name: "TravelTest",
            nas_photo_root: &nas_photos.to_string_lossy(),
            ssd_photo_root: &ssd_photos.to_string_lossy(),
            worker_count: 4,
            verify_blake3: false, // fast mode
            enforce_process_check: false,
        },
        &cancel,
        |_| {},
    )
    .expect("return sync to NAS");

    assert_eq!(return_report.files_copied, 1); // only ROAD_001.NEF was missing on NAS
    assert_eq!(return_report.files_skipped, 2); // IMG_001.NEF + IMG_001.xmp already up to date on NAS
    assert_eq!(return_report.roots_remapped, 2); // Backyard + RoadTrip remapped to NAS
    assert_eq!(return_report.roots_merged, 0);
    // Non-destructive notice: IMG_002.NEF is still on NAS and reported as unreferenced!
    assert_eq!(return_report.unreferenced_nas_folders.len(), 1);
    assert_eq!(return_report.unreferenced_nas_folders[0].unreferenced_count, 1);
    assert!(return_report.unreferenced_nas_folders[0]
        .sample_filenames
        .contains(&"IMG_002.NEF".to_string()));
    assert!(shoot_a_nas.join("IMG_002.NEF").is_file()); // never auto-deleted!
    assert!(nas_photos
        .join("2026/2026-07-04_RoadTrip/raw/ROAD_001.NEF")
        .is_file());

    // Verify all 3 roots are now on NAS and database passes integrity check
    verify_database_integrity(&lrcat_path).expect("lrcat integrity ok");
    let final_summary = build_catalog_media_summary(
        "TravelTest",
        &lrcat_path,
        &nas_photos.to_string_lossy(),
        &ssd_photos.to_string_lossy(),
    )
    .unwrap();
    assert!(final_summary.has_nas_folders);
    assert!(!final_summary.has_ssd_folders);
    assert_eq!(final_summary.folders.len(), 3);
}

#[test]
fn test_mixed_root_collision_merge_in_remap() {
    let tmp = TempDir::new().unwrap();
    let catalog_dir = tmp.path().join("Catalog");
    fs::create_dir_all(&catalog_dir).unwrap();
    let lrcat_path = catalog_dir.join("MixedRoot.lrcat");

    // Simulate a catalog that ended up with BOTH Z:/Photos/ and D:/Photos/ roots
    // containing overlapping subfolder `2026/Trip/` with different files!
    {
        let conn = create_synthetic_lrcat(&lrcat_path);
        add_root_folder_file(
            &conn,
            1,
            "Z:/Photos/",
            10,
            "2026/Trip/",
            &[(101, "OLD_001", "NEF", "")],
        );
        add_root_folder_file(
            &conn,
            2,
            "D:/Photos/",
            20,
            "2026/Trip/",
            &[(201, "NEW_002", "NEF", "")],
        );
        add_root_folder_file(
            &conn,
            2,
            "D:/Photos/",
            21,
            "2026/RoadOnly/",
            &[(202, "ROAD_003", "NEF", "")],
        );
    }

    let rep = remap_catalog_roots(&RemapCatalogOptions {
        catalog_dir: &catalog_dir,
        catalog_name: "MixedRoot",
        lrcat_path: &lrcat_path,
        from_root: "D:\\Photos",
        to_root: "Z:\\Photos",
        only_folder_ids: None,
        enforce_process_check: false,
    })
    .expect("merge mixed roots");

    assert_eq!(rep.roots_merged, 1);
    assert_eq!(rep.roots_remapped, 0);
    verify_database_integrity(&lrcat_path).expect("integrity ok after merge");

    // Confirm only 1 root remains (Z:/Photos/) with 2 folders and all 3 files intact
    let conn = Connection::open(&lrcat_path).unwrap();
    let root_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM AgLibraryRootFolder", [], |r| r.get(0))
        .unwrap();
    let folder_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM AgLibraryFolder", [], |r| r.get(0))
        .unwrap();
    let file_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM AgLibraryFile", [], |r| r.get(0))
        .unwrap();
    assert_eq!(root_count, 1);
    assert_eq!(folder_count, 2);
    assert_eq!(file_count, 3);
}

#[test]
fn test_multi_root_duplicate_raw_name_case_insensitive_remap_and_backup() {
    let tmp = TempDir::new().unwrap();
    let catalog_dir = tmp.path().join("MultiRootCat");
    fs::create_dir_all(&catalog_dir).unwrap();
    let lrcat_path = catalog_dir.join("MultiRoot.lrcat");

    // Simulate real-world Lightroom behavior: multiple AgLibraryRootFolder rows,
    // all named "raw" with empty pathFromRoot, and inconsistent drive-letter/path casing.
    {
        let conn = create_synthetic_lrcat(&lrcat_path);
        add_root_folder_file(
            &conn,
            1,
            "z:/photos/2026/2026-01-01_ShootA/raw/",
            10,
            "",
            &[(101, "A_001", "NEF", "xmp")],
        );
        add_root_folder_file(
            &conn,
            2,
            "Z:/Photos/2026/2026-02-02_ShootB/raw/",
            20,
            "",
            &[(201, "B_001", "NEF", "")],
        );
        add_root_folder_file(
            &conn,
            3,
            "C:/OtherDrive/Archive/raw/",
            30,
            "",
            &[(301, "C_001", "NEF", "")],
        );
    }

    let rep = remap_catalog_roots(&RemapCatalogOptions {
        catalog_dir: &catalog_dir,
        catalog_name: "MultiRoot",
        lrcat_path: &lrcat_path,
        from_root: "Z:\\Photos",
        to_root: "E:\\TravelPhotos",
        only_folder_ids: None,
        enforce_process_check: false,
    })
    .expect("case-insensitive multi-root remap should succeed");

    assert_eq!(rep.roots_remapped, 2);
    assert_eq!(rep.roots_merged, 0);
    let backup_path = rep
        .pre_remap_backup_path
        .as_deref()
        .expect("pre-remap safety backup path must be returned");
    assert!(
        std::path::Path::new(backup_path).exists(),
        "pre-remap safety backup must be created"
    );
    verify_database_integrity(&lrcat_path).expect("integrity ok after multi-root remap");

    let conn = Connection::open(&lrcat_path).unwrap();
    let mut stmt = conn
        .prepare("SELECT absolutePath FROM AgLibraryRootFolder ORDER BY id_local ASC")
        .unwrap();
    let paths: Vec<String> = stmt
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();

    assert_eq!(
        paths,
        vec![
            "E:/TravelPhotos/2026/2026-01-01_ShootA/raw/",
            "E:/TravelPhotos/2026/2026-02-02_ShootB/raw/",
            "C:/OtherDrive/Archive/raw/",
        ]
    );
}

#[test]
fn test_partial_folder_staging_preserves_unselected_sibling_folders_and_merges_back() {
    let tmp = TempDir::new().unwrap();
    let catalog_dir = tmp.path().join("SharedRootCat");
    let nas_root = tmp.path().join("nas_photos");
    let ssd_root = tmp.path().join("ssd_photos");
    fs::create_dir_all(&catalog_dir).unwrap();
    fs::create_dir_all(nas_root.join("2026").join("Japan")).unwrap();
    fs::create_dir_all(nas_root.join("2026").join("Italy")).unwrap();
    fs::create_dir_all(&ssd_root).unwrap();

    fs::write(nas_root.join("2026").join("Japan").join("JP_001.NEF"), b"japan-raw").unwrap();
    fs::write(nas_root.join("2026").join("Italy").join("IT_001.NEF"), b"italy-raw").unwrap();

    let nas_lr = normalize_lr_root(&nas_root.to_string_lossy());
    let lrcat_path = catalog_dir.join("SharedRoot.lrcat");
    {
        let conn = create_synthetic_lrcat(&lrcat_path);
        // Single shared AgLibraryRootFolder owning two sibling AgLibraryFolder rows
        add_root_folder_file(
            &conn,
            1,
            &nas_lr,
            10,
            "2026/Japan/",
            &[(101, "JP_001", "NEF", "")],
        );
        add_root_folder_file(
            &conn,
            1,
            &nas_lr,
            11,
            "2026/Italy/",
            &[(102, "IT_001", "NEF", "")],
        );
    }

    let cancel = AtomicBool::new(false);
    let stage_rep = stage_catalog_media_cancellable(
        &StageMediaOptions {
            catalog_dir: &catalog_dir,
            catalog_name: "SharedRoot",
            nas_photo_root: &nas_root.to_string_lossy(),
            ssd_photo_root: &ssd_root.to_string_lossy(),
            selected_folders: &["2026/Japan".to_string()],
            worker_count: 2,
            verify_blake3: true,
            skip_remap: false,
            enforce_process_check: false,
        },
        &cancel,
        |_| {},
    )
    .expect("partial staging should succeed");

    assert_eq!(stage_rep.folders_staged, 1);
    assert_eq!(stage_rep.files_copied, 1);
    assert_eq!(stage_rep.roots_remapped, 1);

    // Verify 2026/Japan is now on SSD while unselected sibling 2026/Italy remains on NAS!
    let summary = build_catalog_media_summary(
        "SharedRoot",
        &lrcat_path,
        &nas_root.to_string_lossy(),
        &ssd_root.to_string_lossy(),
    )
    .expect("summary after partial staging");
    assert_eq!(summary.folders.len(), 2);
    let japan = summary
        .folders
        .iter()
        .find(|f| f.relative_path == "2026/Japan")
        .expect("Japan folder");
    let italy = summary
        .folders
        .iter()
        .find(|f| f.relative_path == "2026/Italy")
        .expect("Italy folder");
    assert_eq!(japan.root_location, MediaRootLocation::Ssd);
    assert_eq!(italy.root_location, MediaRootLocation::Nas);

    // Return sync should merge 2026/Japan cleanly back into the original NAS root
    let ret_rep = sync_catalog_media_to_nas_cancellable(
        &ReturnMediaOptions {
            catalog_dir: &catalog_dir,
            catalog_name: "SharedRoot",
            nas_photo_root: &nas_root.to_string_lossy(),
            ssd_photo_root: &ssd_root.to_string_lossy(),
            worker_count: 2,
            verify_blake3: false,
            enforce_process_check: false,
        },
        &cancel,
        |_| {},
    )
    .expect("return sync should merge split root back into NAS root");
    assert_eq!(ret_rep.roots_merged, 1);

    let conn = Connection::open(&lrcat_path).unwrap();
    let root_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM AgLibraryRootFolder", [], |r| r.get(0))
        .unwrap();
    let folder_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM AgLibraryFolder", [], |r| r.get(0))
        .unwrap();
    assert_eq!(root_count, 1);
    assert_eq!(folder_count, 2);
}

#[test]
fn test_pre_remap_backups_are_pruned_to_max_keep() {
    let tmp = TempDir::new().unwrap();
    let catalog_dir = tmp.path().join("PruneRemapCat");
    let backups_dir = catalog_dir.join("Backups");
    fs::create_dir_all(&backups_dir).unwrap();
    let lrcat_path = catalog_dir.join("PruneRemap.lrcat");
    {
        let conn = create_synthetic_lrcat(&lrcat_path);
        add_root_folder_file(
            &conn,
            1,
            "Z:/Photos/",
            10,
            "2026/Shoot/",
            &[(101, "IMG_001", "NEF", "")],
        );
    }

    // Seed 6 older pre_remap backups; the remap below will create a 7th and should prune down to 5
    for day in 1..=6 {
        let p = backups_dir.join(format!(
            "PruneRemap.lrcat.pre_remap_2025-01-0{}_120000",
            day
        ));
        fs::write(p, b"old-backup").unwrap();
    }

    remap_catalog_roots(&RemapCatalogOptions {
        catalog_dir: &catalog_dir,
        catalog_name: "PruneRemap",
        lrcat_path: &lrcat_path,
        from_root: "Z:\\Photos",
        to_root: "E:\\TravelPhotos",
        only_folder_ids: None,
        enforce_process_check: false,
    })
    .expect("remap should succeed");

    let remaining: Vec<String> = fs::read_dir(&backups_dir)
        .unwrap()
        .flatten()
        .filter_map(|e| e.file_name().to_str().map(|s| s.to_string()))
        .filter(|name| name.starts_with("PruneRemap.lrcat.pre_remap_"))
        .collect();
    assert_eq!(remaining.len(), 5, "should retain only the 5 newest pre_remap backups");
    assert!(
        !remaining.iter().any(|n| n.contains("2025-01-01") || n.contains("2025-01-02")),
        "oldest pre_remap backups should have been pruned"
    );
}
