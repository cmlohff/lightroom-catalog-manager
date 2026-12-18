use lightroom_catalog_manager_lib::core::archiver::execute_snapshot;
use lightroom_catalog_manager_lib::core::integrity::verify_database_integrity;
use lightroom_catalog_manager_lib::core::restorer::execute_restore;
use rusqlite::Connection;
use std::fs;
use tempfile::tempdir;

#[test]
fn test_restorer_surgical_in_place_quarantine_and_preview_preservation() {
    let dir = tempdir().unwrap();
    let catalog_dir = dir.path().join("Studio-2026");
    fs::create_dir_all(&catalog_dir).unwrap();

    // 1. Create primary .lrcat
    let lrcat_path = catalog_dir.join("Studio-2026.lrcat");
    let conn = Connection::open(&lrcat_path).unwrap();
    conn.execute("CREATE TABLE photos (id INTEGER, path TEXT);", []).unwrap();
    conn.execute("INSERT INTO photos VALUES (1, 'DSC_0042.ARW');", []).unwrap();
    drop(conn);

    // 2. Create .lrcat-data
    let lrcat_data_path = catalog_dir.join("Studio-2026.lrcat-data");
    let conn_data = Connection::open(&lrcat_data_path).unwrap();
    conn_data.execute("CREATE TABLE masks (id INTEGER, data BLOB);", []).unwrap();
    drop(conn_data);

    // 3. Create Previews.lrdata cache with mock thumbnail
    let previews_dir = catalog_dir.join("Studio-2026 Previews.lrdata");
    fs::create_dir_all(&previews_dir).unwrap();
    let thumb_file = previews_dir.join("existing_preview.jpg");
    fs::write(&thumb_file, b"untouched_preview_data").unwrap();

    // 4. Create snapshot archive
    let nas_dir = dir.path().join("MockNAS");
    let snap_res = execute_snapshot(
        catalog_dir.to_str().unwrap(),
        Some("Studio-2026"),
        false,
        nas_dir.to_str().unwrap(),
        1,
        false,
        |_| {},
    );
    assert!(snap_res.is_ok(), "Snapshot should succeed");
    let snap_report = snap_res.unwrap();
    let backup_archive = snap_report.local_backup_path;

    // 5. Simulate catalog corruption
    fs::write(&lrcat_path, b"corrupted garbage SQLite data header").unwrap();
    assert!(verify_database_integrity(&lrcat_path).is_err(), "Catalog should now be corrupt");

    // 6. Execute Restore
    let restore_res = execute_restore(
        &backup_archive,
        catalog_dir.to_str().unwrap(),
        Some("Studio-2026"),
        false, // bypass process check for automated test
        |_| {},
    );
    assert!(restore_res.is_ok(), "Restore should succeed: {:?}", restore_res.err());
    let restore_report = restore_res.unwrap();
    assert!(restore_report.blake3_verified);
    assert!(restore_report.warning.is_none());

    // 7. Verification:
    // a. Restored files verified
    assert_eq!(restore_report.catalog_name, "Studio-2026");
    assert!(restore_report.restored_files.iter().any(|f| f.ends_with(".lrcat")));

    // b. Primary .lrcat integrity is ok
    assert!(verify_database_integrity(&lrcat_path).is_ok(), "Restored catalog must be healthy");

    // c. Corrupt files quarantined
    assert!(!restore_report.quarantined_files.is_empty(), "Corrupt files should be quarantined");
    for q in &restore_report.quarantined_files {
        assert!(std::path::Path::new(q).exists(), "Quarantined file must exist: {}", q);
    }

    // d. Crucial invariant: Previews.lrdata was untouched!
    assert!(thumb_file.exists(), "Existing Previews.lrdata must remain untouched");
    let preview_contents = fs::read(&thumb_file).unwrap();
    assert_eq!(preview_contents, b"untouched_preview_data");
}

