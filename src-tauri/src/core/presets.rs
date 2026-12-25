use crate::core::checkout::{
    atomic_replace_file, compute_file_blake3, read_sidecar_blake3, write_json_atomic,
    write_text_atomic,
};
use crate::core::process::is_adobe_editing_app_running;
use crate::core::progress::{
    check_cancelled, map_io_err, ProgressReader, ProgressWriter,
};
use crate::core::AutoCleanPath;
use crate::models::{
    AppSettings, BackupEntry, LocalPresetsSyncState, PresetFileEntry, PresetsDiffSummary,
    PresetsManifest, PresetsPullReport, PresetsPushReport, PresetsSyncStatus, ProgressEvent,
    PullMode,
};
use chrono::{Local, NaiveDateTime, Utc};
use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File};
use std::io::{BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::UNIX_EPOCH;
use walkdir::WalkDir;

pub const GLOBAL_PRESETS_DIR_NAME: &str = "_global_presets";
pub const LATEST_MANIFEST_FILENAME: &str = "latest_presets.json";
pub const LOCAL_SYNC_STATE_FILENAME: &str = "presets_sync_state.json";
pub const PRESETS_BACKUPS_DIR_NAME: &str = "presets_backups";
pub const MACHINE_PREFS_DIR_NAME: &str = "machine_prefs";
pub const PRESETS_SCHEMA_VERSION: u32 = 1;

const NAS_ARCHIVE_PREFIX: &str = "presets";
const ROLLBACK_ARCHIVE_PREFIX: &str = "presets_rollback";
const STREAM_BUF_SIZE: usize = 1024 * 1024;

pub const CAMERA_RAW_ALLOWLIST: &[&str] = &[
    "Settings",
    "CameraProfiles",
    "LensProfiles",
    "Defaults",
];

pub const LIGHTROOM_ALLOWLIST: &[&str] = &[
    "Develop Presets",
    "Export Presets",
    "Export Actions",
    "Watermarks",
    "Metadata Presets",
    "Filename Templates",
    "Filter Presets",
    "Import Presets",
    "Keyword Sets",
    "Label Sets",
    "Local Adjustment Presets",
    "External Editor Presets",
    "FTP Presets",
    "Print Templates",
    "Book Templates",
    "Slideshow Templates",
    "Web Templates",
];

pub const LIGHTROOM_MODULES_FOLDER: &str = "Modules";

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

/// Returns `true` if a filename is a transient lock, cache, OS junk, or preferences file
/// that must never be synced across machines.
pub fn is_excluded_preset_file(filename: &str) -> bool {
    let lower = filename.to_ascii_lowercase();
    lower == "thumbs.db"
        || lower == "desktop.ini"
        || lower == ".ds_store"
        || lower.starts_with(".tmp_")
        || lower.starts_with("~$")
        || lower.ends_with(".agprefs")
        || lower.ends_with(".lock")
        || lower.ends_with(".tmp")
        || lower.ends_with(".partial")
        || lower.ends_with(".part")
        || lower.ends_with(".swp")
        || lower.ends_with(".cache")
}

/// Checks whether a normalized POSIX relative key falls inside the strict portable allowlist.
pub fn is_key_in_allowlist(key: &str, include_modules: bool) -> bool {
    let Some(segments) = parse_safe_posix_key(key) else {
        return false;
    };
    if segments.len() < 3 {
        return false;
    }
    let root = segments[0];
    let folder = segments[1];
    let allowed = match root {
        "CameraRaw" => CAMERA_RAW_ALLOWLIST.contains(&folder),
        "Lightroom" => {
            LIGHTROOM_ALLOWLIST.contains(&folder)
                || (include_modules && folder == LIGHTROOM_MODULES_FOLDER)
        }
        _ => false,
    };
    if !allowed {
        return false;
    }
    if segments[2..].iter().any(|s| s.starts_with(".tmp_")) {
        return false;
    }
    !is_excluded_preset_file(segments[segments.len() - 1])
}

fn parse_safe_posix_key(key: &str) -> Option<Vec<&str>> {
    if key.is_empty()
        || key.starts_with('/')
        || key.ends_with('/')
        || key.contains('\\')
        || key.contains('\0')
        || key.contains(':')
    {
        return None;
    }
    let segments: Vec<&str> = key.split('/').collect();
    if segments
        .iter()
        .any(|s| s.is_empty() || *s == "." || *s == "..")
    {
        return None;
    }
    Some(segments)
}

fn resolve_allowlisted_local_path(
    appdata_root: &Path,
    key: &str,
    include_modules: bool,
) -> Result<PathBuf, String> {
    if !is_key_in_allowlist(key, include_modules) {
        return Err(format!("Preset key '{}' is outside the sync allowlist.", key));
    }
    let segments = parse_safe_posix_key(key)
        .ok_or_else(|| format!("Invalid preset key path '{}'.", key))?;
    let mut path = appdata_root.join("Adobe");
    for seg in segments {
        path.push(seg);
    }
    Ok(path)
}

fn resolve_staged_path(staging_dir: &Path, key: &str, include_modules: bool) -> Result<PathBuf, String> {
    if !is_key_in_allowlist(key, include_modules) {
        return Err(format!("Archive entry '{}' is outside the sync allowlist.", key));
    }
    let segments = parse_safe_posix_key(key)
        .ok_or_else(|| format!("Invalid archive entry path '{}'.", key))?;
    let mut path = staging_dir.to_path_buf();
    for seg in segments {
        path.push(seg);
    }
    Ok(path)
}

fn sanitize_filename_component(raw: &str) -> String {
    let sanitized: String = raw
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
                '_'
            } else {
                c
            }
        })
        .collect();
    sanitized.trim().trim_end_matches('.').trim().to_string()
}

