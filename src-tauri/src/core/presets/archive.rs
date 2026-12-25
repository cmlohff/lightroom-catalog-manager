use super::allowlist::{is_key_in_allowlist, resolve_staged_path};
use super::STREAM_BUF_SIZE;
use crate::core::io_utils::{
    atomic_replace_file, sidecar_path_for, write_sidecar_atomic, HashingWriter,
};
use crate::core::progress::{check_cancelled, map_io_err, ProgressReader, ProgressWriter};
use crate::core::AutoCleanPath;
use crate::models::ProgressEvent;
use chrono::{Local, NaiveDateTime};
use std::fs::{self, File};
use std::io::{BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;

pub(crate) fn write_archive_sidecar(
    archive_path: &Path,
    digest: &str,
    filename: &str,
) -> Result<(), String> {
    let sidecar_path = sidecar_path_for(archive_path);
    write_sidecar_atomic(&sidecar_path, digest, filename)
}

pub(crate) fn unique_timestamped_archive_name(dir: &Path, prefix: &str) -> String {
    let ts = Local::now().format("%Y-%m-%d_%H%M%S").to_string();
    let ts_dt = NaiveDateTime::parse_from_str(&ts, "%Y-%m-%d_%H%M%S").ok();
    let mut max_seq: Option<u32> = None;
    if let (Some(target_dt), Ok(entries)) = (ts_dt, fs::read_dir(dir)) {
        for entry in entries.flatten() {
            if let Some(fname) = entry.file_name().to_str() {
                if let Some((dt, seq)) = parse_presets_archive_timestamp(fname, prefix) {
                    if dt == target_dt {
                        max_seq = Some(max_seq.map_or(seq, |m| m.max(seq)));
                    }
                }
            }
        }
    }
    match max_seq {
        None => format!("{}_{}.tar.zst", prefix, ts),
        Some(seq) => match seq.checked_add(1) {
            Some(next) => format!("{}_{}_{:02}.tar.zst", prefix, ts, next),
            None => format!("{}_{}_{}.tar.zst", prefix, ts, uuid::Uuid::new_v4()),
        },
    }
}

pub(crate) fn parse_presets_archive_timestamp(
    filename: &str,
    prefix: &str,
) -> Option<(NaiveDateTime, u32)> {
    let expected_prefix = format!("{}_", prefix);
    let inner = filename
        .strip_prefix(&expected_prefix)?
        .strip_suffix(".tar.zst")?;
    if inner.len() == 17 {
        let dt = NaiveDateTime::parse_from_str(inner, "%Y-%m-%d_%H%M%S").ok()?;
        Some((dt, 0))
    } else if inner.len() >= 19 && inner.as_bytes()[17] == b'_' {
        let dt = NaiveDateTime::parse_from_str(&inner[..17], "%Y-%m-%d_%H%M%S").ok()?;
        let seq = inner[18..].parse::<u32>().ok()?;
        Some((dt, seq))
    } else {
        None
    }
}

pub(crate) fn prune_versioned_archives(
    dir: &Path,
    prefix: &str,
    retention_count: usize,
    protected_filename: Option<&str>,
) -> Vec<String> {
    if !dir.is_dir() {
        return Vec::new();
    }
    let keep = retention_count.max(1);
    let mut archives: Vec<((NaiveDateTime, u32), String, PathBuf)> = Vec::new();

    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            if let Some(fname) = path.file_name().and_then(|s| s.to_str()) {
                if let Some(key) = parse_presets_archive_timestamp(fname, prefix) {
                    archives.push((key, fname.to_string(), path));
                }
            }
        }
    }

    archives.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));

    let mut pruned = Vec::new();
    for (idx, (_, fname, path)) in archives.into_iter().enumerate() {
        if idx < keep {
            continue;
        }
        if protected_filename == Some(fname.as_str()) {
            continue;
        }
        match fs::remove_file(&path) {
            Ok(()) => {
                let sidecar = sidecar_path_for(&path);
                let _ = fs::remove_file(sidecar);
                pruned.push(fname);
            }
            Err(e) => {
                tracing::warn!(
                    path = %path.display(),
                    error = %e,
                    "Failed to prune expired presets archive"
                );
            }
        }
    }

    pruned
}

pub(crate) struct TarZstWriteOptions<'a> {
    pub(crate) dest_tmp_path: &'a Path,
    pub(crate) files: &'a [(String, PathBuf)],
    pub(crate) total_bytes: u64,
    pub(crate) compression_level: i32,
    pub(crate) phase: &'a str,
    pub(crate) message: &'a str,
    pub(crate) cancel_flag: &'a AtomicBool,
}

