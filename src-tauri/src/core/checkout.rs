use crate::core::archiver::execute_snapshot_cancellable;
use crate::core::process::{is_catalog_locked, is_lightroom_running};
use crate::core::progress::{
    check_cancelled, map_io_err, ProgressReader, ProgressWriter,
};
use crate::core::restorer::execute_restore_cancellable;
use crate::core::retention::{matches_catalog_backup_filename, parse_backup_timestamp};
use crate::core::AutoCleanPath;
use crate::models::{
    CheckinConflictReport, CheckinReport, CheckoutLease, CheckoutReport, LastCheckin,
    LocalSyncState, ProgressEvent, PullCheckinReport, SmartPreviewsBundleReport,
};
use chrono::{Local, NaiveDateTime, Utc};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use walkdir::WalkDir;

pub const LEASE_FILENAME: &str = "checkout_lease.json";
pub const LAST_CHECKIN_FILENAME: &str = "last_checkin.json";
pub const LOCAL_SYNC_STATE_FILENAME: &str = ".lcm_sync_state.json";

pub fn smart_previews_archive_name(catalog_stem: &str) -> String {
    format!("{}_smart_previews.tar.zst", catalog_stem)
}

pub fn smart_previews_dir_name(catalog_stem: &str) -> String {
    format!("{} Smart Previews.lrdata", catalog_stem)
}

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

/// Atomically replaces `dest` with `src`, working reliably on Windows NTFS and SMB shares
/// where `std::fs::rename` fails if `dest` already exists.
pub fn atomic_replace_file(src: &Path, dest: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;

        const MOVEFILE_REPLACE_EXISTING: u32 = 0x1;
        const MOVEFILE_WRITE_THROUGH: u32 = 0x8;

        extern "system" {
            fn MoveFileExW(
                lpExistingFileName: *const u16,
                lpNewFileName: *const u16,
                dwFlags: u32,
            ) -> i32;
        }

        fn to_wide(s: &OsStr) -> Vec<u16> {
            s.encode_wide().chain(Some(0)).collect()
        }

        let src_wide = to_wide(src.as_os_str());
        let dest_wide = to_wide(dest.as_os_str());
        let ok = unsafe {
            MoveFileExW(
                src_wide.as_ptr(),
                dest_wide.as_ptr(),
                MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
            )
        };
        if ok != 0 {
            Ok(())
        } else {
            Err(std::io::Error::last_os_error())
        }
    }

    #[cfg(not(windows))]
    {
        fs::rename(src, dest)
    }
}

pub fn write_json_atomic<T: serde::Serialize>(dest: &Path, value: &T) -> Result<(), String> {
    let parent = dest
        .parent()
        .ok_or_else(|| format!("Invalid destination path: {:?}", dest))?;
    fs::create_dir_all(parent).map_err(|e| format!("Failed to create directory {:?}: {}", parent, e))?;

    let tmp_path = parent.join(format!(".tmp_json_{}.tmp", uuid::Uuid::new_v4()));
    let mut tmp_guard = AutoCleanPath::file(tmp_path.clone());

    let json = serde_json::to_string_pretty(value)
        .map_err(|e| format!("Failed to serialize JSON: {}", e))?;

    {
        let mut f = File::create(&tmp_path)
            .map_err(|e| format!("Failed to create temp file {:?}: {}", tmp_path, e))?;
        f.write_all(json.as_bytes())
            .map_err(|e| format!("Failed to write temp file {:?}: {}", tmp_path, e))?;
        f.flush()
            .and_then(|_| f.sync_all())
            .map_err(|e| format!("Failed to sync temp file {:?}: {}", tmp_path, e))?;
    }

    atomic_replace_file(&tmp_path, dest)
        .map_err(|e| format!("Failed to atomically commit {:?}: {}", dest, e))?;
    tmp_guard.disarm();
    Ok(())
}

