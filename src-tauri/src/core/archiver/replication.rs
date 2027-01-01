use crate::core::io_utils::{atomic_replace_file, read_sidecar_blake3, write_sidecar_atomic};
use crate::core::media::write_nas_media_manifest;
use crate::core::progress::{check_cancelled, map_io_err, ProgressReader};
use crate::core::retention::{evaluate_directory_retention, prune_backup_files};
use crate::core::AutoCleanPath;
use crate::models::{ProgressEvent, ReplicationReport};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::time::Instant;

const STREAM_BUF_SIZE: usize = 1024 * 1024; // 1 MiB chunked streaming buffer

/// Resolves the catalog stem from either an explicit `catalog_name` or a single `.lrcat` file
/// in `catalog_dir`, so checkout lease guardrails apply reliably before snapshot or restore.
pub fn resolve_catalog_stem_for_guard(
    catalog_dir: &str,
    catalog_name: Option<&str>,
) -> Option<String> {
    if let Some(raw) = catalog_name.map(str::trim).filter(|s| !s.is_empty()) {
        return Some(raw.strip_suffix(".lrcat").unwrap_or(raw).to_string());
    }
    let dir = Path::new(catalog_dir);
    let mut stems = Vec::new();
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file() {
                if let Some(ext) = p.extension() {
                    if ext.eq_ignore_ascii_case("lrcat") {
                        if let Some(stem) = p.file_stem().and_then(|s| s.to_str()) {
                            stems.push(stem.to_string());
                        }
                    }
                }
            }
        }
    }
    if stems.len() == 1 {
        stems.into_iter().next()
    } else {
        None
    }
}

#[derive(Debug, Clone, Copy)]
pub struct PostSnapshotHousekeepingOptions<'a> {
    pub catalog_dir: &'a Path,
    pub catalog_name: &'a str,
    pub nas_target: &'a str,
    pub nas_replicated: bool,
    pub nas_photo_root: &'a str,
    pub ssd_photo_root: &'a str,
    pub auto_prune: bool,
    pub retention_count: u32,
    pub context_label: &'a str,
}

/// Shared post-snapshot housekeeping across `create_snapshot`, `prepare_travel_bundle`,
/// and `checkin_catalog`: writes NAS `media_manifest.json` when replicated, clears the
/// directory-size cache, and runs local + NAS auto-pruning when configured.
pub fn post_snapshot_housekeeping(opts: &PostSnapshotHousekeepingOptions<'_>) {
    if opts.nas_replicated
        && (!opts.nas_photo_root.is_empty() || !opts.ssd_photo_root.is_empty())
    {
        let lrcat = opts
            .catalog_dir
            .join(format!("{}.lrcat", opts.catalog_name));
        let nas_catalog_dir = Path::new(opts.nas_target).join(opts.catalog_name);
        if let Err(e) = write_nas_media_manifest(
            opts.catalog_name,
            &lrcat,
            &nas_catalog_dir,
            opts.nas_photo_root,
            opts.ssd_photo_root,
        ) {
            tracing::warn!(
                catalog = %opts.catalog_name,
                context = %opts.context_label,
                error = %e,
                "Failed to write NAS media_manifest.json"
            );
        }
    }

    crate::core::scanner::clear_dir_size_cache();

    if opts.auto_prune {
        let local_backups_dir = opts.catalog_dir.join("Backups");
        if let Ok(ret) = evaluate_directory_retention(
            &local_backups_dir,
            opts.catalog_name,
            opts.retention_count,
            false,
        ) {
            let to_prune: Vec<String> = ret
                .expired_candidates
                .into_iter()
                .map(|c| c.path)
                .collect();
            let _ = prune_backup_files(&to_prune);
        }

        if opts.nas_replicated {
            let nas_catalog_dir = Path::new(opts.nas_target).join(opts.catalog_name);
            if let Ok(ret) = evaluate_directory_retention(
                &nas_catalog_dir,
                opts.catalog_name,
                opts.retention_count,
                true,
            ) {
                let to_prune: Vec<String> = ret
                    .expired_candidates
                    .into_iter()
                    .map(|c| c.path)
                    .collect();
                let _ = prune_backup_files(&to_prune);
            }
        }
    }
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
        let mut reader =
            ProgressReader::new(src_file, archive_size, cancel_flag, |bytes, total, rate| {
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
    let nas_tmp_path = nas_catalog_dir.join(format!(".tmp_{}.tar.zst", uuid::Uuid::new_v4()));
    let mut nas_tmp_guard = AutoCleanPath::file(nas_tmp_path.clone());

    progress_cb(ProgressEvent {
        phase: "ReplicatingToNAS".to_string(),
        bytes_processed: 0,
        total_bytes: archive_size,
        rate_mb_s: 0.0,
        message: format!("Copying {} to NAS...", archive_filename),
    });

    {
        let src_file = File::open(local_archive_path).map_err(|e| {
            format!(
                "Failed to open local archive {:?}: {}",
                local_archive_path, e
            )
        })?;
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

        let dest_raw = File::create(&nas_tmp_path).map_err(|e| {
            format!(
                "Failed to create temporary NAS file {:?}: {}",
                nas_tmp_path, e
            )
        })?;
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
