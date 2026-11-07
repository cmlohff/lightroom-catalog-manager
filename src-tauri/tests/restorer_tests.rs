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
        false, // bypass process check for automated test
        |_| {},
    );
    assert!(restore_res.is_ok(), "Restore should succeed: {:?}", restore_res.err());
    let restore_report = restore_res.unwrap();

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
    drop(conn);

    let lrcat_data_dir = catalog_dir.join("CorruptRocksDB.lrcat-data");
    fs::create_dir_all(&lrcat_data_dir).unwrap();
    fs::write(lrcat_data_dir.join("CURRENT"), b"MANIFEST-000001\n").unwrap();
    fs::write(lrcat_data_dir.join("MANIFEST-000001"), b"manifest_data").unwrap();

    let snap_res = execute_snapshot(
        catalog_dir.to_str().unwrap(),
        false,
        dir.path().join("MockNAS").to_str().unwrap(),
        1,
        false,
        |_| {},
    );
    assert!(snap_res.is_ok());
    let _backup_path = snap_res.unwrap().local_backup_path;

    // Simulate archive corruption: remove MANIFEST from data directory and create a corrupt archive manually or test extraction validation
    // Here we test restore validation logic when extracted RocksDB is missing its MANIFEST
    let corrupted_data_dir = dir.path().join("CorruptedExtracted.lrcat-data");
    fs::create_dir_all(&corrupted_data_dir).unwrap();
    fs::write(corrupted_data_dir.join("CURRENT"), b"MANIFEST-DOESNOTEXIST\n").unwrap();

    use lightroom_catalog_manager_lib::core::integrity::verify_rocksdb_structure;
    assert!(verify_rocksdb_structure(&corrupted_data_dir).is_err());
}
