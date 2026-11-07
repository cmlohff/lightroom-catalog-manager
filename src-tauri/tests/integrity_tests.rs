use lightroom_catalog_manager_lib::core::integrity::{
    compact_and_checkpoint_database, verify_database_integrity, verify_rocksdb_structure,
};
use rusqlite::Connection;
use tempfile::tempdir;

#[test]
fn test_healthy_database_integrity() {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("test_catalog.lrcat");

    // Create a valid SQLite database with a sample table
    let conn = Connection::open(&db_path).unwrap();
    conn.execute(
        "CREATE TABLE Adobe_images (id INTEGER PRIMARY KEY, name TEXT);",
        [],
    )
    .unwrap();
    conn.execute("INSERT INTO Adobe_images (name) VALUES ('photo1.raw');", [])
        .unwrap();
    drop(conn);

    let result = verify_database_integrity(&db_path);
    assert!(result.is_ok(), "Integrity check should pass on valid database");
}

#[test]
fn test_corrupted_database_fails_integrity() {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("corrupted.lrcat");

    // Write garbage binary data
    std::fs::write(&db_path, b"NOT_A_VALID_SQLITE_DATABASE_HEADER_DATA_12345").unwrap();

    let result = verify_database_integrity(&db_path);
    assert!(result.is_err(), "Integrity check must fail on corrupted database");
}

#[test]
fn test_vacuum_into_compacting_and_checkpoint() {
    let dir = tempdir().unwrap();
    let src_path = dir.path().join("live.lrcat");
    let dest_path = dir.path().join("staging.lrcat");

    // Create a live database in WAL mode
    let conn = Connection::open(&src_path).unwrap();
    conn.pragma_update(None, "journal_mode", "WAL").unwrap();
    conn.execute("CREATE TABLE TestTable (val TEXT);", []).unwrap();
    conn.execute("INSERT INTO TestTable (val) VALUES ('uncheckpointed edit');", [])
        .unwrap();
    drop(conn);

    // Run compact_and_checkpoint_database
    let res = compact_and_checkpoint_database(&src_path, &dest_path);
    assert!(res.is_ok(), "VACUUM INTO must succeed: {:?}", res.err());
    assert!(dest_path.exists(), "Staged database must exist");

    // Verify staged database integrity and verify row was checkpointed
    let verify_res = verify_database_integrity(&dest_path);
    assert!(verify_res.is_ok());

    let dest_conn = Connection::open(&dest_path).unwrap();
    let mut stmt = dest_conn.prepare("SELECT val FROM TestTable;").unwrap();
    let val: String = stmt.query_row([], |row| row.get(0)).unwrap();
    assert_eq!(val, "uncheckpointed edit");
}

#[test]
fn test_rocksdb_structure_validator() {
    let dir = tempdir().unwrap();
    let data_dir = dir.path().join("Catalog.lrcat-data");
    std::fs::create_dir_all(&data_dir).unwrap();

    // Missing CURRENT file
    assert!(verify_rocksdb_structure(&data_dir).is_err());

    // Write CURRENT pointing to non-existent MANIFEST
    let current_file = data_dir.join("CURRENT");
    std::fs::write(&current_file, b"MANIFEST-000001\n").unwrap();
    let err = verify_rocksdb_structure(&data_dir);
    assert!(err.is_err());
    assert!(err.unwrap_err().contains("does not exist"));

    // Write empty MANIFEST
    let manifest_file = data_dir.join("MANIFEST-000001");
    std::fs::write(&manifest_file, b"").unwrap();
    let err2 = verify_rocksdb_structure(&data_dir);
    assert!(err2.is_err());
    assert!(err2.unwrap_err().contains("corrupted (0 bytes)"));

    // Populate valid manifest and files
    std::fs::write(&manifest_file, b"valid manifest bytes").unwrap();
    std::fs::write(data_dir.join("000002.sst"), b"sstable data").unwrap();
    std::fs::write(data_dir.join("000003.blob"), b"blob data").unwrap();

    let success = verify_rocksdb_structure(&data_dir);
    assert!(success.is_ok());
    assert_eq!(success.unwrap(), 4); // CURRENT, MANIFEST-000001, 000002.sst, 000003.blob
}
