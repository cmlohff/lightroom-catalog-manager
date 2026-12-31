# Lightroom Catalog Manager

> [!NOTE]
> **Historical v1.0 Spec — Superseded in Phases 2–6 (v1.2–v1.8):** This document captures the original v1.0 architecture and review baseline. Subsequent releases intentionally expanded scope beyond original **NG-1** (multi-machine Check-Out/Check-In & global presets 3-way sync), **NG-2** (Travel RAW Sync & root path remapping in v1.8.0), **NG-4** (opt-in Smart Previews travel bundling), and **NG-5** (transactional `.lrcat` `AgLibraryRootFolder` remapping in v1.8.0). Only **NG-3** (no background daemon) remains enforced. Treat `docs/ARCHITECTURE.md`, `README.md`, and the source code as the current source of truth.

*   **Author:** Christopher Lohff
*   **Status:** Approved
*   **Date:** 2026-11-01

--------------------------------------------------------------------------------

## Overview

`lightroom-catalog-manager` is an on-demand desktop application built with Tauri v2 and Rust designed to protect Adobe Lightroom Classic catalogs from database corruption, data loss, and storage exhaustion. The application targets catalogs stored under `C:\Lightroom Catalogs` and provides local and network-attached storage (TrueNAS SMB share at `Z:\Photos\_lightroom-catalog-backups` or UNC path `\\truenas\Photos\_lightroom-catalog-backups`) replication, automated retention enforcement, and atomic guided restoration.

The UI follows a dark-mode infrastructure dashboard aesthetic (inspired by AdGuard Home) with high-contrast health status badges and light/dark theme toggles.

## The Problem

Adobe Lightroom Classic relies on an SQLite database (`.lrcat`) and companion databases (`.lrcat-data`) to record every image edit, keyword, collection, and virtual copy. However:
1. **Silent Database Corruption:** Power events, disk glitches, or abnormal terminations can leave SQLite catalogs in an inconsistent state. Lightroom only performs backups upon application exit, leaving no external on-demand trigger or independent verification mechanism.
2. **Exponential Disk Space Consumption:** Lightroom's native backup system copies catalogs locally into `Backups/` without an automated pruning policy. Over months of editing, dozens of multi-gigabyte unpruned copies accumulate, consuming local SSD capacity.
3. **Backup Bloat from Preview Caches:** Standard full-folder backups capture `.lrdata` folders (standard, 1:1, and smart previews), ballooning archives to hundreds of gigabytes. Previews saturate network bandwidth and storage pools when transferred to network shares, despite being fully rebuildable by Lightroom.
4. **Risky Manual Restorations & Preview Stranding:** Restoring a backup manually requires unpacking files directly over existing directories via Windows Explorer. If extraction fails midway or unpacks an incompatible archive, the original catalog is destroyed. Furthermore, naively quarantining or renaming the entire catalog directory strands tens of thousands of image preview tiles, forcing Lightroom into days of thumbnail re-rendering.

`lightroom-catalog-manager` solves these problems by providing an on-demand, verified snapshot engine that excludes preview bloat, enforces automated retention policies locally and across SMB shares, and introduces a zero-risk, preview-preserving in-place database quarantine restoration process.

## Goals

