use std::path::Path;
use sysinfo::{ProcessRefreshKind, RefreshKind, System};

/// Checks if any process matching Lightroom Classic (case-insensitive) is currently running.
pub fn is_lightroom_running() -> bool {
    let s = System::new_with_specifics(
        RefreshKind::new().with_processes(ProcessRefreshKind::everything()),
    );
    has_lightroom_process(&s)
}

/// Checks if any process matching Photoshop.exe or Adobe Photoshop.exe (case-insensitive) is running.
pub fn is_photoshop_running() -> bool {
    let s = System::new_with_specifics(
        RefreshKind::new().with_processes(ProcessRefreshKind::everything()),
    );
    has_photoshop_process(&s)
}

/// Returns the detected Adobe editing application name ("Lightroom Classic" or "Photoshop")
/// if either is currently running. Photoshop's Camera Raw shares `%APPDATA%\Adobe\CameraRaw\Settings`.
pub fn is_adobe_editing_app_running() -> Option<String> {
    let s = System::new_with_specifics(
        RefreshKind::new().with_processes(ProcessRefreshKind::everything()),
    );
    if has_lightroom_process(&s) {
        Some("Lightroom Classic".to_string())
    } else if has_photoshop_process(&s) {
        Some("Photoshop".to_string())
    } else {
        None
    }
}

/// Checks both Lightroom Classic and Photoshop in a single process snapshot.
pub fn detect_adobe_apps_running() -> (bool, bool) {
    let s = System::new_with_specifics(
        RefreshKind::new().with_processes(ProcessRefreshKind::everything()),
    );
    (has_lightroom_process(&s), has_photoshop_process(&s))
}

fn has_lightroom_process(s: &System) -> bool {
    s.processes().values().any(|process| {
        let name = process.name();
        name.eq_ignore_ascii_case("Lightroom.exe")
            || name.eq_ignore_ascii_case("Lightroom")
            || name.eq_ignore_ascii_case("Adobe Lightroom Classic.exe")
    })
}

fn has_photoshop_process(s: &System) -> bool {
    s.processes().values().any(|process| {
        let name = process.name();
        name.eq_ignore_ascii_case("Photoshop.exe")
            || name.eq_ignore_ascii_case("Adobe Photoshop.exe")
    })
}

/// Checks if an active .lrcat.lock file exists for the catalog.
pub fn is_catalog_locked(catalog_dir: &Path, catalog_name: &str) -> bool {
    let lock_file = catalog_dir.join(format!("{}.lrcat.lock", catalog_name));
    lock_file.exists()
}
