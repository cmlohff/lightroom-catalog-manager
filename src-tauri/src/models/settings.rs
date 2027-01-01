use serde::{Deserialize, Serialize};
use ts_rs::TS;

pub fn default_scan_root() -> String {
    std::env::var("USERPROFILE")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(|home| {
            std::path::PathBuf::from(home)
                .join("Pictures")
                .join("Lightroom")
                .to_string_lossy()
                .to_string()
        })
        .unwrap_or_default()
}

pub fn default_machine_name() -> String {
    std::env::var("COMPUTERNAME")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Windows PC".to_string())
}

pub fn default_backup_machine_preferences() -> bool {
    true
}

pub fn default_presets_retention_count() -> usize {
    5
}

pub fn default_media_transfer_workers() -> u32 {
    4
}

pub fn default_check_for_updates_on_startup() -> bool {
    true
}

pub fn default_notify_on_lightroom_exit() -> bool {
    true
}

pub fn default_notify_on_nas_reconnect() -> bool {
    true
}

pub fn clamp_media_transfer_workers(workers: u32) -> u32 {
    workers.clamp(1, 8)
}

pub fn default_theme_preset() -> String {
    "darkroom".to_string()
}

pub fn default_theme_mode() -> String {
    "dark".to_string()
}

pub fn normalize_theme_preset(preset: &str) -> &'static str {
    match preset.trim().to_ascii_lowercase().as_str() {
        "darkroom" => "darkroom",
        "charcoal" => "charcoal",
        "antigravity" => "antigravity",
        "neutral" => "neutral",
        _ => "darkroom",
    }
}

pub fn normalize_theme_mode(mode: &str) -> &'static str {
    match mode.trim().to_ascii_lowercase().as_str() {
        "light" => "light",
        "dark" => "dark",
        _ => "dark",
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct AppSettings {
    pub scan_root: String,
    pub nas_target_path: String,
    pub retention_count: u32,
    pub zstd_compression_level: i32,
    pub auto_prune_after_snapshot: bool,
    pub dark_mode: bool,
    #[serde(default = "default_theme_preset")]
    #[ts(type = "\"darkroom\" | \"charcoal\" | \"antigravity\" | \"neutral\"")]
    pub theme_preset: String,
    #[serde(default = "default_theme_mode")]
    #[ts(type = "\"dark\" | \"light\"")]
    pub theme_mode: String,
    #[serde(default)]
    pub machine_id: String,
    #[serde(default)]
    pub machine_name: String,
    #[serde(default)]
    pub sync_presets_include_modules: bool,
    #[serde(default = "default_backup_machine_preferences")]
    pub backup_machine_preferences: bool,
    #[serde(default = "default_presets_retention_count")]
    pub presets_retention_count: usize,
    #[serde(default)]
    pub nas_photo_root: String,
    #[serde(default)]
    pub travel_ssd_photo_root: String,
    #[serde(default = "default_media_transfer_workers")]
    pub media_transfer_workers: u32,
    #[serde(default = "default_check_for_updates_on_startup")]
    pub check_for_updates_on_startup: bool,
    #[serde(default)]
    pub tray_enabled: bool,
    #[serde(default)]
    pub launch_at_login: bool,
    #[serde(default = "default_notify_on_lightroom_exit")]
    pub notify_on_lightroom_exit: bool,
    #[serde(default = "default_notify_on_nas_reconnect")]
    pub notify_on_nas_reconnect: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            scan_root: default_scan_root(),
            nas_target_path: String::new(),
            retention_count: 3,
            zstd_compression_level: 3,
            auto_prune_after_snapshot: true,
            dark_mode: true,
            theme_preset: default_theme_preset(),
            theme_mode: default_theme_mode(),
            machine_id: uuid::Uuid::new_v4().to_string(),
            machine_name: default_machine_name(),
            sync_presets_include_modules: false,
            backup_machine_preferences: default_backup_machine_preferences(),
            presets_retention_count: default_presets_retention_count(),
            nas_photo_root: String::new(),
            travel_ssd_photo_root: String::new(),
            media_transfer_workers: default_media_transfer_workers(),
            check_for_updates_on_startup: default_check_for_updates_on_startup(),
            tray_enabled: false,
            launch_at_login: false,
            notify_on_lightroom_exit: default_notify_on_lightroom_exit(),
            notify_on_nas_reconnect: default_notify_on_nas_reconnect(),
        }
    }
}
