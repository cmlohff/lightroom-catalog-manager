pub mod commands;
pub mod core;
pub mod models;

use commands::backup_commands::*;
use commands::catalog_commands::*;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            scan_catalogs,
            check_environment,
            get_settings,
            update_settings,
            create_snapshot,
            restore_snapshot,
            get_catalog_backups,
            evaluate_retention,
            prune_backups,
            get_quarantined_files,
            delete_quarantine,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
