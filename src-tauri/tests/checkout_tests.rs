use lightroom_catalog_manager_lib::commands::backup_commands::execute_guarded_snapshot;
use lightroom_catalog_manager_lib::core::archiver::execute_snapshot;
use lightroom_catalog_manager_lib::core::checkout::{
    bundle_smart_previews, check_checkin_conflicts, execute_checkin, execute_checkout,
    execute_pull_checkin, force_release_lease, read_last_checkin, read_local_sync_state,
    read_nas_lease, CheckinOptions, CheckoutOptions, LEASE_FILENAME,
};
use lightroom_catalog_manager_lib::core::scanner::scan_catalogs_in_root;
use lightroom_catalog_manager_lib::models::{CheckoutStatus, SnapshotRequest};
use rusqlite::Connection;
use std::fs;
use std::path::{Path, PathBuf};
use tempfile::tempdir;

fn create_mock_catalog(
    root: &Path,
    name: &str,
    photo_label: &str,
    with_smart_previews: bool,
) -> PathBuf {
    let catalog_dir = root.join(name);
    fs::create_dir_all(&catalog_dir).unwrap();

    let lrcat_path = catalog_dir.join(format!("{}.lrcat", name));
    let conn = Connection::open(&lrcat_path).unwrap();
    conn.execute("CREATE TABLE IF NOT EXISTS photos (id INTEGER, label TEXT);", [])
        .unwrap();
    conn.execute("DELETE FROM photos;", []).unwrap();
    conn.execute("INSERT INTO photos VALUES (1, ?1);", [photo_label])
        .unwrap();
    drop(conn);

    // RocksDB-style .lrcat-data directory
    let data_dir = catalog_dir.join(format!("{}.lrcat-data", name));
    fs::create_dir_all(&data_dir).unwrap();
    fs::write(data_dir.join("CURRENT"), b"MANIFEST-000001\n").unwrap();
    fs::write(data_dir.join("MANIFEST-000001"), b"manifest_data").unwrap();
    fs::write(data_dir.join("000001.sst"), b"sst_data").unwrap();

    if with_smart_previews {
        let sp_dir = catalog_dir.join(format!("{} Smart Previews.lrdata", name));
        let nested = sp_dir.join("A").join("A1B2");
        fs::create_dir_all(&nested).unwrap();
        fs::write(nested.join("preview_001.dng"), b"mock_smart_preview_dng_bytes").unwrap();
    }

    catalog_dir
}

fn read_photo_label(catalog_dir: &Path, name: &str) -> String {
    let lrcat_path = catalog_dir.join(format!("{}.lrcat", name));
    let conn = Connection::open(&lrcat_path).unwrap();
    conn.query_row("SELECT label FROM photos WHERE id = 1;", [], |r| r.get(0))
        .unwrap()
}

fn update_photo_label(catalog_dir: &Path, name: &str, new_label: &str) {
    let lrcat_path = catalog_dir.join(format!("{}.lrcat", name));
    let conn = Connection::open(&lrcat_path).unwrap();
    conn.execute("UPDATE photos SET label = ?1 WHERE id = 1;", [new_label])
        .unwrap();
}

#[test]
fn test_atomic_lease_creation_and_second_machine_rejection() {
    let tmp = tempdir().unwrap();
    let desktop_root = tmp.path().join("Desktop");
    let laptop1_root = tmp.path().join("Laptop1");
    let laptop2_root = tmp.path().join("Laptop2");
    let nas_root = tmp.path().join("NAS");
    fs::create_dir_all(&nas_root).unwrap();

    let desktop_cat = create_mock_catalog(&desktop_root, "Master", "v1_desktop", false);

    // Desktop pushes initial backup to NAS
    let snap = execute_snapshot(
        desktop_cat.to_str().unwrap(),
        Some("Master"),
        true,
        nas_root.to_str().unwrap(),
        1,
        false,
        |_| {},
    )
    .expect("Initial desktop snapshot must succeed");
    assert!(snap.nas_replicated);

    // Laptop 1 checks out atomically
    let laptop1_cat = laptop1_root.join("Master");
    let co1 = execute_checkout(
        &CheckoutOptions {
            catalog_name: "Master",
            local_catalog_dir: laptop1_cat.to_str().unwrap(),
            nas_target_root: nas_root.to_str().unwrap(),
            machine_id: "laptop-1-uuid",
            machine_name: "Travel-Laptop-1",
            include_smart_previews: false,
            note: Some("AirVenture 2026"),
            enforce_process_check: false,
        },
        |_| {},
    )
    .expect("First checkout must succeed");

    assert_eq!(co1.lease.checked_out_by_id, "laptop-1-uuid");
    assert_eq!(co1.lease.checked_out_by_name, "Travel-Laptop-1");
    assert_eq!(co1.lease.note.as_deref(), Some("AirVenture 2026"));

    // Laptop 2 attempts to check out the same catalog -> MUST be rejected with owner info
    let laptop2_cat = laptop2_root.join("Master");
    let co2 = execute_checkout(
        &CheckoutOptions {
            catalog_name: "Master",
            local_catalog_dir: laptop2_cat.to_str().unwrap(),
            nas_target_root: nas_root.to_str().unwrap(),
            machine_id: "laptop-2-uuid",
            machine_name: "Travel-Laptop-2",
            include_smart_previews: false,
            note: None,
            enforce_process_check: false,
        },
        |_| {},
    );
    assert!(co2.is_err(), "Second concurrent checkout must fail");
    let err = co2.unwrap_err();
    assert!(
        err.contains("Travel-Laptop-1"),
        "Error must name current lease holder, got: {}",
        err
    );
}

