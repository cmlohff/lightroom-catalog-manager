use super::allowlist::{
    conflict_sibling_key, is_key_in_allowlist, resolve_allowlisted_local_path,
    resolve_staged_path, sanitize_machine_id,
};
use super::archive::{
    atomic_copy_file, extract_allowlisted_archive, prune_versioned_archives,
    unique_timestamped_archive_name, verify_archive_blake3, write_archive_sidecar,
    write_tar_zst_files, TarZstWriteOptions,
};
use super::diff::{
    compute_diff_from_maps, load_local_presets_sync_state, load_presets_manifest,
    save_local_presets_sync_state, scan_local_presets, write_manifest_atomic,
};
use super::rollback::create_local_presets_rollback_scoped;
use super::{
    GLOBAL_PRESETS_DIR_NAME, MACHINE_PREFS_DIR_NAME, NAS_ARCHIVE_PREFIX,
    PRESETS_BACKUPS_DIR_NAME, PRESETS_SCHEMA_VERSION,
};
use crate::core::io_utils::atomic_replace_file;
use crate::core::process::is_adobe_editing_app_running;
use crate::core::progress::check_cancelled;
use crate::core::AutoCleanPath;
use crate::models::{
    AppSettings, LocalPresetsSyncState, PresetsManifest, PresetsPullReport, PresetsPushReport,
    ProgressEvent, PullMode,
};
use chrono::Utc;
use std::fs;
use std::path::Path;
use std::sync::atomic::AtomicBool;
use walkdir::WalkDir;

fn backup_machine_preferences<F>(
    appdata_root: &Path,
    nas_presets_dir: &Path,
    settings: &AppSettings,
    cancel_flag: &AtomicBool,
    progress_cb: &F,
) -> Result<bool, String>
where
    F: Fn(ProgressEvent),
{
    if !settings.backup_machine_preferences {
        return Ok(false);
    }
    let prefs_dir = appdata_root
        .join("Adobe")
        .join("Lightroom")
        .join("Preferences");
    if !prefs_dir.is_dir() {
        return Ok(false);
    }

    let mut files_to_pack = Vec::new();
    let mut total_bytes = 0u64;
    for entry in WalkDir::new(&prefs_dir)
        .follow_links(false)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let rel = match entry.path().strip_prefix(&prefs_dir) {
            Ok(r) => r,
            Err(_) => continue,
        };
        let rel_posix = rel
            .components()
            .map(|c| c.as_os_str().to_string_lossy().to_string())
            .collect::<Vec<_>>()
            .join("/");
        if rel_posix.is_empty() {
            continue;
        }
        let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
        total_bytes += size;
        files_to_pack.push((
            format!("Preferences/{}", rel_posix),
            entry.path().to_path_buf(),
        ));
    }

    let machine_prefs_dir = nas_presets_dir.join(MACHINE_PREFS_DIR_NAME);
    fs::create_dir_all(&machine_prefs_dir).map_err(|e| {
        format!(
            "Failed to create NAS machine_prefs directory {:?}: {}",
            machine_prefs_dir, e
        )
    })?;

    let safe_id = sanitize_machine_id(&settings.machine_id);
    let archive_name = format!("{}_agprefs.tar.zst", safe_id);
    let tmp_path = machine_prefs_dir.join(format!(".tmp_prefs_{}.tar.zst", uuid::Uuid::new_v4()));
    let mut tmp_guard = AutoCleanPath::file(tmp_path.clone());

    let (digest, _) = write_tar_zst_files(
        TarZstWriteOptions {
            dest_tmp_path: &tmp_path,
            files: &files_to_pack,
            total_bytes,
            compression_level: settings.zstd_compression_level,
            phase: "BackingUpPrefs",
            message: "Backing up per-machine Lightroom preferences (disaster recovery)...",
            cancel_flag,
        },
        progress_cb,
    )?;

    verify_archive_blake3(
        &tmp_path,
        &digest,
        "VerifyingPrefs",
        "Verifying per-machine preferences backup over SMB...",
        cancel_flag,
        progress_cb,
    )?;

    let final_path = machine_prefs_dir.join(&archive_name);
    atomic_replace_file(&tmp_path, &final_path).map_err(|e| {
        format!(
            "Failed to commit machine preferences backup {:?}: {}",
            final_path, e
        )
    })?;
    tmp_guard.disarm();

    write_archive_sidecar(&final_path, &digest, &archive_name)?;
    Ok(true)
}

