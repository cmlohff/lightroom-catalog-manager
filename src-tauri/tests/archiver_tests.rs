use lightroom_catalog_manager_lib::core::archiver::execute_snapshot;
use rusqlite::Connection;
use std::fs::{self, File};
use tempfile::tempdir;

#[test]
fn test_archiver_snapshot_and_preview_exclusion() {
    let dir = tempdir().unwrap();
    let catalog_dir = dir.path().join("Travel-2026");
    fs::create_dir_all(&catalog_dir).unwrap();

    // 1. Create primary .lrcat
    let lrcat_path = catalog_dir.join("Travel-2026.lrcat");
    let conn = Connection::open(&lrcat_path).unwrap();
    conn.execute("CREATE TABLE photos (id INTEGER, path TEXT);", []).unwrap();
    conn.execute("INSERT INTO photos VALUES (1, 'DSC_0001.ARW');", []).unwrap();
    drop(conn);

    // 2. Create .lrcat-data
    let lrcat_data_path = catalog_dir.join("Travel-2026.lrcat-data");
    let conn_data = Connection::open(&lrcat_data_path).unwrap();
    conn_data.execute("CREATE TABLE masks (id INTEGER, data BLOB);", []).unwrap();
    drop(conn_data);

    // 3. Create Previews.lrdata cache with mock thumbnail
    let previews_dir = catalog_dir.join("Travel-2026 Previews.lrdata");
    fs::create_dir_all(&previews_dir).unwrap();
    fs::write(previews_dir.join("thumb.jpg"), b"fake_preview_thumbnail_bytes").unwrap();

    // 4. Create Lightroom Settings/
    let settings_dir = catalog_dir.join("Lightroom Settings");
    fs::create_dir_all(&settings_dir).unwrap();
    fs::write(settings_dir.join("user_preset.xmp"), b"<xmp>Custom Preset</xmp>").unwrap();

    // 5. Execute snapshot
    let nas_dir = dir.path().join("MockNAS");
    let report = execute_snapshot(
        catalog_dir.to_str().unwrap(),
        Some("Travel-2026"),
        false, // replicate_to_nas
        nas_dir.to_str().unwrap(),
        1,     // zstd level 1 for test speed
        false, // enforce_process_check (bypass in automated tests)
        |_progress| {},
    );

    assert!(report.is_ok(), "Snapshot must succeed: {:?}", report.err());
    let rep = report.unwrap();

    assert_eq!(rep.catalog_name, "Travel-2026");
    let archive_path = std::path::PathBuf::from(&rep.local_backup_path);
    assert!(archive_path.exists(), "Archive file must exist");

    // Verify sidecar file
    let sidecar_path = archive_path.with_extension("zst.blake3");
    assert!(sidecar_path.exists(), "Sidecar file must exist: {:?}", sidecar_path);

    // 6. Inspect TAR archive contents to verify preview exclusion
    let file = File::open(&archive_path).unwrap();
    let decoder = zstd::stream::Decoder::new(file).unwrap();
    let mut archive = tar::Archive::new(decoder);

    let mut found_lrcat = false;
    let mut found_lrcat_data = false;
    let mut found_preview = false;
    let mut found_settings = false;

    for entry in archive.entries().unwrap() {
        let entry = entry.unwrap();
        let path = entry.path().unwrap().to_string_lossy().to_string();
        if path.contains("Travel-2026.lrcat") && !path.contains("lrcat-data") {
            found_lrcat = true;
        }
        if path.contains("Travel-2026.lrcat-data") {
            found_lrcat_data = true;
        }
        if path.contains("Previews.lrdata") || path.contains("thumb.jpg") {
            found_preview = true;
        }
        if path.contains("user_preset.xmp") {
            found_settings = true;
        }
    }

    assert!(found_lrcat, "Archive must contain Travel-2026.lrcat");
    assert!(found_lrcat_data, "Archive must contain Travel-2026.lrcat-data");
    assert!(found_settings, "Archive must contain custom presets");
    assert!(!found_preview, "Archive MUST EXCLUDE preview caches (Previews.lrdata)");
}