pub fn write_text_atomic(dest: &Path, content: &str) -> Result<(), String> {
    let parent = dest
        .parent()
        .ok_or_else(|| format!("Invalid destination path: {:?}", dest))?;
    fs::create_dir_all(parent).map_err(|e| format!("Failed to create directory {:?}: {}", parent, e))?;

    let tmp_path = parent.join(format!(".tmp_txt_{}.tmp", uuid::Uuid::new_v4()));
    let mut tmp_guard = AutoCleanPath::file(tmp_path.clone());

    {
        let mut f = File::create(&tmp_path)
            .map_err(|e| format!("Failed to create temp file {:?}: {}", tmp_path, e))?;
        f.write_all(content.as_bytes())
            .map_err(|e| format!("Failed to write temp file {:?}: {}", tmp_path, e))?;
        f.flush()
            .and_then(|_| f.sync_all())
            .map_err(|e| format!("Failed to sync temp file {:?}: {}", tmp_path, e))?;
    }

    atomic_replace_file(&tmp_path, dest)
        .map_err(|e| format!("Failed to atomically commit {:?}: {}", dest, e))?;
    tmp_guard.disarm();
    Ok(())
}

pub fn compute_file_blake3(path: &Path) -> Result<String, String> {
    let f = File::open(path).map_err(|e| format!("Failed to open {:?} for hashing: {}", path, e))?;
    let mut reader = std::io::BufReader::with_capacity(256 * 1024, f);
    let mut hasher = blake3::Hasher::new();
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        let n = reader
            .read(&mut buf)
            .map_err(|e| format!("Failed to read {:?} for hashing: {}", path, e))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher.finalize().to_hex().to_string())
}

pub fn read_sidecar_blake3(archive_path: &Path) -> Result<Option<String>, String> {
    let sidecar_path = PathBuf::from(format!("{}.blake3", archive_path.to_string_lossy()));
    if !sidecar_path.exists() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&sidecar_path)
        .map_err(|e| format!("Failed to read BLAKE3 sidecar {:?}: {}", sidecar_path, e))?;
    let hash = raw
        .split_whitespace()
        .next()
        .unwrap_or_default()
        .trim()
        .to_string();
    if hash.is_empty() {
        return Err(format!("BLAKE3 sidecar {:?} is empty or malformed.", sidecar_path));
    }
    Ok(Some(hash))
}

pub fn read_nas_lease(nas_catalog_dir: &Path) -> Result<Option<CheckoutLease>, String> {
    let path = nas_catalog_dir.join(LEASE_FILENAME);
    if !path.exists() {
        return Ok(None);
    }
    let content = fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read NAS checkout lease {:?}: {}", path, e))?;
    let lease: CheckoutLease = serde_json::from_str(&content)
        .map_err(|e| format!("Failed to parse NAS checkout lease {:?}: {}", path, e))?;
    Ok(Some(lease))
}

pub fn read_last_checkin(nas_catalog_dir: &Path) -> Result<Option<LastCheckin>, String> {
    let path = nas_catalog_dir.join(LAST_CHECKIN_FILENAME);
    if !path.exists() {
        return Ok(None);
    }
    let content = fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read NAS last check-in {:?}: {}", path, e))?;
    let checkin: LastCheckin = serde_json::from_str(&content)
        .map_err(|e| format!("Failed to parse NAS last check-in {:?}: {}", path, e))?;
    Ok(Some(checkin))
}

pub fn read_local_sync_state(catalog_dir: &Path) -> Result<LocalSyncState, String> {
    let path = catalog_dir.join(LOCAL_SYNC_STATE_FILENAME);
    if !path.exists() {
        return Ok(LocalSyncState::default());
    }
    let content = fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read local sync state {:?}: {}", path, e))?;
    let state: LocalSyncState = serde_json::from_str(&content)
        .map_err(|e| format!("Failed to parse local sync state {:?}: {}", path, e))?;
    Ok(state)
}

pub fn write_local_sync_state(catalog_dir: &Path, state: &LocalSyncState) -> Result<(), String> {
    let path = catalog_dir.join(LOCAL_SYNC_STATE_FILENAME);
    write_json_atomic(&path, state)
}

