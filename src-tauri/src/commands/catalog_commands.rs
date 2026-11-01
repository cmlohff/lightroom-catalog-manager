use crate::core::config::{load_settings, save_settings};
use crate::core::process::is_lightroom_running;
use crate::core::scanner::scan_catalogs_in_root;
use crate::models::{AppSettings, CatalogInfo, EnvironmentStatus};
use std::path::{Path, PathBuf};

#[tauri::command]
pub async fn scan_catalogs(custom_root: Option<String>) -> Result<Vec<CatalogInfo>, String> {
    let settings = load_settings();
    let root = custom_root
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(&settings.scan_root));
    let nas_root = PathBuf::from(&settings.nas_target_path);

    tokio::task::spawn_blocking(move || scan_catalogs_in_root(&root, &nas_root))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn check_environment(custom_nas_path: Option<String>) -> Result<EnvironmentStatus, String> {
    let settings = load_settings();
    let nas_target = custom_nas_path.unwrap_or(settings.nas_target_path);
    let scan_root = settings.scan_root;

    tokio::task::spawn_blocking(move || {
        let lightroom_running = is_lightroom_running();

        let nas_path = Path::new(&nas_target);
        let nas_reachable = nas_path.exists();

        // Calculate available disk spaces
        let local_path = Path::new(&scan_root);
        let local_free_space = get_available_space(local_path).unwrap_or(50 * 1024 * 1024 * 1024); // default fallback
        let nas_free_space = if nas_reachable {
            get_available_space(nas_path)
        } else {
            None
        };

        EnvironmentStatus {
            lightroom_running,
            nas_reachable,
            nas_resolved_path: nas_target,
            local_free_space_bytes: local_free_space,
            nas_free_space_bytes: nas_free_space,
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_settings() -> Result<AppSettings, String> {
    Ok(load_settings())
}

#[tauri::command]
pub fn update_settings(settings: AppSettings) -> Result<(), String> {
    save_settings(&settings)
}

fn get_available_space(path: &Path) -> Option<u64> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;

        let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        let mut free_bytes_available: u64 = 0;
        let mut total_number_of_bytes: u64 = 0;
        let mut total_number_of_free_bytes: u64 = 0;

        extern "system" {
            fn GetDiskFreeSpaceExW(
                lpDirectoryName: *const u16,
                lpFreeBytesAvailableToCaller: *mut u64,
                lpTotalNumberOfBytes: *mut u64,
                lpTotalNumberOfFreeBytes: *mut u64,
            ) -> i32;
        }

        let ret = unsafe {
            GetDiskFreeSpaceExW(
                wide.as_ptr(),
                &mut free_bytes_available,
                &mut total_number_of_bytes,
                &mut total_number_of_free_bytes,
            )
        };

        if ret != 0 {
            Some(free_bytes_available)
        } else {
            None
        }
    }

    #[cfg(not(windows))]
    {
        None
    }
}
