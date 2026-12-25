use super::allowlist::{
    is_excluded_preset_file, is_key_in_allowlist, CAMERA_RAW_ALLOWLIST, LIGHTROOM_ALLOWLIST,
    LIGHTROOM_MODULES_FOLDER,
};
use super::{GLOBAL_PRESETS_DIR_NAME, LATEST_MANIFEST_FILENAME, LOCAL_SYNC_STATE_FILENAME};
use crate::core::io_utils::{compute_file_blake3, write_json_atomic};
use crate::models::{
    LocalPresetsSyncState, PresetFileEntry, PresetsDiffSummary, PresetsManifest, PresetsSyncStatus,
};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;
use std::time::UNIX_EPOCH;
use walkdir::WalkDir;

/// Walks the allowlisted local directories under `<appdata_root>\Adobe\` and returns
/// normalized POSIX keys mapped to BLAKE3 hash, size, and mtime_secs.
pub fn scan_local_presets(
    appdata_root: &Path,
    include_modules: bool,
) -> Result<BTreeMap<String, PresetFileEntry>, String> {
    let adobe_root = appdata_root.join("Adobe");
    let mut entries = BTreeMap::new();

    let mut targets: Vec<(&str, &str)> = Vec::new();
    for folder in CAMERA_RAW_ALLOWLIST {
        targets.push(("CameraRaw", folder));
    }
    for folder in LIGHTROOM_ALLOWLIST {
        targets.push(("Lightroom", folder));
    }
    if include_modules {
        targets.push(("Lightroom", LIGHTROOM_MODULES_FOLDER));
    }

    for (root_name, folder_name) in targets {
        let base_dir = adobe_root.join(root_name).join(folder_name);
        if !base_dir.is_dir() {
            continue;
        }

        for entry in WalkDir::new(&base_dir)
            .follow_links(false)
            .into_iter()
            .filter_map(|e| e.ok())
        {
            if !entry.file_type().is_file() {
                continue;
            }
            let rel = match entry.path().strip_prefix(&base_dir) {
                Ok(r) => r,
                Err(_) => continue,
            };

            let mut rel_parts = Vec::new();
            let mut skip = false;
            for comp in rel.components() {
                let s = comp.as_os_str().to_string_lossy();
                if s.starts_with(".tmp_") {
                    skip = true;
                    break;
                }
                rel_parts.push(s.to_string());
            }
            if skip || rel_parts.is_empty() {
                continue;
            }
            if let Some(last) = rel_parts.last() {
                if is_excluded_preset_file(last) {
                    continue;
                }
            }

            let key = format!("{}/{}/{}", root_name, folder_name, rel_parts.join("/"));
            if !is_key_in_allowlist(&key, include_modules) {
                continue;
            }

            let meta = entry
                .metadata()
                .map_err(|e| format!("Failed reading metadata for {:?}: {}", entry.path(), e))?;
            let size = meta.len();
            let mtime_secs = meta
                .modified()
                .ok()
                .map(|t| match t.duration_since(UNIX_EPOCH) {
                    Ok(dur) => dur.as_secs() as i64,
                    Err(err) => -(err.duration().as_secs() as i64),
                })
                .unwrap_or(0);
            let blake3 = compute_file_blake3(entry.path())?;

            entries.insert(
                key,
                PresetFileEntry {
                    blake3,
                    size,
                    mtime_secs,
                },
            );
        }
    }

    Ok(entries)
}

pub fn load_presets_manifest(nas_presets_dir: &Path) -> Result<Option<PresetsManifest>, String> {
    let manifest_path = nas_presets_dir.join(LATEST_MANIFEST_FILENAME);
    if !manifest_path.is_file() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("Failed to read presets manifest {:?}: {}", manifest_path, e))?;
    let manifest: PresetsManifest = serde_json::from_str(&raw)
        .map_err(|e| format!("Failed to parse presets manifest {:?}: {}", manifest_path, e))?;
    Ok(Some(manifest))
}

pub fn load_local_presets_sync_state(state_dir: &Path) -> Result<LocalPresetsSyncState, String> {
    let state_path = state_dir.join(LOCAL_SYNC_STATE_FILENAME);
    if !state_path.is_file() {
        return Ok(LocalPresetsSyncState::default());
    }
    let raw = fs::read_to_string(&state_path).map_err(|e| {
        format!(
            "Failed to read local presets sync state {:?}: {}",
            state_path, e
        )
    })?;
    let state: LocalPresetsSyncState = serde_json::from_str(&raw).map_err(|e| {
        format!(
            "Failed to parse local presets sync state {:?}: {}",
            state_path, e
        )
    })?;
    Ok(state)
}

pub(crate) fn save_local_presets_sync_state(
    state_dir: &Path,
    state: &LocalPresetsSyncState,
) -> Result<(), String> {
    let state_path = state_dir.join(LOCAL_SYNC_STATE_FILENAME);
    write_json_atomic(&state_path, state)
}

pub(crate) fn write_manifest_atomic(
    nas_presets_dir: &Path,
    manifest: &PresetsManifest,
) -> Result<(), String> {
    let dest = nas_presets_dir.join(LATEST_MANIFEST_FILENAME);
    write_json_atomic(&dest, manifest)
}

