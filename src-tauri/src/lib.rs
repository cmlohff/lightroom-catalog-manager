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
use core::tray::{apply_tray_and_autostart, show_and_focus_main_window, TrayMenuState};
use core::tray_watcher::TrayWatcherController;
use tauri::Manager;
use tauri_plugin_autostart::MacosLauncher;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _log_guard = core::logging::init_logging();
    tracing::info!(
        version = env!("CARGO_PKG_VERSION"),
        "Starting Lightroom Catalog Manager"
    );

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_and_focus_main_window(app);
        }))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(OperationRegistry::default())
        .manage(TrayMenuState::default())
        .manage(TrayWatcherController::default())
        .setup(|app| {
            let settings = core::config::load_settings();
            apply_tray_and_autostart(app.handle(), &settings);

            let start_minimized =
                settings.tray_enabled && std::env::args().any(|arg| arg == "--minimized");

            if let Some(window) = app.get_webview_window("main") {
                if let Err(e) = commands::catalog_commands::apply_theme_to_window(
                    &window,
                    &settings.theme_preset,
                    &settings.theme_mode,
                ) {
                    tracing::warn!(error = %e, "Failed to apply initial native window theme");
                }
                if !start_minimized {
                    let _ = window.show();
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let tray_enabled = window
                    .app_handle()
                    .try_state::<TrayWatcherController>()
                    .map(|c| c.is_tray_enabled())
                    .unwrap_or(false);
                if tray_enabled {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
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