/// Pushes all local allowlisted presets/profiles/settings to `<nas_root>\_global_presets\`
/// with atomic temp archive, SMB read-back BLAKE3 verification, atomic manifest commit,
/// retention pruning, optional per-machine preferences backup, and local sync state update.
pub fn push_presets_to_nas<F>(
    appdata_root: &Path,
    nas_root: &Path,
    state_dir: &Path,
    settings: &AppSettings,
    cancel_flag: &AtomicBool,
    progress_cb: F,
) -> Result<PresetsPushReport, String>
where
    F: Fn(ProgressEvent),
{
    check_cancelled(cancel_flag)?;
    if nas_root.as_os_str().is_empty() || !nas_root.exists() {
        return Err(
            "NAS target path is offline or unreachable. Connect to the NAS before pushing global presets."
                .to_string(),
        );
    }

    let nas_presets_dir = nas_root.join(GLOBAL_PRESETS_DIR_NAME);
    fs::create_dir_all(&nas_presets_dir).map_err(|e| {
        format!(
            "Failed to create NAS global presets directory {:?}: {}",
            nas_presets_dir, e
        )
    })?;

    progress_cb(ProgressEvent {
        phase: "Scanning".to_string(),
        bytes_processed: 0,
        total_bytes: 0,
        rate_mb_s: 0.0,
        message: "Scanning and hashing local Adobe presets & profiles...".to_string(),
    });

    let include_modules = settings.sync_presets_include_modules;
    let local_files = scan_local_presets(appdata_root, include_modules)?;
    let mut files_to_pack = Vec::with_capacity(local_files.len());
    let mut uncompressed_bytes = 0u64;
    for (key, entry) in &local_files {
        let abs = resolve_allowlisted_local_path(appdata_root, key, include_modules)?;
        files_to_pack.push((key.clone(), abs));
        uncompressed_bytes += entry.size;
    }

    check_cancelled(cancel_flag)?;

    let tmp_archive_path = nas_presets_dir.join(format!(".tmp_{}.tar.zst", uuid::Uuid::new_v4()));
    let mut tmp_guard = AutoCleanPath::file(tmp_archive_path.clone());

    let (archive_blake3, compressed_bytes) = write_tar_zst_files(
        TarZstWriteOptions {
            dest_tmp_path: &tmp_archive_path,
            files: &files_to_pack,
            total_bytes: uncompressed_bytes,
            compression_level: settings.zstd_compression_level,
            phase: "Compressing",
            message: &format!("Compressing {} preset file(s) to NAS...", files_to_pack.len()),
            cancel_flag,
        },
        &progress_cb,
    )?;

    check_cancelled(cancel_flag)?;

    verify_archive_blake3(
        &tmp_archive_path,
        &archive_blake3,
        "VerifyingNAS",
        "Verifying global presets archive over SMB (BLAKE3 read-back)...",
        cancel_flag,
        &progress_cb,
    )?;

    check_cancelled(cancel_flag)?;

    let archive_filename = unique_timestamped_archive_name(&nas_presets_dir, NAS_ARCHIVE_PREFIX);
    let final_archive_path = nas_presets_dir.join(&archive_filename);
    atomic_replace_file(&tmp_archive_path, &final_archive_path).map_err(|e| {
        format!(
            "Failed to promote global presets archive {:?}: {}",
            final_archive_path, e
        )
    })?;
    tmp_guard.disarm();

    write_archive_sidecar(&final_archive_path, &archive_blake3, &archive_filename)?;

    let updated_at = Utc::now().to_rfc3339();
    let manifest = PresetsManifest {
        schema_version: PRESETS_SCHEMA_VERSION,
        updated_by_id: settings.machine_id.clone(),
        updated_by_name: settings.machine_name.clone(),
        updated_at: updated_at.clone(),
        archive_filename: archive_filename.clone(),
        archive_blake3: archive_blake3.clone(),
        files: local_files.clone(),
    };

    let machine_prefs_backed_up = backup_machine_preferences(
        appdata_root,
        &nas_presets_dir,
        settings,
        cancel_flag,
        &progress_cb,
    )?;

    progress_cb(ProgressEvent {
        phase: "UpdatingManifest".to_string(),
        bytes_processed: compressed_bytes,
        total_bytes: compressed_bytes,
        rate_mb_s: 0.0,
        message: "Committing latest_presets.json manifest on NAS...".to_string(),
    });
    write_manifest_atomic(&nas_presets_dir, &manifest)?;

    let pruned_archives = prune_versioned_archives(
        &nas_presets_dir,
        NAS_ARCHIVE_PREFIX,
        settings.presets_retention_count,
        Some(&archive_filename),
    );

    let sync_state = LocalPresetsSyncState {
        last_synced_at: Some(updated_at.clone()),
        last_synced_archive_blake3: Some(archive_blake3.clone()),
        files: local_files.clone(),
    };
    save_local_presets_sync_state(state_dir, &sync_state)?;

    tracing::info!(
        archive = %archive_filename,
        file_count = local_files.len(),
        compressed_bytes = compressed_bytes,
        uncompressed_bytes = uncompressed_bytes,
        blake3 = %archive_blake3,
        machine_prefs_backed_up = machine_prefs_backed_up,
        pruned_count = pruned_archives.len(),
        "Pushed global Adobe presets to NAS"
    );

    progress_cb(ProgressEvent {
        phase: "Complete".to_string(),
        bytes_processed: compressed_bytes,
        total_bytes: compressed_bytes,
        rate_mb_s: 0.0,
        message: format!("Pushed {} global preset file(s) to NAS.", local_files.len()),
    });

    Ok(PresetsPushReport {
        archive_filename,
        archive_path: final_archive_path.to_string_lossy().to_string(),
        archive_blake3,
        file_count: local_files.len(),
        compressed_bytes,
        uncompressed_bytes,
        machine_prefs_backed_up,
        pruned_archives,
        updated_at,
    })
}

