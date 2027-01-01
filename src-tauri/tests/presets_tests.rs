use lightroom_catalog_manager_lib::core::checkout::compute_file_blake3;
use lightroom_catalog_manager_lib::core::presets::{
    compute_presets_diff, conflict_sibling_key, list_presets_rollbacks,
    load_local_presets_sync_state, load_presets_manifest, pull_presets_from_nas_with_guard,
    push_presets_to_nas, restore_presets_rollback_with_guard, scan_local_presets,
    PresetsPullOptions, GLOBAL_PRESETS_DIR_NAME, LATEST_MANIFEST_FILENAME, MACHINE_PREFS_DIR_NAME,
    PRESETS_BACKUPS_DIR_NAME,
};
use lightroom_catalog_manager_lib::core::scanner::scan_catalogs_in_root;
use lightroom_catalog_manager_lib::models::{AppSettings, PresetsSyncStatus, PullMode};
use std::fs;
use std::path::Path;
use std::sync::atomic::AtomicBool;
use tempfile::tempdir;

fn write_file(path: &Path, content: &str) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).unwrap();
    }
    fs::write(path, content).unwrap();
}

fn make_settings(machine_id: &str, machine_name: &str) -> AppSettings {
    AppSettings {
        scan_root: String::new(),
        nas_target_path: String::new(),
        retention_count: 3,
        zstd_compression_level: 1,
        auto_prune_after_snapshot: true,
        dark_mode: true,
        theme_preset: "darkroom".to_string(),
        theme_mode: "dark".to_string(),
        machine_id: machine_id.to_string(),
        machine_name: machine_name.to_string(),
        sync_presets_include_modules: false,
        backup_machine_preferences: true,
        presets_retention_count: 5,
        nas_photo_root: String::new(),
        travel_ssd_photo_root: String::new(),
        media_transfer_workers: 4,
        check_for_updates_on_startup: true,
        tray_enabled: false,
        launch_at_login: false,
        notify_on_lightroom_exit: true,
        notify_on_nas_reconnect: true,
    }
}

#[test]
fn test_allowlist_enforcement_and_modules_opt_in() {
    let dir = tempdir().unwrap();
    let appdata = dir.path();

    // Included portable directories
    write_file(
        &appdata.join("Adobe/CameraRaw/Settings/FilmLook.xmp"),
        "<preset>film</preset>",
    );
    write_file(
        &appdata.join("Adobe/CameraRaw/CameraProfiles/MyCam.dcp"),
        "dcp-data",
    );
    write_file(
        &appdata.join("Adobe/CameraRaw/LensProfiles/MyLens.lcp"),
        "lcp-data",
    );
    write_file(
        &appdata.join("Adobe/CameraRaw/Defaults/Sony.xmp"),
        "default-data",
    );
    write_file(
        &appdata.join("Adobe/Lightroom/Export Presets/Web/JPEG.lrtemplate"),
        "export-template",
    );
    write_file(
        &appdata.join("Adobe/Lightroom/Develop Presets/User/Warm.lrtemplate"),
        "develop-template",
    );
    write_file(
        &appdata.join("Adobe/Lightroom/Watermarks/Logo.lrtemplate"),
        "wm",
    );

    // Explicitly excluded files & directories
    write_file(
        &appdata.join("Adobe/Lightroom/Preferences/Lightroom Classic CC 7 Preferences.agprefs"),
        "prefs-never-sync",
    );
    write_file(
        &appdata.join("Adobe/CameraRaw/Settings/Thumbs.db"),
        "junk",
    );
    write_file(
        &appdata.join("Adobe/CameraRaw/Settings/desktop.ini"),
        "junk",
    );
    write_file(
        &appdata.join("Adobe/CameraRaw/Settings/temp.tmp"),
        "junk",
    );
    write_file(
        &appdata.join("Adobe/CameraRaw/Settings/editing.lock"),
        "junk",
    );
    write_file(
        &appdata.join("Adobe/CameraRaw/Cache/index.bin"),
        "cache-never-sync",
    );
    write_file(
        &appdata.join("Adobe/Lightroom/Modules/MyPlugin.lrplugin/Info.lua"),
        "plugin-lua",
    );

    // Without include_modules
    let scanned_default = scan_local_presets(appdata, false).unwrap();
    assert!(scanned_default.contains_key("CameraRaw/Settings/FilmLook.xmp"));
    assert!(scanned_default.contains_key("CameraRaw/CameraProfiles/MyCam.dcp"));
    assert!(scanned_default.contains_key("CameraRaw/LensProfiles/MyLens.lcp"));
    assert!(scanned_default.contains_key("CameraRaw/Defaults/Sony.xmp"));
    assert!(scanned_default.contains_key("Lightroom/Export Presets/Web/JPEG.lrtemplate"));
    assert!(scanned_default.contains_key("Lightroom/Develop Presets/User/Warm.lrtemplate"));
    assert!(scanned_default.contains_key("Lightroom/Watermarks/Logo.lrtemplate"));

    assert!(!scanned_default.keys().any(|k| k.contains("Preferences")));
    assert!(!scanned_default.keys().any(|k| k.contains("Thumbs.db")));
    assert!(!scanned_default.keys().any(|k| k.contains("desktop.ini")));
    assert!(!scanned_default.keys().any(|k| k.contains("temp.tmp")));
    assert!(!scanned_default.keys().any(|k| k.contains("editing.lock")));
    assert!(!scanned_default.keys().any(|k| k.contains("Cache")));
    assert!(!scanned_default.keys().any(|k| k.starts_with("Lightroom/Modules/")));
    assert_eq!(scanned_default.len(), 7);

    // With include_modules == true
    let scanned_with_modules = scan_local_presets(appdata, true).unwrap();
    assert!(scanned_with_modules.contains_key("Lightroom/Modules/MyPlugin.lrplugin/Info.lua"));
    assert!(!scanned_with_modules.keys().any(|k| k.contains("Preferences")));
    assert_eq!(scanned_with_modules.len(), 8);
}