pub(crate) fn write_tar_zst_files<F>(
    opts: TarZstWriteOptions<'_>,
    progress_cb: &F,
) -> Result<(String, u64), String>
where
    F: Fn(ProgressEvent),
{
    let TarZstWriteOptions {
        dest_tmp_path,
        files,
        total_bytes,
        compression_level,
        phase,
        message,
        cancel_flag,
    } = opts;
    let raw_file = File::create(dest_tmp_path).map_err(|e| {
        format!(
            "Failed to create temporary archive {:?}: {}",
            dest_tmp_path, e
        )
    })?;
    let buf_writer = BufWriter::with_capacity(STREAM_BUF_SIZE, raw_file);
    let hashing_writer = HashingWriter::new(buf_writer);
    let level = compression_level.clamp(1, 19);
    let mut zstd_encoder = zstd::stream::Encoder::new(hashing_writer, level)
        .map_err(|e| format!("Failed to initialize zstd encoder: {}", e))?;

    let workers = std::thread::available_parallelism()
        .map(|n| (n.get() as u32).clamp(1, 8))
        .unwrap_or(2);
    let _ = zstd_encoder.multithread(workers);

    let progress_writer =
        ProgressWriter::new(zstd_encoder, total_bytes, cancel_flag, |bytes, total, rate| {
            progress_cb(ProgressEvent {
                phase: phase.to_string(),
                bytes_processed: if total > 0 { bytes.min(total) } else { bytes },
                total_bytes: total,
                rate_mb_s: rate,
                message: message.to_string(),
            });
        });

    let mut tar_builder = tar::Builder::new(progress_writer);
    for (posix_key, src_path) in files {
        check_cancelled(cancel_flag)?;
        let mut f = File::open(src_path)
            .map_err(|e| format!("Failed to open {:?} for archiving: {}", src_path, e))?;
        tar_builder
            .append_file(posix_key, &mut f)
            .map_err(|e| map_io_err(&format!("Failed to pack '{}'", posix_key), e))?;
    }

    let progress_writer = tar_builder
        .into_inner()
        .map_err(|e| map_io_err("Failed to finalize presets tar archive", e))?;
    let zstd_encoder = progress_writer.into_inner();
    let hashing_writer = zstd_encoder
        .finish()
        .map_err(|e| map_io_err("Failed to finalize presets zstd stream", e))?;
    let (mut buf_writer, digest, compressed_bytes) = hashing_writer.finalize();

    buf_writer
        .flush()
        .map_err(|e| map_io_err("Failed flushing presets archive", e))?;
    let inner_file = buf_writer
        .into_inner()
        .map_err(|e| format!("Failed finalizing presets archive write buffer: {}", e))?;
    inner_file
        .sync_all()
        .map_err(|e| map_io_err("Failed syncing presets archive to disk", e))?;

    Ok((digest, compressed_bytes))
}

pub(crate) fn verify_archive_blake3<F>(
    archive_path: &Path,
    expected_hash: &str,
    phase: &str,
    message: &str,
    cancel_flag: &AtomicBool,
    progress_cb: &F,
) -> Result<(), String>
where
    F: Fn(ProgressEvent),
{
    let size = fs::metadata(archive_path).map(|m| m.len()).unwrap_or(0);
    progress_cb(ProgressEvent {
        phase: phase.to_string(),
        bytes_processed: 0,
        total_bytes: size,
        rate_mb_s: 0.0,
        message: message.to_string(),
    });

    let actual_hash = {
        let f = File::open(archive_path).map_err(|e| {
            format!(
                "Failed to open archive {:?} for verification: {}",
                archive_path, e
            )
        })?;
        let mut reader = ProgressReader::new(f, size, cancel_flag, |bytes, total, rate| {
            progress_cb(ProgressEvent {
                phase: phase.to_string(),
                bytes_processed: bytes,
                total_bytes: total,
                rate_mb_s: rate,
                message: message.to_string(),
            });
        });
        let mut hasher = blake3::Hasher::new();
        let mut buf = vec![0u8; STREAM_BUF_SIZE];
        loop {
            let n = reader
                .read(&mut buf)
                .map_err(|e| map_io_err("Failed reading archive for BLAKE3 verification", e))?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
        }
        hasher.finalize().to_hex().to_string()
    };

    if actual_hash != expected_hash {
        return Err(format!(
            "Presets archive BLAKE3 checksum mismatch! Expected: {}, Actual: {}",
            expected_hash, actual_hash
        ));
    }

    Ok(())
}

