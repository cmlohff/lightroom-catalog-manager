use lightroom_catalog_manager_lib::commands::catalog_commands::normalize_windows_path;
use lightroom_catalog_manager_lib::models::AppSettings;

#[test]
fn test_default_app_settings() {
    let settings = AppSettings::default();
    assert_eq!(settings.retention_count, 3);
    assert_eq!(settings.zstd_compression_level, 3);
    assert!(settings.auto_prune_after_snapshot);
    assert!(settings.dark_mode);
    assert!(!settings.sync_presets_include_modules);
    assert!(settings.backup_machine_preferences);
    assert_eq!(settings.presets_retention_count, 5);
    assert_eq!(settings.nas_target_path, "");
    if let Ok(profile) = std::env::var("USERPROFILE") {
        if !profile.trim().is_empty() {
            assert!(
                settings.scan_root.ends_with(r"Pictures\Lightroom")
                    || settings.scan_root.ends_with("Pictures/Lightroom"),
                "Expected portable Pictures\\Lightroom default, got: {}",
                settings.scan_root
            );
        }
    } else {
        assert_eq!(settings.scan_root, "");
    }
}

#[test]
fn test_settings_serialization_roundtrip() {
    let original = AppSettings {
        scan_root: r"D:\My Photography\Catalogs".to_string(),
        nas_target_path: r"\\synology\Archive\Backups".to_string(),
        retention_count: 5,
        zstd_compression_level: 9,
        auto_prune_after_snapshot: false,
        dark_mode: false,
        machine_id: "test-machine-id-123".to_string(),
        machine_name: "Studio-Workstation".to_string(),
        sync_presets_include_modules: true,
        backup_machine_preferences: false,
        presets_retention_count: 8,
    };

    let serialized = serde_json::to_string_pretty(&original).unwrap();
    let deserialized: AppSettings = serde_json::from_str(&serialized).unwrap();

    assert_eq!(deserialized.scan_root, original.scan_root);
    assert_eq!(deserialized.nas_target_path, original.nas_target_path);
    assert_eq!(deserialized.retention_count, 5);
    assert_eq!(deserialized.zstd_compression_level, 9);
    assert!(!deserialized.auto_prune_after_snapshot);
    assert!(!deserialized.dark_mode);
    assert!(deserialized.sync_presets_include_modules);
    assert!(!deserialized.backup_machine_preferences);
    assert_eq!(deserialized.presets_retention_count, 8);
}

#[test]
fn test_settings_migration_defaults_for_phase5_fields() {
    let legacy_json = r#"{
        "scan_root": "D:\\Catalogs",
        "nas_target_path": "\\\\nas\\backups",
        "retention_count": 3,
        "zstd_compression_level": 3,
        "auto_prune_after_snapshot": true,
        "dark_mode": true,
        "machine_id": "legacy-id",
        "machine_name": "Legacy-PC"
    }"#;
    let migrated: AppSettings = serde_json::from_str(legacy_json).unwrap();
    assert!(!migrated.sync_presets_include_modules);
    assert!(migrated.backup_machine_preferences);
    assert_eq!(migrated.presets_retention_count, 5);
}

#[test]
fn test_windows_unc_and_drive_path_normalization() {
    // 1. Forward slash UNC
    assert_eq!(
        normalize_windows_path("//truenas/Photos/Backups"),
        r"\\truenas\Photos\Backups"
    );

    // 2. Trailing and redundant slashes
    assert_eq!(
        normalize_windows_path(r"\\server\\share\\nested\\"),
        r"\\server\share\nested"
    );

    // 3. Standard Windows drive letter with forward slashes
    assert_eq!(
        normalize_windows_path("C:/Users/Photographer/Pictures/Catalogs"),
        r"C:\Users\Photographer\Pictures\Catalogs"
    );

    // 4. Empty and whitespace input
    assert_eq!(normalize_windows_path("   "), "");
    assert_eq!(normalize_windows_path(""), "");
}
