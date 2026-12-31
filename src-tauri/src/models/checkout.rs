use super::catalog::{RestoreReport, SnapshotReport};
use super::media::{ReturnMediaReport, StageMediaReport};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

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
    #[serde(default)]
    pub stage_folders: Vec<String>,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub ssd_photo_root_override: Option<String>,
    #[serde(default)]
    pub verify_blake3: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct CheckoutReport {
    pub catalog_name: String,
    pub local_catalog_dir: String,
    pub lease: CheckoutLease,
    pub restore_report: RestoreReport,
    pub smart_previews_extracted: bool,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub media_stage_report: Option<StageMediaReport>,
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
    #[serde(default)]
    pub sync_raws_to_nas: bool,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub ssd_photo_root_override: Option<String>,
    #[serde(default)]
    pub verify_blake3: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct CheckinReport {
    pub catalog_name: String,
    pub snapshot_report: SnapshotReport,
    pub last_checkin: LastCheckin,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub media_return_report: Option<ReturnMediaReport>,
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