pub(crate) fn extract_allowlisted_archive<F>(
    archive_path: &Path,
    staging_dir: &Path,
    allow_modules: bool,
    cancel_flag: &AtomicBool,
    progress_cb: &F,
) -> Result<Vec<String>, String>
where
    F: Fn(ProgressEvent),
{
    let archive_size = fs::metadata(archive_path).map(|m| m.len()).unwrap_or(0);
    progress_cb(ProgressEvent {
        phase: "Extracting".to_string(),
        bytes_processed: 0,
        total_bytes: archive_size,
        rate_mb_s: 0.0,
        message: "Extracting global presets archive to staging area...".to_string(),
    });

    let archive_file = File::open(archive_path)
        .map_err(|e| format!("Failed to open presets archive {:?}: {}", archive_path, e))?;
    let buf_reader = std::io::BufReader::with_capacity(256 * 1024, archive_file);
    let progress_reader =
        ProgressReader::new(buf_reader, archive_size, cancel_flag, |bytes, total, rate| {
            progress_cb(ProgressEvent {
                phase: "Extracting".to_string(),
                bytes_processed: bytes,
                total_bytes: total,
                rate_mb_s: rate,
                message: "Extracting global presets archive to staging area...".to_string(),
            });
        });

    let zstd_decoder = zstd::stream::Decoder::new(progress_reader)
        .map_err(|e| map_io_err("Failed to initialize zstd decoder for presets archive", e))?;
    let mut tar_archive = tar::Archive::new(zstd_decoder);

    let mut extracted_keys = Vec::new();
    let entries = tar_archive
        .entries()
        .map_err(|e| map_io_err("Failed reading presets tar archive entries", e))?;

    for entry_res in entries {
        check_cancelled(cancel_flag)?;
        let mut entry =
            entry_res.map_err(|e| map_io_err("Failed reading tar entry header", e))?;
        if !entry.header().entry_type().is_file() {
            continue;
        }
        let raw_path = entry
            .path()
            .map_err(|e| format!("Failed reading tar entry path: {}", e))?;
        let key = raw_path.to_string_lossy().replace('\\', "/");

        if !is_key_in_allowlist(&key, allow_modules) {
            continue;
        }

        let target_path = resolve_staged_path(staging_dir, &key, allow_modules)?;
        if let Some(parent) = target_path.parent() {
            fs::create_dir_all(parent).map_err(|e| {
                format!("Failed creating staging directory {:?}: {}", parent, e)
            })?;
        }
        let mut out_file = File::create(&target_path)
            .map_err(|e| format!("Failed creating staged file {:?}: {}", target_path, e))?;
        std::io::copy(&mut entry, &mut out_file)
            .map_err(|e| map_io_err(&format!("Failed extracting '{}'", key), e))?;
        out_file
            .flush()
            .map_err(|e| map_io_err(&format!("Failed flushing staged file '{}'", key), e))?;
        extracted_keys.push(key);
    }

    Ok(extracted_keys)
}

pub(crate) fn atomic_copy_file(src: &Path, dest: &Path) -> Result<(), String> {
    let parent = dest
        .parent()
        .ok_or_else(|| format!("Invalid destination file path: {:?}", dest))?;
    fs::create_dir_all(parent)
        .map_err(|e| format!("Failed to create destination directory {:?}: {}", parent, e))?;

    let tmp_path = parent.join(format!(".tmp_preset_{}.tmp", uuid::Uuid::new_v4()));
    let mut tmp_guard = AutoCleanPath::file(tmp_path.clone());

    {
        let mut src_f = File::open(src)
            .map_err(|e| format!("Failed to open staged preset {:?}: {}", src, e))?;
        let mut dst_f = File::create(&tmp_path)
            .map_err(|e| format!("Failed to create temp preset file {:?}: {}", tmp_path, e))?;
        std::io::copy(&mut src_f, &mut dst_f)
            .map_err(|e| format!("Failed copying preset to {:?}: {}", tmp_path, e))?;
        dst_f
            .flush()
            .and_then(|_| dst_f.sync_all())
            .map_err(|e| format!("Failed syncing temp preset file {:?}: {}", tmp_path, e))?;
    }

    atomic_replace_file(&tmp_path, dest)
        .map_err(|e| format!("Failed committing preset file {:?}: {}", dest, e))?;
    tmp_guard.disarm();
    Ok(())
}
