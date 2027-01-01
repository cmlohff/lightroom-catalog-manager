use std::path::Path;

/// Atomically replaces `dest` with `src`, working reliably on Windows NTFS and SMB shares
/// where `std::fs::rename` fails if `dest` already exists.
pub fn replace_file_atomic(src: &Path, dest: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;

        const MOVEFILE_REPLACE_EXISTING: u32 = 0x1;
        const MOVEFILE_WRITE_THROUGH: u32 = 0x8;

        extern "system" {
            fn MoveFileExW(
                lpExistingFileName: *const u16,
                lpNewFileName: *const u16,
                dwFlags: u32,
            ) -> i32;
        }

        fn to_wide(s: &OsStr) -> Vec<u16> {
            s.encode_wide().chain(Some(0)).collect()
        }

        let src_wide = to_wide(src.as_os_str());
        let dest_wide = to_wide(dest.as_os_str());
        let ok = unsafe {
            MoveFileExW(
                src_wide.as_ptr(),
                dest_wide.as_ptr(),
                MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
            )
        };
        if ok != 0 {
            Ok(())
        } else {
            Err(std::io::Error::last_os_error())
        }
    }

    #[cfg(not(windows))]
    {
        std::fs::rename(src, dest)
    }
}

/// Queries available free disk space in bytes for the nearest existing ancestor of `path`.
pub fn get_available_space(path: &Path) -> Option<u64> {
    #[cfg(windows)]
    {
        use std::ffi::OsString;
        use std::os::windows::ffi::OsStrExt;

        let target = path.ancestors().find(|p| p.exists()).unwrap_or(path);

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

/// Normalizes drive and UNC Windows paths (forward slashes -> backslashes, collapsing duplicate
/// separators inside UNC roots while preserving the leading `\\`).
pub fn normalize_windows_path(p: &str) -> String {
    let trimmed = p.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let converted = trimmed.replace('/', "\\");
    if let Some(rest) = converted.strip_prefix(r"\\") {
        let segments: Vec<&str> = rest.split('\\').filter(|s| !s.is_empty()).collect();
        format!(r"\\{}", segments.join("\\"))
    } else {
        converted
    }
}