#[test]
fn test_fresh_laptop_checkout_with_smart_previews_and_nas_discovery() {
    let tmp = tempdir().unwrap();
    let desktop_root = tmp.path().join("Desktop");
    let laptop_root = tmp.path().join("FreshLaptop"); // Does not even exist yet!
    let nas_root = tmp.path().join("NAS");
    fs::create_dir_all(&nas_root).unwrap();

    let desktop_cat = create_mock_catalog(&desktop_root, "Aviation", "v1_home", true);

    // Desktop snapshots + bundles Smart Previews
    let snap = execute_snapshot(
        desktop_cat.to_str().unwrap(),
        Some("Aviation"),
        true,
        nas_root.to_str().unwrap(),
        1,
        false,
        |_| {},
    )
    .unwrap();
    assert!(snap.nas_replicated);

    let nas_cat_dir = nas_root.join("Aviation");
    let sp_report = bundle_smart_previews(&desktop_cat, "Aviation", &nas_cat_dir, |_| {})
        .expect("Smart Previews bundle must succeed");
    assert!(Path::new(&sp_report.path).is_file());
    assert!(PathBuf::from(format!("{}.blake3", sp_report.path)).is_file());

    // Fresh laptop scans catalogs before local folder exists -> discovers NAS-only catalog!
    let discovered = scan_catalogs_in_root(&laptop_root, &nas_root, "laptop-uuid").unwrap();
    assert_eq!(discovered.len(), 1);
    assert!(discovered[0].is_nas_only);
    assert_eq!(discovered[0].catalog_name, "Aviation");
    assert!(discovered[0].nas_smart_previews_available);
    assert!(discovered[0].nas_smart_previews_size_bytes > 0);
    assert_eq!(discovered[0].checkout_status, CheckoutStatus::Available);

    // Fresh laptop checks out including Smart Previews
    let laptop_cat = laptop_root.join("Aviation");
    let checkout = execute_checkout(
        &CheckoutOptions {
            catalog_name: "Aviation",
            local_catalog_dir: laptop_cat.to_str().unwrap(),
            nas_target_root: nas_root.to_str().unwrap(),
            machine_id: "laptop-uuid",
            machine_name: "Road-Laptop",
            include_smart_previews: true,
            note: Some("Oshkosh Trip"),
            enforce_process_check: false,
        },
        |_| {},
    )
    .expect("Fresh checkout with Smart Previews must succeed");

    assert!(checkout.smart_previews_extracted);
    assert_eq!(read_photo_label(&laptop_cat, "Aviation"), "v1_home");

    // Verify Smart Previews extracted properly
    let extracted_sp = laptop_cat
        .join("Aviation Smart Previews.lrdata")
        .join("A")
        .join("A1B2")
        .join("preview_001.dng");
    assert!(extracted_sp.is_file(), "Extracted Smart Previews DNG must exist");
    assert_eq!(
        fs::read(&extracted_sp).unwrap(),
        b"mock_smart_preview_dng_bytes"
    );

    // Verify offline laptop still sees CheckedOutHere from .lcm_sync_state.json
    let offline_nas = tmp.path().join("NonExistentOfflineNAS");
    let offline_scan = scan_catalogs_in_root(&laptop_root, &offline_nas, "laptop-uuid").unwrap();
    assert_eq!(offline_scan.len(), 1);
    assert!(!offline_scan[0].is_nas_only);
    assert!(matches!(
        offline_scan[0].checkout_status,
        CheckoutStatus::CheckedOutHere { .. }
    ));
}

