use crate::core::AutoCleanPath;
use crate::core::integrity::{
    is_sqlite_database, verify_database_integrity, verify_rocksdb_structure,
};
use crate::core::process::{is_catalog_locked, is_lightroom_running};
use crate::models::{ProgressEvent, RestoreReport};
use chrono::Local;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Instant;

struct ProgressReader<R: Read, F: FnMut(u64, f32)> {
    inner: R,
    bytes_read: u64,
    start_time: Instant,
    last_update: Instant,
    on_progress: F,
}

impl<R: Read, F: FnMut(u64, f32)> ProgressReader<R, F> {
    fn new(inner: R, on_progress: F) -> Self {
        let now = Instant::now();
        Self {
            inner,
            bytes_read: 0,
            start_time: now,
            last_update: now,
            on_progress,
        }
    }
}

impl<R: Read, F: FnMut(u64, f32)> Read for ProgressReader<R, F> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let n = self.inner.read(buf)?;
        self.bytes_read += n as u64;
        let now = Instant::now();
        if now.duration_since(self.last_update).as_millis() >= 100 {
            self.last_update = now;
            let elapsed_sec = self.start_time.elapsed().as_secs_f32();
            let rate_mb_s = if elapsed_sec > 0.05 {
                (self.bytes_read as f32 / (1024.0 * 1024.0)) / elapsed_sec
            } else {
                0.0
            };
            (self.on_progress)(self.bytes_read, rate_mb_s);
        }
        Ok(n)
    }
}

