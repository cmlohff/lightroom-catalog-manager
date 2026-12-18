use crate::core::checkout::{atomic_replace_file, read_sidecar_blake3};
use crate::core::integrity::{
    compact_and_checkpoint_database, is_sqlite_database, verify_database_integrity,
    verify_rocksdb_structure,
};
use crate::core::process::{is_catalog_locked, is_lightroom_running};
use crate::core::progress::{
    check_cancelled, map_io_err, ProgressReader, ProgressWriter, OPERATION_CANCELLED,
};
use crate::core::AutoCleanPath;
use crate::models::{ProgressEvent, ReplicationReport, SnapshotReport};
use chrono::Local;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::Instant;
use walkdir::WalkDir;

const STREAM_BUF_SIZE: usize = 1024 * 1024; // 1 MiB chunked streaming buffer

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

fn write_sidecar_atomic(sidecar_path: &Path, digest: &str, archive_filename: &str) -> Result<(), String> {
    let parent = sidecar_path
        .parent()
        .ok_or_else(|| format!("Invalid sidecar path: {:?}", sidecar_path))?;
    let tmp_path = parent.join(format!(".tmp_b3_{}.tmp", uuid_v4()));
    let mut tmp_guard = AutoCleanPath::file(tmp_path.clone());

    let content = format!("{}  {}\n", digest, archive_filename);
    {
        let mut f = File::create(&tmp_path)
            .map_err(|e| format!("Failed to create temporary sidecar {:?}: {}", tmp_path, e))?;
        f.write_all(content.as_bytes())
            .and_then(|_| f.flush())
            .and_then(|_| f.sync_all())
            .map_err(|e| format!("Failed to write temporary sidecar {:?}: {}", tmp_path, e))?;
    }

    atomic_replace_file(&tmp_path, sidecar_path)
        .map_err(|e| format!("Failed to atomically commit sidecar {:?}: {}", sidecar_path, e))?;
    tmp_guard.disarm();
    Ok(())
}

