use super::checkout::CheckoutStatus;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, TS)]
pub struct BackupEntry {
    pub path: String,
    pub filename: String,
    pub created_at: String,
    #[ts(type = "number")]
    pub size_bytes: u64,
    pub blake3_available: bool,
}
