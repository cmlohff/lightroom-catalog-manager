use crate::core::io_utils::write_json_atomic;
use crate::models::{
    clamp_media_transfer_workers, default_machine_name, normalize_theme_mode,
    normalize_theme_preset, AppSettings,
};
use std::fs;
use std::path::PathBuf;

pub fn get_config_path() -> PathBuf {
    if let Ok(appdata) = std::env::var("APPDATA") {
        let dir = PathBuf::from(appdata).join("LightroomCatalogManager");
        let _ = fs::create_dir_all(&dir);
        dir.join("settings.json")
    } else {
        PathBuf::from("settings.json")
    }
}

/// Normalizes and clamps `AppSettings` invariants in place. Returns `true` if any field changed.
pub fn sanitize_settings(settings: &mut AppSettings) -> bool {
    let mut mutated = false;
    if settings.machine_id.trim().is_empty() {
        settings.machine_id = uuid::Uuid::new_v4().to_string();
        mutated = true;
    }
    if settings.machine_name.trim().is_empty() {
        settings.machine_name = default_machine_name();
        mutated = true;
    }
    let normalized_preset = normalize_theme_preset(&settings.theme_preset);
    if settings.theme_preset != normalized_preset {
        tracing::warn!(
            invalid_preset = %settings.theme_preset,
            fallback = normalized_preset,
            "Unrecognized theme_preset in settings.json; normalizing"
        );
        settings.theme_preset = normalized_preset.to_string();
        mutated = true;
    }
    let normalized_mode = normalize_theme_mode(&settings.theme_mode);
    if settings.theme_mode != normalized_mode {
        tracing::warn!(
            invalid_mode = %settings.theme_mode,
            fallback = normalized_mode,
            "Unrecognized theme_mode in settings.json; normalizing"
        );
        settings.theme_mode = normalized_mode.to_string();
        mutated = true;
    }
    let effective_dark = settings.theme_mode == "dark";
    if settings.dark_mode != effective_dark {
        settings.dark_mode = effective_dark;
        mutated = true;
    }
    let clamped_workers = clamp_media_transfer_workers(settings.media_transfer_workers);
    if settings.media_transfer_workers != clamped_workers {
        settings.media_transfer_workers = clamped_workers;
        mutated = true;
    }
    let clamped_retention = settings.retention_count.max(1);
    if settings.retention_count != clamped_retention {
        settings.retention_count = clamped_retention;
        mutated = true;
    }
    let clamped_presets_retention = settings.presets_retention_count.max(1);
    if settings.presets_retention_count != clamped_presets_retention {
        settings.presets_retention_count = clamped_presets_retention;
        mutated = true;
    }
    let clamped_zstd = settings.zstd_compression_level.clamp(1, 22);
    if settings.zstd_compression_level != clamped_zstd {
        settings.zstd_compression_level = clamped_zstd;
        mutated = true;
    }
    if !settings.tray_enabled && settings.launch_at_login {
        settings.launch_at_login = false;
        mutated = true;
    }
    mutated
}

pub fn load_settings() -> AppSettings {
    let path = get_config_path();
    if path.exists() {
        match fs::read_to_string(&path) {
            Ok(content) => {
                let raw_value = serde_json::from_str::<serde_json::Value>(&content).ok();
                match serde_json::from_str::<AppSettings>(&content) {
                    Ok(mut settings) => {
                        let mut mutated = false;
                        let has_theme_mode = raw_value
                            .as_ref()
                            .and_then(|v| v.as_object())
                            .map(|obj| obj.contains_key("theme_mode"))
                            .unwrap_or(true);
                        if !has_theme_mode {
                            settings.theme_mode = if settings.dark_mode {
                                "dark".to_string()
                            } else {
                                "light".to_string()
                            };
                            mutated = true;
                        }
                        if sanitize_settings(&mut settings) {
                            mutated = true;
                        }
                        if mutated {
                            tracing::info!(
                                machine_id = %settings.machine_id,
                                machine_name = %settings.machine_name,
                                theme_preset = %settings.theme_preset,
                                theme_mode = %settings.theme_mode,
                                "Migrated settings.json with normalized defaults"
                            );
                            if let Err(e) = save_settings(&settings) {
                                tracing::warn!(error = %e, "Failed to persist migrated settings.json");
                            }
                        }
                        return settings;
                    }
                    Err(e) => {
                        // Do NOT overwrite settings.json on disk: preserving the file prevents
                        // permanently wiping user paths and regenerating machine_id on transient corruption.
                        tracing::error!(
                            path = %path.display(),
                            error = %e,
                            "Failed to parse settings.json; returning in-memory defaults without overwriting file on disk"
                        );
                        return AppSettings::default();
                    }
                }
            }
            Err(e) => {
                tracing::error!(
                    path = %path.display(),
                    error = %e,
                    "Failed to read settings.json; returning in-memory defaults without overwriting file on disk"
                );
                return AppSettings::default();
            }
        }
    } else {
        tracing::info!(
            path = %path.display(),
            "settings.json not found; initializing default settings"
        );
    }
    let default = AppSettings::default();
    if let Err(e) = save_settings(&default) {
        tracing::warn!(error = %e, "Failed to save default settings.json");
    }
    default
}

pub fn save_settings(settings: &AppSettings) -> Result<(), String> {
    let path = get_config_path();
    write_json_atomic(&path, settings)
}