#[test]
fn test_restorer_with_directory_lrcat_data() {
    let dir = tempdir().unwrap();
    let catalog_dir = dir.path().join("Masks-Catalog");
    fs::create_dir_all(&catalog_dir).unwrap();

    // 1. Primary .lrcat
    let lrcat_path = catalog_dir.join("Masks-Catalog.lrcat");
    let conn = Connection::open(&lrcat_path).unwrap();
    conn.execute("CREATE TABLE photos (id INTEGER, path TEXT);", []).unwrap();
    conn.execute("INSERT INTO photos VALUES (1, 'DSC_1234.ARW');", []).unwrap();
    drop(conn);

    // 2. Directory .lrcat-data with blobs
    let lrcat_data_dir = catalog_dir.join("Masks-Catalog.lrcat-data");
    fs::create_dir_all(&lrcat_data_dir).unwrap();
    let blob_file = lrcat_data_dir.join("000100.blob");
    fs::write(&blob_file, b"original_mask_blob").unwrap();
    fs::write(lrcat_data_dir.join("CURRENT"), b"MANIFEST-000001\n").unwrap();
    fs::write(lrcat_data_dir.join("MANIFEST-000001"), b"manifest_data").unwrap();

    // 3. Create snapshot
    let nas_dir = dir.path().join("MockNAS");
    let snap_res = execute_snapshot(
        catalog_dir.to_str().unwrap(),
        Some("Masks-Catalog"),
        false,
        nas_dir.to_str().unwrap(),
        1,
        false,
        |_| {},
    );
    assert!(snap_res.is_ok());
    let snap_report = snap_res.unwrap();

    // 4. Corrupt original .lrcat and modify .lrcat-data
    fs::write(&lrcat_path, b"corrupted_lrcat").unwrap();
    fs::write(&blob_file, b"corrupted_mask_blob").unwrap();

    // 5. Restore
    let restore_res = execute_restore(
        &snap_report.local_backup_path,
        catalog_dir.to_str().unwrap(),
        Some("Masks-Catalog"),
        false,
        |_| {},
    );
    assert!(restore_res.is_ok(), "Restore must succeed: {:?}", restore_res.err());
    let restore_rep = restore_res.unwrap();

    // 6. Verify restored state
    assert!(verify_database_integrity(&lrcat_path).is_ok());
    assert!(restore_rep.lrcat_verified);
    assert!(restore_rep.data_store_verified);
    assert_eq!(restore_rep.data_file_count, 3); // 000100.blob, CURRENT, MANIFEST-000001
    assert!(blob_file.exists());
    let restored_blob = fs::read(&blob_file).unwrap();
    assert_eq!(restored_blob, b"original_mask_blob");

    // Quarantined versions
    assert!(!restore_rep.quarantined_files.is_empty());
}

#[test]
fn test_restore_quarantines_wal_and_prevents_stale_replay() {
    let dir = tempdir().unwrap();
    let catalog_dir = dir.path().join("WAL-Catalog");
    fs::create_dir_all(&catalog_dir).unwrap();

    let lrcat_path = catalog_dir.join("WAL-Catalog.lrcat");
    let conn = Connection::open(&lrcat_path).unwrap();
    conn.execute("CREATE TABLE photos (id INTEGER, path TEXT);", []).unwrap();
    conn.execute("INSERT INTO photos VALUES (1, 'ORIGINAL.ARW');", []).unwrap();
    drop(conn);

    // Snapshot healthy database
    let snap_res = execute_snapshot(
        catalog_dir.to_str().unwrap(),
        Some("WAL-Catalog"),
        false,
        dir.path().join("MockNAS").to_str().unwrap(),
        1,
        false,
        |_| {},
    );
    assert!(snap_res.is_ok());
    let backup_path = snap_res.unwrap().local_backup_path;

    // Simulate crash where leftover WAL and SHM exist in catalog folder
    let wal_path = catalog_dir.join("WAL-Catalog.lrcat-wal");
    let shm_path = catalog_dir.join("WAL-Catalog.lrcat-shm");
    fs::write(&wal_path, b"uncommitted_or_crashed_wal_data").unwrap();
    fs::write(&shm_path, b"shm_index_data").unwrap();

    // Execute restore
    let restore_res = execute_restore(
        &backup_path,
        catalog_dir.to_str().unwrap(),
        Some("WAL-Catalog"),
        false,
        |_| {},
    );
    assert!(restore_res.is_ok());

    // Crucial: The live WAL and SHM files must have been safely moved to quarantine so SQLite doesn't replay them!
    assert!(!wal_path.exists(), "Leftover .lrcat-wal must be quarantined");
    assert!(!shm_path.exists(), "Leftover .lrcat-shm must be quarantined");

    // Quarantined files must contain both
    let rep = restore_res.unwrap();
    assert!(rep.quarantined_files.iter().any(|f| f.ends_with("-wal.quarantined_") || f.contains("-wal.quarantined_")));
    assert!(rep.quarantined_files.iter().any(|f| f.ends_with("-shm.quarantined_") || f.contains("-shm.quarantined_")));

    // Primary database is verified
    assert!(verify_database_integrity(&lrcat_path).is_ok());
}

