pub mod archiver;
pub mod checkout;
pub mod config;
pub mod integrity;
pub mod io_utils;
pub mod logging;
pub mod media;
pub mod platform;
pub mod presets;
pub mod process;
pub mod progress;
pub mod restorer;
pub mod retention;
pub mod scanner;
pub mod tray;
pub mod tray_watcher;

use std::fs;
use std::path::{Path, PathBuf};

/// RAII Drop guard to ensure temporary staging files and directories are automatically
/// deleted if an operation aborts early, returns via `?`, or encounters an error.
#[derive(Debug)]
pub struct AutoCleanPath {
    path: PathBuf,
    is_dir: bool,
    disarmed: bool,
}

impl AutoCleanPath {
    pub fn dir(path: PathBuf) -> Self {
        Self {
            path,
            is_dir: true,
            disarmed: false,
        }
    }

    pub fn file(path: PathBuf) -> Self {
        Self {
            path,
            is_dir: false,
            disarmed: false,
        }
    }

    /// Disarms the guard so the path is preserved upon drop.
    pub fn disarm(&mut self) {
        self.disarmed = true;
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for AutoCleanPath {
    fn drop(&mut self) {
        if !self.disarmed {
            if self.is_dir {
                let _ = fs::remove_dir_all(&self.path);
            } else {
                let _ = fs::remove_file(&self.path);
            }
        }
    }
}

