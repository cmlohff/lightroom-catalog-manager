use crate::core::io_utils::{
    atomic_replace_file, read_sidecar_blake3, sidecar_path_for, write_sidecar_atomic, HashingWriter,
};
use crate::core::progress::{check_cancelled, map_io_err, ProgressReader, ProgressWriter};
use crate::core::AutoCleanPath;
use crate::models::{ProgressEvent, SmartPreviewsBundleReport};
use chrono::Local;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use walkdir::WalkDir;

pub fn smart_previews_archive_name(catalog_stem: &str) -> String {
    format!("{}_smart_previews.tar.zst", catalog_stem)
}

pub fn smart_previews_dir_name(catalog_stem: &str) -> String {
    format!("{} Smart Previews.lrdata", catalog_stem)
}

/// Bundles `<catalog_dir>\<catalog_stem> Smart Previews.lrdata` into a separate Zstd level 1
/// travel archive on the NAS (`<catalog_stem>_smart_previews.tar.zst` + `.blake3`),
/// verified by full read-back over SMB before atomic replacement.
pub fn bundle_smart_previews<F>(
    catalog_dir: &Path,
    catalog_stem: &str,
    nas_catalog_dir: &Path,
    progress_cb: F,
) -> Result<SmartPreviewsBundleReport, String>
where
    F: Fn(ProgressEvent),
{
    let cancel_flag = AtomicBool::new(false);
    bundle_smart_previews_cancellable(
        catalog_dir,
        catalog_stem,
        nas_catalog_dir,
        &cancel_flag,
        progress_cb,
    )
}

pub fn bundle_smart_previews_cancellable<F>(
    catalog_dir: &Path,
    catalog_stem: &str,
    nas_catalog_dir: &Path,
    cancel_flag: &AtomicBool,
    progress_cb: F,
) -> Result<SmartPreviewsBundleReport, String>
where
    F: Fn(ProgressEvent),
{
    check_cancelled(cancel_flag)?;
    let sp_dir_name = smart_previews_dir_name(catalog_stem);
    let sp_dir = catalog_dir.join(&sp_dir_name);
    if !sp_dir.is_dir() {
        return Err(format!(
            "Smart Previews folder '{}' not found in {:?}",
            sp_dir_name, catalog_dir
        ));
    }

    let total_sp_bytes: u64 = WalkDir::new(&sp_dir)
        .into_iter()
        .flatten()
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| e.metadata().ok())
        .map(|m| m.len())
        .sum();

    fs::create_dir_all(nas_catalog_dir).map_err(|e| {
        format!(
            "Failed to access NAS catalog directory {:?}: {}",
            nas_catalog_dir, e
        )
    })?;

    let archive_name = smart_previews_archive_name(catalog_stem);
    let final_archive_path = nas_catalog_dir.join(&archive_name);
    let final_sidecar_path = sidecar_path_for(&final_archive_path);

    let tmp_path = nas_catalog_dir.join(format!(".tmp_sp_{}.tar.zst", uuid::Uuid::new_v4()));
    let mut tmp_guard = AutoCleanPath::file(tmp_path.clone());

    progress_cb(ProgressEvent {
        phase: "BundlingSmartPreviews".to_string(),
        bytes_processed: 0,
        total_bytes: total_sp_bytes,
        rate_mb_s: 0.0,
        message: format!("Bundling {} to NAS (Zstd level 1)...", sp_dir_name),
    });

    let tmp_file = File::create(&tmp_path).map_err(|e| {
        format!(
            "Failed to create temporary Smart Previews archive {:?}: {}",
            tmp_path, e
        )
    })?;

    let hashing_writer = HashingWriter::new(tmp_file);
    let mut zstd_encoder = zstd::stream::Encoder::new(hashing_writer, 1)
        .map_err(|e| format!("Failed to initialize zstd encoder for Smart Previews: {}", e))?;

    let workers = std::thread::available_parallelism()
        .map(|n| (n.get() as u32).clamp(1, 8))
        .unwrap_or(2);
    let _ = zstd_encoder.multithread(workers);

    let progress_writer = ProgressWriter::new(
        zstd_encoder,
        total_sp_bytes,
        cancel_flag,
        |bytes, total, rate| {
            progress_cb(ProgressEvent {
                phase: "BundlingSmartPreviews".to_string(),
                bytes_processed: if total > 0 { bytes.min(total) } else { bytes },
                total_bytes: total,
                rate_mb_s: rate,
                message: format!("Bundling {} to NAS (Zstd level 1)...", sp_dir_name),
            });
        },
    );

    let mut tar_builder = tar::Builder::new(progress_writer);
    tar_builder
        .append_dir_all(&sp_dir_name, &sp_dir)
        .map_err(|e| map_io_err("Failed to pack Smart Previews directory", e))?;

    let progress_writer = tar_builder
        .into_inner()
        .map_err(|e| map_io_err("Failed to finalize Smart Previews tar stream", e))?;

    let zstd_encoder = progress_writer.into_inner();

    let hashing_writer = zstd_encoder
        .finish()
        .map_err(|e| map_io_err("Failed to finalize Smart Previews zstd stream", e))?;

    let (mut tmp_file, expected_hash, compressed_bytes) = hashing_writer.finalize();
    tmp_file
        .flush()
        .and_then(|_| tmp_file.sync_all())
        .map_err(|e| format!("Failed to sync Smart Previews archive to NAS: {}", e))?;
    drop(tmp_file);

    check_cancelled(cancel_flag)?;

    progress_cb(ProgressEvent {
        phase: "VerifyingSmartPreviews".to_string(),
        bytes_processed: 0,
        total_bytes: compressed_bytes,
        rate_mb_s: 0.0,
        message: "Verifying Smart Previews bundle over SMB (BLAKE3 read-back)...".to_string(),
    });

    let readback_hash = {
        let f = File::open(&tmp_path).map_err(|e| {
            format!(
                "Failed to reopen Smart Previews archive for verification: {}",
                e
            )
        })?;
        let mut reader = ProgressReader::new(f, compressed_bytes, cancel_flag, |bytes, total, rate| {
            progress_cb(ProgressEvent {
                phase: "VerifyingSmartPreviews".to_string(),
                bytes_processed: bytes,
                total_bytes: total,
                rate_mb_s: rate,
                message: "Verifying Smart Previews bundle over SMB (BLAKE3 read-back)..."
                    .to_string(),
            });
        });
        let mut hasher = blake3::Hasher::new();
        let mut buf = vec![0u8; 1024 * 1024];
        loop {
            let n = reader
                .read(&mut buf)
                .map_err(|e| map_io_err("Failed verifying Smart Previews archive", e))?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
        }
        hasher.finalize().to_hex().to_string()
    };

    if readback_hash != expected_hash {
        return Err(format!(
            "Smart Previews NAS read-back BLAKE3 mismatch! Expected: {}, Got: {}",
            expected_hash, readback_hash
        ));
    }

    check_cancelled(cancel_flag)?;

    atomic_replace_file(&tmp_path, &final_archive_path)
        .map_err(|e| format!("Failed to promote Smart Previews archive on NAS: {}", e))?;
    tmp_guard.disarm();

    write_sidecar_atomic(&final_sidecar_path, &expected_hash, &archive_name)?;

    Ok(SmartPreviewsBundleReport {
        filename: archive_name,
        path: final_archive_path.to_string_lossy().to_string(),
        compressed_bytes,
        blake3_hash: expected_hash,
    })
}

