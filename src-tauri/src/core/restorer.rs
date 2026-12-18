use crate::core::integrity::{
    is_sqlite_database, verify_database_integrity, verify_rocksdb_structure,
};
use crate::core::process::{is_catalog_locked, is_lightroom_running};
use crate::core::progress::{check_cancelled, map_io_err, ProgressReader};
use crate::core::AutoCleanPath;
use crate::models::{ProgressEvent, RestoreReport};
use chrono::Local;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;

const STREAM_BUF_SIZE: usize = 1024 * 1024;

pub fn execute_restore<F>(
    backup_file_path_str: &str,
    catalog_dir_str: &str,
    catalog_name: Option<&str>,
    enforce_process_check: bool,
    progress_callback: F,
) -> Result<RestoreReport, String>
where
    F: Fn(ProgressEvent),
{
    let cancel_flag = AtomicBool::new(false);
    execute_restore_cancellable(
        backup_file_path_str,
        catalog_dir_str,
        catalog_name,
        enforce_process_check,
        &cancel_flag,
        progress_callback,
    )
}

pub fn execute_restore_cancellable<F>(
    backup_file_path_str: &str,
    catalog_dir_str: &str,
    catalog_name: Option<&str>,
    enforce_process_check: bool,
    cancel_flag: &AtomicBool,
    progress_callback: F,
) -> Result<RestoreReport, String>
where
    F: Fn(ProgressEvent),
{
    check_cancelled(cancel_flag)?;
    let backup_path = Path::new(backup_file_path_str);
    if !backup_path.exists() {
        return Err(format!("Backup archive does not exist: {:?}", backup_path));
    }

    let catalog_dir = Path::new(catalog_dir_str);
    if !catalog_dir.exists() {
        return Err(format!("Target catalog directory does not exist: {:?}", catalog_dir));
    }

    // 1. Process & Lock Validation
    if enforce_process_check && is_lightroom_running() {
        return Err("Adobe Lightroom is currently running. Please close Lightroom before restoring a catalog.".to_string());
    }

    // Identify target .lrcat stem (explicitly specified, or unambiguous single .lrcat in folder)
    let existing_lrcat_stem: Option<String> =
        if let Some(raw_name) = catalog_name.map(str::trim).filter(|s| !s.is_empty()) {
            let stem = raw_name.strip_suffix(".lrcat").unwrap_or(raw_name);
            Some(stem.to_string())
        } else {
            let mut found_stems: Vec<String> = Vec::new();
            if let Ok(entries) = fs::read_dir(catalog_dir) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if p.is_file() {
                        if let Some(ext) = p.extension() {
                            if ext.eq_ignore_ascii_case("lrcat") {
                                if let Some(stem) = p.file_stem().and_then(|s| s.to_str()) {
                                    found_stems.push(stem.to_string());
                                }
                            }
                        }
                    }
                }
            }
            if found_stems.len() > 1 {
                return Err(format!(
                    "Multiple .lrcat files found in {:?}. Specify an explicit catalog_name to avoid restoring over the wrong catalog.",
                    catalog_dir
                ));
            }
            found_stems.into_iter().next()
        };

    let catalog_dir_name = catalog_dir
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "Invalid catalog directory name".to_string())?;

    // Check lock file against the actual catalog stem if found, falling back to directory name
    let lock_check_name = existing_lrcat_stem.as_deref().unwrap_or(catalog_dir_name);
    if is_catalog_locked(catalog_dir, lock_check_name) {
        return Err(format!(
            "Catalog '{}.lrcat' in {:?} has an active .lock file. Ensure Lightroom has exited cleanly.",
            lock_check_name, catalog_dir
        ));
    }

    // 2. Archive BLAKE3 Verification (transparently record whether sidecar verification ran)
    let total_archive_bytes = fs::metadata(backup_path).map(|m| m.len()).unwrap_or(0);
    let sidecar_path = PathBuf::from(format!("{}.blake3", backup_file_path_str));
    let mut blake3_verified = false;
    let mut restore_warning: Option<String> = None;

    check_cancelled(cancel_flag)?;

    if sidecar_path.exists() {
        progress_callback(ProgressEvent {
            phase: "VerifyingArchive".to_string(),
            bytes_processed: 0,
            total_bytes: total_archive_bytes,
            rate_mb_s: 0.0,
            message: "Verifying backup archive checksum against BLAKE3 sidecar...".to_string(),
        });

        let expected_raw = fs::read_to_string(&sidecar_path).map_err(|e| {
            format!(
                "Failed to read BLAKE3 sidecar file {:?}: {}",
                sidecar_path, e
            )
        })?;
        let expected_hash = expected_raw
            .split_whitespace()
            .next()
            .unwrap_or_default()
            .trim();
        if expected_hash.is_empty() {
            return Err(format!(
                "BLAKE3 sidecar file {:?} is empty or malformed.",
                sidecar_path
            ));
        }

        let mut hasher = blake3::Hasher::new();
        let f = File::open(backup_path).map_err(|e| e.to_string())?;
        let mut reader = ProgressReader::new(
            f,
            total_archive_bytes,
            cancel_flag,
            |bytes_read, total_bytes, rate_mb_s| {
                progress_callback(ProgressEvent {
                    phase: "VerifyingArchive".to_string(),
                    bytes_processed: bytes_read,
                    total_bytes,
                    rate_mb_s,
                    message: "Verifying backup archive checksum against BLAKE3 sidecar..."
                        .to_string(),
                });
            },
        );
        let mut buf = vec![0u8; STREAM_BUF_SIZE];
        loop {
            let n = reader
                .read(&mut buf)
                .map_err(|e| map_io_err("Failed reading backup archive for BLAKE3 check", e))?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
        }
        let actual_hash = hasher.finalize().to_hex().to_string();
        if actual_hash != expected_hash {
            return Err(format!(
                "Backup archive BLAKE3 checksum mismatch! File may be damaged or truncated.\nExpected: {}\nActual:   {}",
                expected_hash, actual_hash
            ));
        }
        blake3_verified = true;
    } else {
        restore_warning = Some(
            "No .blake3 checksum sidecar was found for this backup archive; integrity was verified via SQLite/RocksDB checks only."
                .to_string(),
        );
    }

    check_cancelled(cancel_flag)?;

    // 3. Staging Extraction with Real-time Progress Tracking
    let temp_staging_dir = catalog_dir.join(format!(".tmp_restore_{}", uuid_v4()));
    fs::create_dir_all(&temp_staging_dir).map_err(|e| e.to_string())?;
    let _staging_guard = AutoCleanPath::dir(temp_staging_dir.clone());

    progress_callback(ProgressEvent {
        phase: "Extracting".to_string(),
        bytes_processed: 0,
        total_bytes: total_archive_bytes,
        rate_mb_s: 0.0,
        message: "Decompressing and unpacking archive into staging area...".to_string(),
    });

    let extract_result = (|| -> Result<Vec<PathBuf>, String> {
        let archive_file = File::open(backup_path)
            .map_err(|e| format!("Failed to open backup file: {}", e))?;
        let buf_reader = std::io::BufReader::with_capacity(256 * 1024, archive_file);

        let progress_reader = ProgressReader::new(
            buf_reader,
            total_archive_bytes,
            cancel_flag,
            |bytes_read, total_bytes, rate_mb_s| {
                progress_callback(ProgressEvent {
                    phase: "Extracting".to_string(),
                    bytes_processed: bytes_read,
                    total_bytes,
                    rate_mb_s,
                    message: format!(
                        "Decompressing and unpacking archive ({:.1} MB / {:.1} MB)...",
                        bytes_read as f32 / (1024.0 * 1024.0),
                        total_bytes as f32 / (1024.0 * 1024.0)
                    ),
                });
            },
        );

        let zstd_decoder = zstd::stream::Decoder::new(progress_reader)
            .map_err(|e| map_io_err("Failed to initialize zstd decoder", e))?;
        let mut tar_archive = tar::Archive::new(zstd_decoder);

        tar_archive
            .unpack(&temp_staging_dir)
            .map_err(|e| map_io_err("Failed to extract tar archive", e))?;

        let mut extracted_files = Vec::new();
        let catalog_staging = temp_staging_dir.join("catalog");
        if catalog_staging.is_dir() {
            for entry in fs::read_dir(&catalog_staging).map_err(|e| e.to_string())? {
                let entry = entry.map_err(|e| e.to_string())?;
                extracted_files.push(entry.path());
            }
        }
        Ok(extracted_files)
    })();

    let extracted_files = match extract_result {
        Ok(files) => files,
        Err(e) => {
            let _ = fs::remove_dir_all(&temp_staging_dir);
            if e == crate::core::progress::OPERATION_CANCELLED {
                return Err(e);
            }
            return Err(format!("Extraction failed: {}", e));
        }
    };

    check_cancelled(cancel_flag)?;

    // 4. Verify SQLite Integrity & RocksDB Structure on Staged Files
    progress_callback(ProgressEvent {
        phase: "CheckingIntegrity".to_string(),
        bytes_processed: 0,
        total_bytes: 0,
        rate_mb_s: 0.0,
        message: "Validating integrity of restored database files...".to_string(),
    });

    let mut staged_lrcat: Option<PathBuf> = None;
    let mut lrcat_verified = false;
    let mut data_store_verified = false;
    let mut data_file_count = 0;

    for file in &extracted_files {
        if let Some(ext) = file.extension() {
            if ext.eq_ignore_ascii_case("lrcat") {
                staged_lrcat = Some(file.clone());
                if let Err(e) = verify_database_integrity(file) {
                    let _ = fs::remove_dir_all(&temp_staging_dir);
                    return Err(format!("Extracted .lrcat failed integrity check: {}", e));
                }
                lrcat_verified = true;
            } else if ext.eq_ignore_ascii_case("lrcat-data") {
                if file.is_file() && is_sqlite_database(file) {
                    if let Err(e) = verify_database_integrity(file) {
                        let _ = fs::remove_dir_all(&temp_staging_dir);
                        return Err(format!("Extracted .lrcat-data failed integrity check: {}", e));
                    }
                    data_store_verified = true;
                    data_file_count = 1;
                } else if file.is_dir() {
                    match verify_rocksdb_structure(file) {
                        Ok(cnt) => {
                            data_store_verified = true;
                            data_file_count = cnt;
                        }
                        Err(e) => {
                            let _ = fs::remove_dir_all(&temp_staging_dir);
                            return Err(format!("Extracted RocksDB .lrcat-data failed structural check: {}", e));
                        }
                    }
                }
            }
        }
    }

    let staged_lrcat_path = match staged_lrcat {
        Some(p) => p,
        None => {
            let _ = fs::remove_dir_all(&temp_staging_dir);
            return Err("No .lrcat file found inside the extracted backup archive!".to_string());
        }
    };

    let target_catalog_name = staged_lrcat_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(catalog_dir_name);

    // Validate that if a primary catalog already exists in this folder, the archive matches it
    if let Some(ref existing) = existing_lrcat_stem {
        if existing != target_catalog_name {
            let _ = fs::remove_dir_all(&temp_staging_dir);
            return Err(format!(
                "Catalog name mismatch! Target folder contains '{}.lrcat', but the selected backup is for '{}.lrcat'. Restoring this backup into a different catalog's directory would cause catalog and preview mismatches.",
                existing, target_catalog_name
            ));
        }
    }

    // Last safe cancellation check BEFORE live quarantine & promotion begins.
    // Once Step 5 starts, cancellation is intentionally ignored so a live catalog can never
    // be left in a half-restored state.
    check_cancelled(cancel_flag)?;

    // Check process and lock state immediately before Step 5 (quarantine & live file promotion)
    if enforce_process_check && is_lightroom_running() {
        let _ = fs::remove_dir_all(&temp_staging_dir);
        return Err("Adobe Lightroom was launched during extraction. Restoration aborted before modifying any catalog files.".to_string());
    }

    if is_catalog_locked(catalog_dir, target_catalog_name) {
        let _ = fs::remove_dir_all(&temp_staging_dir);
        return Err(format!(
            "Catalog '{}.lrcat' became locked during extraction. Restoration aborted before modifying any catalog files.",
            target_catalog_name
        ));
    }

    // 5. Surgical In-Place Quarantine
    // We rename ONLY the live database files, transient SQLite WAL/journal files (for both .lrcat and legacy .lrcat-data),
    // and Lightroom Settings/ (if included in archive), leaving Previews.lrdata and parent folder intact!
    let timestamp_str = Local::now().format("%Y%m%d_%H%M%S").to_string();
    let mut quarantined_paths = Vec::new();
    let mut quarantined_pairs: Vec<(PathBuf, PathBuf)> = Vec::new();

    let live_lrcat = catalog_dir.join(format!("{}.lrcat", target_catalog_name));
    let quarantine_lrcat = catalog_dir.join(format!("{}.lrcat.quarantined_{}", target_catalog_name, timestamp_str));

    let live_lrcat_wal = catalog_dir.join(format!("{}.lrcat-wal", target_catalog_name));
    let quarantine_lrcat_wal = catalog_dir.join(format!("{}.lrcat-wal.quarantined_{}", target_catalog_name, timestamp_str));

    let live_lrcat_shm = catalog_dir.join(format!("{}.lrcat-shm", target_catalog_name));
    let quarantine_lrcat_shm = catalog_dir.join(format!("{}.lrcat-shm.quarantined_{}", target_catalog_name, timestamp_str));

    let live_lrcat_journal = catalog_dir.join(format!("{}.lrcat-journal", target_catalog_name));
    let quarantine_lrcat_journal = catalog_dir.join(format!("{}.lrcat-journal.quarantined_{}", target_catalog_name, timestamp_str));

    let live_lrcat_data = catalog_dir.join(format!("{}.lrcat-data", target_catalog_name));
    let quarantine_lrcat_data = catalog_dir.join(format!("{}.lrcat-data.quarantined_{}", target_catalog_name, timestamp_str));

    let live_lrcat_data_wal = catalog_dir.join(format!("{}.lrcat-data-wal", target_catalog_name));
    let quarantine_lrcat_data_wal = catalog_dir.join(format!("{}.lrcat-data-wal.quarantined_{}", target_catalog_name, timestamp_str));

    let live_lrcat_data_shm = catalog_dir.join(format!("{}.lrcat-data-shm", target_catalog_name));
    let quarantine_lrcat_data_shm = catalog_dir.join(format!("{}.lrcat-data-shm.quarantined_{}", target_catalog_name, timestamp_str));

    let live_lrcat_data_journal = catalog_dir.join(format!("{}.lrcat-data-journal", target_catalog_name));
    let quarantine_lrcat_data_journal = catalog_dir.join(format!("{}.lrcat-data-journal.quarantined_{}", target_catalog_name, timestamp_str));

    let staged_settings = temp_staging_dir.join("settings");
    let target_settings = catalog_dir.join("Lightroom Settings");
    let quarantine_settings = catalog_dir.join(format!("Lightroom Settings.quarantined_{}", timestamp_str));

    let mut quarantine_targets: Vec<(&Path, &Path, &str)> = vec![
        (&live_lrcat, &quarantine_lrcat, "live .lrcat"),
        (&live_lrcat_wal, &quarantine_lrcat_wal, "live .lrcat-wal"),
        (&live_lrcat_shm, &quarantine_lrcat_shm, "live .lrcat-shm"),
        (&live_lrcat_journal, &quarantine_lrcat_journal, "live .lrcat-journal"),
        (&live_lrcat_data, &quarantine_lrcat_data, "live .lrcat-data"),
        (&live_lrcat_data_wal, &quarantine_lrcat_data_wal, "live .lrcat-data-wal"),
        (&live_lrcat_data_shm, &quarantine_lrcat_data_shm, "live .lrcat-data-shm"),
        (&live_lrcat_data_journal, &quarantine_lrcat_data_journal, "live .lrcat-data-journal"),
    ];

    if staged_settings.is_dir() {
        quarantine_targets.push((&target_settings, &quarantine_settings, "live Lightroom Settings"));
    }

    for (live, quarantined, label) in quarantine_targets {
        if live.exists() {
            if let Err(e) = fs::rename(live, quarantined) {
                rollback_quarantined_paths(&quarantined_pairs, &temp_staging_dir);
                let _ = fs::remove_dir_all(&temp_staging_dir);
                return Err(format!("Failed to quarantine {}: {}", label, e));
            }
            quarantined_paths.push(quarantined.to_string_lossy().to_string());
            quarantined_pairs.push((quarantined.to_path_buf(), live.to_path_buf()));
        }
    }

    // 6. Live File Promotion
    progress_callback(ProgressEvent {
        phase: "Promoting".to_string(),
        bytes_processed: 0,
        total_bytes: 0,
        rate_mb_s: 0.0,
        message: "Promoting verified database files into catalog folder...".to_string(),
    });

    let mut restored_paths = Vec::new();
    let promote_result = (|| -> Result<(), std::io::Error> {
        // Move staged .lrcat to live path
        fs::rename(&staged_lrcat_path, &live_lrcat)?;
        restored_paths.push(live_lrcat.to_string_lossy().to_string());

        // Move staged .lrcat-data if present
        let staged_data_file = temp_staging_dir.join("catalog").join(format!("{}.lrcat-data", target_catalog_name));
        if staged_data_file.exists() {
            fs::rename(&staged_data_file, &live_lrcat_data)?;
            restored_paths.push(live_lrcat_data.to_string_lossy().to_string());
        }

        // Restore Lightroom Settings directory atomically (including nested subdirectories)
        if staged_settings.is_dir() {
            fs::rename(&staged_settings, &target_settings)?;
            restored_paths.push(target_settings.to_string_lossy().to_string());
        }
        Ok(())
    })();

    if let Err(e) = promote_result {
        // Automatic Rollback: clear any partially promoted live paths before restoring quarantined originals
        // so Windows fs::rename never fails with AlreadyExists.
        rollback_quarantined_paths(&quarantined_pairs, &temp_staging_dir);
        let _ = fs::remove_dir_all(&temp_staging_dir);
        return Err(format!("File promotion failed: {}. Quarantined catalog rolled back cleanly.", e));
    }

    // Clean up staging directory
    let _ = fs::remove_dir_all(&temp_staging_dir);

    progress_callback(ProgressEvent {
        phase: "Complete".to_string(),
        bytes_processed: 0,
        total_bytes: 0,
        rate_mb_s: 0.0,
        message: "Catalog successfully restored! Previews preserved in place.".to_string(),
    });

    Ok(RestoreReport {
        catalog_name: target_catalog_name.to_string(),
        restored_files: restored_paths,
        quarantined_files: quarantined_paths,
        integrity_verified: lrcat_verified && (!extracted_files.iter().any(|f| f.extension().map_or(false, |e| e.eq_ignore_ascii_case("lrcat-data"))) || data_store_verified),
        lrcat_verified,
        data_store_verified,
        data_file_count,
        blake3_verified,
        warning: restore_warning,
    })
}

/// Restores quarantined files/directories back to their live locations.
/// On Windows, `fs::rename` fails if the destination already exists, so any partially
/// promoted live file or directory is moved into `staging_dir` (or removed) first.
fn rollback_quarantined_paths(quarantined_pairs: &[(PathBuf, PathBuf)], staging_dir: &Path) {
    let rollback_trash = staging_dir.join(".rollback_displaced");
    let _ = fs::create_dir_all(&rollback_trash);

    for (idx, (quarantined, live)) in quarantined_pairs.iter().rev().enumerate() {
        if !quarantined.exists() {
            continue;
        }
        if live.exists() {
            let displaced = rollback_trash.join(format!("displaced_{}", idx));
            if fs::rename(live, &displaced).is_err() {
                if live.is_dir() {
                    let _ = fs::remove_dir_all(live);
                } else {
                    let _ = fs::remove_file(live);
                }
            }
        }
        let _ = fs::rename(quarantined, live);
    }
}

fn uuid_v4() -> String {
    uuid::Uuid::new_v4().to_string()
}