fn sanitize_machine_id(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    if cleaned.is_empty() {
        "machine".to_string()
    } else {
        cleaned
    }
}

/// Computes the non-destructive conflict sibling POSIX key:
/// `<stem> (Conflict - <nas_updated_by>).<ext>` (falling back to `<stem> (Conflict).<ext>`).
pub fn conflict_sibling_key(original_key: &str, nas_updated_by: Option<&str>) -> String {
    let (dir, filename) = match original_key.rsplit_once('/') {
        Some((d, f)) => (Some(d), f),
        None => (None, original_key),
    };

    let (stem, ext) = match filename.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s, Some(e)),
        _ => (filename, None),
    };

    let clean_name = nas_updated_by
        .map(sanitize_filename_component)
        .filter(|s| !s.is_empty());

    let suffix = match clean_name {
        Some(name) => format!(" (Conflict - {})", name),
        None => " (Conflict)".to_string(),
    };

    let new_filename = match ext {
        Some(e) => format!("{}{}.{}", stem, suffix, e),
        None => format!("{}{}", stem, suffix),
    };

    match dir {
        Some(d) => format!("{}/{}", d, new_filename),
        None => new_filename,
    }
}

/// Walks the allowlisted local directories under `<appdata_root>\Adobe\` and returns
/// normalized POSIX keys mapped to BLAKE3 hash, size, and mtime_secs.
pub fn scan_local_presets(
    appdata_root: &Path,
    include_modules: bool,
) -> Result<BTreeMap<String, PresetFileEntry>, String> {
    let adobe_root = appdata_root.join("Adobe");
    let mut entries = BTreeMap::new();

    let mut targets: Vec<(&str, &str)> = Vec::new();
    for folder in CAMERA_RAW_ALLOWLIST {
        targets.push(("CameraRaw", folder));
    }
    for folder in LIGHTROOM_ALLOWLIST {
        targets.push(("Lightroom", folder));
    }
    if include_modules {
        targets.push(("Lightroom", LIGHTROOM_MODULES_FOLDER));
    }

    for (root_name, folder_name) in targets {
        let base_dir = adobe_root.join(root_name).join(folder_name);
        if !base_dir.is_dir() {
            continue;
        }

        for entry in WalkDir::new(&base_dir)
            .follow_links(false)
            .into_iter()
            .filter_map(|e| e.ok())
        {
            if !entry.file_type().is_file() {
                continue;
            }
            let rel = match entry.path().strip_prefix(&base_dir) {
                Ok(r) => r,
                Err(_) => continue,
            };

            let mut rel_parts = Vec::new();
            let mut skip = false;
            for comp in rel.components() {
                let s = comp.as_os_str().to_string_lossy();
                if s.starts_with(".tmp_") {
                    skip = true;
                    break;
                }
                rel_parts.push(s.to_string());
            }
            if skip || rel_parts.is_empty() {
                continue;
            }
            if let Some(last) = rel_parts.last() {
                if is_excluded_preset_file(last) {
                    continue;
                }
            }

            let key = format!("{}/{}/{}", root_name, folder_name, rel_parts.join("/"));
            if !is_key_in_allowlist(&key, include_modules) {
                continue;
            }

            let meta = entry
                .metadata()
                .map_err(|e| format!("Failed reading metadata for {:?}: {}", entry.path(), e))?;
            let size = meta.len();
            let mtime_secs = meta
                .modified()
                .ok()
                .map(|t| match t.duration_since(UNIX_EPOCH) {
                    Ok(dur) => dur.as_secs() as i64,
                    Err(err) => -(err.duration().as_secs() as i64),
                })
                .unwrap_or(0);
            let blake3 = compute_file_blake3(entry.path())?;

            entries.insert(
                key,
                PresetFileEntry {
                    blake3,
                    size,
                    mtime_secs,
                },
            );
        }
    }

    Ok(entries)
}

pub fn load_presets_manifest(nas_presets_dir: &Path) -> Result<Option<PresetsManifest>, String> {
    let manifest_path = nas_presets_dir.join(LATEST_MANIFEST_FILENAME);
    if !manifest_path.is_file() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("Failed to read presets manifest {:?}: {}", manifest_path, e))?;
    let manifest: PresetsManifest = serde_json::from_str(&raw)
        .map_err(|e| format!("Failed to parse presets manifest {:?}: {}", manifest_path, e))?;
    Ok(Some(manifest))
}

pub fn load_local_presets_sync_state(state_dir: &Path) -> Result<LocalPresetsSyncState, String> {
    let state_path = state_dir.join(LOCAL_SYNC_STATE_FILENAME);
    if !state_path.is_file() {
        return Ok(LocalPresetsSyncState::default());
    }
    let raw = fs::read_to_string(&state_path)
        .map_err(|e| format!("Failed to read local presets sync state {:?}: {}", state_path, e))?;
    let state: LocalPresetsSyncState = serde_json::from_str(&raw)
        .map_err(|e| format!("Failed to parse local presets sync state {:?}: {}", state_path, e))?;
    Ok(state)
}

fn save_local_presets_sync_state(
    state_dir: &Path,
    state: &LocalPresetsSyncState,
) -> Result<(), String> {
    let state_path = state_dir.join(LOCAL_SYNC_STATE_FILENAME);
    write_json_atomic(&state_path, state)
}