#[test]
fn test_restore_lock_check_and_mismatch_with_different_folder_name() {
    let dir = tempdir().unwrap();
    // Catalog folder named "Photos2026", but actual catalog named "Travel.lrcat"
    let catalog_dir = dir.path().join("Photos2026");
    fs::create_dir_all(&catalog_dir).unwrap();

    let lrcat_path = catalog_dir.join("Travel.lrcat");
    let conn = Connection::open(&lrcat_path).unwrap();
    conn.execute("CREATE TABLE photos (id INTEGER, path TEXT);", []).unwrap();
    drop(conn);

    // Snapshot Travel catalog
    let snap_res = execute_snapshot(
        catalog_dir.to_str().unwrap(),
        Some("Travel"),
        false,
        dir.path().join("MockNAS").to_str().unwrap(),
        1,
        false,
        |_| {},
    );
    assert!(snap_res.is_ok());
    let backup_path = snap_res.unwrap().local_backup_path;

    // Simulate active lock on Travel.lrcat.lock (not Photos2026.lrcat.lock!)
    let lock_file = catalog_dir.join("Travel.lrcat.lock");
    fs::write(&lock_file, b"lock_pid_1234").unwrap();

    // Restoring should detect the lock on Travel.lrcat.lock!
    let restore_res = execute_restore(
        &backup_path,
        catalog_dir.to_str().unwrap(),
        None,
        false,
        |_| {},
    );
    assert!(restore_res.is_err(), "Restore must fail when actual catalog is locked");
    assert!(restore_res.unwrap_err().contains("Travel.lrcat"));

    // Remove lock
    fs::remove_file(&lock_file).unwrap();

    // Create a different catalog folder "Wedding" with "Wedding.lrcat"
    let wedding_dir = dir.path().join("Wedding");
    fs::create_dir_all(&wedding_dir).unwrap();
    let wedding_lrcat = wedding_dir.join("Wedding.lrcat");
    let conn2 = Connection::open(&wedding_lrcat).unwrap();
    conn2.execute("CREATE TABLE weddings (id INTEGER);", []).unwrap();
    drop(conn2);

    // Attempting to restore "Travel" backup into "Wedding" directory must be rejected to prevent corrupting catalog structure
    let mismatch_res = execute_restore(
        &backup_path,
        wedding_dir.to_str().unwrap(),
        Some("Wedding"),
        false,
        |_| {},
    );
    assert!(mismatch_res.is_err(), "Restoring mismatched catalog name must fail");
    assert!(mismatch_res.unwrap_err().contains("Catalog name mismatch"));
}

#[test]
fn test_restore_rejects_corrupted_rocksdb_structure() {
    let dir = tempdir().unwrap();
    let catalog_dir = dir.path().join("CorruptRocksDB");
    fs::create_dir_all(&catalog_dir).unwrap();

    let lrcat_path = catalog_dir.join("CorruptRocksDB.lrcat");
    let conn = Connection::open(&lrcat_path).unwrap();
    conn.execute("CREATE TABLE photos (id INTEGER);", []).unwrap();
    conn.execute("INSERT INTO photos VALUES (1);", []).unwrap();
    drop(conn);

    // Build a backup archive whose .lrcat is valid, but whose RocksDB .lrcat-data has CURRENT pointing to a missing MANIFEST
    let corrupt_src = dir.path().join("corrupt_archive_src");
    let corrupt_data_dir = corrupt_src.join("CorruptRocksDB.lrcat-data");
    fs::create_dir_all(&corrupt_data_dir).unwrap();
    fs::write(corrupt_data_dir.join("CURRENT"), b"MANIFEST-DOESNOTEXIST\n").unwrap();

    let backup_path = dir.path().join("CorruptRocksDB_backup_2026-11-01_120000.tar.zst");
    {
        let out_file = fs::File::create(&backup_path).unwrap();
        let encoder = zstd::stream::Encoder::new(out_file, 1).unwrap();
        let mut tar_builder = tar::Builder::new(encoder);
        let mut lrcat_f = fs::File::open(&lrcat_path).unwrap();
        tar_builder
            .append_file("catalog/CorruptRocksDB.lrcat", &mut lrcat_f)
            .unwrap();
        tar_builder
            .append_dir_all("catalog/CorruptRocksDB.lrcat-data", &corrupt_data_dir)
            .unwrap();
        let encoder = tar_builder.into_inner().unwrap();
        encoder.finish().unwrap();
    }

    let restore_res = execute_restore(
        backup_path.to_str().unwrap(),
        catalog_dir.to_str().unwrap(),
        Some("CorruptRocksDB"),
        false,
        |_| {},
    );
    assert!(
        restore_res.is_err(),
        "execute_restore must reject archive with corrupted RocksDB structure"
    );
    let err = restore_res.unwrap_err();
    assert!(
        err.contains("RocksDB") && err.contains("does not exist"),
        "Unexpected error message: {}",
        err
    );
    // Live catalog must remain untouched
    assert!(verify_database_integrity(&lrcat_path).is_ok());
}