/// Hard guardrail: rejects snapshot/restore operations if the catalog is currently leased by another machine on the NAS.
pub fn ensure_not_checked_out_elsewhere(
    nas_target_root: &Path,
    catalog_stem: &str,
    machine_id: &str,
) -> Result<(), String> {
    let nas_catalog_dir = nas_target_root.join(catalog_stem);
    if !nas_catalog_dir.exists() {
        return Ok(());
    }
    if let Some(lease) = read_nas_lease(&nas_catalog_dir)? {
        if lease.checked_out_by_id != machine_id {
            return Err(format!(
                "Catalog '{}' is currently checked out to '{}' (since {}). Check it in from that machine or force-release the lease before modifying it here.",
                catalog_stem, lease.checked_out_by_name, lease.checked_out_at
            ));
        }
    }
    Ok(())
}

/// Finds the newest verified `.tar.zst` backup for `catalog_stem` in `nas_catalog_dir`.
pub fn find_latest_nas_backup(
    nas_catalog_dir: &Path,
    catalog_stem: &str,
) -> Result<Option<(PathBuf, String, NaiveDateTime)>, String> {
    if !nas_catalog_dir.exists() {
        return Ok(None);
    }

    let mut backups: Vec<(NaiveDateTime, PathBuf, String)> = Vec::new();
    for entry in fs::read_dir(nas_catalog_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if path.is_file() {
            if let Some(fname) = path.file_name().and_then(|s| s.to_str()).map(|s| s.to_string()) {
                if matches_catalog_backup_filename(&fname, catalog_stem) {
                    if let Some(dt) = parse_backup_timestamp(&fname) {
                        backups.push((dt, path, fname));
                    }
                }
            }
        }
    }

    backups.sort_by_key(|a| std::cmp::Reverse(a.0));
    Ok(backups.into_iter().next().map(|(dt, p, f)| (p, f, dt)))
}

/// Finds any NAS backup archives for `catalog_stem` that are newer than `base_backup_filename`.
pub fn find_newer_nas_backups(
    nas_catalog_dir: &Path,
    catalog_stem: &str,
    base_backup_filename: &str,
) -> Result<Vec<String>, String> {
    if !nas_catalog_dir.exists() {
        return Ok(Vec::new());
    }

    let base_dt = parse_backup_timestamp(base_backup_filename);
    let mut newer: Vec<(NaiveDateTime, String)> = Vec::new();

    for entry in fs::read_dir(nas_catalog_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if path.is_file() {
            if let Some(fname) = path.file_name().and_then(|s| s.to_str()) {
                if matches_catalog_backup_filename(fname, catalog_stem) {
                    if let Some(dt) = parse_backup_timestamp(fname) {
                        let is_newer = match base_dt {
                            Some(bdt) => dt > bdt,
                            None => fname != base_backup_filename,
                        };
                        if is_newer {
                            newer.push((dt, fname.to_string()));
                        }
                    }
                }
            }
        }
    }

    newer.sort_by_key(|a| std::cmp::Reverse(a.0));
    Ok(newer.into_iter().map(|(_, f)| f).collect())
}