#[test]
fn test_push_manifest_blake3_retention_and_machine_prefs_backup() {
    let dir = tempdir().unwrap();
    let appdata = dir.path().join("appdata");
    let state_dir = appdata.join("LightroomCatalogManager");
    let nas_root = dir.path().join("nas");
    fs::create_dir_all(&nas_root).unwrap();

    write_file(
        &appdata.join("Adobe/CameraRaw/Settings/Preset1.xmp"),
        "preset-v1",
    );
    write_file(
        &appdata.join("Adobe/Lightroom/Preferences/LrClassic.agprefs"),
        "desktop-prefs-secret",
    );

    let mut settings = make_settings("desktop-01", "Studio-Desktop");
    settings.presets_retention_count = 2;
    let cancel = AtomicBool::new(false);

    // Push 4 versions sequentially
    let mut reports = Vec::new();
    for i in 1..=4 {
        write_file(
            &appdata.join("Adobe/CameraRaw/Settings/Preset1.xmp"),
            &format!("preset-v{}", i),
        );
        let rep =
            push_presets_to_nas(&appdata, &nas_root, &state_dir, &settings, &cancel, |_| {})
                .unwrap();
        reports.push(rep);
    }

    let nas_presets_dir = nas_root.join(GLOBAL_PRESETS_DIR_NAME);
    let manifest_path = nas_presets_dir.join(LATEST_MANIFEST_FILENAME);
    assert!(manifest_path.is_file());

    let manifest = load_presets_manifest(&nas_presets_dir).unwrap().unwrap();
    let latest_report = reports.last().unwrap();
    assert_eq!(manifest.schema_version, 1);
    assert_eq!(manifest.updated_by_id, "desktop-01");
    assert_eq!(manifest.updated_by_name, "Studio-Desktop");
    assert_eq!(manifest.archive_filename, latest_report.archive_filename);
    assert_eq!(manifest.archive_blake3, latest_report.archive_blake3);
    assert!(manifest.files.contains_key("CameraRaw/Settings/Preset1.xmp"));
    assert!(!manifest.files.keys().any(|k| k.contains("Preferences")));

    // Verify archive BLAKE3 and sidecar
    let latest_archive = nas_presets_dir.join(&manifest.archive_filename);
    assert!(latest_archive.is_file());
    assert_eq!(
        compute_file_blake3(&latest_archive).unwrap(),
        manifest.archive_blake3
    );
    let sidecar = nas_presets_dir.join(format!("{}.blake3", manifest.archive_filename));
    assert!(sidecar.is_file());
    assert!(fs::read_to_string(&sidecar)
        .unwrap()
        .starts_with(&manifest.archive_blake3));

    // Retention pruned down to 2 archives, never deleting the active latest archive
    let remaining_archives: Vec<String> = fs::read_dir(&nas_presets_dir)
        .unwrap()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with("presets_") && name.ends_with(".tar.zst") {
                Some(name)
            } else {
                None
            }
        })
        .collect();
    assert_eq!(remaining_archives.len(), 2);
    assert!(remaining_archives.contains(&manifest.archive_filename));

    // No temp files leaked
    for entry in fs::read_dir(&nas_presets_dir).unwrap().flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        assert!(!name.starts_with(".tmp_"), "Temp file leaked: {}", name);
    }

    // Per-machine preferences archive + sidecar created
    assert!(latest_report.machine_prefs_backed_up);
    let prefs_archive = nas_presets_dir
        .join(MACHINE_PREFS_DIR_NAME)
        .join("desktop-01_agprefs.tar.zst");
    assert!(prefs_archive.is_file());
    assert!(nas_presets_dir
        .join(MACHINE_PREFS_DIR_NAME)
        .join("desktop-01_agprefs.tar.zst.blake3")
        .is_file());

    // Local sync state updated
    let local_state = load_local_presets_sync_state(&state_dir).unwrap();
    assert_eq!(
        local_state.last_synced_archive_blake3.as_deref(),
        Some(manifest.archive_blake3.as_str())
    );
}

