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
