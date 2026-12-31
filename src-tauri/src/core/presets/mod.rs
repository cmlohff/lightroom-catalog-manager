mod allowlist;
mod archive;
mod diff;
mod rollback;
mod sync;

pub const GLOBAL_PRESETS_DIR_NAME: &str = "_global_presets";
pub const LATEST_MANIFEST_FILENAME: &str = "latest_presets.json";
pub const LOCAL_SYNC_STATE_FILENAME: &str = "presets_sync_state.json";
pub const PRESETS_BACKUPS_DIR_NAME: &str = "presets_backups";
pub const MACHINE_PREFS_DIR_NAME: &str = "machine_prefs";
pub const PRESETS_SCHEMA_VERSION: u32 = 1;

pub(crate) const NAS_ARCHIVE_PREFIX: &str = "presets";
pub(crate) const ROLLBACK_ARCHIVE_PREFIX: &str = "presets_rollback";
pub(crate) const STREAM_BUF_SIZE: usize = 1024 * 1024;

pub use allowlist::{
    conflict_sibling_key, is_excluded_preset_file, is_key_in_allowlist, CAMERA_RAW_ALLOWLIST,
    LIGHTROOM_ALLOWLIST, LIGHTROOM_MODULES_FOLDER,
};
pub use diff::{
    compute_presets_diff, load_local_presets_sync_state, load_presets_manifest, scan_local_presets,
};
pub use rollback::{
    create_local_presets_rollback, create_local_presets_rollback_scoped, list_presets_rollbacks,
    restore_presets_rollback, restore_presets_rollback_with_guard,
};
pub use sync::{
    pull_presets_from_nas, pull_presets_from_nas_with_guard, push_presets_to_nas,
    PresetsPullOptions,
};
