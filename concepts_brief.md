# Lightroom Catalog Manager

* **Author:** Christopher Lohff
* **Date:** 2026-11-01

## Overview

`lightroom-catalog-manager` is an on-demand desktop companion built with Tauri v2 and Rust designed to protect Adobe Lightroom Classic catalogs from corruption, accidental loss, and disk exhaustion. It focuses on Lightroom catalogs stored in `C:\Lightroom Catalogs` and provides automated replication and retention on network-attached storage (TrueNAS SMB share at `Z:\Photos\_lightroom-catalog-backups`).

By excluding rebuildable image preview caches (`*.lrdata`), the application creates compact, verified archives containing only the core SQLite database (`.lrcat`), helper edit data (`.lrcat-data`), and user presets. Archives are compressed via Zstandard (`zstd`), integrity-checked via SQLite diagnostics and BLAKE3 checksums, and managed through an AdGuard Home-inspired dark/light interface. The application features a safe, quarantine-backed guided restoration workflow to recover damaged catalogs without risk of data loss.

## Analysis

### 1. Dual SQLite Database & WAL Consistency Hazard
In Lightroom Classic (v11+), a catalog is not a single database file. It consists of:
* `<CatalogName>.lrcat`: The primary SQLite database.
* `<CatalogName>.lrcat-data`: A secondary SQLite database introduced for develop history, lens blur data, and AI masking parameters.
* Accompanying Write-Ahead Log (`.lrcat-wal`) and Shared Memory (`.lrcat-shm`) files for both databases.

If Lightroom has not cleanly checkpointed its WAL journals upon exit, uncommitted transactions reside in the `-wal` file. Copying only `.lrcat` without `.lrcat-data` or without pending WAL changes creates an inconsistent or broken catalog. The manager must verify that Lightroom is completely closed, capture both databases and their associated WAL files, and run `PRAGMA integrity_check;` on both databases prior to archiving.

### 2. High-Speed Compression vs. Storage Economics
Image previews (`Previews.lrdata` and `Smart Previews.lrdata`) account for 85–95% of total catalog folder size (frequently exceeding 100 GB). Excluding previews leaves the true critical metadata (`.lrcat` + `.lrcat-data`), which typically ranges between 200 MB and 5 GB.
Using Zstandard (`zstd`) on these SQLite databases yields substantial compression ratios at speeds exceeding 400 MB/s. Because the application provides guided restoration, native Windows Explorer `.zip` extraction is unnecessary, allowing the system to use `.tar.zst` for smaller archive sizes and faster write times across the local network.

