#![cfg_attr(not(test), deny(clippy::unwrap_used))]

pub mod commands;
pub mod core;
pub mod models;

use commands::backup_commands::*;
use commands::catalog_commands::*;
use commands::checkout_commands::*;
use commands::media_commands::*;
use commands::presets_commands::*;
use core::progress::OperationRegistry;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _log_guard = core::logging::init_logging();
    tracing::info!(
        version = env!("CARGO_PKG_VERSION"),
        "Starting Lightroom Catalog Manager"
    );

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(OperationRegistry::default())
        .setup(|app| {
            let settings = core::config::load_settings();
            if let Some(window) = app.get_webview_window("main") {
                if let Err(e) = commands::catalog_commands::apply_theme_to_window(
                    &window,
                    &settings.theme_preset,
                    &settings.theme_mode,
                ) {
                    tracing::warn!(error = %e, "Failed to apply initial native window theme");
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            scan_catalogs,
            check_environment,
            get_settings,
            update_settings,
            apply_window_theme,
            get_logs_dir,
            open_logs_folder,
            get_recent_logs,
            cancel_operation,
            create_snapshot,
            restore_snapshot,
            push_backup_to_nas,
            get_catalog_backups,
            evaluate_retention,
            prune_backups,
            get_quarantined_files,
            delete_quarantine,
            prepare_travel_bundle,
            checkout_catalog,
            check_checkin_conflicts,
            checkin_catalog,
            pull_checkin,
            force_release_lease,
            get_presets_sync_status,
            push_global_presets,
            pull_global_presets,
            list_presets_rollbacks,
            restore_presets_rollback,
            inspect_catalog_media,
            stage_catalog_media,
            sync_catalog_media_to_nas,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