#[test]
fn test_restore_rollback_on_lrcat_data_promotion_failure() {
    let dir = tempdir().unwrap();
    let catalog_dir = dir.path().join("RollbackCatalog");
    fs::create_dir_all(&catalog_dir).unwrap();

    // 1. Create initial catalog + .lrcat-data and snapshot it
    let lrcat_path = catalog_dir.join("RollbackCatalog.lrcat");
    let conn = Connection::open(&lrcat_path).unwrap();
    conn.execute("CREATE TABLE state (version TEXT);", []).unwrap();
    conn.execute("INSERT INTO state VALUES ('backup_v1');", []).unwrap();
    drop(conn);

    let lrcat_data_dir = catalog_dir.join("RollbackCatalog.lrcat-data");
    fs::create_dir_all(&lrcat_data_dir).unwrap();
    fs::write(lrcat_data_dir.join("CURRENT"), b"MANIFEST-000001\n").unwrap();
    fs::write(lrcat_data_dir.join("MANIFEST-000001"), b"v1_manifest").unwrap();

    let snap = execute_snapshot(
        catalog_dir.to_str().unwrap(),
        Some("RollbackCatalog"),
        false,
        dir.path().join("MockNAS").to_str().unwrap(),
        1,
        false,
        |_| {},
    )
    .unwrap();

    // 2. Mutate live catalog to v2 so we can verify rollback restores v2 (not backup_v1)
    let conn2 = Connection::open(&lrcat_path).unwrap();
    conn2.execute("UPDATE state SET version = 'live_v2';", []).unwrap();
    drop(conn2);
    fs::write(lrcat_data_dir.join("MANIFEST-000001"), b"v2_manifest").unwrap();

    // 3. During the Promoting phase (after quarantine, before live promotion),
    // create a non-empty blocking directory at live_lrcat_data so that:
    // - promoting staged .lrcat -> live_lrcat SUCCEEDS
    // - promoting staged .lrcat-data -> live_lrcat_data FAILS on Windows
    // - rollback must displace the newly promoted live_lrcat before restoring quarantined live_v2!
    let blocker_target = lrcat_data_dir.clone();
    let restore_res = execute_restore(
        &snap.local_backup_path,
        catalog_dir.to_str().unwrap(),
        Some("RollbackCatalog"),
        false,
        |ev| {
            if ev.phase == "Promoting" {
                fs::create_dir_all(&blocker_target).unwrap();
                fs::write(blocker_target.join("blocker.tmp"), b"block_rename").unwrap();
            }
        },
    );

    assert!(restore_res.is_err(), "Promotion must fail when .lrcat-data target is blocked");
    assert!(restore_res.unwrap_err().contains("rolled back cleanly"));

    // 4. Verify live .lrcat was rolled back to 'live_v2' and .lrcat-data to 'v2_manifest'
    let check_conn = Connection::open(&lrcat_path).unwrap();
    let version: String = check_conn
        .query_row("SELECT version FROM state;", [], |r| r.get(0))
        .unwrap();
    assert_eq!(version, "live_v2", "Rollback must restore original live .lrcat on Windows");
    assert_eq!(
        fs::read(lrcat_data_dir.join("MANIFEST-000001")).unwrap(),
        b"v2_manifest",
        "Rollback must restore original .lrcat-data"
    );
}

