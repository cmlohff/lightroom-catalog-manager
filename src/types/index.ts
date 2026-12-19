export type ThemePreset = "darkroom" | "charcoal" | "antigravity" | "neutral";
export type ThemeMode = "dark" | "light";

export interface AppSettings {
  scan_root: string;
  nas_target_path: string;
  retention_count: number;
  zstd_compression_level: number;
  auto_prune_after_snapshot: boolean;
  dark_mode: boolean;
  theme_preset: ThemePreset;
  theme_mode: ThemeMode;
  machine_id: string;
  machine_name: string;
  sync_presets_include_modules: boolean;
  backup_machine_preferences: boolean;
  presets_retention_count: number;
}

export interface EnvironmentStatus {
  lightroom_running: boolean;
  photoshop_running: boolean;
  nas_reachable: boolean;
  nas_resolved_path: string;
  local_free_space_bytes: number;
  nas_free_space_bytes?: number;
}

export interface CheckoutLease {
  schema_version: number;
  lease_id: string;
  catalog_name: string;
  checked_out_by_id: string;
  checked_out_by_name: string;
  checked_out_at: string;
  base_backup_filename: string;
  base_backup_blake3: string;
  smart_previews_filename?: string | null;
  smart_previews_blake3?: string | null;
  note?: string | null;
}

export interface LastCheckin {
  schema_version: number;
  checked_in_by_id: string;
  checked_in_by_name: string;
  checked_in_at: string;
  checkin_backup_filename: string;
  checkin_backup_blake3: string;
}

export type CheckoutStatus =
  | { state: "Available" }
  | { state: "CheckedOutHere"; lease: CheckoutLease }
  | { state: "CheckedOutElsewhere"; lease: CheckoutLease }
  | { state: "CheckinPendingPull"; checkin: LastCheckin };

export interface CatalogInfo {
  catalog_dir: string;
  catalog_name: string;
  lrcat_file_path: string;
  lrcat_size_bytes: number;
  lrcat_data_size_bytes: number;
  preview_size_bytes: number;
  smart_previews_size_bytes: number;
  nas_smart_previews_available: boolean;
  nas_smart_previews_size_bytes: number;
  has_local_presets: boolean;
  is_locked: boolean;
  local_backup_count: number;
  nas_backup_count: number;
  pending_nas_push_count: number;
  quarantined_files_exist: boolean;
  last_modified: string;
  checkout_status: CheckoutStatus;
  is_nas_only: boolean;
}

export interface SnapshotRequest {
  operation_id?: string;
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
  operation_id?: string;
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
  on_nas: boolean;
  blake3_available: boolean;
}

export interface PushBackupToNasRequest {
  operation_id?: string;
  catalog_dir: string;
  catalog_name: string;
  local_backup_path: string;
}

export interface ReplicationReport {
  local_archive_path: string;
  nas_archive_path: string;
  blake3_hash: string;
  bytes_copied: number;
  already_synced: boolean;
  duration_seconds: number;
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

export interface PrepareTravelBundleRequest {
  operation_id?: string;
  catalog_dir: string;
  catalog_name?: string;
  include_smart_previews: boolean;
  custom_nas_path?: string;
}

export interface SmartPreviewsBundleReport {
  filename: string;
  path: string;
  compressed_bytes: number;
  blake3_hash: string;
}

export interface PrepareTravelBundleReport {
  snapshot: SnapshotReport;
  smart_previews_bundled: boolean;
  smart_previews?: SmartPreviewsBundleReport | null;
  warning?: string | null;
}

export interface CheckoutRequest {
  operation_id?: string;
  catalog_name: string;
  local_catalog_dir?: string;
  include_smart_previews: boolean;
  note?: string;
}

export interface CheckoutReport {
  catalog_name: string;
  local_catalog_dir: string;
  lease: CheckoutLease;
  restore_report: RestoreReport;
  smart_previews_extracted: boolean;
  warning?: string | null;
}

export interface CheckinConflictReport {
  has_conflict: boolean;
  base_backup_filename: string;
  newer_nas_backups: string[];
}

export interface CheckinRequest {
  operation_id?: string;
  catalog_dir: string;
  catalog_name: string;
  force_overwrite: boolean;
}

export interface CheckinReport {
  catalog_name: string;
  snapshot_report: SnapshotReport;
  last_checkin: LastCheckin;
}

export interface PullCheckinRequest {
  operation_id?: string;
  catalog_dir: string;
  catalog_name: string;
}

export interface PullCheckinReport {
  catalog_name: string;
  restore_report: RestoreReport;
  last_checkin: LastCheckin;
}

export interface PresetFileEntry {
  blake3: string;
  size: number;
  mtime_secs: number;
}

export interface PresetsManifest {
  schema_version: number;
  updated_by_id: string;
  updated_by_name: string;
  updated_at: string;
  archive_filename: string;
  archive_blake3: string;
  files: Record<string, PresetFileEntry>;
}

export interface LocalPresetsSyncState {
  last_synced_at?: string | null;
  last_synced_archive_blake3?: string | null;
  files: Record<string, PresetFileEntry>;
}

export type PresetsSyncStatus =
  | "Synced"
  | "UpdateAvailable"
  | "LocalChanges"
  | "Diverged"
  | "NasNotInitialized"
  | "Offline";

export interface PresetsDiffSummary {
  status: PresetsSyncStatus;
  new_on_nas: string[];
  modified_on_nas: string[];
  deleted_on_nas: string[];
  new_locally: string[];
  modified_locally: string[];
  deleted_locally: string[];
  conflicts: string[];
  nas_updated_by?: string | null;
  nas_updated_at?: string | null;
}

export interface PresetsPushReport {
  archive_filename: string;
  archive_path: string;
  archive_blake3: string;
  file_count: number;
  compressed_bytes: number;
  uncompressed_bytes: number;
  machine_prefs_backed_up: boolean;
  pruned_archives: string[];
  updated_at: string;
}

export interface PresetsPullReport {
  applied_count: number;
  deleted_count: number;
  conflict_files: string[];
  rollback_archive_path?: string | null;
  nas_archive_filename: string;
  updated_at: string;
}

export interface BackupEntry {
  path: string;
  filename: string;
  created_at: string;
  size_bytes: number;
  blake3_available: boolean;
}