#[test]
fn test_three_way_diff_classification_offline_and_uninitialized() {
    let dir = tempdir().unwrap();
    let desktop = dir.path().join("desktop");
    let desktop_state = desktop.join("LightroomCatalogManager");
    let laptop = dir.path().join("laptop");
    let laptop_state = laptop.join("LightroomCatalogManager");
    let nas_root = dir.path().join("nas");
    let missing_nas = dir.path().join("missing_nas");
    fs::create_dir_all(&nas_root).unwrap();

    // Offline status
    let offline = compute_presets_diff(&desktop, &missing_nas, &desktop_state, false).unwrap();
    assert_eq!(offline.status, PresetsSyncStatus::Offline);

    // NAS not initialized
    write_file(&desktop.join("Adobe/CameraRaw/Settings/Base.xmp"), "base-v1");
    let uninit = compute_presets_diff(&desktop, &nas_root, &desktop_state, false).unwrap();
    assert_eq!(uninit.status, PresetsSyncStatus::NasNotInitialized);
    assert_eq!(uninit.new_locally, vec!["CameraRaw/Settings/Base.xmp"]);

    let desktop_settings = make_settings("desktop-id", "Desktop");
    let laptop_settings = make_settings("laptop-id", "Laptop");
    let cancel = AtomicBool::new(false);

    // Initial baseline shared by Desktop and Laptop:
    // Keep.xmp, DeleteOnNas.xmp, Conflict.xmp, LocalMod.xmp
    write_file(&desktop.join("Adobe/CameraRaw/Settings/Keep.xmp"), "keep-v1");
    write_file(&desktop.join("Adobe/CameraRaw/Settings/DeleteOnNas.xmp"), "del-v1");
    write_file(&desktop.join("Adobe/CameraRaw/Settings/Conflict.xmp"), "conflict-base");
    write_file(&desktop.join("Adobe/CameraRaw/Settings/LocalMod.xmp"), "local-base");
    push_presets_to_nas(&desktop, &nas_root, &desktop_state, &desktop_settings, &cancel, |_| {})
        .unwrap();

    // Laptop pulls initial baseline -> Synced
    pull_presets_from_nas_with_guard(
        &PresetsPullOptions {
            appdata_root: &laptop,
            nas_root: &nas_root,
            state_dir: &laptop_state,
            mode: PullMode::SafeMerge,
            settings: &laptop_settings,
            enforce_process_check: false,
        },
        &cancel,
        |_| {},
    )
    .unwrap();
    let synced = compute_presets_diff(&laptop, &nas_root, &laptop_state, false).unwrap();
    assert_eq!(synced.status, PresetsSyncStatus::Synced);

    // Desktop creates NewOnNas.xmp, deletes DeleteOnNas.xmp, edits Conflict.xmp
    write_file(&desktop.join("Adobe/CameraRaw/Settings/NewOnNas.xmp"), "new-nas");
    fs::remove_file(desktop.join("Adobe/CameraRaw/Settings/DeleteOnNas.xmp")).unwrap();
    write_file(&desktop.join("Adobe/CameraRaw/Settings/Conflict.xmp"), "conflict-desktop");
    push_presets_to_nas(&desktop, &nas_root, &desktop_state, &desktop_settings, &cancel, |_| {})
        .unwrap();

    // Laptop edits Conflict.xmp and LocalMod.xmp
    write_file(&laptop.join("Adobe/CameraRaw/Settings/Conflict.xmp"), "conflict-laptop");
    write_file(&laptop.join("Adobe/CameraRaw/Settings/LocalMod.xmp"), "local-edited");

    let diff = compute_presets_diff(&laptop, &nas_root, &laptop_state, false).unwrap();
    assert_eq!(diff.status, PresetsSyncStatus::Diverged);
    assert_eq!(diff.new_on_nas, vec!["CameraRaw/Settings/NewOnNas.xmp"]);
    assert_eq!(diff.deleted_on_nas, vec!["CameraRaw/Settings/DeleteOnNas.xmp"]);
    assert_eq!(diff.modified_locally, vec!["CameraRaw/Settings/LocalMod.xmp"]);
    assert_eq!(diff.conflicts, vec!["CameraRaw/Settings/Conflict.xmp"]);
    assert_eq!(diff.nas_updated_by.as_deref(), Some("Desktop"));
}

