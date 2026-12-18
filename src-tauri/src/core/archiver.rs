use crate::core::AutoCleanPath;
use crate::core::integrity::{
    compact_and_checkpoint_database, is_sqlite_database, verify_database_integrity,
    verify_rocksdb_structure,
};
use crate::core::process::{is_catalog_locked, is_lightroom_running};
use crate::models::{ProgressEvent, SnapshotReport};
use chrono::Local;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Instant;
use walkdir::WalkDir;

struct HashingWriter<W: Write> {
    writer: W,
    hasher: blake3::Hasher,
    bytes_written: u64,
}

impl<W: Write> HashingWriter<W> {
    fn new(writer: W) -> Self {
        Self {
            writer,
            hasher: blake3::Hasher::new(),
            bytes_written: 0,
        }
    }

    fn finalize(self) -> (W, String, u64) {
        let hash = self.hasher.finalize().to_hex().to_string();
        (self.writer, hash, self.bytes_written)
    }
}

impl<W: Write> Write for HashingWriter<W> {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let n = self.writer.write(buf)?;
        self.hasher.update(&buf[..n]);
        self.bytes_written += n as u64;
        Ok(n)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.writer.flush()
    }
}

pub fn execute_snapshot<F>(
    catalog_dir_str: &str,
    catalog_name: Option<&str>,
    replicate_to_nas: bool,
    nas_target_root: &str,
    compression_level: i32,
    enforce_process_check: bool,
    progress_callback: F,
) -> Result<SnapshotReport, String>
where
    F: Fn(ProgressEvent),
{
    let start_time = Instant::now();
    let catalog_dir = Path::new(catalog_dir_str);
    if !catalog_dir.exists() {
        return Err(format!("Catalog directory does not exist: {:?}", catalog_dir));
    }

    // 1. Process and Lock Verification
    if enforce_process_check && is_lightroom_running() {
        return Err("Adobe Lightroom is currently running. Please close Lightroom before initiating a catalog backup.".to_string());
    }

    // Resolve the exact target .lrcat file
    let lrcat_path = if let Some(raw_name) = catalog_name.map(str::trim).filter(|s| !s.is_empty()) {
        let stem = raw_name.strip_suffix(".lrcat").unwrap_or(raw_name);
        let candidate = catalog_dir.join(format!("{}.lrcat", stem));
        if !candidate.is_file() {
            return Err(format!(
                "Specified catalog '{}.lrcat' not found in directory {:?}",
                stem, catalog_dir
            ));
        }
        candidate
    } else {
        let mut lrcat_files: Vec<PathBuf> = Vec::new();
        for entry in fs::read_dir(catalog_dir).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let p = entry.path();
            if p.is_file() {
                if let Some(ext) = p.extension() {
                    if ext.eq_ignore_ascii_case("lrcat") {
                        lrcat_files.push(p);
                    }
                }
            }
        }
        match lrcat_files.len() {
            0 => return Err(format!("No .lrcat file found in directory {:?}", catalog_dir)),
            1 => lrcat_files.remove(0),
            _ => {
                return Err(format!(
                    "Multiple .lrcat files found in directory {:?}. Specify an explicit catalog_name to avoid targeting the wrong catalog.",
                    catalog_dir
                ));
            }
        }
    };

    let catalog_stem = lrcat_path
        .file_stem()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "Invalid catalog filename".to_string())?
        .to_string();

    if is_catalog_locked(catalog_dir, &catalog_stem) {
        return Err(format!(
            "Catalog '{}.lrcat' has an active .lock file. Ensure Lightroom is not using this catalog.",
            catalog_stem
        ));
    }

    // 2. Pre-flight SQLite Integrity Checks
    progress_callback(ProgressEvent {
        phase: "CheckingIntegrity".to_string(),
        bytes_processed: 0,
        total_bytes: 0,
        rate_mb_s: 0.0,
        message: format!("Validating SQLite integrity for {}.lrcat...", catalog_stem),
    });

    verify_database_integrity(&lrcat_path)?;

    let lrcat_data_path = catalog_dir.join(format!("{}.lrcat-data", catalog_stem));
    let has_lrcat_data = lrcat_data_path.exists();
    let is_lrcat_data_sqlite = has_lrcat_data && is_sqlite_database(&lrcat_data_path);

    if has_lrcat_data {
        if is_lrcat_data_sqlite {
            progress_callback(ProgressEvent {
                phase: "CheckingIntegrity".to_string(),
                bytes_processed: 0,
                total_bytes: 0,
                rate_mb_s: 0.0,
                message: format!("Validating SQLite integrity for {}.lrcat-data...", catalog_stem),
            });
            verify_database_integrity(&lrcat_data_path)?;
        } else if lrcat_data_path.is_dir() {
            progress_callback(ProgressEvent {
                phase: "CheckingIntegrity".to_string(),
                bytes_processed: 0,
                total_bytes: 0,
                rate_mb_s: 0.0,
                message: format!("Validating RocksDB structure for {}.lrcat-data...", catalog_stem),
            });
            let file_count = verify_rocksdb_structure(&lrcat_data_path)?;
            progress_callback(ProgressEvent {
                phase: "CheckingIntegrity".to_string(),
                bytes_processed: 0,
                total_bytes: 0,
                rate_mb_s: 0.0,
                message: format!(
                    "Verified RocksDB structure for {}.lrcat-data ({} files).",
                    catalog_stem, file_count
                ),
            });
        } else {
            progress_callback(ProgressEvent {
                phase: "CheckingIntegrity".to_string(),
                bytes_processed: 0,
                total_bytes: 0,
                rate_mb_s: 0.0,
                message: format!("Verified data file ({}.lrcat-data).", catalog_stem),
            });
        }
    }

    // 3. Staging and Compacting via VACUUM INTO
    let temp_staging_dir = catalog_dir.join(format!(".tmp_staging_{}", uuid_v4()));
    fs::create_dir_all(&temp_staging_dir).map_err(|e| e.to_string())?;
    let _staging_guard = AutoCleanPath::dir(temp_staging_dir.clone());

    progress_callback(ProgressEvent {
        phase: "Compacting".to_string(),
        bytes_processed: 0,
        total_bytes: 0,
        rate_mb_s: 0.0,
        message: "Compacting database pages and integrating WAL journals...".to_string(),
    });

    let staged_lrcat = temp_staging_dir.join(format!("{}.lrcat", catalog_stem));
    let compact_res = compact_and_checkpoint_database(&lrcat_path, &staged_lrcat);
    if let Err(e) = compact_res {
        let _ = fs::remove_dir_all(&temp_staging_dir);
        return Err(format!("Database compaction failed: {}", e));
    }

    let staged_lrcat_data = temp_staging_dir.join(format!("{}.lrcat-data", catalog_stem));
    if has_lrcat_data {
        if is_lrcat_data_sqlite {
            let compact_data_res = compact_and_checkpoint_database(&lrcat_data_path, &staged_lrcat_data);
            if let Err(e) = compact_data_res {
                let _ = fs::remove_dir_all(&temp_staging_dir);
                return Err(format!("Data database compaction failed: {}", e));
            }
        } else if lrcat_data_path.is_file() {
            // Non-SQLite single file: copy to staging
            if let Err(e) = fs::copy(&lrcat_data_path, &staged_lrcat_data) {
                let _ = fs::remove_dir_all(&temp_staging_dir);
                return Err(format!("Data file copy failed: {}", e));
            }
        }
        // Note: If lrcat_data_path is a directory (e.g. RocksDB SST/blob store),
        // we stream it directly into the archive without duplicating multi-gigabyte files to staging.
    }

    // Calculate uncompressed bytes
    let mut uncompressed_bytes: u64 = 0;
    if let Ok(m) = fs::metadata(&staged_lrcat) {
        uncompressed_bytes += m.len();
    }
    if has_lrcat_data {
        if lrcat_data_path.is_dir() {
            for entry in WalkDir::new(&lrcat_data_path).into_iter().flatten() {
                if entry.file_type().is_file() {
                    if let Ok(m) = entry.metadata() {
                        uncompressed_bytes += m.len();
                    }
                }
            }
        } else if let Ok(m) = fs::metadata(&staged_lrcat_data) {
            uncompressed_bytes += m.len();
        }
    }

    let presets_dir = catalog_dir.join("Lightroom Settings");
    let has_presets = presets_dir.is_dir();
    if has_presets {
        for entry in WalkDir::new(&presets_dir).into_iter().filter_map(|e| e.ok()) {
            if entry.file_type().is_file() {
                if let Ok(m) = entry.metadata() {
                    uncompressed_bytes += m.len();
                }
            }
        }
    }

    // 4. Phase 1: Local Archival Stream
    let now = Local::now();
    let timestamp_str = now.format("%Y-%m-%d_%H%M%S").to_string();
    let backup_filename = format!("{}_backup_{}.tar.zst", catalog_stem, timestamp_str);
    let sidecar_filename = format!("{}.blake3", backup_filename);

    let local_backups_dir = catalog_dir.join("Backups");
    fs::create_dir_all(&local_backups_dir).map_err(|e| e.to_string())?;

    let local_backup_final_path = local_backups_dir.join(&backup_filename);
    let local_backup_tmp_path = local_backups_dir.join(format!(".tmp_{}.tar.zst", uuid_v4()));
    let mut local_tmp_guard = AutoCleanPath::file(local_backup_tmp_path.clone());
    let local_sidecar_final_path = local_backups_dir.join(&sidecar_filename);

    progress_callback(ProgressEvent {
        phase: "Compressing".to_string(),
        bytes_processed: 0,
        total_bytes: uncompressed_bytes,
        rate_mb_s: 0.0,
        message: format!("Streaming Zstandard archive (level {})...", compression_level),
    });

    let local_file = File::create(&local_backup_tmp_path)
        .map_err(|e| format!("Failed to create local tmp archive {:?}: {}", local_backup_tmp_path, e))?;

    // Capture fingerprint of .lrcat-data before streaming if it is a directory to detect mid-stream mutations
    let mut initial_data_fingerprint: Vec<(PathBuf, u64, Option<std::time::SystemTime>)> = Vec::new();
    if has_lrcat_data && lrcat_data_path.is_dir() {
        for entry in WalkDir::new(&lrcat_data_path).into_iter().flatten() {
            if entry.file_type().is_file() {
                if let Ok(m) = entry.metadata() {
                    let mod_time = m.modified().ok();
                    initial_data_fingerprint.push((entry.path().to_path_buf(), m.len(), mod_time));
                }
            }
        }
    }

    // Process & lock check immediately before compression stream begins
    if enforce_process_check && is_lightroom_running() {
        let _ = fs::remove_dir_all(&temp_staging_dir);
        let _ = fs::remove_file(&local_backup_tmp_path);
        return Err("Adobe Lightroom was launched during backup preparation. Backup aborted to prevent inconsistent catalog state.".to_string());
    }
    if is_catalog_locked(catalog_dir, &catalog_stem) {
        let _ = fs::remove_dir_all(&temp_staging_dir);
        let _ = fs::remove_file(&local_backup_tmp_path);
        return Err(format!(
            "Catalog '{}.lrcat' became locked during preparation. Ensure Lightroom is closed.",
            catalog_stem
        ));
    }

    let hashing_writer = HashingWriter::new(local_file);
    let mut zstd_encoder = zstd::stream::Encoder::new(hashing_writer, compression_level)
        .map_err(|e| format!("Failed to initialize zstd encoder: {}", e))?;

    // Enable multithreading for large compression tasks
    let workers = std::thread::available_parallelism()
        .map(|n| (n.get() as u32).clamp(1, 8))
        .unwrap_or(2);
    let _ = zstd_encoder.multithread(workers);

    let mut tar_builder = tar::Builder::new(zstd_encoder);

    // Append staged .lrcat
    {
        let mut f = File::open(&staged_lrcat).map_err(|e| e.to_string())?;
        tar_builder
            .append_file(format!("catalog/{}.lrcat", catalog_stem), &mut f)
            .map_err(|e| format!("Failed to pack .lrcat: {}", e))?;
    }

    // Append .lrcat-data if present
    if has_lrcat_data {
        if lrcat_data_path.is_dir() {
            tar_builder
                .append_dir_all(format!("catalog/{}.lrcat-data", catalog_stem), &lrcat_data_path)
                .map_err(|e| format!("Failed to pack .lrcat-data directory: {}", e))?;
        } else if staged_lrcat_data.exists() {
            let mut f = File::open(&staged_lrcat_data).map_err(|e| e.to_string())?;
            tar_builder
                .append_file(format!("catalog/{}.lrcat-data", catalog_stem), &mut f)
                .map_err(|e| format!("Failed to pack .lrcat-data: {}", e))?;
        }
    }

    // Append presets if present
    if has_presets {
        tar_builder
            .append_dir_all("settings", &presets_dir)
            .map_err(|e| format!("Failed to pack Lightroom Settings: {}", e))?;
    }

    // Finish tar and flush zstd encoder
    let zstd_encoder = tar_builder
        .into_inner()
        .map_err(|e| format!("Failed to finish tar archive: {}", e))?;

    let hashing_writer = zstd_encoder
        .finish()
        .map_err(|e| format!("Failed to finalize zstd stream: {}", e))?;

    let (mut local_file, blake3_digest, compressed_bytes) = hashing_writer.finalize();

    // Ensure physical disk write
    local_file
        .flush()
        .and_then(|_| local_file.sync_all())
        .map_err(|e| format!("Failed to sync local archive to disk: {}", e))?;

    drop(local_file);

    // Verify process state and detect any mid-stream mutations to .lrcat-data directory
    if enforce_process_check && is_lightroom_running() {
        let _ = fs::remove_dir_all(&temp_staging_dir);
        let _ = fs::remove_file(&local_backup_tmp_path);
        return Err("Adobe Lightroom was launched while writing the backup archive. Backup aborted to prevent corrupted snapshot.".to_string());
    }

    if is_catalog_locked(catalog_dir, &catalog_stem) {
        let _ = fs::remove_dir_all(&temp_staging_dir);
        let _ = fs::remove_file(&local_backup_tmp_path);
        return Err(format!(
            "Catalog '{}.lrcat' became locked during backup. Backup aborted.",
            catalog_stem
        ));
    }

    if has_lrcat_data && lrcat_data_path.is_dir() {
        for (f_path, orig_len, orig_mod) in &initial_data_fingerprint {
            match fs::metadata(f_path) {
                Ok(current_meta) => {
                    if current_meta.len() != *orig_len || current_meta.modified().ok() != *orig_mod {
                        let _ = fs::remove_dir_all(&temp_staging_dir);
                        let _ = fs::remove_file(&local_backup_tmp_path);
                        return Err(format!(
                            "Data file {:?} was modified during backup stream. Backup aborted to prevent corrupted data.",
                            f_path.file_name().unwrap_or_default()
                        ));
                    }
                }
                Err(_) => {
                    let _ = fs::remove_dir_all(&temp_staging_dir);
                    let _ = fs::remove_file(&local_backup_tmp_path);
                    return Err(format!(
                        "Data file {:?} disappeared during backup stream. Backup aborted.",
                        f_path.file_name().unwrap_or_default()
                    ));
                }
            }
        }
    }

    // Clean up temporary staging files
    drop(_staging_guard);

    // Atomic rename of local archive
    fs::rename(&local_backup_tmp_path, &local_backup_final_path)
        .map_err(|e| format!("Failed to promote local archive: {}", e))?;
    local_tmp_guard.disarm();

    // Write external sidecar checksum
    let sidecar_content = format!("{}  {}\n", blake3_digest, backup_filename);
    fs::write(&local_sidecar_final_path, sidecar_content)
        .map_err(|e| format!("Failed to write local BLAKE3 sidecar: {}", e))?;

    progress_callback(ProgressEvent {
        phase: "LocalComplete".to_string(),
        bytes_processed: compressed_bytes,
        total_bytes: compressed_bytes,
        rate_mb_s: 0.0,
        message: "Local backup committed successfully.".to_string(),
    });

    // 5. Phase 2: Decoupled Remote NAS Replication
    let mut nas_replicated = false;
    let mut nas_backup_path: Option<String> = None;
    let mut warning_message: Option<String> = None;

    if replicate_to_nas {
        progress_callback(ProgressEvent {
            phase: "ReplicatingToNAS".to_string(),
            bytes_processed: 0,
            total_bytes: compressed_bytes,
            rate_mb_s: 0.0,
            message: format!("Replicating archive to NAS ({:?})...", nas_target_root),
        });

        let nas_catalog_dir = Path::new(nas_target_root).join(&catalog_stem);
        match fs::create_dir_all(&nas_catalog_dir) {
            Ok(_) => {
                let nas_tmp_path = nas_catalog_dir.join(format!(".tmp_{}.tar.zst", uuid_v4()));
                let mut nas_tmp_guard = AutoCleanPath::file(nas_tmp_path.clone());
                let nas_final_path = nas_catalog_dir.join(&backup_filename);
                let nas_sidecar_final_path = nas_catalog_dir.join(&sidecar_filename);

                let copy_result = (|| -> Result<(), std::io::Error> {
                    // Copy archive file with high-throughput 256KB buffered stream
                    let mut src_file = std::io::BufReader::with_capacity(256 * 1024, File::open(&local_backup_final_path)?);
                    let mut dest_file = std::io::BufWriter::with_capacity(256 * 1024, File::create(&nas_tmp_path)?);
                    let mut buf = vec![0u8; 256 * 1024];
                    loop {
                        let n = src_file.read(&mut buf)?;
                        if n == 0 {
                            break;
                        }
                        dest_file.write_all(&buf[..n])?;
                    }
                    dest_file.flush()?;
                    let inner_file = dest_file.into_inner()?;
                    inner_file.sync_all()?;
                    drop(inner_file);

                    // Re-read and hash the copied file on the NAS to verify network transit integrity
                    let verify_nas_file = File::open(&nas_tmp_path)?;
                    let mut verify_reader = std::io::BufReader::with_capacity(256 * 1024, verify_nas_file);
                    let mut nas_hasher = blake3::Hasher::new();
                    loop {
                        let n = verify_reader.read(&mut buf)?;
                        if n == 0 {
                            break;
                        }
                        nas_hasher.update(&buf[..n]);
                    }
                    let nas_digest = nas_hasher.finalize().to_hex().to_string();
                    if nas_digest != blake3_digest {
                        return Err(std::io::Error::new(
                            std::io::ErrorKind::InvalidData,
                            format!(
                                "NAS copy BLAKE3 checksum mismatch (network bit rot or partial copy). Expected: {}, Got: {}",
                                blake3_digest, nas_digest
                            ),
                        ));
                    }
                    drop(verify_reader);

                    fs::rename(&nas_tmp_path, &nas_final_path)?;
                    nas_tmp_guard.disarm();

                    // Copy sidecar
                    let sidecar_data = format!("{}  {}\n", blake3_digest, backup_filename);
                    fs::write(&nas_sidecar_final_path, sidecar_data)?;
                    Ok(())
                })();

                match copy_result {
                    Ok(_) => {
                        nas_replicated = true;
                        nas_backup_path = Some(nas_final_path.to_string_lossy().to_string());
                    }
                    Err(e) => {
                        warning_message = Some(format!(
                            "Local backup succeeded, but NAS replication failed: {}. Ensure NAS share is accessible.",
                            e
                        ));
                    }
                }
            }
            Err(e) => {
                warning_message = Some(format!(
                    "Local backup succeeded, but NAS target path {:?} was unreachable ({}). Replication deferred.",
                    nas_catalog_dir, e
                ));
            }
        }
    }

    let elapsed = start_time.elapsed().as_secs_f32();
    let compression_ratio = if uncompressed_bytes > 0 {
        compressed_bytes as f32 / uncompressed_bytes as f32
    } else {
        1.0
    };

    progress_callback(ProgressEvent {
        phase: "Complete".to_string(),
        bytes_processed: compressed_bytes,
        total_bytes: compressed_bytes,
        rate_mb_s: (compressed_bytes as f32 / 1_048_576.0) / elapsed.max(0.01),
        message: "Snapshot operation complete.".to_string(),
    });

    Ok(SnapshotReport {
        catalog_name: catalog_stem,
        local_backup_path: local_backup_final_path.to_string_lossy().to_string(),
        nas_backup_path,
        uncompressed_bytes,
        compressed_bytes,
        compression_ratio,
        duration_seconds: elapsed,
        blake3_hash: blake3_digest,
        nas_replicated,
        warning: warning_message,
    })
}

fn uuid_v4() -> String {
    use std::time::SystemTime;
    let d = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap_or_default();
    format!("{:x}{:x}", d.as_secs(), d.subsec_nanos())
}