pub(crate) fn compute_diff_from_maps(
    local_now: &BTreeMap<String, PresetFileEntry>,
    base: &BTreeMap<String, PresetFileEntry>,
    nas_latest: &BTreeMap<String, PresetFileEntry>,
    include_modules: bool,
    nas_updated_by: Option<String>,
    nas_updated_at: Option<String>,
) -> PresetsDiffSummary {
    let mut all_keys: BTreeSet<&String> = BTreeSet::new();
    for k in local_now.keys() {
        if is_key_in_allowlist(k, include_modules) {
            all_keys.insert(k);
        }
    }
    for k in base.keys() {
        if is_key_in_allowlist(k, include_modules) {
            all_keys.insert(k);
        }
    }
    for k in nas_latest.keys() {
        if is_key_in_allowlist(k, include_modules) {
            all_keys.insert(k);
        }
    }

    let mut new_on_nas = Vec::new();
    let mut modified_on_nas = Vec::new();
    let mut deleted_on_nas = Vec::new();
    let mut new_locally = Vec::new();
    let mut modified_locally = Vec::new();
    let mut deleted_locally = Vec::new();
    let mut conflicts = Vec::new();

    for key in all_keys {
        let l = local_now.get(key).map(|e| e.blake3.as_str());
        let b = base.get(key).map(|e| e.blake3.as_str());
        let n = nas_latest.get(key).map(|e| e.blake3.as_str());

        match (b, l, n) {
            (None, None, Some(_)) => new_on_nas.push(key.clone()),
            (None, Some(_), None) => new_locally.push(key.clone()),
            (None, Some(lh), Some(nh)) => {
                if lh != nh {
                    conflicts.push(key.clone());
                }
            }
            (Some(bh), Some(lh), Some(nh)) => {
                if lh == nh {
                    continue;
                } else if lh == bh {
                    modified_on_nas.push(key.clone());
                } else if nh == bh {
                    modified_locally.push(key.clone());
                } else {
                    conflicts.push(key.clone());
                }
            }
            (Some(bh), Some(lh), None) => {
                if lh == bh {
                    deleted_on_nas.push(key.clone());
                } else {
                    conflicts.push(key.clone());
                }
            }
            (Some(bh), None, Some(nh)) => {
                if nh == bh {
                    deleted_locally.push(key.clone());
                } else {
                    modified_on_nas.push(key.clone());
                }
            }
            (Some(_), None, None) | (None, None, None) => {}
        }
    }

    let has_nas_changes =
        !new_on_nas.is_empty() || !modified_on_nas.is_empty() || !deleted_on_nas.is_empty();
    let has_local_changes =
        !new_locally.is_empty() || !modified_locally.is_empty() || !deleted_locally.is_empty();

    let status = if !conflicts.is_empty() || (has_nas_changes && has_local_changes) {
        PresetsSyncStatus::Diverged
    } else if has_nas_changes {
        PresetsSyncStatus::UpdateAvailable
    } else if has_local_changes {
        PresetsSyncStatus::LocalChanges
    } else {
        PresetsSyncStatus::Synced
    };

    PresetsDiffSummary {
        status,
        new_on_nas,
        modified_on_nas,
        deleted_on_nas,
        new_locally,
        modified_locally,
        deleted_locally,
        conflicts,
        nas_updated_by,
        nas_updated_at,
    }
}

/// Computes the 3-way diff (`local_now` vs. `last_synced` vs. `nas_latest`).
pub fn compute_presets_diff(
    appdata_root: &Path,
    nas_root: &Path,
    state_dir: &Path,
    include_modules: bool,
) -> Result<PresetsDiffSummary, String> {
    if nas_root.as_os_str().is_empty() || !nas_root.exists() {
        return Ok(PresetsDiffSummary {
            status: PresetsSyncStatus::Offline,
            new_on_nas: Vec::new(),
            modified_on_nas: Vec::new(),
            deleted_on_nas: Vec::new(),
            new_locally: Vec::new(),
            modified_locally: Vec::new(),
            deleted_locally: Vec::new(),
            conflicts: Vec::new(),
            nas_updated_by: None,
            nas_updated_at: None,
        });
    }

    let local_now = scan_local_presets(appdata_root, include_modules)?;
    let nas_presets_dir = nas_root.join(GLOBAL_PRESETS_DIR_NAME);
    let Some(manifest) = load_presets_manifest(&nas_presets_dir)? else {
        return Ok(PresetsDiffSummary {
            status: PresetsSyncStatus::NasNotInitialized,
            new_on_nas: Vec::new(),
            modified_on_nas: Vec::new(),
            deleted_on_nas: Vec::new(),
            new_locally: local_now.keys().cloned().collect(),
            modified_locally: Vec::new(),
            deleted_locally: Vec::new(),
            conflicts: Vec::new(),
            nas_updated_by: None,
            nas_updated_at: None,
        });
    };

    let sync_state = load_local_presets_sync_state(state_dir)?;
    Ok(compute_diff_from_maps(
        &local_now,
        &sync_state.files,
        &manifest.files,
        include_modules,
        Some(manifest.updated_by_name),
        Some(manifest.updated_at),
    ))
}
