use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, TS)]
pub struct PresetFileEntry {
    pub blake3: String,
    #[ts(type = "number")]
    pub size: u64,
    #[ts(type = "number")]
    pub mtime_secs: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, TS)]
pub struct PresetsManifest {
    pub schema_version: u32,
    pub updated_by_id: String,
    pub updated_by_name: String,
    pub updated_at: String,
    pub archive_filename: String,
    pub archive_blake3: String,
    pub files: std::collections::BTreeMap<String, PresetFileEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, TS)]
pub struct LocalPresetsSyncState {
    #[serde(default)]
    #[ts(optional = nullable)]
    pub last_synced_at: Option<String>,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub last_synced_archive_blake3: Option<String>,
    #[serde(default)]
    pub files: std::collections::BTreeMap<String, PresetFileEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, TS)]
pub enum PresetsSyncStatus {
    Synced,
    UpdateAvailable,
    LocalChanges,
    Diverged,
    NasNotInitialized,
    Offline,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, TS)]
pub struct PresetsDiffSummary {
    pub status: PresetsSyncStatus,
    pub new_on_nas: Vec<String>,
    pub modified_on_nas: Vec<String>,
    pub deleted_on_nas: Vec<String>,
    pub new_locally: Vec<String>,
    pub modified_locally: Vec<String>,
    pub deleted_locally: Vec<String>,
    pub conflicts: Vec<String>,
    #[ts(optional = nullable)]
    pub nas_updated_by: Option<String>,
    #[ts(optional = nullable)]
    pub nas_updated_at: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, TS)]
pub enum PullMode {
    SafeMerge,
    MirrorNas,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct PresetsPushReport {
    pub archive_filename: String,
    pub archive_path: String,
    pub archive_blake3: String,
    pub file_count: usize,
    #[ts(type = "number")]
    pub compressed_bytes: u64,
    #[ts(type = "number")]
    pub uncompressed_bytes: u64,
    pub machine_prefs_backed_up: bool,
    pub pruned_archives: Vec<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct PresetsPullReport {
    pub applied_count: usize,
    pub deleted_count: usize,
    pub conflict_files: Vec<String>,
    #[ts(optional = nullable)]
    pub rollback_archive_path: Option<String>,
    pub nas_archive_filename: String,
    pub updated_at: String,
}