#[test]
fn test_checkout_rolls_back_nas_lease_on_restore_failure() {
    let tmp = tempdir().unwrap();
    let desktop_root = tmp.path().join("Desktop");
    let laptop_root = tmp.path().join("Laptop");
    let nas_root = tmp.path().join("NAS");
    fs::create_dir_all(&nas_root).unwrap();

    let desktop_cat = create_mock_catalog(&desktop_root, "CorruptTest", "v1", false);
    let snap = execute_snapshot(
        desktop_cat.to_str().unwrap(),
        Some("CorruptTest"),
        true,
        nas_root.to_str().unwrap(),
        1,
        false,
        |_| {},
    )
    .unwrap();

    // Corrupt the NAS backup archive so BLAKE3 check fails during restore
    let nas_backup = PathBuf::from(snap.nas_backup_path.unwrap());
    fs::write(&nas_backup, b"corrupted_archive_bytes").unwrap();

    let laptop_cat = laptop_root.join("CorruptTest");
    let res = execute_checkout(
        &CheckoutOptions {
            catalog_name: "CorruptTest",
            local_catalog_dir: laptop_cat.to_str().unwrap(),
            nas_target_root: nas_root.to_str().unwrap(),
            machine_id: "laptop-uuid",
            machine_name: "Road-Laptop",
            include_smart_previews: false,
            note: None,
            enforce_process_check: false,
        },
        |_| {},
    );

    assert!(res.is_err(), "Checkout of corrupted NAS archive must fail");

    // Crucial: NAS lease file MUST have been rolled back (deleted)!
    let nas_cat_dir = nas_root.join("CorruptTest");
    assert!(
        !nas_cat_dir.join(LEASE_FILENAME).exists(),
        "NAS checkout_lease.json must be deleted on checkout rollback"
    );
    assert!(read_nas_lease(&nas_cat_dir).unwrap().is_none());
}

#[test]
fn test_full_checkin_and_desktop_pull_lifecycle() {
    let tmp = tempdir().unwrap();
    let desktop_root = tmp.path().join("Desktop");
    let laptop_root = tmp.path().join("Laptop");
    let nas_root = tmp.path().join("NAS");
    fs::create_dir_all(&nas_root).unwrap();

    let desktop_cat = create_mock_catalog(&desktop_root, "Portfolio", "desktop_v1", false);

    // 1. Desktop creates initial NAS backup
    execute_snapshot(
        desktop_cat.to_str().unwrap(),
        Some("Portfolio"),
        true,
        nas_root.to_str().unwrap(),
        1,
        false,
        |_| {},
    )
    .unwrap();

    // 2. Laptop checks out
    let laptop_cat = laptop_root.join("Portfolio");
    execute_checkout(
        &CheckoutOptions {
            catalog_name: "Portfolio",
            local_catalog_dir: laptop_cat.to_str().unwrap(),
            nas_target_root: nas_root.to_str().unwrap(),
            machine_id: "laptop-id",
            machine_name: "MacBook-Win-Bootcamp",
            include_smart_previews: false,
            note: Some("Trip Edits"),
            enforce_process_check: false,
        },
        |_| {},
    )
    .unwrap();

    // Desktop scanner sees CheckedOutElsewhere
    let desktop_scan_while_out =
        scan_catalogs_in_root(&desktop_root, &nas_root, "desktop-id").unwrap();
    assert!(matches!(
        desktop_scan_while_out[0].checkout_status,
        CheckoutStatus::CheckedOutElsewhere { .. }
    ));

    // 3. Laptop edits the catalog and checks in
    update_photo_label(&laptop_cat, "Portfolio", "laptop_edited_v2");
    // Ensure timestamp advances by >= 1s if needed? Checkin creates a new snapshot filename
    let checkin = execute_checkin(
        &CheckinOptions {
            catalog_dir: laptop_cat.to_str().unwrap(),
            catalog_name: "Portfolio",
            nas_target_root: nas_root.to_str().unwrap(),
            machine_id: "laptop-id",
            machine_name: "MacBook-Win-Bootcamp",
            compression_level: 1,
            force_overwrite: false,
            enforce_process_check: false,
        },
        |_| {},
    )
    .expect("Check-in must succeed");

    let nas_cat_dir = nas_root.join("Portfolio");
    assert!(
        read_nas_lease(&nas_cat_dir).unwrap().is_none(),
        "Lease must be deleted after check-in"
    );
    let last_ci = read_last_checkin(&nas_cat_dir)
        .unwrap()
        .expect("last_checkin.json must exist");
    assert_eq!(last_ci.checked_in_by_id, "laptop-id");
    assert_eq!(
        last_ci.checkin_backup_blake3,
        checkin.snapshot_report.blake3_hash
    );

    // Laptop local sync state has cleared active_lease
    let laptop_sync = read_local_sync_state(&laptop_cat).unwrap();
    assert!(laptop_sync.active_lease.is_none());
    assert_eq!(
        laptop_sync.last_synced_backup_blake3.as_deref(),
        Some(last_ci.checkin_backup_blake3.as_str())
    );

    // 4. Desktop scanner sees CheckinPendingPull
    let desktop_scan_pending =
        scan_catalogs_in_root(&desktop_root, &nas_root, "desktop-id").unwrap();
    assert!(matches!(
        desktop_scan_pending[0].checkout_status,
        CheckoutStatus::CheckinPendingPull { .. }
    ));

    // 5. Desktop pulls check-in
    let pull = execute_pull_checkin(
        desktop_cat.to_str().unwrap(),
        "Portfolio",
        nas_root.to_str().unwrap(),
        false,
        |_| {},
    )
    .expect("Desktop pull must succeed");
    assert!(pull.restore_report.integrity_verified);
    assert_eq!(
        read_photo_label(&desktop_cat, "Portfolio"),
        "laptop_edited_v2"
    );

    // 6. Desktop scanner now sees Available (CheckinPendingPull cleared!)
    let desktop_scan_after =
        scan_catalogs_in_root(&desktop_root, &nas_root, "desktop-id").unwrap();
    assert_eq!(
        desktop_scan_after[0].checkout_status,
        CheckoutStatus::Available
    );
}