#[test]
fn test_pull_safe_merge_vs_mirror_nas_conflicts_and_rollback_restore() {
    let dir = tempdir().unwrap();
    let desktop = dir.path().join("desktop");
    let desktop_state = desktop.join("LightroomCatalogManager");
    let laptop = dir.path().join("laptop");
    let laptop_state = laptop.join("LightroomCatalogManager");
    let nas_root = dir.path().join("nas");
    fs::create_dir_all(&nas_root).unwrap();

    let desktop_settings = make_settings("desktop-id", "Desktop");
    let laptop_settings = make_settings("laptop-id", "Laptop");
    let cancel = AtomicBool::new(false);

    // Seed baseline
    write_file(&desktop.join("Adobe/CameraRaw/Settings/Shared.xmp"), "shared-v1");
    write_file(&desktop.join("Adobe/CameraRaw/Settings/RemoveMe.xmp"), "remove-v1");
    push_presets_to_nas(&desktop, &nas_root, &desktop_state, &desktop_settings, &cancel, |_| {})
        .unwrap();

    pull_presets_from_nas_with_guard(
        &PresetsPullOptions {
            appdata_root: &laptop,
            nas_root: &nas_root,
            state_dir: &laptop_state,
            mode: PullMode::SafeMerge,
            settings: &laptop_settings,
            enforce_process_check: false,
        },
        &cancel,
        |_| {},
    )
    .unwrap();

    // Diverge: Desktop edits Shared.xmp, deletes RemoveMe.xmp, adds Added.xmp
    write_file(&desktop.join("Adobe/CameraRaw/Settings/Shared.xmp"), "shared-desktop");
    fs::remove_file(desktop.join("Adobe/CameraRaw/Settings/RemoveMe.xmp")).unwrap();
    write_file(&desktop.join("Adobe/CameraRaw/Settings/Added.xmp"), "added-nas");
    push_presets_to_nas(&desktop, &nas_root, &desktop_state, &desktop_settings, &cancel, |_| {})
        .unwrap();

    // Laptop edits Shared.xmp independently
    write_file(&laptop.join("Adobe/CameraRaw/Settings/Shared.xmp"), "shared-laptop");

    // 1. Pull in SafeMerge mode
    let pull_safe = pull_presets_from_nas_with_guard(
        &PresetsPullOptions {
            appdata_root: &laptop,
            nas_root: &nas_root,
            state_dir: &laptop_state,
            mode: PullMode::SafeMerge,
            settings: &laptop_settings,
            enforce_process_check: false,
        },
        &cancel,
        |_| {},
    )
    .unwrap();

    assert_eq!(pull_safe.applied_count, 1);
    assert_eq!(pull_safe.deleted_count, 0);
    assert_eq!(
        pull_safe.conflict_files,
        vec!["CameraRaw/Settings/Shared (Conflict - Desktop).xmp"]
    );
    assert!(pull_safe.rollback_archive_path.is_some());

    // Local Shared.xmp preserved; NAS copy saved alongside; Added.xmp installed; RemoveMe.xmp kept!
    assert_eq!(
        fs::read_to_string(laptop.join("Adobe/CameraRaw/Settings/Shared.xmp")).unwrap(),
        "shared-laptop"
    );
    assert_eq!(
        fs::read_to_string(
            laptop.join("Adobe/CameraRaw/Settings/Shared (Conflict - Desktop).xmp")
        )
        .unwrap(),
        "shared-desktop"
    );
    assert_eq!(
        fs::read_to_string(laptop.join("Adobe/CameraRaw/Settings/Added.xmp")).unwrap(),
        "added-nas"
    );
    assert!(laptop
        .join("Adobe/CameraRaw/Settings/RemoveMe.xmp")
        .is_file());

    // 2. Restore the pre-pull rollback created by SafeMerge pull
    let rollback_dir = laptop_state.join(PRESETS_BACKUPS_DIR_NAME);
    let rollbacks = list_presets_rollbacks(&rollback_dir).unwrap();
    assert!(!rollbacks.is_empty());
    let latest_rb = &rollbacks[0];
    assert!(latest_rb.blake3_available);

    restore_presets_rollback_with_guard(Path::new(&latest_rb.path), &laptop, false).unwrap();

    // After rollback: Added.xmp and conflict copy removed; Shared.xmp & RemoveMe.xmp restored
    assert_eq!(
        fs::read_to_string(laptop.join("Adobe/CameraRaw/Settings/Shared.xmp")).unwrap(),
        "shared-laptop"
    );
    assert!(!laptop.join("Adobe/CameraRaw/Settings/Added.xmp").exists());
    assert!(!laptop
        .join("Adobe/CameraRaw/Settings/Shared (Conflict - Desktop).xmp")
        .exists());
    assert!(laptop
        .join("Adobe/CameraRaw/Settings/RemoveMe.xmp")
        .is_file());

    // 3. Re-sync laptop to v1 baseline, then test MirrorNas deletion
    let v1_rollback = rollbacks.last().unwrap();
    restore_presets_rollback_with_guard(Path::new(&v1_rollback.path), &laptop, false).unwrap();
    // Re-create baseline directly using Desktop v1 -> Laptop pull -> Desktop deletes RemoveMe -> Laptop MirrorNas
    let laptop2 = dir.path().join("laptop2");
    let laptop2_state = laptop2.join("LightroomCatalogManager");
    // Write RemoveMe.xmp locally and seed sync state matching Desktop's original v1
    write_file(&laptop2.join("Adobe/CameraRaw/Settings/RemoveMe.xmp"), "remove-v1");
    let remove_hash = compute_file_blake3(&laptop2.join("Adobe/CameraRaw/Settings/RemoveMe.xmp")).unwrap();
    let base_json = serde_json::json!({
        "last_synced_at": "2026-12-19T00:00:00Z",
        "last_synced_archive_blake3": "dummy",
        "files": {
            "CameraRaw/Settings/RemoveMe.xmp": {
                "blake3": remove_hash,
                "size": 9,
                "mtime_secs": 0
            }
        }
    });
    write_file(
        &laptop2_state.join("presets_sync_state.json"),
        &serde_json::to_string_pretty(&base_json).unwrap(),
    );

    let pull_mirror = pull_presets_from_nas_with_guard(
        &PresetsPullOptions {
            appdata_root: &laptop2,
            nas_root: &nas_root,
            state_dir: &laptop2_state,
            mode: PullMode::MirrorNas,
            settings: &laptop_settings,
            enforce_process_check: false,
        },
        &cancel,
        |_| {},
    )
    .unwrap();
    assert_eq!(pull_mirror.deleted_count, 1);
    assert!(!laptop2
        .join("Adobe/CameraRaw/Settings/RemoveMe.xmp")
        .exists());

    // Verify conflict_sibling_key fallback when nas_updated_by is empty/invalid
    assert_eq!(
        conflict_sibling_key("CameraRaw/Settings/Test.xmp", Some("")),
        "CameraRaw/Settings/Test (Conflict).xmp"
    );
    assert_eq!(
        conflict_sibling_key("CameraRaw/Settings/Test.xmp", Some("PC:One/Two")),
        "CameraRaw/Settings/Test (Conflict - PC_One_Two).xmp"
    );
}

#[test]
fn test_scanner_ignores_underscore_global_presets_dir_on_nas() {
    let dir = tempdir().unwrap();
    let scan_root = dir.path().join("local");
    let nas_root = dir.path().join("nas");
    fs::create_dir_all(&scan_root).unwrap();
    fs::create_dir_all(&nas_root).unwrap();

    // Fake _global_presets folder containing something that would match backup pattern if not ignored
    let global_presets = nas_root.join("_global_presets");
    write_file(
        &global_presets.join("_global_presets_backup_2026-12-19_120000.tar.zst"),
        "fake-archive",
    );
    write_file(&global_presets.join("latest_presets.json"), "{}");

    // Legitimate NAS-only catalog
    let valid_cat = nas_root.join("TravelCatalog");
    write_file(
        &valid_cat.join("TravelCatalog_backup_2026-12-19_120000.tar.zst"),
        "valid-archive",
    );

    let catalogs = scan_catalogs_in_root(&scan_root, &nas_root, "test-machine").unwrap();
    assert_eq!(catalogs.len(), 1);
    assert_eq!(catalogs[0].catalog_name, "TravelCatalog");
    assert!(catalogs[0].is_nas_only);
}
