use super::inspector::{is_dir_entry_up_to_date, scan_dir_entries, DirFileMeta};
use crate::core::io_utils::{atomic_replace_file, compute_file_blake3};
use crate::core::platform::get_available_space;
use crate::core::progress::{check_cancelled, OPERATION_CANCELLED};
use crate::core::AutoCleanPath;
use crate::models::{clamp_media_transfer_workers, ProgressEvent};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const COPY_BUFFER_BYTES: usize = 4 * 1024 * 1024; // 4 MB reusable buffer per worker

#[derive(Debug, Clone)]
pub struct TransferTask {
    pub src: PathBuf,
    pub dest: PathBuf,
    pub size: u64,
    pub is_sidecar: bool,
}

#[derive(Debug, Clone, Default)]
pub struct TransferStats {
    pub files_copied: usize,
    pub files_skipped: usize,
    pub bytes_copied: u64,
}

/// Copies `tasks` in parallel using `worker_count` (clamped 1..=8) threads with 4 MB buffers,
/// atomic temp-file commits, fast skip-existing checks, optional BLAKE3 read-back verification,
/// free-space pre-check, and throttled progress reporting.
pub fn execute_parallel_transfer<F>(
    tasks: &[TransferTask],
    dest_root: &Path,
    worker_count: u32,
    verify_blake3: bool,
    phase_name: &str,
    cancel_flag: &AtomicBool,
    progress_callback: F,
) -> Result<TransferStats, String>
where
    F: Fn(ProgressEvent) + Sync,
{
    check_cancelled(cancel_flag)?;

    let mut pending: Vec<&TransferTask> = Vec::with_capacity(tasks.len());
    let mut skipped = 0usize;
    let mut total_bytes_to_copy = 0u64;

    // Batch directory listings (1 fs::read_dir per unique parent dir) to avoid per-file SMB round-trips
    let mut dir_cache: HashMap<PathBuf, HashMap<String, DirFileMeta>> = HashMap::new();

    for task in tasks {
        check_cancelled(cancel_flag)?;
        let src_parent = task.src.parent().unwrap_or_else(|| Path::new(""));
        let src_name = task
            .src
            .file_name()
            .and_then(|n| n.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        let src_meta = dir_cache
            .entry(src_parent.to_path_buf())
            .or_insert_with(|| scan_dir_entries(src_parent))
            .get(&src_name)
            .cloned();
        let Some(src_meta) = src_meta else {
            return Err(format!("Source media file not found: {:?}", task.src));
        };

        let dest_parent = task.dest.parent().unwrap_or_else(|| Path::new(""));
        let dest_name = task
            .dest
            .file_name()
            .and_then(|n| n.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        let dest_meta = dir_cache
            .entry(dest_parent.to_path_buf())
            .or_insert_with(|| scan_dir_entries(dest_parent))
            .get(&dest_name);

        if is_dir_entry_up_to_date(Some(&src_meta), dest_meta, task.is_sidecar) {
            skipped += 1;
            continue;
        }
        total_bytes_to_copy = total_bytes_to_copy.saturating_add(src_meta.size);
        pending.push(task);
    }

    if pending.is_empty() {
        return Ok(TransferStats {
            files_copied: 0,
            files_skipped: skipped,
            bytes_copied: 0,
        });
    }

    // Free-space pre-check on destination volume
    if let Some(avail) = get_available_space(dest_root) {
        if avail < total_bytes_to_copy {
            return Err(format!(
                "Insufficient free space at {:?}: need {} bytes, only {} bytes available.",
                dest_root, total_bytes_to_copy, avail
            ));
        }
    }

    // Pre-create all unique destination directories once before spawning workers
    let mut created_dirs: HashSet<&Path> = HashSet::new();
    for task in &pending {
        if let Some(parent) = task.dest.parent() {
            if created_dirs.insert(parent) {
                fs::create_dir_all(parent).map_err(|e| {
                    format!("Failed to create destination directory {:?}: {}", parent, e)
                })?;
            }
        }
    }

    let num_workers = (clamp_media_transfer_workers(worker_count) as usize).min(pending.len());
    let next_idx = AtomicUsize::new(0);
    let bytes_processed = AtomicU64::new(0);
    let files_copied = AtomicUsize::new(0);
    let first_error: Mutex<Option<String>> = Mutex::new(None);
    let last_emit = Mutex::new(Instant::now() - Duration::from_secs(1));
    let start_time = Instant::now();
    let total_files = pending.len();

    progress_callback(ProgressEvent {
        phase: phase_name.to_string(),
        bytes_processed: 0,
        total_bytes: total_bytes_to_copy,
        rate_mb_s: 0.0,
        message: format!(
            "Copying {} file(s) using {} parallel stream(s)...",
            total_files, num_workers
        ),
    });

    std::thread::scope(|scope| {
        for _ in 0..num_workers {
            let pending_ref = &pending;
            let next_idx_ref = &next_idx;
            let bytes_processed_ref = &bytes_processed;
            let files_copied_ref = &files_copied;
            let first_error_ref = &first_error;
            let last_emit_ref = &last_emit;
            let cb_ref = &progress_callback;

            scope.spawn(move || {
                let mut buf = vec![0u8; COPY_BUFFER_BYTES];

                loop {
                    if cancel_flag.load(Ordering::Relaxed) {
                        break;
                    }
                    if first_error_ref
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .is_some()
                    {
                        break;
                    }
                    let idx = next_idx_ref.fetch_add(1, Ordering::Relaxed);
                    if idx >= pending_ref.len() {
                        break;
                    }
                    let task = pending_ref[idx];

                    let copy_res = copy_single_file_atomic(
                        &task.src,
                        &task.dest,
                        &mut buf,
                        verify_blake3,
                        cancel_flag,
                        |chunk_bytes| {
                            let processed = bytes_processed_ref
                                .fetch_add(chunk_bytes, Ordering::Relaxed)
                                + chunk_bytes;
                            if let Ok(mut guard) = last_emit_ref.try_lock() {
                                if guard.elapsed() >= Duration::from_millis(100) {
                                    *guard = Instant::now();
                                    let elapsed = start_time.elapsed().as_secs_f64().max(0.001);
                                    let rate_mb_s =
                                        ((processed as f64 / (1024.0 * 1024.0)) / elapsed) as f32;
                                    let done_files = files_copied_ref.load(Ordering::Relaxed);
                                    cb_ref(ProgressEvent {
                                        phase: phase_name.to_string(),
                                        bytes_processed: processed,
                                        total_bytes: total_bytes_to_copy,
                                        rate_mb_s,
                                        message: format!(
                                            "Copied {}/{} file(s) ({:.1} MB/s)...",
                                            done_files, total_files, rate_mb_s
                                        ),
                                    });
                                }
                            }
                        },
                    );

                    match copy_res {
                        Ok(()) => {
                            files_copied_ref.fetch_add(1, Ordering::Relaxed);
                        }
                        Err(e) => {
                            let mut err_guard = first_error_ref
                                .lock()
                                .unwrap_or_else(|poisoned| poisoned.into_inner());
                            if err_guard.is_none() {
                                *err_guard = Some(e);
                            }
                            break;
                        }
                    }
                }
            });
        }
    });

    if cancel_flag.load(Ordering::Relaxed) {
        return Err(OPERATION_CANCELLED.to_string());
    }

    if let Some(err) = first_error
        .into_inner()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
    {
        return Err(err);
    }

    let final_bytes = bytes_processed.load(Ordering::Relaxed);
    let final_copied = files_copied.load(Ordering::Relaxed);
    let elapsed = start_time.elapsed().as_secs_f64().max(0.001);
    let rate_mb_s = ((final_bytes as f64 / (1024.0 * 1024.0)) / elapsed) as f32;

    progress_callback(ProgressEvent {
        phase: phase_name.to_string(),
        bytes_processed: final_bytes,
        total_bytes: total_bytes_to_copy,
        rate_mb_s,
        message: format!(
            "Transferred {} file(s) ({:.1} MB/s, {} skipped).",
            final_copied, rate_mb_s, skipped
        ),
    });

    Ok(TransferStats {
        files_copied: final_copied,
        files_skipped: skipped,
        bytes_copied: final_bytes,
    })
}

fn copy_single_file_atomic<F>(
    src: &Path,
    dest: &Path,
    buf: &mut [u8],
    verify_blake3: bool,
    cancel_flag: &AtomicBool,
    on_chunk: F,
) -> Result<(), String>
where
    F: Fn(u64),
{
    let src_meta =
        fs::metadata(src).map_err(|e| format!("Failed to stat source {:?}: {}", src, e))?;
    let expected_size = src_meta.len();
    let src_mtime = src_meta.modified().ok();

    let parent = dest
        .parent()
        .ok_or_else(|| format!("Invalid destination path {:?}", dest))?;
    let fname = dest
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("media");
    let tmp_path = parent.join(format!(".{}.lcm_tmp_{}", fname, uuid::Uuid::new_v4()));
    let mut tmp_guard = AutoCleanPath::file(tmp_path.clone());

    let mut src_file =
        File::open(src).map_err(|e| format!("Failed to open source {:?}: {}", src, e))?;
    let mut dst_file = File::create(&tmp_path)
        .map_err(|e| format!("Failed to create temp destination {:?}: {}", tmp_path, e))?;

    let mut src_hasher = if verify_blake3 {
        Some(blake3::Hasher::new())
    } else {
        None
    };

    let mut written: u64 = 0;
    loop {
        if cancel_flag.load(Ordering::Relaxed) {
            return Err(OPERATION_CANCELLED.to_string());
        }
        let n = src_file
            .read(buf)
            .map_err(|e| format!("Failed reading {:?}: {}", src, e))?;
        if n == 0 {
            break;
        }
        if let Some(ref mut hasher) = src_hasher {
            hasher.update(&buf[..n]);
        }
        dst_file
            .write_all(&buf[..n])
            .map_err(|e| format!("Failed writing {:?}: {}", tmp_path, e))?;
        written += n as u64;
        on_chunk(n as u64);
    }

    dst_file
        .flush()
        .and_then(|_| dst_file.sync_all())
        .map_err(|e| format!("Failed flushing/syncing {:?}: {}", tmp_path, e))?;

    if written != expected_size {
        return Err(format!(
            "Byte count mismatch copying {:?}: expected {} bytes, wrote {} bytes.",
            src, expected_size, written
        ));
    }

    if let Some(mtime) = src_mtime {
        let _ = dst_file.set_modified(mtime);
    }
    drop(dst_file);

    if let Some(hasher) = src_hasher {
        let src_digest = hasher.finalize().to_hex().to_string();
        let dest_digest = compute_file_blake3(&tmp_path)?;
        if src_digest != dest_digest {
            return Err(format!(
                "BLAKE3 verification failed for {:?}: source {} != destination {}",
                dest, src_digest, dest_digest
            ));
        }
    }

    atomic_replace_file(&tmp_path, dest)
        .map_err(|e| format!("Failed to commit {:?}: {}", dest, e))?;
    tmp_guard.disarm();
    Ok(())
}
