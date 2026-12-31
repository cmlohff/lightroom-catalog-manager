pub mod inspector;
pub mod remap;
pub mod transfer;
pub mod workflow;

pub use inspector::{
    build_catalog_media_summary, read_nas_media_manifest, write_nas_media_manifest,
    MEDIA_MANIFEST_FILENAME,
};
pub use remap::{remap_catalog_roots, RemapCatalogOptions, RemapReport};
pub use transfer::{execute_parallel_transfer, TransferStats, TransferTask};
pub use workflow::{
    inspect_catalog_media, stage_catalog_media_cancellable, sync_catalog_media_to_nas_cancellable,
    ReturnMediaOptions, StageMediaOptions,
};

use std::path::{Path, PathBuf};

/// Normalizes a root folder path to Lightroom's internal SQLite format:
/// forward slashes with a single trailing `/`.
/// Examples:
/// - `Z:\Photos` -> `Z:/Photos/`
/// - `\\nas\Photos\` -> `//nas/Photos/`
/// - `""` -> `""`
pub fn normalize_lr_root(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let forward = trimmed.replace('\\', "/");
    let is_unc = forward.starts_with("//");
    let stripped = forward.trim_end_matches('/');
    if stripped.is_empty() {
        return String::new();
    }
    let mut out = String::with_capacity(stripped.len() + 1);
    if is_unc && !stripped.starts_with("//") {
        out.push_str("//");
        out.push_str(stripped.trim_start_matches('/'));
    } else {
        out.push_str(stripped);
    }
    out.push('/');
    out
}

/// Normalizes a relative folder path for display (`2026/2026-12-04_E-4B/raw`).
pub fn normalize_relative_display(raw: &str) -> String {
    raw.trim()
        .replace('\\', "/")
        .trim_matches('/')
        .to_string()
}

/// Case-insensitive key for comparing relative paths on Windows.
pub fn normalize_relative_key(raw: &str) -> String {
    normalize_relative_display(raw).to_ascii_lowercase()
}

/// Case-insensitive prefix strip for Lightroom forward-slash paths.
/// Both `full_lr_path` and `root_lr_prefix` should be normalized with forward slashes;
/// `root_lr_prefix` must end with `/`.
pub fn strip_lr_prefix<'a>(full_lr_path: &'a str, root_lr_prefix: &str) -> Option<&'a str> {
    if root_lr_prefix.is_empty() {
        return None;
    }
    let full_lower = full_lr_path.to_ascii_lowercase();
    let root_lower = root_lr_prefix.to_ascii_lowercase();
    if full_lower.starts_with(&root_lower) {
        Some(&full_lr_path[root_lr_prefix.len()..])
    } else {
        // Also handle exact match without trailing slash (e.g. `Z:/Photos` vs `Z:/Photos/`)
        let root_no_slash = root_lower.trim_end_matches('/');
        if full_lower == root_no_slash {
            Some("")
        } else {
            None
        }
    }
}

/// Converts a Lightroom forward-slash path (`Z:/Photos/2026/` or `//nas/Photos/`)
/// to a native OS `PathBuf` (`Z:\Photos\2026` or `\\nas\Photos` on Windows).
pub fn lr_path_to_os_path(lr_path: &str) -> PathBuf {
    #[cfg(windows)]
    {
        let converted = lr_path.replace('/', "\\");
        PathBuf::from(converted)
    }
    #[cfg(not(windows))]
    {
        PathBuf::from(lr_path)
    }
}

/// Joins an OS root path with a normalized Lightroom relative path (`2026/2026-12-04_E-4B/raw`).
pub fn join_root_and_relative(root_os: &Path, relative_lr: &str) -> PathBuf {
    let mut path = root_os.to_path_buf();
    for segment in normalize_relative_display(relative_lr).split('/') {
        if !segment.is_empty() && segment != "." && segment != ".." {
            path.push(segment);
        }
    }
    path
}
