use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
pub enum MediaRootLocation {
    Nas,
    Ssd,
    Other,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct MediaFolderInfo {
    /// Path relative to the configured photo root (e.g. `2026/2026-12-04_E-4B/raw`),
    /// or the normalized absolute path if `root_location == Other`.
    pub relative_path: String,
    pub root_location: MediaRootLocation,
    pub file_count: usize,
    #[ts(type = "number")]
    pub total_bytes: u64,
    /// Number of tracked files (+ sidecars) already present at the opposite root (SSD for Nas folders, NAS for Ssd folders).
    pub already_at_dest_count: usize,
    #[ts(type = "number")]
    pub already_at_dest_bytes: u64,
    /// Files needed to copy to the opposite root (missing or newer sidecar).
    pub missing_at_dest_count: usize,
    #[ts(type = "number")]
    pub missing_at_dest_bytes: u64,
    /// Files present on NAS inside this folder that are no longer tracked in `.lrcat` (non-destructive notice).
    pub unreferenced_nas_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct CatalogMediaSummary {
    pub catalog_name: String,
    /// `"local_lrcat"` or `"nas_manifest"`
    pub source: String,
    pub nas_photo_root: String,
    pub ssd_photo_root: String,
    pub nas_root_reachable: bool,
    pub ssd_root_reachable: bool,
    #[ts(optional = nullable, type = "number | null")]
    pub ssd_free_bytes: Option<u64>,
    #[ts(optional = nullable, type = "number | null")]
    pub nas_free_bytes: Option<u64>,
    pub folders: Vec<MediaFolderInfo>,
    pub has_nas_folders: bool,
    pub has_ssd_folders: bool,
    pub total_files_to_return_to_nas: usize,
    #[ts(type = "number")]
    pub total_bytes_to_return_to_nas: u64,
    pub total_unreferenced_nas_files: usize,
    #[ts(optional = nullable)]
    pub warning: Option<String>,
}

/// Lightweight sidecar written to `<nas_catalog_dir>/media_manifest.json` on Snapshot/Check-in
/// so fresh laptops can preview selectable shoot folders before extracting `.tar.zst`.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct MediaManifestFolder {
    pub relative_path: String,
    pub root_location: MediaRootLocation,
    pub file_count: usize,
    #[ts(type = "number")]
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct MediaManifest {
    pub schema_version: u32,
    pub catalog_name: String,
    pub generated_at: String,
    pub nas_photo_root: String,
    pub folders: Vec<MediaManifestFolder>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct InspectCatalogMediaRequest {
    pub catalog_dir: String,
    pub catalog_name: String,
    #[serde(default)]
    pub is_nas_only: bool,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub ssd_photo_root_override: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct StageMediaRequest {
    #[serde(default)]
    #[ts(optional = nullable)]
    pub operation_id: Option<String>,
    pub catalog_dir: String,
    pub catalog_name: String,
    /// Relative folder paths (matching `MediaFolderInfo.relative_path`) to copy NAS -> SSD & remap.
    pub selected_folders: Vec<String>,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub ssd_photo_root_override: Option<String>,
    #[serde(default)]
    pub verify_blake3: bool,
    /// When true, copies selected RAWs from NAS -> SSD without modifying this PC's `.lrcat`
    /// (useful for pre-staging an external SSD on a wired Desktop before checking out on a WiFi Laptop).
    #[serde(default)]
    pub skip_remap: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct StageMediaReport {
    pub catalog_name: String,
    pub folders_staged: usize,
    pub files_copied: usize,
    pub files_skipped: usize,
    #[ts(type = "number")]
    pub bytes_copied: u64,
    pub roots_remapped: usize,
    #[ts(optional = nullable)]
    pub pre_remap_backup_path: Option<String>,
    pub verified_blake3: bool,
    #[ts(optional = nullable)]
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct ReturnMediaRequest {
    #[serde(default)]
    #[ts(optional = nullable)]
    pub operation_id: Option<String>,
    pub catalog_dir: String,
    pub catalog_name: String,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub ssd_photo_root_override: Option<String>,
    #[serde(default)]
    pub verify_blake3: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct UnreferencedNasFolderNotice {
    pub relative_path: String,
    pub unreferenced_count: usize,
    pub sample_filenames: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct ReturnMediaReport {
    pub catalog_name: String,
    pub files_copied: usize,
    pub files_skipped: usize,
    #[ts(type = "number")]
    pub bytes_copied: u64,
    pub roots_remapped: usize,
    pub roots_merged: usize,
    #[ts(optional = nullable)]
    pub pre_remap_backup_path: Option<String>,
    pub verified_blake3: bool,
    pub unreferenced_nas_folders: Vec<UnreferencedNasFolderNotice>,
    #[ts(optional = nullable)]
    pub warning: Option<String>,
}