/// Extracts a verified Smart Previews travel bundle from the NAS into `catalog_dir`,
/// quarantining any existing `*Smart Previews.lrdata` directory before promotion.
pub fn extract_smart_previews<F>(
    nas_sp_archive: &Path,
    catalog_dir: &Path,
    progress_cb: F,
) -> Result<PathBuf, String>
where
    F: Fn(ProgressEvent),
{
    let cancel_flag = AtomicBool::new(false);
    extract_smart_previews_cancellable(nas_sp_archive, catalog_dir, &cancel_flag, progress_cb)
}

pub fn extract_smart_previews_cancellable<F>(
    nas_sp_archive: &Path,
    catalog_dir: &Path,
    cancel_flag: &AtomicBool,
    progress_cb: F,
) -> Result<PathBuf, String>
where
    F: Fn(ProgressEvent),
{
    check_cancelled(cancel_flag)?;
    if !nas_sp_archive.is_file() {
        return Err(format!(
            "Smart Previews archive does not exist on NAS: {:?}",
            nas_sp_archive
        ));
    }

    let archive_size = fs::metadata(nas_sp_archive).map(|m| m.len()).unwrap_or(0);

    progress_cb(ProgressEvent {
        phase: "VerifyingSmartPreviews".to_string(),
        bytes_processed: 0,
        total_bytes: archive_size,
        rate_mb_s: 0.0,
        message: "Verifying Smart Previews bundle BLAKE3 checksum...".to_string(),
    });

    let expected_hash = read_sidecar_blake3(nas_sp_archive)?.ok_or_else(|| {
        format!(
            "Missing .blake3 sidecar for Smart Previews archive {:?}",
            nas_sp_archive
        )
    })?;

    let actual_hash = {
        let f = File::open(nas_sp_archive)
            .map_err(|e| format!("Failed to open Smart Previews archive for hashing: {}", e))?;
        let mut reader = ProgressReader::new(f, archive_size, cancel_flag, |bytes, total, rate| {
            progress_cb(ProgressEvent {
                phase: "VerifyingSmartPreviews".to_string(),
                bytes_processed: bytes,
                total_bytes: total,
                rate_mb_s: rate,
                message: "Verifying Smart Previews bundle BLAKE3 checksum...".to_string(),
            });
        });
        let mut hasher = blake3::Hasher::new();
        let mut buf = vec![0u8; 1024 * 1024];
        loop {
            let n = reader
                .read(&mut buf)
                .map_err(|e| map_io_err("Failed hashing Smart Previews archive", e))?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
        }
        hasher.finalize().to_hex().to_string()
    };

    if actual_hash != expected_hash {
        return Err(format!(
            "Smart Previews archive BLAKE3 checksum mismatch!\nExpected: {}\nActual:   {}",
            expected_hash, actual_hash
        ));
    }

    check_cancelled(cancel_flag)?;

    let temp_staging_dir = catalog_dir.join(format!(".tmp_sp_restore_{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&temp_staging_dir).map_err(|e| e.to_string())?;
    let _staging_guard = AutoCleanPath::dir(temp_staging_dir.clone());

    progress_cb(ProgressEvent {
        phase: "ExtractingSmartPreviews".to_string(),
        bytes_processed: 0,
        total_bytes: archive_size,
        rate_mb_s: 0.0,
        message: "Extracting Smart Previews travel bundle...".to_string(),
    });

    let archive_file = File::open(nas_sp_archive)
        .map_err(|e| format!("Failed to open Smart Previews archive: {}", e))?;
    let buf_reader = std::io::BufReader::with_capacity(256 * 1024, archive_file);
    let progress_reader =
        ProgressReader::new(buf_reader, archive_size, cancel_flag, |bytes, total, rate| {
            progress_cb(ProgressEvent {
                phase: "ExtractingSmartPreviews".to_string(),
                bytes_processed: bytes,
                total_bytes: total,
                rate_mb_s: rate,
                message: "Extracting Smart Previews travel bundle...".to_string(),
            });
        });
    let zstd_decoder = zstd::stream::Decoder::new(progress_reader)
        .map_err(|e| map_io_err("Failed to initialize zstd decoder for Smart Previews", e))?;
    let mut tar_archive = tar::Archive::new(zstd_decoder);
    tar_archive
        .unpack(&temp_staging_dir)
        .map_err(|e| map_io_err("Failed to extract Smart Previews tar archive", e))?;

    check_cancelled(cancel_flag)?;

    let mut extracted_sp_dir: Option<PathBuf> = None;
    for entry in fs::read_dir(&temp_staging_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let p = entry.path();
        if p.is_dir() {
            if let Some(name) = p.file_name().and_then(|s| s.to_str()) {
                if name.ends_with("Smart Previews.lrdata") {
                    extracted_sp_dir = Some(p);
                    break;
                }
            }
        }
    }

    let staged_sp_dir = extracted_sp_dir.ok_or_else(|| {
        "No '*Smart Previews.lrdata' directory found inside the Smart Previews archive.".to_string()
    })?;

    let sp_folder_name = staged_sp_dir
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "Invalid Smart Previews directory name".to_string())?
        .to_string();

    let target_sp_dir = catalog_dir.join(&sp_folder_name);
    let timestamp_str = Local::now().format("%Y%m%d_%H%M%S").to_string();
    let mut quarantined_sp: Option<(PathBuf, PathBuf)> = None;

    if target_sp_dir.exists() {
        let q_path = catalog_dir.join(format!("{}.quarantined_{}", sp_folder_name, timestamp_str));
        fs::rename(&target_sp_dir, &q_path).map_err(|e| {
            format!("Failed to quarantine existing Smart Previews folder: {}", e)
        })?;
        quarantined_sp = Some((q_path, target_sp_dir.clone()));
    }

    if let Err(e) = fs::rename(&staged_sp_dir, &target_sp_dir) {
        if let Some((q_path, orig_path)) = quarantined_sp {
            let _ = fs::rename(&q_path, &orig_path);
        }
        return Err(format!(
            "Failed to promote extracted Smart Previews folder: {}",
            e
        ));
    }

    Ok(target_sp_dir)
}
