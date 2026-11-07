use rusqlite::{params, Connection, OpenFlags};
use std::fs;
use std::io::Read;
use std::path::Path;

/// Returns true if the path is a file and starts with the 16-byte SQLite format header:
/// "SQLite format 3\0"
pub fn is_sqlite_database(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    let mut header = [0u8; 16];
    if let Ok(mut f) = fs::File::open(path) {
        if f.read_exact(&mut header).is_ok() {
            return &header == b"SQLite format 3\0";
        }
    }
    false
}

/// Verifies structural integrity of a RocksDB/LevelDB directory (such as modern Lightroom Classic .lrcat-data).
/// Ensures that CURRENT exists, points to a valid non-empty MANIFEST file, and returns the total file count.
pub fn verify_rocksdb_structure(data_dir: &Path) -> Result<usize, String> {
    if !data_dir.exists() {
        return Err(format!("Data directory does not exist: {:?}", data_dir));
    }
    if !data_dir.is_dir() {
        return Err(format!("Expected directory for RocksDB data, found file: {:?}", data_dir));
    }

    let current_file = data_dir.join("CURRENT");
    if !current_file.exists() {
        return Err(format!(
            "Missing CURRENT file in RocksDB directory: {:?}",
            data_dir
        ));
    }

    let current_content = fs::read_to_string(&current_file)
        .map_err(|e| format!("Failed to read CURRENT in {:?}: {}", data_dir, e))?;
    let manifest_name = current_content.trim();
    if manifest_name.is_empty() {
        return Err(format!("CURRENT file in {:?} is empty", data_dir));
    }

    let manifest_file = data_dir.join(manifest_name);
    if !manifest_file.exists() {
        return Err(format!(
            "Manifest file '{}' referenced in CURRENT does not exist in {:?}",
            manifest_name, data_dir
        ));
    }

    let manifest_meta = fs::metadata(&manifest_file)
        .map_err(|e| format!("Failed to stat manifest file {:?}: {}", manifest_file, e))?;
    if manifest_meta.len() == 0 {
        return Err(format!(
            "Manifest file '{}' in {:?} is corrupted (0 bytes)",
            manifest_name, data_dir
        ));
    }

    // Count all files in the directory
    let entries = fs::read_dir(data_dir)
        .map_err(|e| format!("Failed to read directory {:?}: {}", data_dir, e))?;
    let mut total_files = 0;
    for entry in entries.flatten() {
        if entry.path().is_file() {
            total_files += 1;
        }
    }

    Ok(total_files)
}

/// Executes a read-only SQLite integrity check on the given database file.
/// Returns Ok(()) if the database is 100% healthy ("ok"), or Err with details.
pub fn verify_database_integrity(db_path: &Path) -> Result<(), String> {
    if !db_path.exists() {
        return Err(format!("Database file does not exist: {:?}", db_path));
    }

    if db_path.is_dir() {
        return Err(format!(
            "Path is a directory, not a SQLite database file: {:?}",
            db_path
        ));
    }

    let conn = Connection::open_with_flags(
        db_path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| format!("Failed to open database at {:?}: {}", db_path, e))?;

    let mut stmt = conn
        .prepare("PRAGMA integrity_check;")
        .map_err(|e| format!("Failed to prepare integrity check: {}", e))?;

    let mut rows = stmt
        .query([])
        .map_err(|e| format!("Failed to execute integrity check: {}", e))?;

    let mut messages = Vec::new();
    while let Some(row) = rows
        .next()
        .map_err(|e| format!("Failed reading integrity row: {}", e))?
    {
        let status: String = row
            .get(0)
            .map_err(|e| format!("Failed to read status column: {}", e))?;
        if status != "ok" {
            messages.push(status);
        }
    }

    // Drop connection explicitly before returning
    drop(rows);
    drop(stmt);
    drop(conn);

    if messages.is_empty() {
        Ok(())
    } else {
        Err(format!(
            "Catalog integrity check failed on {:?}:\n{}",
            db_path.file_name().unwrap_or_default(),
            messages.join("\n")
        ))
    }
}

/// Creates a compacted, defragmented copy of the source SQLite database with all WAL transactions
/// fully integrated via SQLite's native `VACUUM INTO` command.
pub fn compact_and_checkpoint_database(src_db: &Path, dest_db: &Path) -> Result<(), String> {
    if !src_db.exists() {
        return Err(format!("Source database does not exist: {:?}", src_db));
    }

    // Ensure target file does not already exist
    if dest_db.exists() {
        fs::remove_file(dest_db)
            .map_err(|e| format!("Failed to remove pre-existing staging file {:?}: {}", dest_db, e))?;
    }

    if let Some(parent) = dest_db.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create staging parent dir: {}", e))?;
    }

    // Open connection to source database strictly READ-ONLY to ensure snapshots never alter the live database or truncate WAL files.
    let conn = Connection::open_with_flags(
        src_db,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| format!("Failed to open source database {:?}: {}", src_db, e))?;

    // Format destination path using forward slashes for SQLite compatibility
    let dest_str = dest_db.to_string_lossy().replace('\\', "/");

    conn.execute("VACUUM INTO ?1", params![dest_str])
        .map_err(|e| format!("VACUUM INTO failed from {:?} to {:?}: {}", src_db, dest_db, e))?;

    // Drop connection explicitly to release file handles on Windows NTFS
    drop(conn);

    // Verify the newly compacted database passes integrity check
    verify_database_integrity(dest_db)?;

    Ok(())
}