/// Replicates an existing local `.tar.zst` backup archive to `nas_catalog_dir` with:
/// - local BLAKE3 resolution (using `expected_blake3`, `.blake3` sidecar, or streaming hash)
/// - idempotent short-circuit if the destination archive + matching `.blake3` already exist on NAS
/// - 1 MiB chunked SMB copy with byte-level `ProgressReader` and cooperative cancellation
/// - `flush()` + `sync_all()` + full SMB read-back BLAKE3 verification
/// - atomic promotion of both the archive and its `.blake3` sidecar
pub fn replicate_archive_to_nas<F>(
    local_archive_path: &Path,
    expected_blake3: Option<&str>,
    nas_catalog_dir: &Path,
    cancel_flag: &AtomicBool,
    progress_cb: F,
) -> Result<ReplicationReport, String>
where
    F: Fn(ProgressEvent),
{
    let start_time = Instant::now();
    check_cancelled(cancel_flag)?;

    if !local_archive_path.is_file() {
        return Err(format!(
            "Local backup archive does not exist: {:?}",
            local_archive_path
        ));
    }

    let archive_filename = local_archive_path
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| format!("Invalid local archive filename: {:?}", local_archive_path))?
        .to_string();
    let sidecar_filename = format!("{}.blake3", archive_filename);
    let archive_size = fs::metadata(local_archive_path)
        .map(|m| m.len())
        .unwrap_or(0);

    // 1. Resolve expected BLAKE3 hash (caller-provided -> local sidecar -> compute on the fly)
    let blake3_digest = if let Some(h) = expected_blake3.map(str::trim).filter(|s| !s.is_empty()) {
        h.to_string()
    } else if let Some(sidecar_hash) = read_sidecar_blake3(local_archive_path)? {
        sidecar_hash
    } else {
        progress_cb(ProgressEvent {
            phase: "HashingLocal".to_string(),
            bytes_processed: 0,
            total_bytes: archive_size,
            rate_mb_s: 0.0,
            message: format!("Computing local BLAKE3 checksum for {}...", archive_filename),
        });

        let src_file = File::open(local_archive_path)
            .map_err(|e| format!("Failed to open local archive for hashing: {}", e))?;
        let mut reader = ProgressReader::new(src_file, archive_size, cancel_flag, |bytes, total, rate| {
            progress_cb(ProgressEvent {
                phase: "HashingLocal".to_string(),
                bytes_processed: bytes,
                total_bytes: total,
                rate_mb_s: rate,
                message: format!("Computing local BLAKE3 checksum ({})...", archive_filename),
            });
        });

        let mut hasher = blake3::Hasher::new();
        let mut buf = vec![0u8; STREAM_BUF_SIZE];
        loop {
            let n = reader
                .read(&mut buf)
                .map_err(|e| map_io_err("Failed while hashing local archive", e))?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
        }
        hasher.finalize().to_hex().to_string()
    };

    check_cancelled(cancel_flag)?;

    // 2. Ensure NAS catalog directory exists
    fs::create_dir_all(nas_catalog_dir).map_err(|e| {
        format!(
            "Failed to access NAS catalog directory {:?}: {}",
            nas_catalog_dir, e
        )
    })?;

    let nas_final_path = nas_catalog_dir.join(&archive_filename);
    let nas_sidecar_final_path = nas_catalog_dir.join(&sidecar_filename);

    // 3. Idempotent short-circuit if already synced with matching BLAKE3 sidecar
    if nas_final_path.is_file() {
        if let Ok(Some(existing_nas_hash)) = read_sidecar_blake3(&nas_final_path) {
            if existing_nas_hash == blake3_digest {
                let elapsed = start_time.elapsed().as_secs_f32();
                progress_cb(ProgressEvent {
                    phase: "Complete".to_string(),
                    bytes_processed: archive_size,
                    total_bytes: archive_size,
                    rate_mb_s: 0.0,
                    message: "Archive is already present and BLAKE3-verified on NAS.".to_string(),
                });
                return Ok(ReplicationReport {
                    local_archive_path: local_archive_path.to_string_lossy().to_string(),
                    nas_archive_path: nas_final_path.to_string_lossy().to_string(),
                    blake3_hash: blake3_digest,
                    bytes_copied: 0,
                    already_synced: true,
                    duration_seconds: elapsed,
                });
            }
        }
    }

    // 4. Stream copy to temporary NAS file with AutoCleanPath guard
    let nas_tmp_path = nas_catalog_dir.join(format!(".tmp_{}.tar.zst", uuid_v4()));
    let mut nas_tmp_guard = AutoCleanPath::file(nas_tmp_path.clone());

    progress_cb(ProgressEvent {
        phase: "ReplicatingToNAS".to_string(),
        bytes_processed: 0,
        total_bytes: archive_size,
        rate_mb_s: 0.0,
        message: format!("Copying {} to NAS...", archive_filename),
    });

    {
        let src_file = File::open(local_archive_path)
            .map_err(|e| format!("Failed to open local archive {:?}: {}", local_archive_path, e))?;
        let mut progress_src =
            ProgressReader::new(src_file, archive_size, cancel_flag, |bytes, total, rate| {
                progress_cb(ProgressEvent {
                    phase: "ReplicatingToNAS".to_string(),
                    bytes_processed: bytes,
                    total_bytes: total,
                    rate_mb_s: rate,
                    message: format!("Copying {} to NAS...", archive_filename),
                });
            });

        let dest_raw = File::create(&nas_tmp_path)
            .map_err(|e| format!("Failed to create temporary NAS file {:?}: {}", nas_tmp_path, e))?;
        let mut dest_file = std::io::BufWriter::with_capacity(STREAM_BUF_SIZE, dest_raw);

        let mut buf = vec![0u8; STREAM_BUF_SIZE];
        loop {
            let n = progress_src
                .read(&mut buf)
                .map_err(|e| map_io_err("Failed reading local archive during NAS copy", e))?;
            if n == 0 {
                break;
            }
            check_cancelled(cancel_flag)?;
            dest_file
                .write_all(&buf[..n])
                .map_err(|e| map_io_err("Failed writing to NAS share", e))?;
        }

        dest_file
            .flush()
            .map_err(|e| map_io_err("Failed flushing NAS file", e))?;
        let inner_file = dest_file
            .into_inner()
            .map_err(|e| format!("Failed finalizing NAS write buffer: {}", e))?;
        inner_file
            .sync_all()
            .map_err(|e| map_io_err("Failed syncing NAS file to disk", e))?;
    }

    check_cancelled(cancel_flag)?;

    // 5. Full SMB read-back BLAKE3 verification
    progress_cb(ProgressEvent {
        phase: "VerifyingNAS".to_string(),
        bytes_processed: 0,
        total_bytes: archive_size,
        rate_mb_s: 0.0,
        message: "Verifying NAS copy integrity (BLAKE3 read-back over SMB)...".to_string(),
    });

    let nas_digest = {
        let verify_file = File::open(&nas_tmp_path)
            .map_err(|e| format!("Failed to reopen NAS temp file for verification: {}", e))?;
        let mut verify_reader =
            ProgressReader::new(verify_file, archive_size, cancel_flag, |bytes, total, rate| {
                progress_cb(ProgressEvent {
                    phase: "VerifyingNAS".to_string(),
                    bytes_processed: bytes,
                    total_bytes: total,
                    rate_mb_s: rate,
                    message: "Verifying NAS copy integrity (BLAKE3 read-back over SMB)..."
                        .to_string(),
                });
            });

        let mut nas_hasher = blake3::Hasher::new();
        let mut buf = vec![0u8; STREAM_BUF_SIZE];
        loop {
            let n = verify_reader
                .read(&mut buf)
                .map_err(|e| map_io_err("Failed reading NAS temp file for BLAKE3 check", e))?;
            if n == 0 {
                break;
            }
            nas_hasher.update(&buf[..n]);
        }
        nas_hasher.finalize().to_hex().to_string()
    };

    if nas_digest != blake3_digest {
        return Err(format!(
            "NAS copy BLAKE3 checksum mismatch (network bit rot or partial copy). Expected: {}, Got: {}",
            blake3_digest, nas_digest
        ));
    }

    check_cancelled(cancel_flag)?;

    // 6. Atomically promote archive and write sidecar atomically
    atomic_replace_file(&nas_tmp_path, &nas_final_path)
        .map_err(|e| format!("Failed to promote NAS archive {:?}: {}", nas_final_path, e))?;
    nas_tmp_guard.disarm();

    write_sidecar_atomic(&nas_sidecar_final_path, &blake3_digest, &archive_filename)?;

    let elapsed = start_time.elapsed().as_secs_f32();
    Ok(ReplicationReport {
        local_archive_path: local_archive_path.to_string_lossy().to_string(),
        nas_archive_path: nas_final_path.to_string_lossy().to_string(),
        blake3_hash: blake3_digest,
        bytes_copied: archive_size,
        already_synced: false,
        duration_seconds: elapsed,
    })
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
    let cancel_flag = AtomicBool::new(false);
    execute_snapshot_cancellable(
        catalog_dir_str,
        catalog_name,
        replicate_to_nas,
        nas_target_root,
        compression_level,
        enforce_process_check,
        &cancel_flag,
        progress_callback,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn execute_snapshot_cancellable<F>(
    catalog_dir_str: &str,
    catalog_name: Option<&str>,
    replicate_to_nas: bool,
    nas_target_root: &str,
    compression_level: i32,
    enforce_process_check: bool,
    cancel_flag: &AtomicBool,
    progress_callback: F,
) -> Result<SnapshotReport, String>
where
    F: Fn(ProgressEvent),
{
    let start_time = Instant::now();
    check_cancelled(cancel_flag)?;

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

    check_cancelled(cancel_flag)?;

    // 2. Pre-flight SQLite Integrity Checks
    progress_callback(ProgressEvent {
        phase: "CheckingIntegrity".to_string(),
        bytes_processed: 0,
        total_bytes: 0,
        rate_mb_s: 0.0,
        message: format!("Validating SQLite integrity for {}.lrcat...", catalog_stem),
    });

    verify_database_integrity(&lrcat_path)?;
    check_cancelled(cancel_flag)?;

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

    check_cancelled(cancel_flag)?;

    // 3. Staging and Compacting via VACUUM INTO (indeterminate progress)
    let temp_staging_dir = catalog_dir.join(format!(".tmp_staging_{}", uuid_v4()));
    fs::create_dir_all(&temp_staging_dir).map_err(|e| e.to_string())?;
    let staging_guard = AutoCleanPath::dir(temp_staging_dir.clone());

    progress_callback(ProgressEvent {
        phase: "Compacting".to_string(),
        bytes_processed: 0,
        total_bytes: 0,
        rate_mb_s: 0.0,
        message: "Compacting database pages and integrating WAL journals (VACUUM INTO)...".to_string(),
    });

    let staged_lrcat = temp_staging_dir.join(format!("{}.lrcat", catalog_stem));
    compact_and_checkpoint_database(&lrcat_path, &staged_lrcat)
        .map_err(|e| format!("Database compaction failed: {}", e))?;

    check_cancelled(cancel_flag)?;

    let staged_lrcat_data = temp_staging_dir.join(format!("{}.lrcat-data", catalog_stem));
    if has_lrcat_data {
        if is_lrcat_data_sqlite {
            compact_and_checkpoint_database(&lrcat_data_path, &staged_lrcat_data)
                .map_err(|e| format!("Data database compaction failed: {}", e))?;
        } else if lrcat_data_path.is_file() {
            fs::copy(&lrcat_data_path, &staged_lrcat_data)
                .map_err(|e| format!("Data file copy failed: {}", e))?;
        }
        // Note: If lrcat_data_path is a directory (e.g. RocksDB SST/blob store),
        // we stream it directly into the archive without duplicating multi-gigabyte files to staging.
    }

    check_cancelled(cancel_flag)?;

    // Pre-calculate total uncompressed input bytes before streaming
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

    // 4. Phase 1: Local Archival Stream (with byte-level ProgressWriter + cancellation)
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
        return Err("Adobe Lightroom was launched during backup preparation. Backup aborted to prevent inconsistent catalog state.".to_string());
    }
    if is_catalog_locked(catalog_dir, &catalog_stem) {
        return Err(format!(
            "Catalog '{}.lrcat' became locked during preparation. Ensure Lightroom is closed.",
            catalog_stem
        ));
    }

    check_cancelled(cancel_flag)?;

    let hashing_writer = HashingWriter::new(local_file);
    let mut zstd_encoder = zstd::stream::Encoder::new(hashing_writer, compression_level)
        .map_err(|e| format!("Failed to initialize zstd encoder: {}", e))?;

    // Enable multithreading for large compression tasks
    let workers = std::thread::available_parallelism()
        .map(|n| (n.get() as u32).clamp(1, 8))
        .unwrap_or(2);
    let _ = zstd_encoder.multithread(workers);

    let progress_writer = ProgressWriter::new(
        zstd_encoder,
        uncompressed_bytes,
        cancel_flag,
        |bytes, total, rate| {
            progress_callback(ProgressEvent {
                phase: "Compressing".to_string(),
                bytes_processed: if total > 0 { bytes.min(total) } else { bytes },
                total_bytes: total,
                rate_mb_s: rate,
                message: format!("Compressing Zstandard archive (level {})...", compression_level),
            });
        },
    );

    let mut tar_builder = tar::Builder::new(progress_writer);

    // Append staged .lrcat
    {
        let mut f = File::open(&staged_lrcat).map_err(|e| e.to_string())?;
        tar_builder
            .append_file(format!("catalog/{}.lrcat", catalog_stem), &mut f)
            .map_err(|e| map_io_err("Failed to pack .lrcat", e))?;
    }

    // Append .lrcat-data if present
    if has_lrcat_data {
        if lrcat_data_path.is_dir() {
            tar_builder
                .append_dir_all(format!("catalog/{}.lrcat-data", catalog_stem), &lrcat_data_path)
                .map_err(|e| map_io_err("Failed to pack .lrcat-data directory", e))?;
        } else if staged_lrcat_data.exists() {
            let mut f = File::open(&staged_lrcat_data).map_err(|e| e.to_string())?;
            tar_builder
                .append_file(format!("catalog/{}.lrcat-data", catalog_stem), &mut f)
                .map_err(|e| map_io_err("Failed to pack .lrcat-data", e))?;
        }
    }

    // Append presets if present
    if has_presets {
        tar_builder
            .append_dir_all("settings", &presets_dir)
            .map_err(|e| map_io_err("Failed to pack Lightroom Settings", e))?;
    }

    // Finish tar, emit final progress, and flush zstd encoder
    let progress_writer = tar_builder
        .into_inner()
        .map_err(|e| map_io_err("Failed to finish tar archive", e))?;

    let zstd_encoder = progress_writer.into_inner();

    let hashing_writer = zstd_encoder
        .finish()
        .map_err(|e| map_io_err("Failed to finalize zstd stream", e))?;

    let (mut local_file, blake3_digest, compressed_bytes) = hashing_writer.finalize();

    // Ensure physical disk write
    local_file
        .flush()
        .and_then(|_| local_file.sync_all())
        .map_err(|e| format!("Failed to sync local archive to disk: {}", e))?;

    drop(local_file);

    check_cancelled(cancel_flag)?;

    // Verify process state and detect any mid-stream mutations to .lrcat-data directory
    if enforce_process_check && is_lightroom_running() {
        return Err("Adobe Lightroom was launched while writing the backup archive. Backup aborted to prevent corrupted snapshot.".to_string());
    }

    if is_catalog_locked(catalog_dir, &catalog_stem) {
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
                        return Err(format!(
                            "Data file {:?} was modified during backup stream. Backup aborted to prevent corrupted data.",
                            f_path.file_name().unwrap_or_default()
                        ));
                    }
                }
                Err(_) => {
                    return Err(format!(
                        "Data file {:?} disappeared during backup stream. Backup aborted.",
                        f_path.file_name().unwrap_or_default()
                    ));
                }
            }
        }
    }

    // Clean up temporary staging files
    drop(staging_guard);

    // Atomic rename of local archive
    fs::rename(&local_backup_tmp_path, &local_backup_final_path)
        .map_err(|e| format!("Failed to promote local archive: {}", e))?;
    local_tmp_guard.disarm();

    // Write external sidecar checksum atomically
    write_sidecar_atomic(&local_sidecar_final_path, &blake3_digest, &backup_filename)?;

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
        check_cancelled(cancel_flag)?;
        let nas_catalog_dir = Path::new(nas_target_root).join(&catalog_stem);
        match replicate_archive_to_nas(
            &local_backup_final_path,
            Some(&blake3_digest),
            &nas_catalog_dir,
            cancel_flag,
            &progress_callback,
        ) {
            Ok(rep) => {
                nas_replicated = true;
                nas_backup_path = Some(rep.nas_archive_path);
            }
            Err(e) if e == OPERATION_CANCELLED => {
                return Err(OPERATION_CANCELLED.to_string());
            }
            Err(e) => {
                tracing::warn!(
                    catalog = %catalog_stem,
                    nas_dir = %nas_catalog_dir.display(),
                    error = %e,
                    "Local snapshot succeeded but NAS replication failed"
                );
                warning_message = Some(format!(
                    "Local backup succeeded, but NAS replication failed: {}. Ensure NAS share is accessible.",
                    e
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
    uuid::Uuid::new_v4().to_string()
}
