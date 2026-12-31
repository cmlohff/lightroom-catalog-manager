use std::fs;
use std::path::PathBuf;
use crate::models::{
    clamp_media_transfer_workers, default_machine_name, normalize_theme_mode,
    normalize_theme_preset, AppSettings,
};

pub fn get_config_path() -> PathBuf {
    if let Ok(appdata) = std::env::var("APPDATA") {
        let dir = PathBuf::from(appdata).join("LightroomCatalogManager");
        let _ = fs::create_dir_all(&dir);
        dir.join("settings.json")
    } else {
        PathBuf::from("settings.json")
    }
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
                        if settings.machine_id.trim().is_empty() {
                            settings.machine_id = uuid::Uuid::new_v4().to_string();
                            mutated = true;
                        }
                        if settings.machine_name.trim().is_empty() {
                            settings.machine_name = default_machine_name();
                            mutated = true;
                        }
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
                        let clamped_workers =
                            clamp_media_transfer_workers(settings.media_transfer_workers);
                        if settings.media_transfer_workers != clamped_workers {
                            settings.media_transfer_workers = clamped_workers;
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
                        tracing::warn!(
                            path = %path.display(),
                            error = %e,
                            "Failed to parse settings.json; falling back to default settings"
                        );
                    }
                }
            }
            Err(e) => {
                tracing::warn!(
                    path = %path.display(),
                    error = %e,
                    "Failed to read settings.json; falling back to default settings"
                );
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
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let json = serde_json::to_string_pretty(settings)
        .map_err(|e| format!("Failed to serialize settings: {}", e))?;
    fs::write(&path, json)
        .map_err(|e| format!("Failed to write settings to {:?}: {}", path, e))?;
    Ok(())
}
