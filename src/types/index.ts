export interface AppSettings {
  scan_root: string;
  nas_target_path: string;
  retention_count: number;
  zstd_compression_level: number;
  auto_prune_after_snapshot: boolean;
  dark_mode: boolean;
}

export interface EnvironmentStatus {
  lightroom_running: boolean;
  nas_reachable: boolean;
  nas_resolved_path: string;
  local_free_space_bytes: number;
  nas_free_space_bytes?: number;
}

export interface CatalogInfo {
  catalog_dir: string;
  catalog_name: string;
  lrcat_file_path: string;
  lrcat_size_bytes: number;
  lrcat_data_size_bytes: number;
  preview_size_bytes: number;
  has_local_presets: boolean;
  is_locked: boolean;
  local_backup_count: number;
  nas_backup_count: number;
  quarantined_files_exist: boolean;
  last_modified: string;
}

export interface SnapshotRequest {
  catalog_dir: string;
  catalog_name?: string;
  replicate_to_nas: boolean;
  custom_nas_path?: string;
}

export interface SnapshotReport {
  catalog_name: string;
  local_backup_path: string;
  nas_backup_path?: string;
  uncompressed_bytes: number;
  compressed_bytes: number;
  compression_ratio: number;
  duration_seconds: number;
  blake3_hash: string;
  nas_replicated: boolean;
  warning?: string;
}

export interface RestoreRequest {
  backup_file_path: string;
  catalog_dir: string;
  catalog_name?: string;
}

export interface RestoreReport {
  catalog_name: string;
  restored_files: string[];
  quarantined_files: string[];
  integrity_verified: boolean;
  lrcat_verified: boolean;
  data_store_verified: boolean;
  data_file_count: number;
  blake3_verified: boolean;
  warning?: string;
}

export interface BackupFileMeta {
  path: string;
  filename: string;
  created_at: string;
  size_bytes: number;
  is_nas: boolean;
  blake3_available: boolean;
}

export interface RetentionReport {
  catalog_dir: string;
  total_backups: number;
  expired_candidates: BackupFileMeta[];
  bytes_reclaimable: number;
}

export interface PruneReport {
  deleted_files: string[];
  bytes_freed: number;
  warnings?: string[];
}

export interface ProgressEvent {
  phase: string;
  bytes_processed: number;
  total_bytes: number;
  rate_mb_s: number;
  message: string;
}