pub fn execute_restore<F>(
    backup_file_path_str: &str,
    catalog_dir_str: &str,
    enforce_process_check: bool,
    progress_callback: F,
) -> Result<RestoreReport, String>
where
    F: Fn(ProgressEvent),
{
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

    // Identify primary .lrcat file in target catalog directory to accurately check locks and validate names
    let mut existing_lrcat_stem: Option<String> = None;
    if let Ok(entries) = fs::read_dir(catalog_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file() {
                if let Some(ext) = p.extension() {
                    if ext.eq_ignore_ascii_case("lrcat") {
                        if let Some(stem) = p.file_stem().and_then(|s| s.to_str()) {
                            existing_lrcat_stem = Some(stem.to_string());
                            break;
                        }
                    }
                }
            }
        }
    }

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

    // 2. Archive BLAKE3 Verification (if sidecar present)
    let sidecar_path = PathBuf::from(format!("{}.blake3", backup_file_path_str));
    if sidecar_path.exists() {
        progress_callback(ProgressEvent {
            phase: "VerifyingArchive".to_string(),
            bytes_processed: 0,
            total_bytes: 0,
            rate_mb_s: 0.0,
            message: "Verifying backup archive checksum against BLAKE3 sidecar...".to_string(),
        });

        if let Ok(expected_raw) = fs::read_to_string(&sidecar_path) {
            let expected_hash = expected_raw
                .split_whitespace()
                .next()
                .unwrap_or_default()
                .trim();
            if !expected_hash.is_empty() {
                let mut hasher = blake3::Hasher::new();
                let f = File::open(backup_path).map_err(|e| e.to_string())?;
                let mut reader = std::io::BufReader::with_capacity(256 * 1024, f);
                let mut buf = vec![0u8; 256 * 1024];
                loop {
                    let n = reader.read(&mut buf).map_err(|e| e.to_string())?;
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
            }
        }
    }

    // 3. Staging Extraction with Real-time Progress Tracking
    let total_archive_bytes = fs::metadata(backup_path).map(|m| m.len()).unwrap_or(0);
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

        let progress_reader = ProgressReader::new(buf_reader, |bytes_read, rate_mb_s| {
            progress_callback(ProgressEvent {
                phase: "Extracting".to_string(),
                bytes_processed: bytes_read,
                total_bytes: total_archive_bytes,
                rate_mb_s,
                message: format!(
                    "Decompressing and unpacking archive ({:.1} MB / {:.1} MB)...",
                    bytes_read as f32 / (1024.0 * 1024.0),
                    total_archive_bytes as f32 / (1024.0 * 1024.0)
                ),
            });
        });

        let zstd_decoder = zstd::stream::Decoder::new(progress_reader)
            .map_err(|e| format!("Failed to initialize zstd decoder: {}", e))?;
        let mut tar_archive = tar::Archive::new(zstd_decoder);

        tar_archive
            .unpack(&temp_staging_dir)
            .map_err(|e| format!("Failed to extract tar archive: {}", e))?;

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
            return Err(format!("Extraction failed: {}", e));
        }
    };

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
    // We rename ONLY the live database files and transient SQLite WAL/journal files,
    // leaving Previews.lrdata and parent folder intact!
    let timestamp_str = Local::now().format("%Y%m%d_%H%M%S").to_string();
    let mut quarantined_paths = Vec::new();

    let live_lrcat = catalog_dir.join(format!("{}.lrcat", target_catalog_name));
    let quarantine_lrcat = catalog_dir.join(format!("{}.lrcat.quarantined_{}", target_catalog_name, timestamp_str));

    if live_lrcat.exists() {
        fs::rename(&live_lrcat, &quarantine_lrcat)
            .map_err(|e| format!("Failed to quarantine live .lrcat: {}", e))?;
        quarantined_paths.push(quarantine_lrcat.to_string_lossy().to_string());
    }

    // Quarantine transient SQLite companion files (-wal, -shm, -journal) so leftover WAL pages from a crashed/corrupted session
    // are never mistakenly replayed onto the healthy restored database!
    let live_lrcat_wal = catalog_dir.join(format!("{}.lrcat-wal", target_catalog_name));
    let quarantine_lrcat_wal = catalog_dir.join(format!("{}.lrcat-wal.quarantined_{}", target_catalog_name, timestamp_str));
    if live_lrcat_wal.exists() {
        fs::rename(&live_lrcat_wal, &quarantine_lrcat_wal)
            .map_err(|e| format!("Failed to quarantine live .lrcat-wal: {}", e))?;
        quarantined_paths.push(quarantine_lrcat_wal.to_string_lossy().to_string());
    }

    let live_lrcat_shm = catalog_dir.join(format!("{}.lrcat-shm", target_catalog_name));
    let quarantine_lrcat_shm = catalog_dir.join(format!("{}.lrcat-shm.quarantined_{}", target_catalog_name, timestamp_str));
    if live_lrcat_shm.exists() {
        fs::rename(&live_lrcat_shm, &quarantine_lrcat_shm)
            .map_err(|e| format!("Failed to quarantine live .lrcat-shm: {}", e))?;
        quarantined_paths.push(quarantine_lrcat_shm.to_string_lossy().to_string());
    }

    let live_lrcat_journal = catalog_dir.join(format!("{}.lrcat-journal", target_catalog_name));
    let quarantine_lrcat_journal = catalog_dir.join(format!("{}.lrcat-journal.quarantined_{}", target_catalog_name, timestamp_str));
    if live_lrcat_journal.exists() {
        fs::rename(&live_lrcat_journal, &quarantine_lrcat_journal)
            .map_err(|e| format!("Failed to quarantine live .lrcat-journal: {}", e))?;
        quarantined_paths.push(quarantine_lrcat_journal.to_string_lossy().to_string());
    }

    let live_lrcat_data = catalog_dir.join(format!("{}.lrcat-data", target_catalog_name));
    let quarantine_lrcat_data = catalog_dir.join(format!("{}.lrcat-data.quarantined_{}", target_catalog_name, timestamp_str));

    if live_lrcat_data.exists() {
        if let Err(e) = fs::rename(&live_lrcat_data, &quarantine_lrcat_data) {
            // Rollback lrcat and companions
            let _ = fs::rename(&quarantine_lrcat, &live_lrcat);
            let _ = fs::rename(&quarantine_lrcat_wal, &live_lrcat_wal);
            let _ = fs::rename(&quarantine_lrcat_shm, &live_lrcat_shm);
            let _ = fs::rename(&quarantine_lrcat_journal, &live_lrcat_journal);
            let _ = fs::remove_dir_all(&temp_staging_dir);
            return Err(format!("Failed to quarantine live .lrcat-data: {}", e));
        }
        quarantined_paths.push(quarantine_lrcat_data.to_string_lossy().to_string());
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

        // Restore settings if present
        let staged_settings = temp_staging_dir.join("settings");
        if staged_settings.is_dir() {
            let target_settings = catalog_dir.join("Lightroom Settings");
            let _ = fs::create_dir_all(&target_settings);
            // Move settings contents
            for entry in fs::read_dir(&staged_settings)? {
                let entry = entry?;
                let dest = target_settings.join(entry.file_name());
                if dest.exists() {
                    let _ = fs::remove_file(&dest);
                }
                let _ = fs::rename(entry.path(), dest);
            }
        }
        Ok(())
    })();

    if let Err(e) = promote_result {
        // Automatic Rollback
        if quarantine_lrcat.exists() {
            let _ = fs::rename(&quarantine_lrcat, &live_lrcat);
        }
        if quarantine_lrcat_wal.exists() {
            let _ = fs::rename(&quarantine_lrcat_wal, &live_lrcat_wal);
        }
        if quarantine_lrcat_shm.exists() {
            let _ = fs::rename(&quarantine_lrcat_shm, &live_lrcat_shm);
        }
        if quarantine_lrcat_journal.exists() {
            let _ = fs::rename(&quarantine_lrcat_journal, &live_lrcat_journal);
        }
        if quarantine_lrcat_data.exists() {
            let _ = fs::rename(&quarantine_lrcat_data, &live_lrcat_data);
        }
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
    })
}

fn uuid_v4() -> String {
    use std::time::SystemTime;
    let d = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap_or_default();
    format!("{:x}{:x}", d.as_secs(), d.subsec_nanos())
}