#[test]
fn test_checkin_divergence_conflict_detection_and_force_override() {
    let tmp = tempdir().unwrap();
    let desktop_root = tmp.path().join("Desktop");
    let laptop_root = tmp.path().join("Laptop");
    let nas_root = tmp.path().join("NAS");
    fs::create_dir_all(&nas_root).unwrap();

    let desktop_cat = create_mock_catalog(&desktop_root, "ConflictCat", "v1", false);
    execute_snapshot(
        desktop_cat.to_str().unwrap(),
        Some("ConflictCat"),
        true,
        nas_root.to_str().unwrap(),
        1,
        false,
        |_| {},
    )
    .unwrap();

    let laptop_cat = laptop_root.join("ConflictCat");
    execute_checkout(
        &CheckoutOptions {
            catalog_name: "ConflictCat",
            local_catalog_dir: laptop_cat.to_str().unwrap(),
            nas_target_root: nas_root.to_str().unwrap(),
            machine_id: "laptop-id",
            machine_name: "Travel-Laptop",
            include_smart_previews: false,
            note: None,
            enforce_process_check: false,
        },
        |_| {},
    )
    .unwrap();

    // Simulate a rogue/newer backup appearing on the NAS during the trip
    let nas_cat_dir = nas_root.join("ConflictCat");
    let future_backup = nas_cat_dir.join("ConflictCat_backup_2099-12-31_235959.tar.zst");
    fs::write(&future_backup, b"rogue_newer_backup").unwrap();

    // Pre-flight conflict check must detect it
    let preflight = check_checkin_conflicts(&nas_cat_dir, "ConflictCat", "laptop-id").unwrap();
    assert!(preflight.has_conflict);
    assert_eq!(
        preflight.newer_nas_backups,
        vec!["ConflictCat_backup_2099-12-31_235959.tar.zst".to_string()]
    );

    // Check-in with force_overwrite = false MUST fail with CONFLICT_DETECTED
    let blocked = execute_checkin(
        &CheckinOptions {
            catalog_dir: laptop_cat.to_str().unwrap(),
            catalog_name: "ConflictCat",
            nas_target_root: nas_root.to_str().unwrap(),
            machine_id: "laptop-id",
            machine_name: "Travel-Laptop",
            compression_level: 1,
            force_overwrite: false, // force_overwrite
            enforce_process_check: false,
        },
        |_| {},
    );
    assert!(blocked.is_err());
    let err = blocked.unwrap_err();
    assert!(
        err.contains("CONFLICT_DETECTED") && err.contains("ConflictCat_backup_2099-12-31_235959.tar.zst"),
        "Expected conflict error listing newer backup, got: {}",
        err
    );
    // Lease must still remain intact after blocked check-in
    assert!(read_nas_lease(&nas_cat_dir).unwrap().is_some());

    // Check-in with force_overwrite = true MUST succeed
    let forced = execute_checkin(
        &CheckinOptions {
            catalog_dir: laptop_cat.to_str().unwrap(),
            catalog_name: "ConflictCat",
            nas_target_root: nas_root.to_str().unwrap(),
            machine_id: "laptop-id",
            machine_name: "Travel-Laptop",
            compression_level: 1,
            force_overwrite: true, // force_overwrite
            enforce_process_check: false,
        },
        |_| {},
    );
    assert!(forced.is_ok(), "Forced check-in must succeed: {:?}", forced.err());
    assert!(read_nas_lease(&nas_cat_dir).unwrap().is_none());
}