#[test]
fn test_archiver_snapshot_with_directory_lrcat_data() {
    let dir = tempdir().unwrap();
    let catalog_dir = dir.path().join("RocksDB-Catalog");
    fs::create_dir_all(&catalog_dir).unwrap();

    // 1. Create primary .lrcat (SQLite)
    let lrcat_path = catalog_dir.join("RocksDB-Catalog.lrcat");
    let conn = Connection::open(&lrcat_path).unwrap();
    conn.execute("CREATE TABLE photos (id INTEGER, path TEXT);", []).unwrap();
    conn.execute("INSERT INTO photos VALUES (1, 'DSC_9999.ARW');", []).unwrap();
    drop(conn);

    // 2. Create .lrcat-data AS A DIRECTORY (Adobe Lightroom Classic 13.3+ RocksDB store)
    let lrcat_data_dir = catalog_dir.join("RocksDB-Catalog.lrcat-data");
    fs::create_dir_all(&lrcat_data_dir).unwrap();
    fs::write(lrcat_data_dir.join("000342.blob"), b"rocksdb_blob_bytes").unwrap();
    fs::write(lrcat_data_dir.join("000389.sst"), b"rocksdb_sstable_bytes").unwrap();
    fs::write(lrcat_data_dir.join("CURRENT"), b"MANIFEST-000401\n").unwrap();
    fs::write(lrcat_data_dir.join("MANIFEST-000401"), b"manifest_bytes").unwrap();

    // 3. Create Previews.lrdata cache
    let previews_dir = catalog_dir.join("RocksDB-Catalog Previews.lrdata");
    fs::create_dir_all(&previews_dir).unwrap();
    fs::write(previews_dir.join("thumb.jpg"), b"fake_preview_thumbnail_bytes").unwrap();

    // 4. Execute snapshot
    let nas_dir = dir.path().join("MockNAS");
    let report = execute_snapshot(
        catalog_dir.to_str().unwrap(),
        Some("RocksDB-Catalog"),
        false, // replicate_to_nas
        nas_dir.to_str().unwrap(),
        1,     // zstd level 1
        false, // enforce_process_check
        |_progress| {},
    );

    assert!(report.is_ok(), "Snapshot with directory .lrcat-data must succeed: {:?}", report.err());
    let rep = report.unwrap();

    let archive_path = std::path::PathBuf::from(&rep.local_backup_path);
    assert!(archive_path.exists(), "Archive file must exist");

    // 5. Inspect TAR archive contents
    let file = File::open(&archive_path).unwrap();
    let decoder = zstd::stream::Decoder::new(file).unwrap();
    let mut archive = tar::Archive::new(decoder);

    let mut found_lrcat = false;
    let mut found_data_blob = false;
    let mut found_data_sst = false;
    let mut found_preview = false;

    for entry in archive.entries().unwrap() {
        let entry = entry.unwrap();
        let path = entry.path().unwrap().to_string_lossy().to_string();
        if path.contains("RocksDB-Catalog.lrcat") && !path.contains("lrcat-data") {
            found_lrcat = true;
        }
        if path.contains("000342.blob") {
            found_data_blob = true;
        }
        if path.contains("000389.sst") {
            found_data_sst = true;
        }
        if path.contains("Previews.lrdata") || path.contains("thumb.jpg") {
            found_preview = true;
        }
    }

    assert!(found_lrcat, "Archive must contain primary .lrcat database");
    assert!(found_data_blob, "Archive must contain RocksDB .blob from .lrcat-data folder");
    assert!(found_data_sst, "Archive must contain RocksDB .sst from .lrcat-data folder");
    assert!(!found_preview, "Archive must exclude previews");
}

