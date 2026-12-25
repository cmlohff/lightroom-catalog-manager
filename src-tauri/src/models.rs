use serde::{Deserialize, Serialize};
use ts_rs::TS;

pub fn default_scan_root() -> String {
    std::env::var("USERPROFILE")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(|home| {
            std::path::PathBuf::from(home)
                .join("Pictures")
                .join("Lightroom")
                .to_string_lossy()
                .to_string()
        })
        .unwrap_or_default()
}

pub fn default_machine_name() -> String {
    std::env::var("COMPUTERNAME")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Windows PC".to_string())
}

pub fn default_backup_machine_preferences() -> bool {
    true
}

pub fn default_presets_retention_count() -> usize {
    5
}

pub fn default_theme_preset() -> String {
    "darkroom".to_string()
}

pub fn default_theme_mode() -> String {
    "dark".to_string()
}

pub fn normalize_theme_preset(preset: &str) -> &'static str {
    match preset.trim().to_ascii_lowercase().as_str() {
        "darkroom" => "darkroom",
        "charcoal" => "charcoal",
        "antigravity" => "antigravity",
        "neutral" => "neutral",
        _ => "darkroom",
    }
}

pub fn normalize_theme_mode(mode: &str) -> &'static str {
    match mode.trim().to_ascii_lowercase().as_str() {
        "light" => "light",
        "dark" => "dark",
        _ => "dark",
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AppSettings {
    pub scan_root: String,
    pub nas_target_path: String,
    pub retention_count: u32,
    pub zstd_compression_level: i32,
    pub auto_prune_after_snapshot: bool,
    pub dark_mode: bool,
    #[serde(default = "default_theme_preset")]
    #[ts(type = "\"darkroom\" | \"charcoal\" | \"antigravity\" | \"neutral\"")]
    pub theme_preset: String,
    #[serde(default = "default_theme_mode")]
    #[ts(type = "\"dark\" | \"light\"")]
    pub theme_mode: String,
    #[serde(default)]
    pub machine_id: String,
    #[serde(default)]
    pub machine_name: String,
    #[serde(default)]
    pub sync_presets_include_modules: bool,
    #[serde(default = "default_backup_machine_preferences")]
    pub backup_machine_preferences: bool,
    #[serde(default = "default_presets_retention_count")]
    pub presets_retention_count: usize,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            scan_root: default_scan_root(),
            nas_target_path: String::new(),
            retention_count: 3,
            zstd_compression_level: 3,
            auto_prune_after_snapshot: true,
            dark_mode: true,
            theme_preset: default_theme_preset(),
            theme_mode: default_theme_mode(),
            machine_id: uuid::Uuid::new_v4().to_string(),
            machine_name: default_machine_name(),
            sync_presets_include_modules: false,
            backup_machine_preferences: default_backup_machine_preferences(),
            presets_retention_count: default_presets_retention_count(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, TS)]
pub struct CheckoutLease {
    pub schema_version: u32,
    pub lease_id: String,
    pub catalog_name: String,
    pub checked_out_by_id: String,
    pub checked_out_by_name: String,
    pub checked_out_at: String,
    pub base_backup_filename: String,
    pub base_backup_blake3: String,
    #[ts(optional = nullable)]
    pub smart_previews_filename: Option<String>,
    #[ts(optional = nullable)]
    pub smart_previews_blake3: Option<String>,
    #[ts(optional = nullable)]
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, TS)]
pub struct LastCheckin {
    pub schema_version: u32,
    pub checked_in_by_id: String,
    pub checked_in_by_name: String,
    pub checked_in_at: String,
    pub checkin_backup_filename: String,
    pub checkin_backup_blake3: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq, TS)]
pub struct LocalSyncState {
    #[serde(default)]
    #[ts(optional = nullable)]
    pub last_synced_backup_blake3: Option<String>,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub last_synced_at: Option<String>,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub active_lease: Option<CheckoutLease>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq, TS)]
