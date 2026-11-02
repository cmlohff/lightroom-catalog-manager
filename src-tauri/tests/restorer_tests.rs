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
    assert!(blob_file.exists());
    let restored_blob = fs::read(&blob_file).unwrap();
    assert_eq!(restored_blob, b"original_mask_blob");

    // Quarantined versions
    assert!(!restore_rep.quarantined_files.is_empty());
}
