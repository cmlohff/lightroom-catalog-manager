use crate::core::platform::replace_file_atomic;
use crate::core::AutoCleanPath;
use std::fs::{self, File};
use std::io::{BufReader, Read, Write};
use std::path::{Path, PathBuf};

/// Streaming writer wrapper that computes a BLAKE3 digest and byte count as data passes through.
pub struct HashingWriter<W: Write> {
    writer: W,
    hasher: blake3::Hasher,
    bytes_written: u64,
}

impl<W: Write> HashingWriter<W> {
    pub fn new(writer: W) -> Self {
        Self {
            writer,
            hasher: blake3::Hasher::new(),
            bytes_written: 0,
        }
    }

    pub fn finalize(self) -> (W, String, u64) {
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

/// Atomically replaces `dest` with `src`, working reliably on Windows NTFS and SMB shares.
pub fn atomic_replace_file(src: &Path, dest: &Path) -> std::io::Result<()> {
    replace_file_atomic(src, dest)
}

pub fn write_text_atomic(dest: &Path, content: &str) -> Result<(), String> {
    let parent = dest
        .parent()
        .ok_or_else(|| format!("Invalid destination path: {:?}", dest))?;
    fs::create_dir_all(parent)
        .map_err(|e| format!("Failed to create directory {:?}: {}", parent, e))?;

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

pub fn write_json_atomic<T: serde::Serialize>(dest: &Path, value: &T) -> Result<(), String> {
    let json = serde_json::to_string_pretty(value)
        .map_err(|e| format!("Failed to serialize JSON: {}", e))?;
    write_text_atomic(dest, &json)
}

/// Writes a `<digest>  <archive_filename>\n` BLAKE3 sidecar atomically to `sidecar_path`.
pub fn write_sidecar_atomic(
    sidecar_path: &Path,
    digest: &str,
    archive_filename: &str,
) -> Result<(), String> {
    let content = format!("{}  {}\n", digest, archive_filename);
    write_text_atomic(sidecar_path, &content)
}

pub fn compute_file_blake3(path: &Path) -> Result<String, String> {
    let f = File::open(path).map_err(|e| format!("Failed to open {:?} for hashing: {}", path, e))?;
    let mut reader = BufReader::with_capacity(256 * 1024, f);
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

pub fn sidecar_path_for(archive_path: &Path) -> PathBuf {
    PathBuf::from(format!("{}.blake3", archive_path.to_string_lossy()))
}

pub fn read_sidecar_blake3(archive_path: &Path) -> Result<Option<String>, String> {
    let sidecar_path = sidecar_path_for(archive_path);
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
        return Err(format!(
            "BLAKE3 sidecar {:?} is empty or malformed.",
            sidecar_path
        ));
    }
    Ok(Some(hash))
}