#[test]
fn test_archiver_snapshot_with_nas_replication_and_hash_verification() {
    let dir = tempdir().unwrap();
    let catalog_dir = dir.path().join("Replicated-Catalog");
    fs::create_dir_all(&catalog_dir).unwrap();

    let lrcat_path = catalog_dir.join("Replicated-Catalog.lrcat");
    let conn = Connection::open(&lrcat_path).unwrap();
    conn.execute("CREATE TABLE photos (id INTEGER, path TEXT);", []).unwrap();
    conn.execute("INSERT INTO photos VALUES (1, 'IMG_0001.CR3');", []).unwrap();
    drop(conn);

    let nas_dir = dir.path().join("MockNAS");
    fs::create_dir_all(&nas_dir).unwrap();

    let report = execute_snapshot(
        catalog_dir.to_str().unwrap(),
        Some("Replicated-Catalog"),
        true, // replicate_to_nas enabled
        nas_dir.to_str().unwrap(),
        1,
        false,
        |_progress| {},
    );

    assert!(report.is_ok(), "Snapshot with NAS replication must succeed: {:?}", report.err());
    let rep = report.unwrap();
    assert!(rep.nas_replicated, "Report must indicate NAS replicated");
    assert!(rep.nas_backup_path.is_some(), "NAS backup path must be set");

    let nas_backup_path = std::path::PathBuf::from(rep.nas_backup_path.unwrap());
    assert!(nas_backup_path.exists(), "NAS backup file must exist");

    // Verify sidecar on NAS
    let nas_sidecar = nas_backup_path.with_extension("zst.blake3");
    assert!(nas_sidecar.exists(), "NAS sidecar file must exist");
    let sidecar_content = fs::read_to_string(&nas_sidecar).unwrap();
    assert!(
        sidecar_content.starts_with(&rep.blake3_hash),
        "Sidecar must match BLAKE3 hash"
    );

    // Verify no temporary files or staging directories were leaked
    for entry in fs::read_dir(&catalog_dir).unwrap().flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        assert!(
            !name.starts_with(".tmp_"),
            "Temporary file/dir leaked in catalog: {}",
            name
        );
    }

    let nas_catalog_dir = nas_dir.join("Replicated-Catalog");
    for entry in fs::read_dir(&nas_catalog_dir).unwrap().flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        assert!(
            !name.starts_with(".tmp_"),
            "Temporary file/dir leaked on NAS: {}",
            name
        );
    }
}

#[test]
fn test_archiver_multi_lrcat_explicit_targeting() {
    let dir = tempdir().unwrap();
    let catalog_dir = dir.path().join("SharedFolder");
    fs::create_dir_all(&catalog_dir).unwrap();

    // Create two distinct .lrcat files in the same directory
    let old_lrcat = catalog_dir.join("Master.lrcat");
    let conn1 = Connection::open(&old_lrcat).unwrap();
    conn1.execute("CREATE TABLE photos (id INTEGER, tag TEXT);", []).unwrap();
    conn1.execute("INSERT INTO photos VALUES (1, 'old_catalog');", []).unwrap();
    drop(conn1);

    let new_lrcat = catalog_dir.join("Master-v13.lrcat");
    let conn2 = Connection::open(&new_lrcat).unwrap();
    conn2.execute("CREATE TABLE photos (id INTEGER, tag TEXT);", []).unwrap();
    conn2.execute("INSERT INTO photos VALUES (2, 'new_catalog');", []).unwrap();
    drop(conn2);

    let nas_dir = dir.path().join("MockNAS");

    // 1. Omitting catalog_name must fail rather than blindly picking the first directory entry
    let ambiguous = execute_snapshot(
        catalog_dir.to_str().unwrap(),
        None,
        false,
        nas_dir.to_str().unwrap(),
        1,
        false,
        |_| {},
    );
    assert!(
        ambiguous.is_err(),
        "Ambiguous multi-.lrcat directory must require explicit catalog_name"
    );
    assert!(ambiguous.unwrap_err().contains("Multiple .lrcat files"));

    // 2. Specifying catalog_name targets the exact requested catalog
    let report = execute_snapshot(
        catalog_dir.to_str().unwrap(),
        Some("Master-v13"),
        false,
        nas_dir.to_str().unwrap(),
        1,
        false,
        |_| {},
    )
    .expect("Explicitly targeted snapshot must succeed");

    assert_eq!(report.catalog_name, "Master-v13");

    let file = File::open(&report.local_backup_path).unwrap();
    let decoder = zstd::stream::Decoder::new(file).unwrap();
    let mut archive = tar::Archive::new(decoder);
    let paths: Vec<String> = archive
        .entries()
        .unwrap()
        .map(|e| e.unwrap().path().unwrap().to_string_lossy().to_string())
        .collect();

    assert!(paths.iter().any(|p| p.ends_with("Master-v13.lrcat")));
    assert!(!paths.iter().any(|p| p.ends_with("Master.lrcat")));
}

