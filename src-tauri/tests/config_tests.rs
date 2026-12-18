use lightroom_catalog_manager_lib::commands::catalog_commands::normalize_windows_path;
use lightroom_catalog_manager_lib::models::AppSettings;

#[test]
fn test_default_app_settings() {
    let settings = AppSettings::default();
    assert_eq!(settings.retention_count, 3);
    assert_eq!(settings.zstd_compression_level, 3);
    assert!(settings.auto_prune_after_snapshot);
    assert!(settings.dark_mode);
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
    };

    let serialized = serde_json::to_string_pretty(&original).unwrap();
    let deserialized: AppSettings = serde_json::from_str(&serialized).unwrap();

    assert_eq!(deserialized.scan_root, original.scan_root);
    assert_eq!(deserialized.nas_target_path, original.nas_target_path);
    assert_eq!(deserialized.retention_count, 5);
    assert_eq!(deserialized.zstd_compression_level, 9);
    assert!(!deserialized.auto_prune_after_snapshot);
    assert!(!deserialized.dark_mode);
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
