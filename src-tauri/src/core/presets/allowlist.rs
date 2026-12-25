use std::path::{Path, PathBuf};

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

pub(crate) fn parse_safe_posix_key(key: &str) -> Option<Vec<&str>> {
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

pub(crate) fn resolve_allowlisted_local_path(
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

pub(crate) fn resolve_staged_path(
    staging_dir: &Path,
    key: &str,
    include_modules: bool,
) -> Result<PathBuf, String> {
    if !is_key_in_allowlist(key, include_modules) {
        return Err(format!(
            "Archive entry '{}' is outside the sync allowlist.",
            key
        ));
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
            if c.is_control()
                || matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')
            {
                '_'
            } else {
                c
            }
        })
        .collect();
    sanitized.trim().trim_end_matches('.').trim().to_string()
}

pub(crate) fn sanitize_machine_id(raw: &str) -> String {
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