/// Pre-flight check for check-in divergence conflicts.
pub fn check_checkin_conflicts(
    nas_catalog_dir: &Path,
    catalog_stem: &str,
    machine_id: &str,
) -> Result<CheckinConflictReport, String> {
    let lease = read_nas_lease(nas_catalog_dir)?.ok_or_else(|| {
        format!(
            "No active checkout lease found on NAS for catalog '{}'.",
            catalog_stem
        )
    })?;

    if lease.checked_out_by_id != machine_id {
        return Err(format!(
            "Catalog '{}' is checked out to '{}', not this machine.",
            catalog_stem, lease.checked_out_by_name
        ));
    }

    let newer = find_newer_nas_backups(nas_catalog_dir, catalog_stem, &lease.base_backup_filename)?;
    Ok(CheckinConflictReport {
        has_conflict: !newer.is_empty(),
        base_backup_filename: lease.base_backup_filename,
        newer_nas_backups: newer,
    })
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
    let final_sidecar_path = nas_catalog_dir.join(format!("{}.blake3", archive_name));

    let tmp_path = nas_catalog_dir.join(format!(".tmp_sp_{}.tar.zst", uuid::Uuid::new_v4()));
    let mut tmp_guard = AutoCleanPath::file(tmp_path.clone());

    progress_cb(ProgressEvent {
        phase: "BundlingSmartPreviews".to_string(),
        bytes_processed: 0,
        total_bytes: total_sp_bytes,
        rate_mb_s: 0.0,
        message: format!("Bundling {} to NAS (Zstd level 1)...", sp_dir_name),
    });

    let tmp_file = File::create(&tmp_path)
        .map_err(|e| format!("Failed to create temporary Smart Previews archive {:?}: {}", tmp_path, e))?;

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
        let f = File::open(&tmp_path)
            .map_err(|e| format!("Failed to reopen Smart Previews archive for verification: {}", e))?;
        let mut reader = ProgressReader::new(
            f,
            compressed_bytes,
            cancel_flag,
            |bytes, total, rate| {
                progress_cb(ProgressEvent {
                    phase: "VerifyingSmartPreviews".to_string(),
                    bytes_processed: bytes,
                    total_bytes: total,
                    rate_mb_s: rate,
                    message: "Verifying Smart Previews bundle over SMB (BLAKE3 read-back)..."
                        .to_string(),
                });
            },
        );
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

    let sidecar_content = format!("{}  {}\n", expected_hash, archive_name);
    write_text_atomic(&final_sidecar_path, &sidecar_content)?;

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

    let temp_staging_dir =
        catalog_dir.join(format!(".tmp_sp_restore_{}", uuid::Uuid::new_v4()));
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

    // Locate extracted *Smart Previews.lrdata directory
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

/// Checks out a catalog from the NAS onto this machine with atomic lease acquisition,
/// fresh-laptop or in-place restore, optional Smart Previews extraction, and automatic
/// lease rollback on any failure.
#[allow(clippy::too_many_arguments)]
pub fn execute_checkout<F>(
    catalog_name: &str,
    local_catalog_dir_str: &str,
    nas_target_root_str: &str,
    machine_id: &str,
    machine_name: &str,
    include_smart_previews: bool,
    note: Option<&str>,
    enforce_process_check: bool,
    progress_callback: F,
) -> Result<CheckoutReport, String>
where
    F: Fn(ProgressEvent),
{
    let cancel_flag = AtomicBool::new(false);
    execute_checkout_cancellable(
        catalog_name,
        local_catalog_dir_str,
        nas_target_root_str,
        machine_id,
        machine_name,
        include_smart_previews,
        note,
        enforce_process_check,
        &cancel_flag,
        progress_callback,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn execute_checkout_cancellable<F>(
    catalog_name: &str,
    local_catalog_dir_str: &str,
    nas_target_root_str: &str,
    machine_id: &str,
    machine_name: &str,
    include_smart_previews: bool,
    note: Option<&str>,
    enforce_process_check: bool,
    cancel_flag: &AtomicBool,
    progress_callback: F,
) -> Result<CheckoutReport, String>
where
    F: Fn(ProgressEvent),
{
    check_cancelled(cancel_flag)?;
    let nas_root = Path::new(nas_target_root_str);
    if !nas_root.exists() {
        return Err(format!(
            "NAS target path '{}' is offline or unreachable. Connect to the NAS to check out a catalog.",
            nas_target_root_str
        ));
    }

    if enforce_process_check && is_lightroom_running() {
        return Err(
            "Adobe Lightroom is currently running. Please close Lightroom before checking out a catalog."
                .to_string(),
        );
    }

    let local_catalog_dir = Path::new(local_catalog_dir_str);
    if local_catalog_dir.exists() && is_catalog_locked(local_catalog_dir, catalog_name) {
        return Err(format!(
            "Local catalog '{}.lrcat' has an active .lock file. Ensure Lightroom has exited cleanly.",
            catalog_name
        ));
    }

    let nas_catalog_dir = nas_root.join(catalog_name);
    if !nas_catalog_dir.is_dir() {
        return Err(format!(
            "Catalog '{}' was not found on the NAS at {:?}.",
            catalog_name, nas_catalog_dir
        ));
    }

    let (latest_backup_path, latest_backup_filename, _) =
        find_latest_nas_backup(&nas_catalog_dir, catalog_name)?.ok_or_else(|| {
            format!(
                "No verified .tar.zst backups found on the NAS for catalog '{}'. Create a snapshot on your Desktop first.",
                catalog_name
            )
        })?;

    progress_callback(ProgressEvent {
        phase: "AcquiringLease".to_string(),
        bytes_processed: 0,
        total_bytes: 0,
        rate_mb_s: 0.0,
        message: format!("Acquiring atomic checkout lease for '{}'...", catalog_name),
    });

    let base_backup_blake3 = match read_sidecar_blake3(&latest_backup_path)? {
        Some(h) => h,
        None => compute_file_blake3(&latest_backup_path)?,
    };

    let sp_archive_name = smart_previews_archive_name(catalog_name);
    let nas_sp_path = nas_catalog_dir.join(&sp_archive_name);
    let (sp_filename, sp_blake3) = if nas_sp_path.is_file() {
        let hash = read_sidecar_blake3(&nas_sp_path)?;
        (Some(sp_archive_name), hash)
    } else {
        (None, None)
    };

    let now_rfc3339 = Utc::now().to_rfc3339();
    let cleaned_note = note
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    let lease = CheckoutLease {
        schema_version: 1,
        lease_id: uuid::Uuid::new_v4().to_string(),
        catalog_name: catalog_name.to_string(),
        checked_out_by_id: machine_id.to_string(),
        checked_out_by_name: machine_name.to_string(),
        checked_out_at: now_rfc3339.clone(),
        base_backup_filename: latest_backup_filename,
        base_backup_blake3: base_backup_blake3.clone(),
        smart_previews_filename: sp_filename,
        smart_previews_blake3: sp_blake3,
        note: cleaned_note,
    };

    // Atomic lease acquisition via create_new(true)
    let lease_path = nas_catalog_dir.join(LEASE_FILENAME);
    let lease_file_res = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&lease_path);

    let mut lease_file = match lease_file_res {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            if let Ok(Some(existing)) = read_nas_lease(&nas_catalog_dir) {
                return Err(format!(
                    "Catalog '{}' is already checked out to '{}' (since {}).",
                    catalog_name, existing.checked_out_by_name, existing.checked_out_at
                ));
            }
            return Err(format!(
                "Catalog '{}' already has an active checkout lease on the NAS.",
                catalog_name
            ));
        }
        Err(e) => {
            return Err(format!(
                "Failed to acquire checkout lease on NAS ({:?}): {}",
                lease_path, e
            ));
        }
    };

    // Guard the lease file so ANY failure below automatically rolls back (deletes) the NAS lease!
    let mut lease_guard = AutoCleanPath::file(lease_path.clone());

    let lease_json = serde_json::to_string_pretty(&lease)
        .map_err(|e| format!("Failed to serialize checkout lease: {}", e))?;
    lease_file
        .write_all(lease_json.as_bytes())
        .and_then(|_| lease_file.flush())
        .and_then(|_| lease_file.sync_all())
        .map_err(|e| format!("Failed to write checkout lease to NAS: {}", e))?;
    drop(lease_file);

    // Ensure local catalog directory exists (supports fresh laptop checkouts)
    if !local_catalog_dir.exists() {
        fs::create_dir_all(local_catalog_dir).map_err(|e| {
            format!(
                "Failed to create local catalog directory {:?}: {}",
                local_catalog_dir, e
            )
        })?;
    }

    // Restore the latest NAS backup into local_catalog_dir
    let restore_report = execute_restore_cancellable(
        &latest_backup_path.to_string_lossy(),
        local_catalog_dir_str,
        Some(catalog_name),
        enforce_process_check,
        cancel_flag,
        &progress_callback,
    )?;

    // Optionally extract Smart Previews travel bundle
    let mut smart_previews_extracted = false;
    let mut warning = restore_report.warning.clone();

    if include_smart_previews {
        if nas_sp_path.is_file() {
            extract_smart_previews_cancellable(
                &nas_sp_path,
                local_catalog_dir,
                cancel_flag,
                &progress_callback,
            )?;
            smart_previews_extracted = true;
        } else {
            let msg = "No Smart Previews travel bundle was found on the NAS; catalog checked out without Smart Previews.".to_string();
            warning = Some(match warning {
                Some(w) => format!("{} {}", w, msg),
                None => msg,
            });
        }
    }

    // Persist local sync state so offline laptop knows it owns this lease
    let sync_state = LocalSyncState {
        last_synced_backup_blake3: Some(base_backup_blake3),
        last_synced_at: Some(now_rfc3339),
        active_lease: Some(lease.clone()),
    };
    write_local_sync_state(local_catalog_dir, &sync_state)?;

    // Checkout succeeded completely — keep the NAS lease!
    lease_guard.disarm();

    progress_callback(ProgressEvent {
        phase: "Complete".to_string(),
        bytes_processed: 0,
        total_bytes: 0,
        rate_mb_s: 0.0,
        message: format!("Catalog '{}' checked out successfully!", catalog_name),
    });

    Ok(CheckoutReport {
        catalog_name: catalog_name.to_string(),
        local_catalog_dir: local_catalog_dir_str.to_string(),
        lease,
        restore_report,
        smart_previews_extracted,
        warning,
    })
}

/// Checks a leased catalog back into the NAS: verifies lease ownership, checks for
/// divergence conflicts, snapshots + replicates to NAS, writes `last_checkin.json`,
/// removes `checkout_lease.json`, and updates local sync state.
#[allow(clippy::too_many_arguments)]
pub fn execute_checkin<F>(
    catalog_dir_str: &str,
    catalog_name: &str,
    nas_target_root_str: &str,
    machine_id: &str,
    machine_name: &str,
    compression_level: i32,
    force_overwrite: bool,
    enforce_process_check: bool,
    progress_callback: F,
) -> Result<CheckinReport, String>
where
    F: Fn(ProgressEvent),
{
    let cancel_flag = AtomicBool::new(false);
    execute_checkin_cancellable(
        catalog_dir_str,
        catalog_name,
        nas_target_root_str,
        machine_id,
        machine_name,
        compression_level,
        force_overwrite,
        enforce_process_check,
        &cancel_flag,
        progress_callback,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn execute_checkin_cancellable<F>(
    catalog_dir_str: &str,
    catalog_name: &str,
    nas_target_root_str: &str,
    machine_id: &str,
    machine_name: &str,
    compression_level: i32,
    force_overwrite: bool,
    enforce_process_check: bool,
    cancel_flag: &AtomicBool,
    progress_callback: F,
) -> Result<CheckinReport, String>
where
    F: Fn(ProgressEvent),
{
    check_cancelled(cancel_flag)?;
    let nas_root = Path::new(nas_target_root_str);
    if !nas_root.exists() {
        return Err(format!(
            "NAS target path '{}' is offline or unreachable. Connect to the NAS to check in.",
            nas_target_root_str
        ));
    }

    if enforce_process_check && is_lightroom_running() {
        return Err(
            "Adobe Lightroom is currently running. Please close Lightroom before checking in."
                .to_string(),
        );
    }

    let catalog_dir = Path::new(catalog_dir_str);
    if is_catalog_locked(catalog_dir, catalog_name) {
        return Err(format!(
            "Catalog '{}.lrcat' has an active .lock file. Ensure Lightroom has exited cleanly.",
            catalog_name
        ));
    }

    let nas_catalog_dir = nas_root.join(catalog_name);
    let lease = read_nas_lease(&nas_catalog_dir)?.ok_or_else(|| {
        format!(
            "No active checkout lease found on NAS for catalog '{}'. Cannot check in.",
            catalog_name
        )
    })?;

    if lease.checked_out_by_id != machine_id {
        return Err(format!(
            "Cannot check in '{}': the active lease belongs to '{}' (not this machine).",
            catalog_name, lease.checked_out_by_name
        ));
    }

    // Divergence / Conflict Check
    let newer_backups =
        find_newer_nas_backups(&nas_catalog_dir, catalog_name, &lease.base_backup_filename)?;
    if !newer_backups.is_empty() && !force_overwrite {
        return Err(format!(
            "CONFLICT_DETECTED: Newer backup(s) appeared on the NAS after checkout base '{}': {}. Resolve or confirm overwrite to proceed.",
            lease.base_backup_filename,
            newer_backups.join(", ")
        ));
    }

    // Create verified snapshot & replicate to NAS
    let snapshot_report = execute_snapshot_cancellable(
        catalog_dir_str,
        Some(catalog_name),
        true,
        nas_target_root_str,
        compression_level,
        enforce_process_check,
        cancel_flag,
        &progress_callback,
    )?;

    let nas_backup_path_str = if snapshot_report.nas_replicated {
        snapshot_report.nas_backup_path.as_deref()
    } else {
        None
    }
    .ok_or_else(|| {
        format!(
            "Check-in aborted because NAS replication failed ({}). Your checkout lease remains active.",
            snapshot_report
                .warning
                .as_deref()
                .unwrap_or("unknown NAS error")
        )
    })?;
    let checkin_backup_filename = Path::new(nas_backup_path_str)
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "Invalid NAS backup filename".to_string())?
        .to_string();

    let checked_in_at = Utc::now().to_rfc3339();
    let last_checkin = LastCheckin {
        schema_version: 1,
        checked_in_by_id: machine_id.to_string(),
        checked_in_by_name: machine_name.to_string(),
        checked_in_at: checked_in_at.clone(),
        checkin_backup_filename,
        checkin_backup_blake3: snapshot_report.blake3_hash.clone(),
    };

    progress_callback(ProgressEvent {
        phase: "ReleasingLease".to_string(),
        bytes_processed: snapshot_report.compressed_bytes,
        total_bytes: snapshot_report.compressed_bytes,
        rate_mb_s: 0.0,
        message: "Recording check-in manifest and releasing NAS lease...".to_string(),
    });

    // Atomically write last_checkin.json
    let last_checkin_path = nas_catalog_dir.join(LAST_CHECKIN_FILENAME);
    write_json_atomic(&last_checkin_path, &last_checkin)?;

    // Remove checkout_lease.json
    let lease_path = nas_catalog_dir.join(LEASE_FILENAME);
    if lease_path.exists() {
        fs::remove_file(&lease_path)
            .map_err(|e| format!("Failed to remove NAS checkout lease {:?}: {}", lease_path, e))?;
    }

    // Update local sync state (clear active_lease, record synced hash)
    let new_sync_state = LocalSyncState {
        last_synced_backup_blake3: Some(last_checkin.checkin_backup_blake3.clone()),
        last_synced_at: Some(checked_in_at),
        active_lease: None,
    };
    write_local_sync_state(catalog_dir, &new_sync_state)?;

    progress_callback(ProgressEvent {
        phase: "Complete".to_string(),
        bytes_processed: snapshot_report.compressed_bytes,
        total_bytes: snapshot_report.compressed_bytes,
        rate_mb_s: 0.0,
        message: format!("Catalog '{}' checked in successfully!", catalog_name),
    });

    Ok(CheckinReport {
        catalog_name: catalog_name.to_string(),
        snapshot_report,
        last_checkin,
    })
}

/// Pulls the latest checked-in catalog backup from the NAS onto the Desktop (or another machine),
/// verifying no active lease exists, restoring the check-in archive, and updating local sync state.
pub fn execute_pull_checkin<F>(
    catalog_dir_str: &str,
    catalog_name: &str,
    nas_target_root_str: &str,
    enforce_process_check: bool,
    progress_callback: F,
) -> Result<PullCheckinReport, String>
where
    F: Fn(ProgressEvent),
{
    let cancel_flag = AtomicBool::new(false);
    execute_pull_checkin_cancellable(
        catalog_dir_str,
        catalog_name,
        nas_target_root_str,
        enforce_process_check,
        &cancel_flag,
        progress_callback,
    )
}

pub fn execute_pull_checkin_cancellable<F>(
    catalog_dir_str: &str,
    catalog_name: &str,
    nas_target_root_str: &str,
    enforce_process_check: bool,
    cancel_flag: &AtomicBool,
    progress_callback: F,
) -> Result<PullCheckinReport, String>
where
    F: Fn(ProgressEvent),
{
    check_cancelled(cancel_flag)?;
    let nas_root = Path::new(nas_target_root_str);
    if !nas_root.exists() {
        return Err(format!(
            "NAS target path '{}' is offline or unreachable.",
            nas_target_root_str
        ));
    }

    if enforce_process_check && is_lightroom_running() {
        return Err(
            "Adobe Lightroom is currently running. Please close Lightroom before pulling a check-in."
                .to_string(),
        );
    }

    let catalog_dir = Path::new(catalog_dir_str);
    if is_catalog_locked(catalog_dir, catalog_name) {
        return Err(format!(
            "Catalog '{}.lrcat' has an active .lock file. Ensure Lightroom has exited cleanly.",
            catalog_name
        ));
    }

    let nas_catalog_dir = nas_root.join(catalog_name);
    if let Some(lease) = read_nas_lease(&nas_catalog_dir)? {
        return Err(format!(
            "Cannot pull check-in: catalog '{}' is currently checked out to '{}' (since {}).",
            catalog_name, lease.checked_out_by_name, lease.checked_out_at
        ));
    }

    let last_checkin = read_last_checkin(&nas_catalog_dir)?.ok_or_else(|| {
        format!(
            "No check-in manifest (last_checkin.json) found on NAS for catalog '{}'.",
            catalog_name
        )
    })?;

    let backup_path = nas_catalog_dir.join(&last_checkin.checkin_backup_filename);
    if !backup_path.is_file() {
        return Err(format!(
            "Checked-in backup archive '{}' is missing on the NAS at {:?}.",
            last_checkin.checkin_backup_filename, backup_path
        ));
    }

    let restore_report = execute_restore_cancellable(
        &backup_path.to_string_lossy(),
        catalog_dir_str,
        Some(catalog_name),
        enforce_process_check,
        cancel_flag,
        progress_callback,
    )?;

    let new_sync_state = LocalSyncState {
        last_synced_backup_blake3: Some(last_checkin.checkin_backup_blake3.clone()),
        last_synced_at: Some(Utc::now().to_rfc3339()),
        active_lease: None,
    };
    write_local_sync_state(catalog_dir, &new_sync_state)?;

    Ok(PullCheckinReport {
        catalog_name: catalog_name.to_string(),
        restore_report,
        last_checkin,
    })
}

/// Emergency recovery: deletes `<nas_catalog_dir>\checkout_lease.json` if a travel laptop
/// is lost, damaged, or unavailable.
pub fn force_release_lease(nas_catalog_dir: &Path) -> Result<(), String> {
    let lease_path = nas_catalog_dir.join(LEASE_FILENAME);
    if !lease_path.exists() {
        return Ok(());
    }
    fs::remove_file(&lease_path).map_err(|e| {
        format!(
            "Failed to force-release checkout lease {:?}: {}",
            lease_path, e
        )
    })
}