#[test]
fn test_force_release_lease_recovery() {
    let tmp = tempdir().unwrap();
    let desktop_root = tmp.path().join("Desktop");
    let laptop_root = tmp.path().join("Laptop");
    let nas_root = tmp.path().join("NAS");
    fs::create_dir_all(&nas_root).unwrap();

    let desktop_cat = create_mock_catalog(&desktop_root, "LostLaptop", "v1", false);
    execute_snapshot(
        desktop_cat.to_str().unwrap(),
        Some("LostLaptop"),
        true,
        nas_root.to_str().unwrap(),
        1,
        false,
        |_| {},
    )
    .unwrap();

    let laptop_cat = laptop_root.join("LostLaptop");
    execute_checkout(
        &CheckoutOptions {
            catalog_name: "LostLaptop",
            local_catalog_dir: laptop_cat.to_str().unwrap(),
            nas_target_root: nas_root.to_str().unwrap(),
            machine_id: "lost-laptop-id",
            machine_name: "Lost-Laptop",
            include_smart_previews: false,
            note: None,
            enforce_process_check: false,
        },
        |_| {},
    )
    .unwrap();

    let nas_cat_dir = nas_root.join("LostLaptop");
    assert!(read_nas_lease(&nas_cat_dir).unwrap().is_some());

    force_release_lease(&nas_cat_dir).expect("Force release must succeed");
    assert!(read_nas_lease(&nas_cat_dir).unwrap().is_none());

    // Desktop should now see Available
    let desktop_scan = scan_catalogs_in_root(&desktop_root, &nas_root, "desktop-id").unwrap();
    assert_eq!(desktop_scan[0].checkout_status, CheckoutStatus::Available);
}

#[test]
fn test_create_snapshot_guardrail_blocks_checked_out_elsewhere() {
    let tmp = tempdir().unwrap();
    let desktop_root = tmp.path().join("Desktop");
    let laptop_root = tmp.path().join("Laptop");
    let nas_root = tmp.path().join("NAS");
    fs::create_dir_all(&nas_root).unwrap();

    let desktop_cat = create_mock_catalog(&desktop_root, "Guarded", "v1", false);
    execute_snapshot(
        desktop_cat.to_str().unwrap(),
        Some("Guarded"),
        true,
        nas_root.to_str().unwrap(),
        1,
        false,
        |_| {},
    )
    .unwrap();

    // Laptop checks out the catalog
    let laptop_cat = laptop_root.join("Guarded");
    execute_checkout(
        &CheckoutOptions {
            catalog_name: "Guarded",
            local_catalog_dir: laptop_cat.to_str().unwrap(),
            nas_target_root: nas_root.to_str().unwrap(),
            machine_id: "laptop-id",
            machine_name: "Field-Laptop",
            include_smart_previews: false,
            note: None,
            enforce_process_check: false,
        },
        |_| {},
    )
    .unwrap();

    // Desktop attempts a guarded snapshot -> MUST be refused with lease holder name
    let req = SnapshotRequest {
        operation_id: None,
        catalog_dir: desktop_cat.to_string_lossy().to_string(),
        catalog_name: Some("Guarded".to_string()),
        replicate_to_nas: true,
        custom_nas_path: None,
    };

    let blocked = execute_guarded_snapshot(
        &req,
        nas_root.to_str().unwrap(),
        1,
        "desktop-id",
        false,
        |_| {},
    );
    assert!(blocked.is_err(), "Guardrail must block snapshot on catalog leased elsewhere");
    let err = blocked.unwrap_err();
    assert!(
        err.contains("Field-Laptop"),
        "Guardrail error must name lease owner, got: {}",
        err
    );

    // Meanwhile, the lease owner (laptop-id) CAN still create a Travel Snapshot
    let laptop_req = SnapshotRequest {
        operation_id: None,
        catalog_dir: laptop_cat.to_string_lossy().to_string(),
        catalog_name: Some("Guarded".to_string()),
        replicate_to_nas: false,
        custom_nas_path: None,
    };
    let allowed = execute_guarded_snapshot(
        &laptop_req,
        nas_root.to_str().unwrap(),
        1,
        "laptop-id",
        false,
        |_| {},
    );
    assert!(
        allowed.is_ok(),
        "Lease owner must still be allowed to take travel snapshots: {:?}",
        allowed.err()
    );
}