fn write_manifest_atomic(nas_presets_dir: &Path, manifest: &PresetsManifest) -> Result<(), String> {
    fs::create_dir_all(nas_presets_dir).map_err(|e| {
        format!(
            "Failed to create NAS global presets directory {:?}: {}",
            nas_presets_dir, e
        )
    })?;
    let dest = nas_presets_dir.join(LATEST_MANIFEST_FILENAME);
    let tmp_path = nas_presets_dir.join(format!(".tmp_manifest_{}.json", uuid::Uuid::new_v4()));
    let mut tmp_guard = AutoCleanPath::file(tmp_path.clone());

    let json = serde_json::to_string_pretty(manifest)
        .map_err(|e| format!("Failed to serialize presets manifest: {}", e))?;

    {
        let mut f = File::create(&tmp_path).map_err(|e| {
            format!("Failed to create temporary presets manifest {:?}: {}", tmp_path, e)
        })?;
        f.write_all(json.as_bytes())
            .and_then(|_| f.flush())
            .and_then(|_| f.sync_all())
            .map_err(|e| {
                format!("Failed to write temporary presets manifest {:?}: {}", tmp_path, e)
            })?;
    }

    atomic_replace_file(&tmp_path, &dest)
        .map_err(|e| format!("Failed to atomically commit presets manifest {:?}: {}", dest, e))?;
    tmp_guard.disarm();
    Ok(())
}

fn write_sidecar_atomic(archive_path: &Path, digest: &str, filename: &str) -> Result<(), String> {
    let sidecar_path = PathBuf::from(format!("{}.blake3", archive_path.to_string_lossy()));
    write_text_atomic(&sidecar_path, &format!("{}  {}\n", digest, filename))
}

