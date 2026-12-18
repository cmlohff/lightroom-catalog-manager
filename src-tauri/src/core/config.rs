use std::fs;
use std::path::PathBuf;
use crate::models::{default_machine_name, AppSettings};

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
        if let Ok(content) = fs::read_to_string(&path) {
            if let Ok(mut settings) = serde_json::from_str::<AppSettings>(&content) {
                let mut mutated = false;
                if settings.machine_id.trim().is_empty() {
                    settings.machine_id = uuid::Uuid::new_v4().to_string();
                    mutated = true;
                }
                if settings.machine_name.trim().is_empty() {
                    settings.machine_name = default_machine_name();
                    mutated = true;
                }
                if mutated {
                    let _ = save_settings(&settings);
                }
                return settings;
            }
        }
    }
    let default = AppSettings::default();
    let _ = save_settings(&default);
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