### 3. Network Resilience on Windows SMB Mounts (`Z:\`)
Transfers to network mapped drives (`Z:\Photos\_lightroom-catalog-backups`) are vulnerable to transient network drops and SMB timeouts. Directly writing the final archive file to the destination risks leaving truncated, corrupt archives that appear valid on disk.
To ensure atomic delivery:
1. Archives stream to a temporary staging file (`.tmp_<uuid>.tar.zst`) on the target volume.
2. The stream calculates a BLAKE3 checksum in parallel.
3. Once disk buffers flush (`File::sync_all()`), the file is validated and atomically renamed to its permanent filename (`<CatalogName>_backup_YYYY-MM-DD_HHMMSS.tar.zst`).
4. If `Z:\` is disconnected or unreachable, the UI surfaces a prominent status alert and provides a local fallback path selector.

### 4. Guided Restoration & Zero-Risk Quarantine
Restoring a backup must never overwrite existing files in place. If power fails or an archive is unreadable during extraction, in-place overwrites can leave the user with no functional catalog.
The application implements a 5-step guided recovery pipeline:
1. **Archive Validation:** Verify BLAKE3 checksum and archive headers.
2. **Disk Capacity Check:** Ensure sufficient free space exists on `C:` for the uncompressed database.
3. **Quarantine Stash:** Atomically move the existing live catalog folder into `C:\Lightroom Catalogs\<CatalogName>_quarantine_<timestamp>\`.
4. **Staging Extraction:** Decompress the `.tar.zst` archive into a temporary staging folder and run `PRAGMA integrity_check;` on the extracted database.
5. **Live Promotion:** Atomically promote the staged folder to `C:\Lightroom Catalogs\<CatalogName>\`. If any verification step fails, the quarantine folder is restored immediately.

### 5. Multi-Machine Single-Writer Lifecycle
Lightroom catalogs are used on a primary desktop machine and occasionally checked out to a laptop for travel. Upon returning home, travel files and catalogs are consolidated onto the desktop and NAS, and removed from the laptop. Because the desktop and laptop never edit the same catalog concurrently, flat catalog folders without machine-prefixed subdirectories are sufficient, provided each backup embeds catalog UUID and creation timestamp metadata.

## Goals vs. Non-Goals

### In-Scope Goals
* **Catalog Discovery:** Auto-detect all Lightroom catalogs residing in `C:\Lightroom Catalogs` on startup, with support for custom directory selection.
* **Integrity-First Snapshots:** Verify `Lightroom.exe` is closed, validate SQLite database integrity on `.lrcat` and `.lrcat-data`, and stream compressed `.tar.zst` archives with BLAKE3 checksums.
* **Exclusion of Preview Caches:** Explicitly ignore all `*.lrdata` folders (`Previews`, `Smart Previews`, `Helper`) while bundling local presets (`Lightroom Settings`) if present.
* **Local and Remote Backup Management:** Maintain backups locally in `<CatalogName>/Backups/` and on the NAS (`Z:\Photos\_lightroom-catalog-backups/<CatalogName>/`).
* **Automated Retention Enforcement:** Maintain the latest 3 backups per catalog by default (with user-configurable count limits and manual deletion).
* **Network Target Monitoring:** Check connectivity to `Z:\` and provide an inline fallback destination prompt if the drive is disconnected.
* **Guided Quarantine Restoration:** Automated 1-click restore mechanism that isolates broken catalogs into quarantine before extracting and validating the backup.
* **AdGuard Home-Inspired UI:** Standalone desktop interface featuring dark mode by default, emerald/alert status badges, and light/dark theme toggles.

### Out-of-Scope Non-Goals
* **Automatic Cloud or Machine Sync:** No background peer-to-peer syncing between laptop and desktop.
* **Automated Photo Path Remapping:** No programmatic modification of image paths inside the SQLite database when photos move from external SSDs to the NAS.
* **Continuous Background Service / Tray Daemon:** No background polling daemon or file watchers running when the desktop application is closed.
* **Preview Cache Backup:** No backing up or compression of `.lrdata` folders.

## Alternatives Weighed

| Option | Decision | Justification |
| :--- | :--- | :--- |
| **Electron vs. Tauri v2 (Rust)** | **Chose Tauri v2** | Electron bundles Chromium and Node.js, resulting in 150MB+ installers and high idle RAM usage. Tauri v2 produces native binaries (<15MB), uses the OS WebView2 engine, and provides native Rust crates for raw SQLite diagnostics, zstd compression, and Windows process tracking. |
| **Native Zip vs. Zstandard (`zstd`)** | **Chose Zstandard** | Standard zip is slow on multi-gigabyte databases and achieves mediocre compression ratios. Because the application provides its own guided restoration workflow, native Windows Explorer extraction is not required. `zstd` is up to 5x faster and produces significantly smaller archives. |
| **In-Place File Overwrite on Restore vs. Staged Quarantine** | **Chose Staged Quarantine** | Overwriting existing `.lrcat` files in place risks catastrophic data loss if extraction aborts mid-stream. Staging and quarantining guarantees zero data loss even during power failure. |
| **Backing Up Previews (`.lrdata`) vs. Excluding Previews** | **Chose Exclusion** | Previews account for over 85% of disk usage and are completely rebuildable by Lightroom. Backing them up saturates network bandwidth and exhausts NAS drive writes for no functional recovery gain. |
| **Lightroom Native Backup Ingestion vs. On-Demand Tool Snapshots** | **Chose Both (Hybrid)** | Relying solely on Lightroom requires opening and closing Lightroom to trigger backups. Direct snapshots allow manual on-demand execution, while scanning still indexes and cleans up Lightroom's native `Backups/` directory. |

## Key Decisions & Staging for Next Steps

* **Primary Technology Stack:** Tauri v2 (Rust) + React/Tailwind frontend.
* **Default Local Scan Root:** `C:\Lightroom Catalogs`
* **Default NAS Target:** `Z:\Photos\_lightroom-catalog-backups`
* **Default Retention Limit:** 3 latest backups per catalog.
* **Compression Format:** `.tar.zst` with BLAKE3 checksum manifest.
* **Next Stage:** Progress to `/egm-draft` to formalize the full system design document and component implementation specifications.