#[derive(Debug, Clone, Copy)]
pub struct PresetsPullOptions<'a> {
    pub appdata_root: &'a Path,
    pub nas_root: &'a Path,
    pub state_dir: &'a Path,
    pub mode: PullMode,
    pub settings: &'a AppSettings,
    pub enforce_process_check: bool,
}

/// Pulls global presets from `<nas_root>\_global_presets\` and applies a 3-way merge.
/// Refuses to run if Lightroom Classic or Photoshop is running.
pub fn pull_presets_from_nas<F>(
    appdata_root: &Path,
    nas_root: &Path,
    state_dir: &Path,
    mode: PullMode,
    settings: &AppSettings,
    cancel_flag: &AtomicBool,
    progress_cb: F,
) -> Result<PresetsPullReport, String>
where
    F: Fn(ProgressEvent),
{
    pull_presets_from_nas_with_guard(
        &PresetsPullOptions {
            appdata_root,
            nas_root,
            state_dir,
            mode,
            settings,
            enforce_process_check: true,
        },
        cancel_flag,
        progress_cb,
    )
}

pub fn pull_presets_from_nas_with_guard<F>(
    opts: &PresetsPullOptions<'_>,
    cancel_flag: &AtomicBool,
    progress_cb: F,
) -> Result<PresetsPullReport, String>
where
    F: Fn(ProgressEvent),
{
    let PresetsPullOptions {
        appdata_root,
        nas_root,
        state_dir,
        mode,
        settings,
        enforce_process_check,
    } = *opts;
    check_cancelled(cancel_flag)?;
    if enforce_process_check {
        if let Some(app) = is_adobe_editing_app_running() {
            return Err(format!(
                "{} is currently running. Please close {} before pulling global presets.",
                app, app
            ));
        }
    }

    if nas_root.as_os_str().is_empty() || !nas_root.exists() {
        return Err(
            "NAS target path is offline or unreachable. Connect to the NAS before pulling global presets."
                .to_string(),
        );
    }

    let nas_presets_dir = nas_root.join(GLOBAL_PRESETS_DIR_NAME);
    let manifest = load_presets_manifest(&nas_presets_dir)?.ok_or_else(|| {
        "Global presets have not been initialized on the NAS yet. Push presets from your primary PC first."
            .to_string()
    })?;

    if manifest.archive_filename.is_empty()
        || manifest.archive_filename.contains('/')
        || manifest.archive_filename.contains('\\')
        || manifest.archive_filename.contains("..")
    {
        return Err(format!(
            "Invalid archive filename '{}' in presets manifest.",
            manifest.archive_filename
        ));
    }

    let nas_archive_path = nas_presets_dir.join(&manifest.archive_filename);
    if !nas_archive_path.is_file() {
        return Err(format!(
            "Referenced presets archive '{}' is missing on the NAS.",
            manifest.archive_filename
        ));
    }

    verify_archive_blake3(
        &nas_archive_path,
        &manifest.archive_blake3,
        "VerifyingNAS",
        "Verifying NAS presets archive integrity (BLAKE3)...",
        cancel_flag,
        &progress_cb,
    )?;

    check_cancelled(cancel_flag)?;

    let include_modules = settings.sync_presets_include_modules;
    let local_now = scan_local_presets(appdata_root, include_modules)?;
    let prev_state = load_local_presets_sync_state(state_dir)?;
    let diff = compute_diff_from_maps(
        &local_now,
        &prev_state.files,
        &manifest.files,
        include_modules,
        Some(manifest.updated_by_name.clone()),
        Some(manifest.updated_at.clone()),
    );

    fs::create_dir_all(state_dir).map_err(|e| {
        format!(
            "Failed to create local state directory {:?}: {}",
            state_dir, e
        )
    })?;
    let staging_dir = state_dir.join(format!(".tmp_presets_pull_{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&staging_dir)
        .map_err(|e| format!("Failed to create staging dir {:?}: {}", staging_dir, e))?;
    let _staging_guard = AutoCleanPath::dir(staging_dir.clone());

    extract_allowlisted_archive(
        &nas_archive_path,
        &staging_dir,
        include_modules,
        cancel_flag,
        &progress_cb,
    )?;

    check_cancelled(cancel_flag)?;

    progress_cb(ProgressEvent {
        phase: "CreatingRollback".to_string(),
        bytes_processed: 0,
        total_bytes: 0,
        rate_mb_s: 0.0,
        message: "Creating automatic local rollback snapshot...".to_string(),
    });
    let rollback_dir = state_dir.join(PRESETS_BACKUPS_DIR_NAME);
    let rollback_path = create_local_presets_rollback_scoped(
        appdata_root,
        &rollback_dir,
        settings.presets_retention_count,
        include_modules,
    )?;

    if enforce_process_check {
        if let Some(app) = is_adobe_editing_app_running() {
            return Err(format!(
                "{} was launched during download. Pull aborted before modifying local presets.",
                app
            ));
        }
    }

    progress_cb(ProgressEvent {
        phase: "Applying".to_string(),
        bytes_processed: 0,
        total_bytes: 0,
        rate_mb_s: 0.0,
        message: "Applying 3-way merge to local Adobe presets...".to_string(),
    });

    let mut applied_count = 0usize;
    let mut deleted_count = 0usize;
    let mut conflict_files = Vec::new();
    let mut merged_base = prev_state.files;

    let merge_res: Result<(), String> = (|| {
        for key in diff.new_on_nas.iter().chain(diff.modified_on_nas.iter()) {
            let staged = resolve_staged_path(&staging_dir, key, include_modules)?;
            if !staged.is_file() {
                tracing::warn!(
                    key = %key,
                    archive = %manifest.archive_filename,
                    "Manifest entry missing from presets archive; skipping"
                );
                continue;
            }
            let target = resolve_allowlisted_local_path(appdata_root, key, include_modules)?;
            atomic_copy_file(&staged, &target)?;
            applied_count += 1;
            if let Some(entry) = manifest.files.get(key) {
                merged_base.insert(key.clone(), entry.clone());
            }
        }

        for key in &diff.conflicts {
            if let Some(nas_entry) = manifest.files.get(key) {
                let staged = resolve_staged_path(&staging_dir, key, include_modules)?;
                if staged.is_file() {
                    let sibling_key =
                        conflict_sibling_key(key, Some(manifest.updated_by_name.as_str()));
                    let sibling_target =
                        resolve_allowlisted_local_path(appdata_root, &sibling_key, include_modules)?;
                    atomic_copy_file(&staged, &sibling_target)?;
                    conflict_files.push(sibling_key);
                }
                merged_base.insert(key.clone(), nas_entry.clone());
            } else {
                merged_base.remove(key);
            }
        }

        for key in &diff.deleted_on_nas {
            if mode == PullMode::MirrorNas {
                let target = resolve_allowlisted_local_path(appdata_root, key, include_modules)?;
                if target.is_file() {
                    fs::remove_file(&target)
                        .map_err(|e| format!("Failed deleting {:?}: {}", target, e))?;
                    deleted_count += 1;
                }
            }
            merged_base.remove(key);
        }
        Ok(())
    })();

    if let Err(err) = merge_res {
        return Err(format!(
            "Presets merge failed mid-apply ({}). Your pre-pull local rollback archive is preserved at: {}",
            err,
            rollback_path.display()
        ));
    }

    for (key, nas_entry) in &manifest.files {
        if !is_key_in_allowlist(key, include_modules) {
            continue;
        }
        if let Some(local_entry) = local_now.get(key) {
            if local_entry.blake3 == nas_entry.blake3 {
                merged_base.insert(key.clone(), nas_entry.clone());
            }
        }
    }

    let updated_at = Utc::now().to_rfc3339();
    let new_state = LocalPresetsSyncState {
        last_synced_at: Some(updated_at.clone()),
        last_synced_archive_blake3: Some(manifest.archive_blake3),
        files: merged_base,
    };
    save_local_presets_sync_state(state_dir, &new_state)?;

    tracing::info!(
        archive = %manifest.archive_filename,
        mode = ?mode,
        applied_count = applied_count,
        deleted_count = deleted_count,
        conflict_count = conflict_files.len(),
        rollback = %rollback_path.display(),
        "Pulled global Adobe presets from NAS"
    );

    progress_cb(ProgressEvent {
        phase: "Complete".to_string(),
        bytes_processed: 0,
        total_bytes: 0,
        rate_mb_s: 0.0,
        message: format!(
            "Pull complete: {} updated, {} removed, {} conflict copy(s) saved.",
            applied_count,
            deleted_count,
            conflict_files.len()
        ),
    });

    Ok(PresetsPullReport {
        applied_count,
        deleted_count,
        conflict_files,
        rollback_archive_path: Some(rollback_path.to_string_lossy().to_string()),
        nas_archive_filename: manifest.archive_filename,
        updated_at,
    })
}