fn unique_timestamped_archive_name(dir: &Path, prefix: &str) -> String {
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

fn parse_presets_archive_timestamp(filename: &str, prefix: &str) -> Option<(NaiveDateTime, u32)> {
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

fn prune_versioned_archives(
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

    // Sort newest first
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
                let sidecar = PathBuf::from(format!("{}.blake3", path.to_string_lossy()));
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

struct TarZstWriteOptions<'a> {
    dest_tmp_path: &'a Path,
    files: &'a [(String, PathBuf)],
    total_bytes: u64,
    compression_level: i32,
    phase: &'a str,
    message: &'a str,
    cancel_flag: &'a AtomicBool,
}

fn write_tar_zst_files<F>(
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
        format!("Failed to create temporary archive {:?}: {}", dest_tmp_path, e)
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

fn verify_archive_blake3<F>(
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
        let f = File::open(archive_path)
            .map_err(|e| format!("Failed to open archive {:?} for verification: {}", archive_path, e))?;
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

fn extract_allowlisted_archive<F>(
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

fn atomic_copy_file(src: &Path, dest: &Path) -> Result<(), String> {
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

fn compute_diff_from_maps(
    local_now: &BTreeMap<String, PresetFileEntry>,
    base: &BTreeMap<String, PresetFileEntry>,
    nas_latest: &BTreeMap<String, PresetFileEntry>,
    include_modules: bool,
    nas_updated_by: Option<String>,
    nas_updated_at: Option<String>,
) -> PresetsDiffSummary {
    let mut all_keys: BTreeSet<&String> = BTreeSet::new();
    for k in local_now.keys() {
        if is_key_in_allowlist(k, include_modules) {
            all_keys.insert(k);
        }
    }
    for k in base.keys() {
        if is_key_in_allowlist(k, include_modules) {
            all_keys.insert(k);
        }
    }
    for k in nas_latest.keys() {
        if is_key_in_allowlist(k, include_modules) {
            all_keys.insert(k);
        }
    }

    let mut new_on_nas = Vec::new();
    let mut modified_on_nas = Vec::new();
    let mut deleted_on_nas = Vec::new();
    let mut new_locally = Vec::new();
    let mut modified_locally = Vec::new();
    let mut deleted_locally = Vec::new();
    let mut conflicts = Vec::new();

    for key in all_keys {
        let l = local_now.get(key).map(|e| e.blake3.as_str());
        let b = base.get(key).map(|e| e.blake3.as_str());
        let n = nas_latest.get(key).map(|e| e.blake3.as_str());

        match (b, l, n) {
            (None, None, Some(_)) => new_on_nas.push(key.clone()),
            (None, Some(_), None) => new_locally.push(key.clone()),
            (None, Some(lh), Some(nh)) => {
                if lh != nh {
                    conflicts.push(key.clone());
                }
            }
            (Some(bh), Some(lh), Some(nh)) => {
                if lh == nh {
                    continue;
                } else if lh == bh {
                    modified_on_nas.push(key.clone());
                } else if nh == bh {
                    modified_locally.push(key.clone());
                } else {
                    conflicts.push(key.clone());
                }
            }
            (Some(bh), Some(lh), None) => {
                if lh == bh {
                    deleted_on_nas.push(key.clone());
                } else {
                    // Modified locally and deleted on NAS: protect local edits as a conflict
                    conflicts.push(key.clone());
                }
            }
            (Some(bh), None, Some(nh)) => {
                if nh == bh {
                    deleted_locally.push(key.clone());
                } else {
                    // Deleted locally, updated on NAS: pull will restore the updated NAS version
                    modified_on_nas.push(key.clone());
                }
            }
            (Some(_), None, None) | (None, None, None) => {}
        }
    }

    let has_nas_changes =
        !new_on_nas.is_empty() || !modified_on_nas.is_empty() || !deleted_on_nas.is_empty();
    let has_local_changes =
        !new_locally.is_empty() || !modified_locally.is_empty() || !deleted_locally.is_empty();

    let status = if !conflicts.is_empty() || (has_nas_changes && has_local_changes) {
        PresetsSyncStatus::Diverged
    } else if has_nas_changes {
        PresetsSyncStatus::UpdateAvailable
    } else if has_local_changes {
        PresetsSyncStatus::LocalChanges
    } else {
        PresetsSyncStatus::Synced
    };

    PresetsDiffSummary {
        status,
        new_on_nas,
        modified_on_nas,
        deleted_on_nas,
        new_locally,
        modified_locally,
        deleted_locally,
        conflicts,
        nas_updated_by,
        nas_updated_at,
    }
}

/// Computes the 3-way diff (`local_now` vs. `last_synced` vs. `nas_latest`).
pub fn compute_presets_diff(
    appdata_root: &Path,
    nas_root: &Path,
    state_dir: &Path,
    include_modules: bool,
) -> Result<PresetsDiffSummary, String> {
    if nas_root.as_os_str().is_empty() || !nas_root.exists() {
        return Ok(PresetsDiffSummary {
            status: PresetsSyncStatus::Offline,
            new_on_nas: Vec::new(),
            modified_on_nas: Vec::new(),
            deleted_on_nas: Vec::new(),
            new_locally: Vec::new(),
            modified_locally: Vec::new(),
            deleted_locally: Vec::new(),
            conflicts: Vec::new(),
            nas_updated_by: None,
            nas_updated_at: None,
        });
    }

    let local_now = scan_local_presets(appdata_root, include_modules)?;
    let nas_presets_dir = nas_root.join(GLOBAL_PRESETS_DIR_NAME);
    let Some(manifest) = load_presets_manifest(&nas_presets_dir)? else {
        return Ok(PresetsDiffSummary {
            status: PresetsSyncStatus::NasNotInitialized,
            new_on_nas: Vec::new(),
            modified_on_nas: Vec::new(),
            deleted_on_nas: Vec::new(),
            new_locally: local_now.keys().cloned().collect(),
            modified_locally: Vec::new(),
            deleted_locally: Vec::new(),
            conflicts: Vec::new(),
            nas_updated_by: None,
            nas_updated_at: None,
        });
    };

    let sync_state = load_local_presets_sync_state(state_dir)?;
    Ok(compute_diff_from_maps(
        &local_now,
        &sync_state.files,
        &manifest.files,
        include_modules,
        Some(manifest.updated_by_name),
        Some(manifest.updated_at),
    ))
}

/// Archives the current local allowlisted presets into `rollback_dir\presets_rollback_YYYY-MM-DD_HHMMSS.tar.zst`
/// + `.blake3` and prunes older rollbacks beyond `retention_count`.
pub fn create_local_presets_rollback(
    appdata_root: &Path,
    rollback_dir: &Path,
    retention_count: usize,
) -> Result<PathBuf, String> {
    create_local_presets_rollback_scoped(appdata_root, rollback_dir, retention_count, false)
}

pub fn create_local_presets_rollback_scoped(
    appdata_root: &Path,
    rollback_dir: &Path,
    retention_count: usize,
    include_modules: bool,
) -> Result<PathBuf, String> {
    fs::create_dir_all(rollback_dir).map_err(|e| {
        format!(
            "Failed to create local presets rollback directory {:?}: {}",
            rollback_dir, e
        )
    })?;

    let local_map = scan_local_presets(appdata_root, include_modules)?;
    let mut files_to_pack: Vec<(String, PathBuf)> = Vec::with_capacity(local_map.len());
    let mut total_bytes = 0u64;
    for (key, entry) in &local_map {
        let abs = resolve_allowlisted_local_path(appdata_root, key, include_modules)?;
        files_to_pack.push((key.clone(), abs));
        total_bytes += entry.size;
    }

    let tmp_path = rollback_dir.join(format!(".tmp_{}.tar.zst", uuid::Uuid::new_v4()));
    let mut tmp_guard = AutoCleanPath::file(tmp_path.clone());
    let cancel_flag = AtomicBool::new(false);

    let (digest, _) = write_tar_zst_files(
        TarZstWriteOptions {
            dest_tmp_path: &tmp_path,
            files: &files_to_pack,
            total_bytes,
            compression_level: 3,
            phase: "CreatingRollback",
            message: "Saving local presets rollback snapshot...",
            cancel_flag: &cancel_flag,
        },
        &|_| {},
    )?;

    let archive_name = unique_timestamped_archive_name(rollback_dir, ROLLBACK_ARCHIVE_PREFIX);
    let final_path = rollback_dir.join(&archive_name);
    atomic_replace_file(&tmp_path, &final_path).map_err(|e| {
        format!(
            "Failed to promote local presets rollback {:?}: {}",
            final_path, e
        )
    })?;
    tmp_guard.disarm();

    write_sidecar_atomic(&final_path, &digest, &archive_name)?;

    let pruned = prune_versioned_archives(
        rollback_dir,
        ROLLBACK_ARCHIVE_PREFIX,
        retention_count,
        Some(&archive_name),
    );
    tracing::info!(
        rollback = %final_path.display(),
        file_count = files_to_pack.len(),
        pruned_count = pruned.len(),
        "Created local presets rollback snapshot"
    );

    Ok(final_path)
}

fn backup_machine_preferences<F>(
    appdata_root: &Path,
    nas_presets_dir: &Path,
    settings: &AppSettings,
    cancel_flag: &AtomicBool,
    progress_cb: &F,
) -> Result<bool, String>
where
    F: Fn(ProgressEvent),
{
    if !settings.backup_machine_preferences {
        return Ok(false);
    }
    let prefs_dir = appdata_root
        .join("Adobe")
        .join("Lightroom")
        .join("Preferences");
    if !prefs_dir.is_dir() {
        return Ok(false);
    }

    let mut files_to_pack = Vec::new();
    let mut total_bytes = 0u64;
    for entry in WalkDir::new(&prefs_dir)
        .follow_links(false)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let rel = match entry.path().strip_prefix(&prefs_dir) {
            Ok(r) => r,
            Err(_) => continue,
        };
        let rel_posix = rel
            .components()
            .map(|c| c.as_os_str().to_string_lossy().to_string())
            .collect::<Vec<_>>()
            .join("/");
        if rel_posix.is_empty() {
            continue;
        }
        let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
        total_bytes += size;
        files_to_pack.push((format!("Preferences/{}", rel_posix), entry.path().to_path_buf()));
    }

    let machine_prefs_dir = nas_presets_dir.join(MACHINE_PREFS_DIR_NAME);
    fs::create_dir_all(&machine_prefs_dir).map_err(|e| {
        format!(
            "Failed to create NAS machine_prefs directory {:?}: {}",
            machine_prefs_dir, e
        )
    })?;

    let safe_id = sanitize_machine_id(&settings.machine_id);
    let archive_name = format!("{}_agprefs.tar.zst", safe_id);
    let tmp_path = machine_prefs_dir.join(format!(".tmp_prefs_{}.tar.zst", uuid::Uuid::new_v4()));
    let mut tmp_guard = AutoCleanPath::file(tmp_path.clone());

    let (digest, _) = write_tar_zst_files(
        TarZstWriteOptions {
            dest_tmp_path: &tmp_path,
            files: &files_to_pack,
            total_bytes,
            compression_level: settings.zstd_compression_level,
            phase: "BackingUpPrefs",
            message: "Backing up per-machine Lightroom preferences (disaster recovery)...",
            cancel_flag,
        },
        progress_cb,
    )?;

    verify_archive_blake3(
        &tmp_path,
        &digest,
        "VerifyingPrefs",
        "Verifying per-machine preferences backup over SMB...",
        cancel_flag,
        progress_cb,
    )?;

    let final_path = machine_prefs_dir.join(&archive_name);
    atomic_replace_file(&tmp_path, &final_path).map_err(|e| {
        format!(
            "Failed to commit machine preferences backup {:?}: {}",
            final_path, e
        )
    })?;
    tmp_guard.disarm();

    write_sidecar_atomic(&final_path, &digest, &archive_name)?;
    Ok(true)
}

/// Pushes all local allowlisted presets/profiles/settings to `<nas_root>\_global_presets\`
/// with atomic temp archive, SMB read-back BLAKE3 verification, atomic manifest commit,
/// retention pruning, optional per-machine preferences backup, and local sync state update.
pub fn push_presets_to_nas<F>(
    appdata_root: &Path,
    nas_root: &Path,
    state_dir: &Path,
    settings: &AppSettings,
    cancel_flag: &AtomicBool,
    progress_cb: F,
) -> Result<PresetsPushReport, String>
where
    F: Fn(ProgressEvent),
{
    check_cancelled(cancel_flag)?;
    if nas_root.as_os_str().is_empty() || !nas_root.exists() {
        return Err(
            "NAS target path is offline or unreachable. Connect to the NAS before pushing global presets."
                .to_string(),
        );
    }

    let nas_presets_dir = nas_root.join(GLOBAL_PRESETS_DIR_NAME);
    fs::create_dir_all(&nas_presets_dir).map_err(|e| {
        format!(
            "Failed to create NAS global presets directory {:?}: {}",
            nas_presets_dir, e
        )
    })?;

    progress_cb(ProgressEvent {
        phase: "Scanning".to_string(),
        bytes_processed: 0,
        total_bytes: 0,
        rate_mb_s: 0.0,
        message: "Scanning and hashing local Adobe presets & profiles...".to_string(),
    });

    let include_modules = settings.sync_presets_include_modules;
    let local_files = scan_local_presets(appdata_root, include_modules)?;
    let mut files_to_pack = Vec::with_capacity(local_files.len());
    let mut uncompressed_bytes = 0u64;
    for (key, entry) in &local_files {
        let abs = resolve_allowlisted_local_path(appdata_root, key, include_modules)?;
        files_to_pack.push((key.clone(), abs));
        uncompressed_bytes += entry.size;
    }

    check_cancelled(cancel_flag)?;

    let tmp_archive_path = nas_presets_dir.join(format!(".tmp_{}.tar.zst", uuid::Uuid::new_v4()));
    let mut tmp_guard = AutoCleanPath::file(tmp_archive_path.clone());

    let (archive_blake3, compressed_bytes) = write_tar_zst_files(
        TarZstWriteOptions {
            dest_tmp_path: &tmp_archive_path,
            files: &files_to_pack,
            total_bytes: uncompressed_bytes,
            compression_level: settings.zstd_compression_level,
            phase: "Compressing",
            message: &format!("Compressing {} preset file(s) to NAS...", files_to_pack.len()),
            cancel_flag,
        },
        &progress_cb,
    )?;

    check_cancelled(cancel_flag)?;

    verify_archive_blake3(
        &tmp_archive_path,
        &archive_blake3,
        "VerifyingNAS",
        "Verifying global presets archive over SMB (BLAKE3 read-back)...",
        cancel_flag,
        &progress_cb,
    )?;

    check_cancelled(cancel_flag)?;

    let archive_filename = unique_timestamped_archive_name(&nas_presets_dir, NAS_ARCHIVE_PREFIX);
    let final_archive_path = nas_presets_dir.join(&archive_filename);
    atomic_replace_file(&tmp_archive_path, &final_archive_path).map_err(|e| {
        format!(
            "Failed to promote global presets archive {:?}: {}",
            final_archive_path, e
        )
    })?;
    tmp_guard.disarm();

    write_sidecar_atomic(&final_archive_path, &archive_blake3, &archive_filename)?;

    let updated_at = Utc::now().to_rfc3339();
    let manifest = PresetsManifest {
        schema_version: PRESETS_SCHEMA_VERSION,
        updated_by_id: settings.machine_id.clone(),
        updated_by_name: settings.machine_name.clone(),
        updated_at: updated_at.clone(),
        archive_filename: archive_filename.clone(),
        archive_blake3: archive_blake3.clone(),
        files: local_files.clone(),
    };

    progress_cb(ProgressEvent {
        phase: "UpdatingManifest".to_string(),
        bytes_processed: compressed_bytes,
        total_bytes: compressed_bytes,
        rate_mb_s: 0.0,
        message: "Committing latest_presets.json manifest on NAS...".to_string(),
    });
    write_manifest_atomic(&nas_presets_dir, &manifest)?;

    let pruned_archives = prune_versioned_archives(
        &nas_presets_dir,
        NAS_ARCHIVE_PREFIX,
        settings.presets_retention_count,
        Some(&archive_filename),
    );

    let machine_prefs_backed_up =
        backup_machine_preferences(appdata_root, &nas_presets_dir, settings, cancel_flag, &progress_cb)?;

    let sync_state = LocalPresetsSyncState {
        last_synced_at: Some(updated_at.clone()),
        last_synced_archive_blake3: Some(archive_blake3.clone()),
        files: local_files.clone(),
    };
    save_local_presets_sync_state(state_dir, &sync_state)?;

    tracing::info!(
        archive = %archive_filename,
        file_count = local_files.len(),
        compressed_bytes = compressed_bytes,
        uncompressed_bytes = uncompressed_bytes,
        blake3 = %archive_blake3,
        machine_prefs_backed_up = machine_prefs_backed_up,
        pruned_count = pruned_archives.len(),
        "Pushed global Adobe presets to NAS"
    );

    progress_cb(ProgressEvent {
        phase: "Complete".to_string(),
        bytes_processed: compressed_bytes,
        total_bytes: compressed_bytes,
        rate_mb_s: 0.0,
        message: format!("Pushed {} global preset file(s) to NAS.", local_files.len()),
    });

    Ok(PresetsPushReport {
        archive_filename,
        archive_path: final_archive_path.to_string_lossy().to_string(),
        archive_blake3,
        file_count: local_files.len(),
        compressed_bytes,
        uncompressed_bytes,
        machine_prefs_backed_up,
        pruned_archives,
        updated_at,
    })
}

/// Pulls global presets from `<nas_root>\_global_presets\` and applies a 3-way merge.
/// Refuses to run if Lightroom Classic or Photoshop is running.
pub fn pull_presets_from_nas<F>(
    appdata_root: &Path,
    nas_root: &Path,
    state_dir: &Path,
    mode: PullMode,
    settings: &AppSettings,
    cancel_flag: &AtomicBool,
    progress_cb: F,
) -> Result<PresetsPullReport, String>
where
    F: Fn(ProgressEvent),
{
    pull_presets_from_nas_with_guard(
        appdata_root,
        nas_root,
        state_dir,
        mode,
        settings,
        true,
        cancel_flag,
        progress_cb,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn pull_presets_from_nas_with_guard<F>(
    appdata_root: &Path,
    nas_root: &Path,
    state_dir: &Path,
    mode: PullMode,
    settings: &AppSettings,
    enforce_process_check: bool,
    cancel_flag: &AtomicBool,
    progress_cb: F,
) -> Result<PresetsPullReport, String>
where
    F: Fn(ProgressEvent),
{
    check_cancelled(cancel_flag)?;
    if enforce_process_check {
        if let Some(app) = is_adobe_editing_app_running() {
            return Err(format!(
                "{} is currently running. Please close {} before pulling global presets.",
                app, app
            ));
        }
    }

    if nas_root.as_os_str().is_empty() || !nas_root.exists() {
        return Err(
            "NAS target path is offline or unreachable. Connect to the NAS before pulling global presets."
                .to_string(),
        );
    }

    let nas_presets_dir = nas_root.join(GLOBAL_PRESETS_DIR_NAME);
    let manifest = load_presets_manifest(&nas_presets_dir)?.ok_or_else(|| {
        "Global presets have not been initialized on the NAS yet. Push presets from your primary PC first."
            .to_string()
    })?;

    // Reject path traversal in manifest archive_filename
    if manifest.archive_filename.is_empty()
        || manifest.archive_filename.contains('/')
        || manifest.archive_filename.contains('\\')
        || manifest.archive_filename.contains("..")
    {
        return Err(format!(
            "Invalid archive filename '{}' in presets manifest.",
            manifest.archive_filename
        ));
    }

    let nas_archive_path = nas_presets_dir.join(&manifest.archive_filename);
    if !nas_archive_path.is_file() {
        return Err(format!(
            "Referenced presets archive '{}' is missing on the NAS.",
            manifest.archive_filename
        ));
    }

    verify_archive_blake3(
        &nas_archive_path,
        &manifest.archive_blake3,
        "VerifyingNAS",
        "Verifying NAS presets archive integrity (BLAKE3)...",
        cancel_flag,
        &progress_cb,
    )?;

    check_cancelled(cancel_flag)?;

    let include_modules = settings.sync_presets_include_modules;
    let local_now = scan_local_presets(appdata_root, include_modules)?;
    let prev_state = load_local_presets_sync_state(state_dir)?;
    let diff = compute_diff_from_maps(
        &local_now,
        &prev_state.files,
        &manifest.files,
        include_modules,
        Some(manifest.updated_by_name.clone()),
        Some(manifest.updated_at.clone()),
    );

    fs::create_dir_all(state_dir).map_err(|e| {
        format!(
            "Failed to create local state directory {:?}: {}",
            state_dir, e
        )
    })?;
    let staging_dir = state_dir.join(format!(".tmp_presets_pull_{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&staging_dir)
        .map_err(|e| format!("Failed to create staging dir {:?}: {}", staging_dir, e))?;
    let _staging_guard = AutoCleanPath::dir(staging_dir.clone());

    extract_allowlisted_archive(
        &nas_archive_path,
        &staging_dir,
        include_modules,
        cancel_flag,
        &progress_cb,
    )?;

    check_cancelled(cancel_flag)?;

    progress_cb(ProgressEvent {
        phase: "CreatingRollback".to_string(),
        bytes_processed: 0,
        total_bytes: 0,
        rate_mb_s: 0.0,
        message: "Creating automatic local rollback snapshot...".to_string(),
    });
    let rollback_dir = state_dir.join(PRESETS_BACKUPS_DIR_NAME);
    let rollback_path = create_local_presets_rollback_scoped(
        appdata_root,
        &rollback_dir,
        settings.presets_retention_count,
        include_modules,
    )?;

    // Defense-in-depth process check right before mutating %APPDATA%\Adobe\
    if enforce_process_check {
        if let Some(app) = is_adobe_editing_app_running() {
            return Err(format!(
                "{} was launched during download. Pull aborted before modifying local presets.",
                app
            ));
        }
    }

    progress_cb(ProgressEvent {
        phase: "Applying".to_string(),
        bytes_processed: 0,
        total_bytes: 0,
        rate_mb_s: 0.0,
        message: "Applying 3-way merge to local Adobe presets...".to_string(),
    });

    let mut applied_count = 0usize;
    let mut deleted_count = 0usize;
    let mut conflict_files = Vec::new();
    let mut merged_base = prev_state.files;

    // 1. Apply new_on_nas and modified_on_nas
    for key in diff.new_on_nas.iter().chain(diff.modified_on_nas.iter()) {
        let staged = resolve_staged_path(&staging_dir, key, include_modules)?;
        if !staged.is_file() {
            tracing::warn!(
                key = %key,
                archive = %manifest.archive_filename,
                "Manifest entry missing from presets archive; skipping"
            );
            continue;
        }
        let target = resolve_allowlisted_local_path(appdata_root, key, include_modules)?;
        atomic_copy_file(&staged, &target)?;
        applied_count += 1;
        if let Some(entry) = manifest.files.get(key) {
            merged_base.insert(key.clone(), entry.clone());
        }
    }

    // 2. Non-destructive conflicts: never overwrite local file; write sibling (Conflict - ...)
    for key in &diff.conflicts {
        if let Some(nas_entry) = manifest.files.get(key) {
            let staged = resolve_staged_path(&staging_dir, key, include_modules)?;
            if staged.is_file() {
                let sibling_key =
                    conflict_sibling_key(key, Some(manifest.updated_by_name.as_str()));
                let sibling_target =
                    resolve_allowlisted_local_path(appdata_root, &sibling_key, include_modules)?;
                atomic_copy_file(&staged, &sibling_target)?;
                conflict_files.push(sibling_key);
            }
            // Advance base to NAS entry so subsequent diffs treat the local copy as modified_locally
            // instead of looping on the same conflict forever.
            merged_base.insert(key.clone(), nas_entry.clone());
        } else {
            // Deleted on NAS, modified locally: keep local copy intact and drop from base.
            merged_base.remove(key);
        }
    }

    // 3. Deletions on NAS: untouched in SafeMerge, deleted in MirrorNas
    for key in &diff.deleted_on_nas {
        if mode == PullMode::MirrorNas {
            let target = resolve_allowlisted_local_path(appdata_root, key, include_modules)?;
            if target.is_file() {
                fs::remove_file(&target)
                    .map_err(|e| format!("Failed deleting {:?}: {}", target, e))?;
                deleted_count += 1;
            }
        }
        merged_base.remove(key);
    }

    // 4. Record any files already identical between local and NAS
    for (key, nas_entry) in &manifest.files {
        if !is_key_in_allowlist(key, include_modules) {
            continue;
        }
        if let Some(local_entry) = local_now.get(key) {
            if local_entry.blake3 == nas_entry.blake3 {
                merged_base.insert(key.clone(), nas_entry.clone());
            }
        }
    }

    let updated_at = Utc::now().to_rfc3339();
    let new_state = LocalPresetsSyncState {
        last_synced_at: Some(updated_at.clone()),
        last_synced_archive_blake3: Some(manifest.archive_blake3),
        files: merged_base,
    };
    save_local_presets_sync_state(state_dir, &new_state)?;

    tracing::info!(
        archive = %manifest.archive_filename,
        mode = ?mode,
        applied_count = applied_count,
        deleted_count = deleted_count,
        conflict_count = conflict_files.len(),
        rollback = %rollback_path.display(),
        "Pulled global Adobe presets from NAS"
    );

    progress_cb(ProgressEvent {
        phase: "Complete".to_string(),
        bytes_processed: 0,
        total_bytes: 0,
        rate_mb_s: 0.0,
        message: format!(
            "Pull complete: {} updated, {} removed, {} conflict copy(s) saved.",
            applied_count,
            deleted_count,
            conflict_files.len()
        ),
    });

    Ok(PresetsPullReport {
        applied_count,
        deleted_count,
        conflict_files,
        rollback_archive_path: Some(rollback_path.to_string_lossy().to_string()),
        nas_archive_filename: manifest.archive_filename,
        updated_at,
    })
}

/// Lists available local pre-pull rollback snapshots in `rollback_dir`, newest first.
pub fn list_presets_rollbacks(rollback_dir: &Path) -> Result<Vec<BackupEntry>, String> {
    if !rollback_dir.is_dir() {
        return Ok(Vec::new());
    }

    let mut entries: Vec<((NaiveDateTime, u32), BackupEntry)> = Vec::new();
    for entry in fs::read_dir(rollback_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(filename) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        let Some((dt, seq)) = parse_presets_archive_timestamp(filename, ROLLBACK_ARCHIVE_PREFIX)
        else {
            continue;
        };
        let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
        let blake3_available = PathBuf::from(format!("{}.blake3", path.to_string_lossy())).is_file();
        entries.push((
            (dt, seq),
            BackupEntry {
                path: path.to_string_lossy().to_string(),
                filename: filename.to_string(),
                created_at: dt.format("%Y-%m-%d %H:%M:%S").to_string(),
                size_bytes,
                blake3_available,
            },
        ));
    }

    entries.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.filename.cmp(&a.1.filename)));
    Ok(entries.into_iter().map(|(_, e)| e).collect())
}

/// Restores a local pre-pull rollback archive into `<appdata_root>\Adobe\`.
/// Refuses to run if Lightroom Classic or Photoshop is running, and requires a valid `.blake3` sidecar.
pub fn restore_presets_rollback(
    rollback_archive: &Path,
    appdata_root: &Path,
) -> Result<String, String> {
    restore_presets_rollback_with_guard(rollback_archive, appdata_root, true)
}

pub fn restore_presets_rollback_with_guard(
    rollback_archive: &Path,
    appdata_root: &Path,
    enforce_process_check: bool,
) -> Result<String, String> {
    if enforce_process_check {
        if let Some(app) = is_adobe_editing_app_running() {
            return Err(format!(
                "{} is currently running. Please close {} before restoring a presets rollback.",
                app, app
            ));
        }
    }

    if !rollback_archive.is_file() {
        return Err(format!(
            "Rollback archive does not exist: {:?}",
            rollback_archive
        ));
    }

    let expected_hash = read_sidecar_blake3(rollback_archive)?.ok_or_else(|| {
        format!(
            "Missing .blake3 checksum sidecar for rollback archive {:?}",
            rollback_archive
        )
    })?;

    let cancel_flag = AtomicBool::new(false);
    verify_archive_blake3(
        rollback_archive,
        &expected_hash,
        "VerifyingRollback",
        "Verifying rollback archive BLAKE3 checksum...",
        &cancel_flag,
        &|_| {},
    )?;

    let parent_dir = rollback_archive
        .parent()
        .ok_or_else(|| format!("Invalid rollback archive path: {:?}", rollback_archive))?;
    let staging_dir = parent_dir.join(format!(".tmp_presets_restore_{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&staging_dir)
        .map_err(|e| format!("Failed creating rollback staging dir {:?}: {}", staging_dir, e))?;
    let _staging_guard = AutoCleanPath::dir(staging_dir.clone());

    let extracted_keys = extract_allowlisted_archive(
        rollback_archive,
        &staging_dir,
        true, // rollback snapshots may contain opted-in Modules
        &cancel_flag,
        &|_| {},
    )?;

    let archive_has_modules = extracted_keys
        .iter()
        .any(|k| k.starts_with("Lightroom/Modules/"));
    let restored_set: BTreeSet<String> = extracted_keys.iter().cloned().collect();

    if enforce_process_check {
        if let Some(app) = is_adobe_editing_app_running() {
            return Err(format!(
                "{} was launched during rollback verification. Restore aborted.",
                app
            ));
        }
    }

    // Remove files in allowlisted dirs that were not in the rollback snapshot
    // (preserve Lightroom/Modules unless the rollback snapshot itself captured Modules).
    let current_local = scan_local_presets(appdata_root, archive_has_modules)?;
    for key in current_local.keys() {
        if !restored_set.contains(key) {
            let local_path =
                resolve_allowlisted_local_path(appdata_root, key, archive_has_modules)?;
            if local_path.is_file() {
                let _ = fs::remove_file(&local_path);
            }
        }
    }

    // Atomically copy every file from rollback snapshot into place
    for key in &extracted_keys {
        let staged = resolve_staged_path(&staging_dir, key, true)?;
        let target = resolve_allowlisted_local_path(appdata_root, key, true)?;
        atomic_copy_file(&staged, &target)?;
    }

    let archive_name = rollback_archive
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("rollback");
    tracing::info!(
        archive = %archive_name,
        restored_count = extracted_keys.len(),
        "Restored local presets rollback snapshot"
    );

    Ok(format!(
        "Restored {} preset file(s) from {}.",
        extracted_keys.len(),
        archive_name
    ))
}
