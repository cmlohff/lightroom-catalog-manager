use lightroom_catalog_manager_lib::commands::catalog_commands::{
    normalize_windows_path, resolve_ui_kit_theme,
};
use lightroom_catalog_manager_lib::models::{
    normalize_theme_mode, normalize_theme_preset, AppSettings,
};

#[test]
fn test_default_app_settings() {
    let settings = AppSettings::default();
    assert_eq!(settings.retention_count, 3);
    assert_eq!(settings.zstd_compression_level, 3);
    assert!(settings.auto_prune_after_snapshot);
    assert!(settings.dark_mode);
    assert_eq!(settings.theme_preset, "darkroom");
    assert_eq!(settings.theme_mode, "dark");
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
        theme_preset: "charcoal".to_string(),
        theme_mode: "light".to_string(),
        machine_id: "test-machine-id-123".to_string(),
        machine_name: "Studio-Workstation".to_string(),
        sync_presets_include_modules: true,
        backup_machine_preferences: false,
        presets_retention_count: 8,
        nas_photo_root: r"\\synology\Photos".to_string(),
        travel_ssd_photo_root: r"E:\Photos".to_string(),
        media_transfer_workers: 6,
        check_for_updates_on_startup: false,
        tray_enabled: true,
        launch_at_login: true,
        notify_on_lightroom_exit: false,
        notify_on_nas_reconnect: true,
    };

    let serialized = serde_json::to_string_pretty(&original).unwrap();
    let deserialized: AppSettings = serde_json::from_str(&serialized).unwrap();

    assert_eq!(deserialized.scan_root, original.scan_root);
    assert_eq!(deserialized.nas_target_path, original.nas_target_path);
    assert_eq!(deserialized.retention_count, 5);
    assert_eq!(deserialized.zstd_compression_level, 9);
    assert!(!deserialized.auto_prune_after_snapshot);
    assert!(!deserialized.dark_mode);
    assert_eq!(deserialized.theme_preset, "charcoal");
    assert_eq!(deserialized.theme_mode, "light");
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
    assert_eq!(migrated.theme_preset, "darkroom");
    assert_eq!(migrated.theme_mode, "dark");
}

#[test]
fn test_theme_resolution_and_fallbacks() {
    assert_eq!(normalize_theme_preset("darkroom"), "darkroom");
    assert_eq!(normalize_theme_preset("Charcoal"), "charcoal");
    assert_eq!(normalize_theme_preset("ANTIGRAVITY"), "antigravity");
    assert_eq!(normalize_theme_preset("neutral"), "neutral");
    assert_eq!(normalize_theme_preset("unknown-preset"), "darkroom");

    assert_eq!(normalize_theme_mode("dark"), "dark");
    assert_eq!(normalize_theme_mode("LIGHT"), "light");
    assert_eq!(normalize_theme_mode("sepia"), "dark");

    let (darkroom_id, darkroom_mode) = resolve_ui_kit_theme("darkroom", "dark");
    assert_eq!(darkroom_id, lohff_ui_kit::ThemeId::Darkroom);
    assert_eq!(darkroom_mode, lohff_ui_kit::Mode::Dark);
    let tokens = lohff_ui_kit::theme(darkroom_id, darkroom_mode);
    assert_eq!(tokens.bg, lohff_ui_kit::Rgba::rgb(10, 10, 10));

    let (neutral_id, neutral_mode) = resolve_ui_kit_theme("neutral", "light");
    assert_eq!(neutral_id, lohff_ui_kit::ThemeId::Neutral);
    assert_eq!(neutral_mode, lohff_ui_kit::Mode::Light);

    let (fallback_id, fallback_mode) = resolve_ui_kit_theme("harbor", "auto");
    assert_eq!(fallback_id, lohff_ui_kit::ThemeId::Darkroom);
    assert_eq!(fallback_mode, lohff_ui_kit::Mode::Dark);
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