#[test]
fn test_restore_nested_lightroom_settings_and_legacy_data_journals() {
    let dir = tempdir().unwrap();
    let catalog_dir = dir.path().join("SettingsCatalog");
    fs::create_dir_all(&catalog_dir).unwrap();

    // Primary .lrcat
    let lrcat_path = catalog_dir.join("SettingsCatalog.lrcat");
    let conn = Connection::open(&lrcat_path).unwrap();
    conn.execute("CREATE TABLE photos (id INTEGER);", []).unwrap();
    drop(conn);

    // Legacy SQLite .lrcat-data
    let lrcat_data_path = catalog_dir.join("SettingsCatalog.lrcat-data");
    let conn_data = Connection::open(&lrcat_data_path).unwrap();
    conn_data.execute("CREATE TABLE masks (id INTEGER);", []).unwrap();
    drop(conn_data);

    // Nested Lightroom Settings/Develop Presets/User/custom.xmp
    let nested_preset_dir = catalog_dir
        .join("Lightroom Settings")
        .join("Develop Presets")
        .join("User");
    fs::create_dir_all(&nested_preset_dir).unwrap();
    let preset_file = nested_preset_dir.join("custom.xmp");
    fs::write(&preset_file, b"<xmp>OriginalPresetV1</xmp>").unwrap();

    // Snapshot
    let snap = execute_snapshot(
        catalog_dir.to_str().unwrap(),
        Some("SettingsCatalog"),
        false,
        dir.path().join("MockNAS").to_str().unwrap(),
        1,
        false,
        |_| {},
    )
    .unwrap();

    // Modify nested preset and plant leftover legacy .lrcat-data-wal / -shm files
    fs::write(&preset_file, b"<xmp>CorruptedPresetV2</xmp>").unwrap();
    let data_wal = catalog_dir.join("SettingsCatalog.lrcat-data-wal");
    let data_shm = catalog_dir.join("SettingsCatalog.lrcat-data-shm");
    fs::write(&data_wal, b"stale_data_wal").unwrap();
    fs::write(&data_shm, b"stale_data_shm").unwrap();

    // Restore
    let rep = execute_restore(
        &snap.local_backup_path,
        catalog_dir.to_str().unwrap(),
        Some("SettingsCatalog"),
        false,
        |_| {},
    )
    .expect("Restore with nested Lightroom Settings must succeed");

    // Verify nested preset restored cleanly
    assert_eq!(fs::read(&preset_file).unwrap(), b"<xmp>OriginalPresetV1</xmp>");
    assert!(rep
        .quarantined_files
        .iter()
        .any(|f| f.contains("Lightroom Settings.quarantined_")));

    // Verify legacy .lrcat-data-wal and -shm were quarantined
    assert!(!data_wal.exists(), "Legacy .lrcat-data-wal must be quarantined");
    assert!(!data_shm.exists(), "Legacy .lrcat-data-shm must be quarantined");
    assert!(rep
        .quarantined_files
        .iter()
        .any(|f| f.contains(".lrcat-data-wal.quarantined_")));
    assert!(rep
        .quarantined_files
        .iter()
        .any(|f| f.contains(".lrcat-data-shm.quarantined_")));
}

#[test]
fn test_restore_reports_missing_blake3_sidecar() {
    let dir = tempdir().unwrap();
    let catalog_dir = dir.path().join("NoSidecarCatalog");
    fs::create_dir_all(&catalog_dir).unwrap();

    let lrcat_path = catalog_dir.join("NoSidecarCatalog.lrcat");
    let conn = Connection::open(&lrcat_path).unwrap();
    conn.execute("CREATE TABLE photos (id INTEGER);", []).unwrap();
    drop(conn);

    let snap = execute_snapshot(
        catalog_dir.to_str().unwrap(),
        Some("NoSidecarCatalog"),
        false,
        dir.path().join("MockNAS").to_str().unwrap(),
        1,
        false,
        |_| {},
    )
    .unwrap();

    // Delete the .blake3 sidecar file before restoring
    let sidecar_path = format!("{}.blake3", snap.local_backup_path);
    fs::remove_file(&sidecar_path).unwrap();

    let rep = execute_restore(
        &snap.local_backup_path,
        catalog_dir.to_str().unwrap(),
        Some("NoSidecarCatalog"),
        false,
        |_| {},
    )
    .expect("Restore without sidecar should succeed with warning");

    assert!(!rep.blake3_verified, "blake3_verified must be false when sidecar is absent");
    assert!(
        rep.warning
            .as_deref()
            .unwrap_or_default()
            .contains("No .blake3 checksum sidecar"),
        "Expected missing-sidecar warning, got: {:?}",
        rep.warning
    );
}