*   **G-1: Independent Catalog Discovery:** Automatically discover all active Lightroom catalogs inside `C:\Lightroom Catalogs` on startup, with full support for user-specified directory overrides.
*   **G-2: Lean, Verified Snapshots via Native SQLite Backup:** Create compressed snapshots containing strictly the primary catalog database (`.lrcat`), develop/AI masking database (`.lrcat-data`), and local preset folders (`Lightroom Settings` if physically present on disk), while completely excluding image preview caches (`*.lrdata`) and volatile SQLite shared-memory index files (`*.shm`). Leverage SQLite's native `VACUUM INTO` / `rusqlite::backup` API to checkpoint WAL journals and compact the database before compression.
*   **G-3: Pre-Flight Integrity Enforcement:** Execute read-only SQLite integrity diagnostics (`PRAGMA integrity_check;`) and verify application lock states (case-insensitive `Lightroom.exe` running state and `.lrcat.lock` presence) before committing any archive. Abort immediately if an active catalog fails integrity checks to prevent overwriting healthy backups.
*   **G-4: Dual-Tier Retention Management:** Enforce a default retention policy maintaining the latest 3 backups per catalog both locally (under `<CatalogDir>/Backups/`) and on network-attached storage (`Z:\Photos\_lightroom-catalog-backups/<CatalogName>/` or UNC path), with user-configurable counts and manual pruning.
*   **G-5: Network-Resilient Decoupled Transfers:** Ensure local backups commit first to local storage before replicating to network targets. Stream NAS archives to temporary staging files on the SMB mount (`Z:\`), verify BLAKE3 checksums upon completion, and perform atomic promotion. If network connection fails, local backup remains committed and NAS replication is deferred.
*   **G-6: Safe, Preview-Preserving Guided Restoration:** Provide an automated restoration workflow that surgical quarantines *only* the database files (`.lrcat` and `.lrcat-data`) in place, leaving the catalog folder and preview caches (`.lrdata`) untouched. Enforce pre-flight disk space checks ($\text{Free Space} \ge \text{Uncompressed Database Size} + 1\text{ GB}$) and roll back automatically if verification fails.
*   **G-7: Responsive Native Desktop UI:** Provide a lightweight desktop UI styled after a clean infrastructure dashboard (dark theme default, light theme support, clear system metrics, and tabular status views).

## Non-Goals

*   **NG-1: Automated Catalog Synchronization:** No background peer-to-peer catalog synchronization or conflict merging between desktop and travel laptop.
*   **NG-2: Image Path Remapping:** No programmatic alteration of volume paths or drive letter references inside SQLite catalog tables when raw photo libraries are moved between external storage and the NAS.
*   **NG-3: Background Service / Daemon:** No persistent background services, system tray monitoring, or automatic scheduled file watchers in V1. Operation is strictly on-demand when the application is launched.
*   **NG-4: Preview Archival:** No archiving, compressing, or syncing of `.lrdata` preview caches.
*   **NG-5: Direct SQLite Edit Modification:** The application will never modify photo metadata, edit states, or image records within the `.lrcat` database tables; operations are strictly read-only diagnostics and filesystem packaging.

## Open Questions

*   **None.** All architectural constraints and review findings have been resolved.

## Critical User Journeys (CUJs)

### CUJ 1: On-Demand Verified Snapshot to Local & NAS
*   **Given**: Lightroom Classic is closed, catalog `Travel-2026` exists in `C:\Lightroom Catalogs\Travel-2026`, and `Z:\` (or UNC share) is mounted and writable.
*   **When**: The user opens `lightroom-catalog-manager` and clicks "Snapshot Now" on the `Travel-2026` card with "Replicate to NAS" enabled.
*   **Then**: The app confirms `Lightroom.exe` is not running (case-insensitive), verifies SQLite integrity, creates a clean compacted copy via SQLite `VACUUM INTO`, streams compressed `.tar.zst` to local `Backups/`, writes external `.blake3` sidecar, evaluates local retention (latest 3), copies verified archive to NAS target, evaluates remote retention, and displays completion metrics.

### CUJ 2: Guided Recovery from a Corrupted Catalog (Preserving Previews)
*   **Given**: The user encounters an error in Lightroom stating that `Master-2026.lrcat` cannot be opened or is damaged. Intact preview caches `Master-2026 Previews.lrdata` (150 GB) reside in the catalog folder.
*   **When**: The user opens `lightroom-catalog-manager`, selects `Master-2026`, navigates to "Restore", selects the latest healthy backup, and confirms restoration.
*   **Then**: The app validates free disk space ($\ge \text{Database Size} + 1\text{ GB}$), drops SQLite handles, renames *only* `Master-2026.lrcat` and `Master-2026.lrcat-data` in place to `*.quarantined_<timestamp>`, extracts the restored database files into the catalog folder, runs `PRAGMA integrity_check;`, and confirms restoration. Existing preview caches remain untouched and instantly usable when opening Lightroom.

### CUJ 3: Offline NAS Graceful Degradation
*   **Given**: The user launches the application while the laptop is disconnected from the local network, leaving `Z:\` unreachable.
*   **When**: The user views the dashboard or attempts to run a catalog snapshot.
*   **Then**: The app marks the NAS destination as offline with an alert badge, completes the snapshot to the local backup directory, alerts that NAS replication is deferred, and prompts the user to select an alternate path (e.g., an external drive) or sync when reconnected.


## Technical Plan (Architecture)

### 1. System Architecture Overview

The application is structured as a native desktop companion using **Tauri v2** with a **Rust** backend engine and a **React + Tailwind CSS** frontend styled as a clean infrastructure dashboard.

```mermaid
graph TD
    subgraph UI ["Frontend (WebView2)"]
        Dashboard["Dashboard View<br>(Catalog Grid, Status, Storage)"]
        RestoreModal["Guided Restoration Stepper"]
        SettingsView["Retention & Target Settings"]
        ThemeManager["Theme Engine<br>(Infrastructure Dark/Light)"]
    end

    subgraph IPC ["Tauri IPC Command Layer"]
        Commands["scan_catalogs()<br>check_environment()<br>create_snapshot()<br>restore_snapshot()<br>evaluate_retention()<br>prune_backups()<br>delete_quarantine()"]
        Channels["Progress Channel<br>(Bytes, Rate, Phase Events)"]
        Capabilities["Tauri v2 Capabilities<br>(src-tauri/capabilities/default.json)"]
    end

    subgraph Core ["Rust Core Engine"]
        Scanner["Scanner & Parser<br>(Catalog Discovery)"]
        ProcessMon["Process & Lock Monitor<br>(sysinfo, .lrcat.lock)"]
        Integrity["Integrity Engine<br>(rusqlite PRAGMA & VACUUM INTO)"]
        Archiver["Decoupled Archiver<br>(tar + zstd + blake3 sidecar)"]
        Restorer["Surgical Restorer<br>(In-place DB quarantine & swap)"]
        Retention["Retention Manager<br>(Filename-driven pruning)"]
        Config["Config Service<br>(APPDATA/settings.json)"]
    end

    subgraph Storage ["Filesystem Targets"]
        LocalCat["Local Catalogs<br>(C:\Lightroom Catalogs)"]
        LocalBak["Local Backups<br>(<CatalogDir>\Backups)"]
        NAS["TrueNAS SMB / UNC Target<br>(Z:\... or \\truenas\...)"]
    end

    UI --> IPC
    IPC --> Core
    Core --> Storage
```

---

### 2. Core Rust Engine Components

#### A. Scanner & Process Monitor (`core/scanner.rs`, `core/process.rs`)
* **Discovery:** Scans `C:\Lightroom Catalogs\` (or user-configured root) to a search depth of 2 levels. A valid catalog directory is recognized by the presence of a primary `<CatalogName>.lrcat` file.
* **Process & Lock Detection:**
  * Uses `sysinfo` with case-insensitive comparison (`name.eq_ignore_ascii_case("Lightroom.exe")`) to verify Lightroom is closed.
  * Verifies that `<CatalogDir>/<CatalogName>.lrcat.lock` does not exist on disk.
  * If Lightroom is detected or a lock file is active, snapshot actions for that catalog are disabled with an active lock badge in the UI.

#### B. SQLite Integrity & Compacting Engine (`core/integrity.rs`)
Lightroom Classic catalogs consist of two SQLite databases:
1. `<CatalogName>.lrcat`: Main catalog database (collections, metadata, edit steps, keywords).
2. `<CatalogName>.lrcat-data`: Secondary database introduced in Lightroom v11+ (AI masking, develop cache).
* **Native Backup & Checkpoint Protocol:**
  * Opens connection to `.lrcat` with `SQLITE_OPEN_READ_ONLY` flags.
  * Executes `PRAGMA integrity_check;`. If the query returns anything other than a single row containing `"ok"`, the catalog is flagged as corrupted and snapshot creation is aborted.
  * Repeats `PRAGMA integrity_check;` on `<CatalogName>.lrcat-data` if present.
  * **Compacted Staging:** Uses SQLite's native `VACUUM INTO 'staging.lrcat'` (or `rusqlite::backup::Backup`). This automatically checkpoints uncommitted WAL transactions into the main database file, compacts unused pages to shrink the backup size, excludes volatile shared-memory `.shm` files, and produces a single, 100% consistent database file ready for compression.

#### C. Decoupled Archival Pipeline (`core/archiver.rs`)
To prevent network SMB latency or disconnects from failing local backup operations, archival is strictly decoupled into two sequential phases:

```text
Phase 1: Local Archival
SQLite Staged Files (.lrcat, .lrcat-data, presets)
   │
   ▼
tar::Builder (Self-describing TAR headers)
   │
   ▼
zstd::Encoder (Multi-threaded compression, Level 3 default)
   │
   ▼
Dual-Stream:
   ├── BLAKE3 Hasher (Computes continuous archive digest)
   └── std::fs::File (Writes directly to <CatalogDir>/Backups/<Name>_backup_<ts>.tar.zst.tmp)
   │
   ▼
File::sync_all() -> Atomic rename to .tar.zst -> Write <Name>_backup_<ts>.tar.zst.blake3

Phase 2: Remote Replication (Decoupled)
If NAS target configured and reachable:
   Copy verified local .tar.zst and .blake3 to Z:\Photos\_lightroom-catalog-backups/<CatalogName>/
   (Writes to .tmp, syncs, and renames atomically).
   If NAS is unreachable, local backup remains committed; alert surfaces in UI.
```

```mermaid
sequenceDiagram
    autonumber
    participant UI as Frontend Dashboard
    participant Engine as Rust Archiver Engine
    participant SQLite as SQLite Core (rusqlite)
    participant Local as Local Disk (C:)
    participant SMB as NAS Storage (Z: / UNC)

    UI->>Engine: create_snapshot(catalog_dir, replicate_to_nas)
    Engine->>Engine: Verify Lightroom.exe is NOT running & .lock absent
    Engine->>SQLite: PRAGMA integrity_check (.lrcat & .lrcat-data)
    SQLite-->>Engine: "ok"
    Engine->>SQLite: VACUUM INTO staging.lrcat
    SQLite-->>Engine: Compaction & WAL Checkpoint Complete
    
    rect rgb(30, 40, 50)
        note over Engine,Local: Phase 1: Local Backup (Primary)
        Engine->>Local: Stream tar.zst + BLAKE3 to Backups/.tmp
        Local-->>Engine: Sync & Flush OK
        Engine->>Local: Atomic Rename to final backup name + write .blake3 sidecar
        Engine->>Local: Evaluate local retention (keep latest 3, prune expired)
    end

    opt If replicate_to_nas is true
        rect rgb(25, 45, 35)
            note over Engine,SMB: Phase 2: Remote NAS Replication (Decoupled)
            Engine->>SMB: Buffered Copy to NAS .tmp
            alt SMB Write Succeeded
                SMB-->>Engine: Sync OK
                Engine->>SMB: Atomic Rename & Copy .blake3 sidecar
                Engine->>SMB: Evaluate NAS retention (prune expired)
                Engine-->>UI: SnapshotSuccess(Local OK, NAS OK)
            else SMB Dropped / Timeout
                Engine-->>UI: SnapshotSuccess(Local OK, NAS Deferred / Offline)
            end
        end
    end
```

---

### 3. Safe Guided Restoration Pipeline (`core/restorer.rs`)

Restoring a catalog surgically replaces only the database files, ensuring that multi-gigabyte preview caches (`.lrdata`) are never moved or orphaned:

```mermaid
flowchart TD
    Start["Initiate Restore for Catalog"] --> CheckLock{"Is Lightroom Closed?<br>(Process & Lock Absent)"}
    CheckLock -- "No" --> AbortLock["Abort: Lightroom Running"]
    CheckLock -- "Yes" --> SpaceCheck{"Sufficient Disk Space?<br>(Free >= Uncompressed DB Size + 1 GB)"}
    SpaceCheck -- "No" --> AbortSpace["Abort: Insufficient Disk Space"]
    SpaceCheck -- "Yes" --> VerifyArchive["Verify Archive BLAKE3 vs Sidecar"]
    
    VerifyArchive --> DropHandles["Explicitly Drop Open SQLite Connections"]
    DropHandles --> QuarantineDB["Surgical In-Place Quarantine:<br>Rename only .lrcat & .lrcat-data to<br>*.quarantined_<timestamp><br>(Previews.lrdata remains untouched)"]
    QuarantineDB --> ExtractStage["Extract backup DB files into<br>staging folder"]
    ExtractStage --> PostCheck{"Run SQLite PRAGMA<br>integrity_check on Staged DB"}
    
    PostCheck -- "Corrupted / Incomplete" --> Rollback["Rollback Quarantine:<br>Rename *.quarantined_<timestamp> back to live"]
    Rollback --> FailAlert["Restore Failed: Rolled back cleanly"]
    
    PostCheck -- "Integrity OK" --> Promote["Atomic File Promotion:<br>Move staged DB files to live catalog folder"]
    Promote --> Success["Restore Succeeded: Previews Intact,<br>Ready for Lightroom"]
```

---

### 4. Archive Layout & External Sidecar Specification

Each generated backup file (`<CatalogName>_backup_YYYY-MM-DD_HHMMSS.tar.zst`) uses a clean, self-describing TAR structure without internal manifest circularities:

```text
<archive-root>/
├── catalog/
│   ├── <CatalogName>.lrcat               [Clean, compacted SQLite database via VACUUM INTO]
│   └── <CatalogName>.lrcat-data          [if present]
└── settings/                             [if <CatalogDir>/Lightroom Settings/ exists]
    ├── Color Profiles/
    ├── Develop Presets/
    └── Export Presets/
```

#### External Sidecar Checksum File (`<CatalogName>_backup_YYYY-MM-DD_HHMMSS.tar.zst.blake3`)
Stored alongside the archive on disk and NAS:
```text
b7f9a1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0  Travel-2026_backup_2026-11-01_132000.tar.zst
```

---

### 5. Tauri IPC Command Interface & DTO Models

#### A. Core Commands
```rust
#[tauri::command]
async fn scan_catalogs(custom_root: Option<String>) -> Result<Vec<CatalogInfo>, String>;

#[tauri::command]
async fn check_environment(nas_path: Option<String>) -> Result<EnvironmentStatus, String>;

#[tauri::command]
async fn create_snapshot(
    request: SnapshotRequest,
    on_progress: tauri::ipc::Channel<ProgressEvent>,
) -> Result<SnapshotReport, String>;

#[tauri::command]
async fn restore_snapshot(
    request: RestoreRequest,
    on_progress: tauri::ipc::Channel<ProgressEvent>,
) -> Result<RestoreReport, String>;

#[tauri::command]
async fn evaluate_retention(
    catalog_dir: String,
    max_copies: u32,
) -> Result<RetentionReport, String>;

#[tauri::command]
async fn prune_backups(
    backup_file_paths: Vec<String>,
) -> Result<PruneReport, String>;

#[tauri::command]
async fn delete_quarantine(
    quarantine_file_paths: Vec<String>,
) -> Result<PruneReport, String>;
```

#### B. Data Transfer Structs (`src-tauri/src/models.rs`)
```rust
#[derive(Debug, Serialize, Deserialize)]
pub struct SnapshotRequest {
    pub catalog_dir: String,
    pub replicate_to_nas: bool,
    pub custom_nas_path: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct SnapshotReport {
    pub catalog_name: String,
    pub local_backup_path: String,
    pub nas_backup_path: Option<String>,
    pub uncompressed_bytes: u64,
    pub compressed_bytes: u64,
    pub compression_ratio: f32,
    pub duration_seconds: f32,
    pub blake3_hash: String,
    pub nas_replicated: bool,
    pub warning: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct RestoreRequest {
    pub backup_file_path: String,
    pub catalog_dir: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct RestoreReport {
    pub catalog_name: String,
    pub restored_files: Vec<String>,
    pub quarantined_files: Vec<String>,
    pub integrity_verified: bool,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct RetentionReport {
    pub catalog_dir: String,
    pub total_backups: usize,
    pub expired_candidates: Vec<BackupFileMeta>,
    pub bytes_reclaimable: u64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct BackupFileMeta {
    pub path: String,
    pub filename: String,
    pub created_at: String,
    pub size_bytes: u64,
    pub is_nas: bool,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PruneReport {
    pub deleted_files: Vec<String>,
    pub bytes_freed: u64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct EnvironmentStatus {
    pub lightroom_running: bool,
    pub nas_reachable: bool,
    pub nas_resolved_path: String,
    pub local_free_space_bytes: u64,
    pub nas_free_space_bytes: Option<u64>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ProgressEvent {
    pub phase: String, // "CheckingIntegrity", "Compacting", "Compressing", "CopyingToNAS"
    pub bytes_processed: u64,
    pub total_bytes: u64,
    pub rate_mb_s: f32,
    pub message: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct CatalogInfo {
    pub catalog_dir: String,
    pub catalog_name: String,
    pub lrcat_size_bytes: u64,
    pub preview_size_bytes: u64,
    pub is_locked: bool,
    pub local_backup_count: usize,
    pub nas_backup_count: usize,
    pub quarantined_files_exist: bool,
}
```

---

### 6. Retention & Pruning Engine (`core/retention.rs`)

* **Default Policy:** Retain the latest $N=3$ backups per catalog in each configured destination independently (local `Backups/` and NAS `_lightroom-catalog-backups/<CatalogName>/`).
* **High-Speed Deterministic Evaluation:**
  1. Inspect destination directories for files matching `<CatalogName>_backup_*.tar.zst`.
  2. Parse creation timestamps directly from deterministic filenames (`YYYY-MM-DD_HHMMSS`). **Zero archive opening or network decompression across SMB.**
  3. Sort descending by creation date.
  4. Designate items at index $\ge N$ as expired candidates.
  5. Delete expired `.tar.zst` files along with their companion `.blake3` sidecars.
* **Orphaned Temp File Cleanup:** On application startup, scan destination directories for `.tmp_*` files older than 24 hours and delete them to prevent storage leaks from interrupted operations.
* **Quarantine Reclaim Lifecycle:** Quarantined databases (`*.quarantined_<timestamp>`) are surfaced in the Backups Drawer with their disk footprints and a "Delete Quarantined Files" button, preventing unmanaged disk bloat.

---

### 7. UI Architecture (Infrastructure Dashboard Aesthetic)

* **Design Tokens:**
  * Background Canvas: `#1E2227`
  * Card / Container Surface: `#262B33`
  * Card Borders & Dividers: `#323842`
  * Primary Text: `#FFFFFF`
  * Secondary Text / Metadata: `#8A94A6`
  * Brand Emerald (Success / Healthy): `#2ECC71`
  * Alert Red (Error / Locked / Corrupt): `#E74C3C`
  * Action Blue (Buttons / Progress): `#3498DB`
* **Layout Structure:**
  * Top Bar: Application Title, Global Environment Indicators (`Lightroom Active` alert badge, `NAS: Connected` status pill supporting both `Z:\` and UNC paths), Theme Toggle.
  * Main View: Search bar, "Scan Directory" button, and responsive grid of Catalog Cards.
  * Catalog Card: Catalog name, location, database size, preview size (with "Not Backed Up" badge), local backup count, NAS backup count, quarantine alert (if present), and action buttons (`Snapshot Now`, `View Backups`, `Restore`).
* **Lifecycle & Event Handling:**
  * Intercept `tauri::WindowEvent::CloseRequested`: If a snapshot or restoration is actively writing, display a confirmation prompt to prevent abrupt termination during atomic swaps.


## Alternatives Considered

### 1. Framework: Electron vs. Tauri v2 (Rust)
* **Alternative Considered:** Building the desktop companion using Electron (Node.js + Chromium).
* **Pros:** Rapid prototyping, access to massive NPM UI libraries, familiar JavaScript ecosystem.
* **Cons:** Electron bundles an entire Chromium runtime and Node engine, resulting in binary distributions exceeding 150 MB and idle RAM consumption often over 120 MB. Streaming multi-gigabyte files with low-overhead compression and native SQLite lock handling in Node.js requires native C++ bindings.
* **Reason for Rejection:** Tauri v2 leverages the existing Windows OS WebView2 engine, keeping the binary size below 15 MB and idle memory below 45 MB. The Rust backend provides native, high-performance crates (`rusqlite`, `zstd`, `blake3`, `sysinfo`) with zero runtime overhead and memory safety guarantees when handling raw files and network shares.

---

### 2. Compression Format: Standard Zip (Deflate) vs. Zstandard (`zstd`)
* **Alternative Considered:** Compressing backup archives using standard Zip (`.zip`) format with Deflate.
* **Pros:** Direct double-click extraction in Windows File Explorer without third-party utilities.
* **Cons:** Deflate is single-threaded and notoriously slow on multi-gigabyte SQLite databases. Its compression ratio on structured binary database records is mediocre, resulting in significantly larger files transferred over SMB.
* **Reason for Rejection:** Because `lightroom-catalog-manager` incorporates an automated, 1-click guided restoration engine, end-users do not need to manually decompress archives in Windows Explorer. Zstandard (`zstd`) operates at 400+ MB/s, multi-threads effortlessly across CPU cores, and achieves 30–40% smaller archive footprints on `.lrcat` data, dramatically cutting transfer times to the NAS.

---

### 3. Restoration Strategy: In-Place Direct Extraction vs. Staged Quarantine
* **Alternative Considered:** Extracting backup files directly over the existing `C:\Lightroom Catalogs\<CatalogName>\` folder.
* **Pros:** Simpler implementation with fewer file move operations.
* **Cons:** Catastrophic failure risk. If the archive is truncated, corrupted, or if an unexpected power loss occurs during extraction, the user's existing catalog (even if partially usable) is permanently overwritten and destroyed.
* **Reason for Rejection:** Data preservation is the primary objective of this project. The staged quarantine pattern moves the active catalog to a timestamped backup directory, validates the extracted database in a temporary staging folder with `PRAGMA integrity_check;`, and only executes a live swap once integrity is mathematically confirmed. If any step fails, the quarantine folder is restored instantly.

---

### 4. Cache Scope: Backing Up `.lrdata` Previews vs. Explicit Exclusion
* **Alternative Considered:** Archiving the entire catalog directory including `Previews.lrdata` and `Smart Previews.lrdata`.
* **Pros:** Opening the restored catalog in Lightroom displays all image thumbnails immediately without background re-rendering.
* **Cons:** Preview caches routinely consume 100 GB to 500 GB (85–95% of total catalog footprint). Uploading previews across an SMB network saturated local bandwidth, caused unnecessary write wear on NAS drives, and resulted in backups taking hours instead of seconds.
* **Reason for Rejection:** Previews are purely ephemeral caches. Lightroom automatically regenerates them on demand from raw photo files. Excluding previews shrinks the backup target to only the core database and develop metadata (typically 200 MB to 5 GB), allowing near-instant backups and efficient retention storage.

---

### 5. Execution Model: Continuous Background Tray Daemon vs. On-Demand Utility
* **Alternative Considered:** Running a background system tray service that constantly watches `C:\Lightroom Catalogs\` for file changes.
* **Pros:** Automatic backup triggering immediately upon Lightroom exit without user intervention.
* **Cons:** Windows directory watchers (`ReadDirectoryChangesW`) on active SQLite databases create persistent file handles that can interfere with Lightroom's internal lock files. A persistent daemon wastes system resources on a desktop that is frequently powered off, and complicates multi-machine state coordination.
* **Reason for Rejection:** The user's editing sessions are episodic and intentional. An on-demand desktop tool provides complete user agency, eliminates background resource consumption, and aligns with the user's travel workflow.


## Detailed Implementation Plan

The implementation is executed as a cohesive, single-phase build of the Tauri v2 desktop application, consisting of the Rust backend engine and the React/Tailwind frontend.

---

### File Enumeration & Responsibilities

| File Path | Action | Rationale & Responsibilities |
| :--- | :--- | :--- |
| `Cargo.toml` | Create | Root workspace configuration and package definition. |
| `src-tauri/Cargo.toml` | Create | Declares backend dependencies: `tauri = "^2.0"`, `rusqlite = { version = "0.31", features = ["bundled", "backup"] }`, `zstd = "0.13"`, `tar = "0.4"`, `blake3 = "1.5"`, `sysinfo = "0.30"`, `walkdir = "2.5"`, `serde = "1.0"`, `serde_json = "1.0"`, `chrono = "0.4"`, `tokio = { version = "1.0", features = ["full"] }`. *(Zero shell plugin dependencies).* |
| `src-tauri/tauri.conf.json` | Create | Configures Tauri v2 application windowing (minimum size 1024x720, title "Lightroom Catalog Manager"), native menu disabled, Webview2 settings, security permissions, and IPC allowlists. |
| `src-tauri/capabilities/default.json` | Create | Tauri v2 capabilities file declaring permissions for window control and core IPC commands (`scan_catalogs`, `create_snapshot`, `restore_snapshot`, `check_environment`, etc.). |
| `package.json` | Create | Node.js frontend dependencies: `react`, `react-dom`, `@tauri-apps/api`, `lucide-react`, `tailwindcss`, `postcss`, `autoprefixer`, `typescript`, `vite`. *(Eliminates `@tauri-apps/plugin-shell`).* |
| `tsconfig.json` | Create | TypeScript compiler configuration with strict mode and path aliasing. |
| `vite.config.ts` | Create | Vite bundler configuration optimized for Tauri v2 dev server and production builds. |
| `tailwind.config.js` | Create | Tailwind CSS configuration defining infrastructure dashboard tokens (`surface-dark`, `surface-card`, `emerald-brand`, `alert-red`, `accent-blue`). |
| `src-tauri/src/models.rs` | Create | Shared Rust Data Transfer Objects (DTOs): `CatalogInfo`, `SnapshotRequest`, `SnapshotReport`, `RestoreRequest`, `RestoreReport`, `RetentionReport`, `BackupFileMeta`, `PruneReport`, `EnvironmentStatus`, and `ProgressEvent`. |
| `src-tauri/src/core/scanner.rs` | Create | Directory scanner discovering active `.lrcat` catalog roots under `C:\Lightroom Catalogs` (or custom paths), calculating disk usage of databases vs `.lrdata` caches, and indexing local/NAS backups via deterministic filenames. |
| `src-tauri/src/core/process.rs` | Create | Windows process and lock detector. Uses `sysinfo` with case-insensitive comparison for `Lightroom.exe` and checks `.lrcat.lock` presence. |
| `src-tauri/src/core/integrity.rs` | Create | SQLite verification and compacting engine. Opens `.lrcat` and `.lrcat-data` in read-only mode, executes `PRAGMA integrity_check;`, and runs `VACUUM INTO` to produce clean, compacted databases with integrated WAL checkpoints. |
| `src-tauri/src/core/archiver.rs` | Create | Decoupled archival pipeline. Streams compacted database files into local `.tar.zst` with BLAKE3 sidecar file. Replicates completed archive to NAS over SMB/UNC asynchronously with `.tmp` atomic promotion. |
| `src-tauri/src/core/restorer.rs` | Create | Surgical in-place quarantine restorer. Validates free space ($\ge \text{Database Size} + 1\text{ GB}$), drops SQLite handles, renames only `.lrcat` and `.lrcat-data` in place to `*.quarantined_<timestamp>`, extracts backup databases, verifies SQLite integrity, and promotes to live while leaving `Previews.lrdata` intact. |
| `src-tauri/src/core/retention.rs` | Create | Deterministic retention evaluator. Parses timestamps directly from `<CatalogName>_backup_YYYY-MM-DD_HHMMSS.tar.zst` filenames, identifies expired candidates exceeding limit $N=3$, prunes archives and sidecars, and cleans up orphaned `.tmp_*` files older than 24 hours. |
| `src-tauri/src/core/config.rs` | Create | Settings persistence manager reading/writing `%APPDATA%\LightroomCatalogManager\settings.json` (custom scan roots, NAS target path, retention count limit $N$, zstd compression level). |
| `src-tauri/src/commands/mod.rs` | Create | Module definitions for Tauri IPC command handlers. |
| `src-tauri/src/commands/catalog_commands.rs` | Create | IPC commands: `scan_catalogs(custom_root)` and `check_environment(nas_path)`. |
| `src-tauri/src/commands/backup_commands.rs` | Create | IPC commands: `create_snapshot(request)`, `restore_snapshot(request)`, `evaluate_retention(catalog_dir, max_copies)`, `prune_backups(paths)`, and `delete_quarantine(paths)`. |
| `src-tauri/src/main.rs` | Create | Rust backend entrypoint: initializes Tauri runtime, registers IPC handlers, configures event channels, and intercepts `CloseRequested` window events. |
| `src/types/index.ts` | Create | TypeScript definitions mirroring backend Rust models. |
| `src/services/ipc.ts` | Create | Client API service wrapping Tauri `invoke` and streaming `Channel` listeners with unmount cancellation support. |
| `src/styles/globals.css` | Create | Global CSS with Tailwind base styles and dark/light theme CSS variables. |
| `src/components/TopBar.tsx` | Create | Navigation header showing application title, environment badges (`Lightroom Active` alert, `NAS Target` status pill), and theme toggle. |
| `src/components/CatalogCard.tsx` | Create | Catalog card presenting database name, `.lrcat` size, preview cache size ("Excluded"), backup counts, quarantine notice (if present), lock status, and action buttons. |
| `src/components/CatalogGrid.tsx` | Create | Main view grid displaying catalog cards with search filter and custom folder scanner. |
| `src/components/SnapshotModal.tsx` | Create | Real-time progress modal displaying live byte counters, streaming transfer rate (MB/s), phase stepper, and completion summary. |
| `src/components/RestoreModal.tsx` | Create | Guided restoration stepper guiding user through surgical in-place quarantine, database verification, and live promotion. |
| `src/components/BackupsDrawer.tsx` | Create | Slide-out table listing historical local and NAS backups with timestamps, sizes, integrity check badges, manual prune actions, and quarantine cleanup buttons. |
| `src/components/SettingsModal.tsx` | Create | Settings dialog for configuring scan paths, NAS target path / UNC share, retention count limit ($N$), and zstd compression level. |
| `src/App.tsx` | Create | Main UI shell managing view state, theme switching, and global environment polling. |
| `src/main.tsx` | Create | React entrypoint mounting application to DOM. |
| `src-tauri/tests/integrity_tests.rs` | Create | Integration tests for SQLite `PRAGMA integrity_check;` and `VACUUM INTO` validation against healthy, locked, and damaged mock databases. |
| `src-tauri/tests/archiver_tests.rs` | Create | Integration tests for `.tar.zst` streaming, BLAKE3 sidecar generation, and decoupled SMB file replication. |
| `src-tauri/tests/retention_tests.rs` | Create | Unit tests validating deterministic filename timestamp sorting, expiration index computation, and 24-hour orphaned temp file cleanup. |
| `README.md` | Create | Project documentation, setup guide, architecture overview, and build instructions. |

---

### Step-by-Step Implementation Sequence

#### Step 1: Project Scaffold & Dependency Configuration
1. Initialize Tauri v2 project structure with React + TypeScript template.
2. Populate `src-tauri/Cargo.toml` with required system crates (`rusqlite` with `backup` feature, `zstd`, `tar`, `blake3`, `sysinfo`, `walkdir`, `chrono`, `serde`, `serde_json`, `tokio`).
3. Create `src-tauri/capabilities/default.json` and configure permissions for IPC commands.
4. Configure `tailwind.config.js` with the infrastructure dashboard color palette and custom styling tokens.
5. Populate `package.json` with React, Vite, Lucide, Tailwind, and `@tauri-apps/api` (omitting `@tauri-apps/plugin-shell`).

#### Step 2: Core Rust Engine Development
1. Implement `core/process.rs`: Windows process check for `Lightroom.exe` using `sysinfo` with case-insensitive matching and `.lrcat.lock` file existence check.
2. Implement `core/config.rs`: Settings persistence engine managing `%APPDATA%\LightroomCatalogManager\settings.json`.
3. Implement `core/integrity.rs`: Read-only connection for `PRAGMA integrity_check;`, followed by `VACUUM INTO` execution to output clean, defragmented staging database copies with integrated WAL checkpoints.
4. Implement `core/archiver.rs`: Single-pass pipeline wrapping `tar::Builder` and `zstd::Encoder` to write local `.tar.zst` and external `.blake3` sidecar. Implement decoupled Phase 2 replication to NAS SMB/UNC paths with `.tmp` staging.
5. Implement `core/retention.rs`: Deterministic filename timestamp parser for `<CatalogName>_backup_*.tar.zst`, expiration sorting against limit $N$, sidecar cleanup, and orphaned temp file purging.
6. Implement `core/restorer.rs`: Pre-flight space validation ($\ge \text{Database Size} + 1\text{ GB}$), explicit SQLite handle drops, surgical in-place rename of `.lrcat` and `.lrcat-data` to `*.quarantined_<timestamp>`, staging extraction, SQLite verification on extracted database, and live file promotion (leaving `Previews.lrdata` untouched).

#### Step 3: Tauri IPC Layer & Command Handlers
1. Define shared data structures in `src-tauri/src/models.rs` (`SnapshotRequest`, `RestoreRequest`, `SnapshotReport`, etc.).
2. Implement IPC commands in `src-tauri/src/commands/`:
   * `scan_catalogs(custom_root)`: Returns discovered catalog list with database vs preview sizes.
   * `check_environment(nas_path)`: Checks Lightroom process status and SMB/UNC reachability.
   * `create_snapshot(request)`: Streams progress events via `tauri::ipc::Channel` across local archival and optional NAS replication.
   * `restore_snapshot(request)`: Executes the surgical in-place quarantine and restoration workflow with channel progress reporting.
   * `evaluate_retention`, `prune_backups`, and `delete_quarantine`: Manages local and NAS backup/quarantine lifecycles.
3. Register commands in `src-tauri/src/main.rs` and attach `CloseRequested` window event listener.

#### Step 4: Frontend UI Components (Infrastructure Dashboard Style)
1. Build `TopBar.tsx` with global status indicators (amber pill if Lightroom running, green pill for NAS reachable, red if offline) and theme toggle.
2. Build `CatalogCard.tsx` with catalog metrics, "Excluded" preview tag, backup counts, quarantine notice, and action triggers.
3. Build `SnapshotModal.tsx` with live streaming progress bar, MB/s throughput indicator, and decoupled local/NAS phase checklist.
4. Build `RestoreModal.tsx` with explicit safety warnings, surgical quarantine confirmation, and verification status.
5. Build `BackupsDrawer.tsx` with local/NAS archive tables, manual deletion controls, and quarantine disk space reclamation.
6. Build `SettingsModal.tsx` wired to `core/config.rs` for persistent user preferences.
7. Assemble main view in `App.tsx` with initial startup environment check and catalog scan.

#### Step 5: Verification & End-to-End Testing
1. Run `cargo test` across `src-tauri/tests/integrity_tests.rs`, `src-tauri/tests/archiver_tests.rs`, and `src-tauri/tests/retention_tests.rs`.
2. Test end-to-end against real test catalogs in `C:\Lightroom Catalogs\` and mock SMB mount `Z:\`.
3. Verify failure modes: aborting snapshot when Lightroom is open, aborting snapshot on corrupted database, deferred NAS replication when network is disconnected, and surgical restoration keeping 100+ GB preview caches intact.
