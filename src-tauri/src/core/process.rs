use std::path::Path;
use sysinfo::{ProcessRefreshKind, RefreshKind, System};

/// Checks if any process matching Lightroom.exe (case-insensitive) is currently running.
pub fn is_lightroom_running() -> bool {
    let s = System::new_with_specifics(
        RefreshKind::new().with_processes(ProcessRefreshKind::everything()),
    );
    for process in s.processes().values() {
        let name = process.name();
        if name.eq_ignore_ascii_case("Lightroom.exe")
            || name.eq_ignore_ascii_case("Lightroom")
            || name.eq_ignore_ascii_case("Adobe Lightroom Classic.exe")
        {
            return true;
        }
    }
    false
}

/// Checks if an active .lrcat.lock file exists for the catalog.
pub fn is_catalog_locked(catalog_dir: &Path, catalog_name: &str) -> bool {
    let lock_file = catalog_dir.join(format!("{}.lrcat.lock", catalog_name));
    lock_file.exists()
}
