use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    pub scan_root: String,
    pub nas_target_path: String,
    pub retention_count: u32,
    pub zstd_compression_level: i32,
    pub auto_prune_after_snapshot: bool,
    pub dark_mode: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            scan_root: r"C:\Lightroom Catalogs".to_string(),
            nas_target_path: r"Z:\Photos\_lightroom-catalog-backups".to_string(),
            retention_count: 3,
            zstd_compression_level: 3,
            auto_prune_after_snapshot: true,
            dark_mode: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnvironmentStatus {
    pub lightroom_running: bool,
    pub nas_reachable: bool,
    pub nas_resolved_path: String,
    pub local_free_space_bytes: u64,
    pub nas_free_space_bytes: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogInfo {
    pub catalog_dir: String,
    pub catalog_name: String,
    pub lrcat_file_path: String,
    pub lrcat_size_bytes: u64,
    pub lrcat_data_size_bytes: u64,
    pub preview_size_bytes: u64,
    pub has_local_presets: bool,
    pub is_locked: bool,
    pub local_backup_count: usize,
    pub nas_backup_count: usize,
    pub quarantined_files_exist: bool,
    pub last_modified: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SnapshotRequest {
    pub catalog_dir: String,
    #[serde(default)]
    pub catalog_name: Option<String>,
    pub replicate_to_nas: bool,
    pub custom_nas_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SnapshotReport {
    pub catalog_name: String,
    pub local_backup_path: String,
    pub nas_backup_path: Option<String>,
    pub uncompressed_bytes: u64,
    pub compressed_bytes: u64,
    pub compression_ratio: f32,
    pub duration_seconds: f32,
    pub blake3_hash: String,
    pub nas_replicated: bool,
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RestoreRequest {
    pub backup_file_path: String,
    pub catalog_dir: String,
    #[serde(default)]
    pub catalog_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RestoreReport {
    pub catalog_name: String,
    pub restored_files: Vec<String>,
    pub quarantined_files: Vec<String>,
    pub integrity_verified: bool,
    pub lrcat_verified: bool,
    pub data_store_verified: bool,
    pub data_file_count: usize,
    pub blake3_verified: bool,
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupFileMeta {
    pub path: String,
    pub filename: String,
    pub created_at: String,
    pub size_bytes: u64,
    pub is_nas: bool,
    pub blake3_available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RetentionReport {
    pub catalog_dir: String,
    pub total_backups: usize,
    pub expired_candidates: Vec<BackupFileMeta>,
    pub bytes_reclaimable: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PruneReport {
    pub deleted_files: Vec<String>,
    pub bytes_freed: u64,
    #[serde(default)]
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProgressEvent {
    pub phase: String, // "CheckingIntegrity", "Compacting", "Compressing", "WritingSidecar", "ReplicatingToNAS", "Complete"
    pub bytes_processed: u64,
    pub total_bytes: u64,
    pub rate_mb_s: f32,
    pub message: String,
}
