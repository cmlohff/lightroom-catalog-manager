use crate::core::config::{load_settings, save_settings};
use crate::core::process::detect_adobe_apps_running;
use crate::core::scanner::scan_catalogs_in_root;
use crate::models::{AppSettings, CatalogInfo, EnvironmentStatus};
use std::path::{Path, PathBuf};

#[tauri::command]
pub async fn scan_catalogs(custom_root: Option<String>) -> Result<Vec<CatalogInfo>, String> {
    let settings = load_settings();
    let root_str = custom_root.unwrap_or(settings.scan_root);
    let root = PathBuf::from(normalize_windows_path(&root_str));
    let nas_root = PathBuf::from(normalize_windows_path(&settings.nas_target_path));
    let machine_id = settings.machine_id;

    tokio::task::spawn_blocking(move || scan_catalogs_in_root(&root, &nas_root, &machine_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn check_environment(custom_nas_path: Option<String>) -> Result<EnvironmentStatus, String> {
    let settings = load_settings();
    let raw_nas = custom_nas_path.unwrap_or(settings.nas_target_path);
    let nas_target = normalize_windows_path(&raw_nas);
    let scan_root = normalize_windows_path(&settings.scan_root);

    tokio::task::spawn_blocking(move || {
        let (lightroom_running, photoshop_running) = detect_adobe_apps_running();

        let nas_path = Path::new(&nas_target);
        let nas_reachable = nas_path.exists();

        // Calculate available disk spaces
        let local_path = Path::new(&scan_root);
        let local_free_space = match get_available_space(local_path) {
            Some(bytes) => bytes,
            None => {
                tracing::warn!(
                    path = %local_path.display(),
                    "Failed to query local disk free space; falling back to 50 GiB default"
                );
                50 * 1024 * 1024 * 1024
            }
        };
        let nas_free_space = if nas_reachable {
            let space = get_available_space(nas_path);
            if space.is_none() {
                tracing::warn!(
                    path = %nas_path.display(),
                    "Failed to query NAS disk free space"
                );
            }
            space
        } else {
            None
        };

        EnvironmentStatus {
            lightroom_running,
            photoshop_running,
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
    tracing::info!(
        scan_root = %settings.scan_root,
        nas_target_path = %settings.nas_target_path,
        retention_count = settings.retention_count,
        zstd_level = settings.zstd_compression_level,
        machine_name = %settings.machine_name,
        "Updating application settings"
    );
    save_settings(&settings)
}

#[tauri::command]
pub fn get_logs_dir() -> Result<String, String> {
    let dir = crate::core::logging::get_logs_dir();
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
pub fn open_logs_folder() -> Result<(), String> {
    let dir = crate::core::logging::get_logs_dir();
    tracing::info!(logs_dir = %dir.display(), "Opening logs folder in Explorer");
    crate::core::logging::open_logs_folder_in_explorer(&dir)
}

#[tauri::command]
pub async fn get_recent_logs(max_lines: Option<usize>) -> Result<Vec<String>, String> {
    let limit = max_lines.unwrap_or(150).min(1000);
    tokio::task::spawn_blocking(move || {
        let dir = crate::core::logging::get_logs_dir();
        crate::core::logging::read_recent_logs(&dir, limit)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn normalize_windows_path(p: &str) -> String {
    let trimmed = p.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let converted = trimmed.replace('/', "\\");
    if converted.starts_with(r"\\") {
        let rest = &converted[2..];
        let segments: Vec<&str> = rest.split('\\').filter(|s| !s.is_empty()).collect();
        format!(r"\\{}", segments.join("\\"))
    } else {
        converted
    }
}

fn get_available_space(path: &Path) -> Option<u64> {
    #[cfg(windows)]
    {
        use std::ffi::OsString;
        use std::os::windows::ffi::OsStrExt;

        // Find the nearest existing ancestor path if the target directory doesn't exist yet
        let target = path
            .ancestors()
            .find(|p| p.exists())
            .unwrap_or(path);

        // Ensure trailing backslash for Windows drive root and UNC share root
        let mut path_str = target.to_string_lossy().to_string();
        if !path_str.ends_with('\\') {
            path_str.push('\\');
        }

        let os_str = OsString::from(path_str);
        let wide: Vec<u16> = os_str.encode_wide().chain(Some(0)).collect();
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
        let _ = path;
        None
    }
}