#[serde(tag = "state")]
pub enum CheckoutStatus {
    #[default]
    Available,
    CheckedOutHere { lease: CheckoutLease },
    CheckedOutElsewhere { lease: CheckoutLease },
    CheckinPendingPull { checkin: LastCheckin },
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct EnvironmentStatus {
    pub lightroom_running: bool,
    #[serde(default)]
    pub photoshop_running: bool,
    pub nas_reachable: bool,
    pub nas_resolved_path: String,
    #[ts(type = "number")]
    pub local_free_space_bytes: u64,
    #[ts(optional = nullable, type = "number | null")]
    pub nas_free_space_bytes: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct CatalogInfo {
    pub catalog_dir: String,
    pub catalog_name: String,
    pub lrcat_file_path: String,
    #[ts(type = "number")]
    pub lrcat_size_bytes: u64,
    #[ts(type = "number")]
    pub lrcat_data_size_bytes: u64,
    #[ts(type = "number")]
    pub preview_size_bytes: u64,
    #[ts(type = "number")]
    pub smart_previews_size_bytes: u64,
    pub nas_smart_previews_available: bool,
    #[ts(type = "number")]
    pub nas_smart_previews_size_bytes: u64,
    pub has_local_presets: bool,
    pub is_locked: bool,
    pub local_backup_count: usize,
    pub nas_backup_count: usize,
    #[serde(default)]
    pub pending_nas_push_count: usize,
    pub quarantined_files_exist: bool,
    pub last_modified: String,
    pub checkout_status: CheckoutStatus,
    pub is_nas_only: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct SnapshotRequest {
    #[serde(default)]
    #[ts(optional = nullable)]
    pub operation_id: Option<String>,
    pub catalog_dir: String,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub catalog_name: Option<String>,
    pub replicate_to_nas: bool,
    #[ts(optional = nullable)]
    pub custom_nas_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct SnapshotReport {
    pub catalog_name: String,
    pub local_backup_path: String,
    #[ts(optional = nullable)]
    pub nas_backup_path: Option<String>,
    #[ts(type = "number")]
    pub uncompressed_bytes: u64,
    #[ts(type = "number")]
    pub compressed_bytes: u64,
    pub compression_ratio: f32,
    pub duration_seconds: f32,
    pub blake3_hash: String,
    pub nas_replicated: bool,
    #[ts(optional = nullable)]
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct RestoreRequest {
    #[serde(default)]
    #[ts(optional = nullable)]
    pub operation_id: Option<String>,
    pub backup_file_path: String,
    pub catalog_dir: String,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub catalog_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct RestoreReport {
    pub catalog_name: String,
    pub restored_files: Vec<String>,
    pub quarantined_files: Vec<String>,
    pub integrity_verified: bool,
    pub lrcat_verified: bool,
    pub data_store_verified: bool,
    pub data_file_count: usize,
    pub blake3_verified: bool,
    #[ts(optional = nullable)]
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct BackupFileMeta {
    pub path: String,
    pub filename: String,
    pub created_at: String,
    #[ts(type = "number")]
    pub size_bytes: u64,
    pub is_nas: bool,
    #[serde(default)]
    pub on_nas: bool,
    pub blake3_available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct PushBackupToNasRequest {
    #[serde(default)]
    #[ts(optional = nullable)]
    pub operation_id: Option<String>,
    pub catalog_dir: String,
    pub catalog_name: String,
    pub local_backup_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct ReplicationReport {
    pub local_archive_path: String,
    pub nas_archive_path: String,
    pub blake3_hash: String,
    #[ts(type = "number")]
    pub bytes_copied: u64,
    pub already_synced: bool,
    pub duration_seconds: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct RetentionReport {
    pub catalog_dir: String,
    pub total_backups: usize,
    pub expired_candidates: Vec<BackupFileMeta>,
    #[ts(type = "number")]
    pub bytes_reclaimable: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct PruneReport {
    pub deleted_files: Vec<String>,
    #[ts(type = "number")]
    pub bytes_freed: u64,
    #[serde(default)]
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct ProgressEvent {
    pub phase: String, // "CheckingIntegrity", "Compacting", "Compressing", "WritingSidecar", "ReplicatingToNAS", "Complete"
    #[ts(type = "number")]
    pub bytes_processed: u64,
    #[ts(type = "number")]
    pub total_bytes: u64,
    pub rate_mb_s: f32,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct PrepareTravelBundleRequest {
    #[serde(default)]
    #[ts(optional = nullable)]
    pub operation_id: Option<String>,
    pub catalog_dir: String,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub catalog_name: Option<String>,
    pub include_smart_previews: bool,
    #[ts(optional = nullable)]
    pub custom_nas_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct SmartPreviewsBundleReport {
    pub filename: String,
    pub path: String,
    #[ts(type = "number")]
    pub compressed_bytes: u64,
    pub blake3_hash: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct PrepareTravelBundleReport {
    pub snapshot: SnapshotReport,
    pub smart_previews_bundled: bool,
    #[ts(optional = nullable)]
    pub smart_previews: Option<SmartPreviewsBundleReport>,
    #[ts(optional = nullable)]
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct CheckoutRequest {
    #[serde(default)]
    #[ts(optional = nullable)]
    pub operation_id: Option<String>,
    pub catalog_name: String,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub local_catalog_dir: Option<String>,
    pub include_smart_previews: bool,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct CheckoutReport {
    pub catalog_name: String,
    pub local_catalog_dir: String,
    pub lease: CheckoutLease,
    pub restore_report: RestoreReport,
    pub smart_previews_extracted: bool,
    #[ts(optional = nullable)]
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct CheckinConflictReport {
    pub has_conflict: bool,
    pub base_backup_filename: String,
    pub newer_nas_backups: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct CheckinRequest {
    #[serde(default)]
    #[ts(optional = nullable)]
    pub operation_id: Option<String>,
    pub catalog_dir: String,
    pub catalog_name: String,
    #[serde(default)]
    pub force_overwrite: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct CheckinReport {
    pub catalog_name: String,
    pub snapshot_report: SnapshotReport,
    pub last_checkin: LastCheckin,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct PullCheckinRequest {
    #[serde(default)]
    #[ts(optional = nullable)]
    pub operation_id: Option<String>,
    pub catalog_dir: String,
    pub catalog_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct PullCheckinReport {
    pub catalog_name: String,
    pub restore_report: RestoreReport,
    pub last_checkin: LastCheckin,
}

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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, TS)]
pub struct BackupEntry {
    pub path: String,
    pub filename: String,
    pub created_at: String,
    #[ts(type = "number")]
    pub size_bytes: u64,
    pub blake3_available: bool,
}
