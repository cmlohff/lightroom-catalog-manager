# Lightroom Catalog Manager

*   **Author:** Christopher Lohff
*   **Status:** Draft
*   **Date:** 2026-11-01

--------------------------------------------------------------------------------

## Overview

`lightroom-catalog-manager` is an on-demand desktop application built with Tauri v2 and Rust designed to protect Adobe Lightroom Classic catalogs from database corruption, data loss, and storage exhaustion. The application targets catalogs stored under `C:\Lightroom Catalogs` and provides local and network-attached storage (TrueNAS SMB share at `Z:\Photos\_lightroom-catalog-backups`) replication, automated retention enforcement, and atomic guided restoration.

## The Problem

Adobe Lightroom Classic relies on an SQLite database (`.lrcat`) and companion databases (`.lrcat-data`) to record every image edit, keyword, collection, and virtual copy. However:
1. **Silent Database Corruption:** Power events, disk glitches, or abnormal terminations can leave SQLite catalogs in an inconsistent state. Lightroom only performs backups upon application exit, leaving no external on-demand trigger or independent verification mechanism.
2. **Exponential Disk Space Consumption:** Lightroom's native backup system copies catalogs locally into `Backups/` without an automated pruning policy. Over months of editing, dozens of multi-gigabyte unpruned copies accumulate, consuming local SSD capacity.
3. **Backup Bloat from Preview Caches:** Standard full-folder backups capture `.lrdata` folders (standard, 1:1, and smart previews), ballooning archives to hundreds of gigabytes. Previews saturate network bandwidth and storage pools when transferred to network shares, despite being fully rebuildable by Lightroom.
4. **Risky Manual Restorations:** Restoring a backup manually requires unpacking files directly over existing directories via Windows Explorer. If extraction fails midway or unpacks an incompatible archive, the original (even if partially damaged) catalog is destroyed with no rollback safety.

`lightroom-catalog-manager` solves these problems by providing an on-demand, verified snapshot engine that excludes preview bloat, enforces automated retention policies locally and across SMB shares, and introduces a zero-risk quarantine restoration process.

## Goals

*   **G-1: Independent Catalog Discovery:** Automatically discover all active Lightroom catalogs inside `C:\Lightroom Catalogs` on startup, with full support for user-specified directory overrides.
*   **G-2: Lean, Verified Snapshots:** Create compressed snapshots containing strictly the primary catalog database (`.lrcat`), develop/AI masking database (`.lrcat-data`), any associated SQLite WAL journals, and local preset folders (`Lightroom Settings`), while completely excluding image preview caches (`*.lrdata`).
*   **G-3: Pre-Flight Integrity Enforcement:** Execute read-only SQLite integrity diagnostics (`PRAGMA integrity_check;`) and verify application lock states (`Lightroom.exe` running and `.lrcat.lock` presence) before committing any archive. Abort immediately if an active catalog fails integrity checks to prevent overwriting healthy backups.
*   **G-4: Dual-Tier Retention Management:** Enforce a default retention policy maintaining the latest 3 backups per catalog both locally (under `<CatalogDir>/Backups/`) and on network-attached storage (`Z:\Photos\_lightroom-catalog-backups/<CatalogName>/`), with user-configurable counts and manual pruning.
*   **G-5: Network-Resilient Atomic Transfers:** Stream archives directly to temporary staging files on the SMB mount (`Z:\`), verify BLAKE3 checksums upon completion, and perform atomic promotion to prevent corrupt or partial files on the NAS.
*   **G-6: Safe Guided Restoration:** Provide an automated restoration workflow that quarantines the active catalog folder into a timestamped directory before extracting and verifying the target backup, rolling back automatically if verification fails.
*   **G-7: Responsive Native Desktop UI:** Provide a lightweight desktop UI styled after AdGuard Home (dark theme default, light theme support, clear system metrics, and tabular status views).

## Non-Goals

*   **NG-1: Automated Catalog Synchronization:** No background peer-to-peer catalog synchronization or conflict merging between desktop and travel laptop.
*   **NG-2: Image Path Remapping:** No programmatic alteration of volume paths or drive letter references inside SQLite catalog tables when raw photo libraries are moved between external storage and the NAS.
*   **NG-3: Background Service / Daemon:** No persistent background services, system tray monitoring, or automatic scheduled file watchers in V1. Operation is strictly on-demand when the application is launched.
*   **NG-4: Preview Archival:** No archiving, compressing, or syncing of `.lrdata` preview caches.
*   **NG-5: Direct SQLite Edit Modification:** The application will never modify photo metadata, edit states, or image records within the `.lrcat` database tables; operations are strictly read-only diagnostics and filesystem packaging.

## Open Questions

*   **None.** Core requirements, storage paths, retention policies, and architectural boundaries have been validated during upstream brainstorming.

## Critical User Journeys (CUJs)

### CUJ 1: On-Demand Verified Snapshot to Local & NAS
*   **Given**: Lightroom Classic is closed, catalog `Travel-2026` exists in `C:\Lightroom Catalogs\Travel-2026`, and `Z:\` is mounted and writable.
*   **When**: The user opens `lightroom-catalog-manager` and clicks "Snapshot Now" on the `Travel-2026` card.
*   **Then**: The app confirms `Lightroom.exe` is not running, executes `PRAGMA integrity_check;` on `.lrcat` and `.lrcat-data`, packages the databases and presets into a `.tar.zst` stream, writes atomically to `C:\Lightroom Catalogs\Travel-2026\Backups\` and `Z:\Photos\_lightroom-catalog-backups\Travel-2026\`, evaluates retention to maintain the latest 3 copies, and displays a success notification with compression metrics.

### CUJ 2: Guided Recovery from a Corrupted Catalog
*   **Given**: The user encounters an error in Lightroom stating that `Master-2026.lrcat` cannot be opened or is damaged.
*   **When**: The user opens `lightroom-catalog-manager`, selects `Master-2026`, navigates to "Restore", selects the latest healthy backup, and confirms restoration.
*   **Then**: The app checks local disk space, renames `C:\Lightroom Catalogs\Master-2026\` to `C:\Lightroom Catalogs\Master-2026_quarantined_<timestamp>\`, extracts the backup into a staging folder, runs `PRAGMA integrity_check;` on the restored database, promotes the staged directory to the live catalog path, and confirms that the catalog is ready to open in Lightroom.

### CUJ 3: Offline NAS Graceful Degradation
*   **Given**: The user launches the application while the laptop is disconnected from the local network, leaving `Z:\` unreachable.
*   **When**: The user views the dashboard or attempts to run a catalog snapshot.
*   **Then**: The app marks the NAS destination as offline with an alert badge, allows the snapshot to proceed to the local backup directory, and provides a prompt allowing the user to select an alternate path (e.g., an external drive) or defer NAS replication until reconnected.


## Technical Plan (Architecture)

### 1. System Architecture Overview

The application is structured as a native desktop companion using **Tauri v2** with a **Rust** backend engine and a **React + Tailwind CSS** frontend styled to mirror the AdGuard Home aesthetic.

```mermaid
graph TD
    subgraph UI ["Frontend (WebView2)"]
        Dashboard["Dashboard View<br>(Catalog Grid, Status, Storage)"]
        RestoreModal["Guided Restoration Stepper"]
        SettingsView["Retention & Target Settings"]
        ThemeManager["Theme Engine<br>(AdGuard Dark/Light)"]
    end

    subgraph IPC ["Tauri IPC Command Layer"]
        Commands["scan_catalogs()<br>check_environment()<br>create_snapshot()<br>restore_snapshot()<br>evaluate_retention()<br>prune_backups()"]
        Channels["Progress Channel<br>(Bytes, Rate, Phase Events)"]
    end

    subgraph Core ["Rust Core Engine"]
        Scanner["Scanner & Parser<br>(Catalog Discovery)"]
        ProcessMon["Process & Lock Monitor<br>(sysinfo, .lrcat.lock)"]
        Integrity["Integrity Engine<br>(rusqlite PRAGMA check)"]
        Archiver["Streaming Archiver<br>(tar + zstd + blake3)"]
        Restorer["Quarantine Restorer<br>(Atomic swap & rollback)"]
        Retention["Retention Manager<br>(Local & SMB pruning)"]
    end

    subgraph Storage ["Filesystem Targets"]
        LocalCat["Local Catalogs<br>(C:\Lightroom Catalogs)"]
        LocalBak["Local Backups<br>(<CatalogDir>\Backups)"]
        NAS["TrueNAS SMB Target<br>(Z:\Photos\_lightroom-catalog-backups)"]
    end

    UI --> IPC
    IPC --> Core
    Core --> Storage
```

---

### 2. Core Rust Engine Components

#### A. Scanner & Process Monitor (`core/scanner.rs`, `core/process.rs`)
* **Discovery:** Scans `C:\Lightroom Catalogs\` (or custom roots) to a search depth of 2 levels. A valid catalog directory is recognized by the presence of a primary `<CatalogName>.lrcat` file.
* **Process & Lock Detection:**
  * Uses `sysinfo` to inspect active Windows process lists for `Lightroom.exe`.
  * Verifies that `<CatalogDir>/<CatalogName>.lrcat.lock` does not exist on disk.
  * If Lightroom is detected or a lock file is active, snapshot actions for that catalog are disabled, displaying an active lock badge in the UI.

#### B. SQLite Integrity Verifier (`core/integrity.rs`)
Lightroom Classic catalogs consist of two SQLite databases:
1. `<CatalogName>.lrcat`: Main catalog database (collections, metadata, edit steps, keywords).
2. `<CatalogName>.lrcat-data`: Secondary database introduced in Lightroom v11+ (contains AI masking models, neural filters, and develop caching).

Both databases operate in SQLite WAL (Write-Ahead Logging) mode.
* **Verification Protocol:**
  * Opens connection to `.lrcat` with `SQLITE_OPEN_READ_ONLY` flags.
  * Executes `PRAGMA integrity_check;`. If the query returns anything other than a single row containing `"ok"`, the catalog is flagged as corrupted.
  * Repeats `PRAGMA integrity_check;` on `<CatalogName>.lrcat-data` if present.
  * If `.lrcat-wal` or `.lrcat-data-wal` are present on disk, verifies their presence and flags them to be bundled into the archive to preserve uncommitted transactions.

#### C. Streaming Archival Engine (`core/archiver.rs`)
To prevent large intermediate memory allocations or temp-file thrashing, the archiver streams data in a single pass:
* **Pipeline Composition:**
  ```text
  Filesystem Files (.lrcat, .lrcat-data, WALs, presets)
     │
     ▼
  tar::Builder (Packs files into TAR format)
     │
     ▼
  zstd::Encoder (Multi-threaded compression, Level 3 default)
     │
     ▼
  DualWriter:
     ├── BLAKE3 Hasher (Computes continuous digest)
     └── std::fs::File (Writes directly to .tmp_<uuid>.tar.zst on destination)
  ```
* **Atomic Finalization:**
  1. Once streaming completes, `File::sync_all()` flushes all buffered pages to disk / SMB storage.
  2. The BLAKE3 hash is finalized and verified against internal checksum trackers.
  3. The `.tmp_<uuid>.tar.zst` file is atomically renamed to `<CatalogName>_backup_<timestamp>.tar.zst`.

```mermaid
sequenceDiagram
    autonumber
    participant UI as Frontend Dashboard
    participant Engine as Rust Archiver Engine
    participant SQLite as SQLite Core (rusqlite)
    participant Local as Local Disk (C:)
    participant SMB as NAS Storage (Z:)

    UI->>Engine: create_snapshot(catalog_path, target_locations)
    Engine->>Engine: Verify Lightroom.exe is NOT running & .lock absent
    Engine->>SQLite: PRAGMA integrity_check (.lrcat)
    SQLite-->>Engine: "ok"
    Engine->>SQLite: PRAGMA integrity_check (.lrcat-data)
    SQLite-->>Engine: "ok"
    
    par Stream to Local Backups
        Engine->>Local: Write .tmp_<uuid>.tar.zst (tar + zstd + blake3)
        Local-->>Engine: Sync & Flush OK
        Engine->>Local: Atomic Rename to final backup name
    and Stream to NAS SMB Share
        Engine->>SMB: Write .tmp_<uuid>.tar.zst (tar + zstd + blake3)
        SMB-->>Engine: Sync & Flush OK
        Engine->>SMB: Atomic Rename to final backup name
    end

    Engine->>Engine: Evaluate Retention (keep latest 3, identify expired)
    Engine->>Local: Prune expired local archives
    Engine->>SMB: Prune expired NAS archives
    Engine-->>UI: SnapshotSuccess(metrics, backup_info)
```

---

### 3. Safe Guided Restoration Pipeline (`core/restorer.rs`)

Restoring a catalog cannot write in place over an active directory. The restoration engine executes an atomic, zero-data-loss quarantine process:

```mermaid
flowchart TD
    Start["Initiate Restore for Catalog"] --> CheckLock{"Is Lightroom Closed?"}
    CheckLock -- "No (Lock / Process Active)" --> Abort["Abort with Alert"]
    CheckLock -- "Yes" --> SpaceCheck{"Sufficient Local Space?<br>(Free >= 2x Archive Size)"}
    SpaceCheck -- "No" --> AbortSpace["Abort: Insufficient Disk Space"]
    SpaceCheck -- "Yes" --> VerifyArchive["Verify Backup BLAKE3 & Header"]
    
    VerifyArchive --> Quarantine["Atomic Quarantine:<br>Rename Catalog Dir to <br><CatalogName>_quarantine_<timestamp>"]
    Quarantine --> ExtractStage["Extract .tar.zst into<br>Staging Directory (<CatalogName>_staging)"]
    ExtractStage --> PostCheck{"Run SQLite PRAGMA<br>integrity_check on Staged Files"}
    
    PostCheck -- "Corrupted / Incomplete" --> Rollback["Rollback Quarantine:<br>Rename Quarantine back to Live"]
    Rollback --> FailAlert["Restore Failed: Rolled back cleanly"]
    
    PostCheck -- "Integrity OK" --> Promote["Atomic Promotion:<br>Rename Staging to Live Catalog Path"]
    Promote --> Success["Restore Succeeded: Ready for Lightroom"]
```

---

### 4. Archive Layout & Manifest Specification

Each generated backup file (`<CatalogName>_backup_YYYY-MM-DD_HHMMSS.tar.zst`) contains an internal structure ensuring complete independence from system state:

```text
<archive-root>/
├── manifest.json
├── catalog/
│   ├── <CatalogName>.lrcat
│   ├── <CatalogName>.lrcat-data          [if present]
│   ├── <CatalogName>.lrcat-wal           [if present]
│   ├── <CatalogName>.lrcat-shm           [if present]
│   ├── <CatalogName>.lrcat-data-wal      [if present]
│   └── <CatalogName>.lrcat-data-shm      [if present]
└── settings/                             [if "Store presets with catalog" enabled]
    ├── Color Profiles/
    ├── Develop Presets/
    └── Export Presets/
```

#### Manifest Format (`manifest.json`)
```json
{
  "manifest_version": "1.0.0",
  "catalog_name": "Travel-2026",
  "catalog_uuid": "3F2504E0-4F89-11D3-9A0C-0305E82C3301",
  "source_machine": "DESKTOP-MAIN",
  "created_at": "2026-11-01T13:20:00Z",
  "compression": {
    "algorithm": "zstd",
    "level": 3
  },
  "files": [
    {
      "path": "catalog/Travel-2026.lrcat",
      "size_bytes": 1048576000,
      "blake3": "b7f9a1c2..."
    },
    {
      "path": "catalog/Travel-2026.lrcat-data",
      "size_bytes": 157286400,
      "blake3": "e3b0c442..."
    }
  ],
  "archive_blake3": "4a5c6d7e..."
}
```

---

### 5. Tauri IPC Command Interface

```rust
// Core IPC Commands exposed to Frontend

#[tauri::command]
async fn scan_catalogs(custom_root: Option<String>) -> Result<Vec<CatalogInfo>, String>;

#[tauri::command]
async fn check_environment() -> Result<EnvironmentStatus, String>;

#[tauri::command]
async fn create_snapshot(
    catalog_path: String,
    targets: Vec<BackupTargetConfig>,
    on_progress: tauri::ipc::Channel<ProgressEvent>,
) -> Result<SnapshotReport, String>;

#[tauri::command]
async fn restore_snapshot(
    backup_file_path: String,
    target_catalog_dir: String,
    on_progress: tauri::ipc::Channel<ProgressEvent>,
) -> Result<RestoreReport, String>;

#[tauri::command]
async fn evaluate_retention(
    catalog_path: String,
    max_copies: u32,
) -> Result<RetentionReport, String>;

#[tauri::command]
async fn prune_backups(
    backup_file_paths: Vec<String>,
) -> Result<PruneReport, String>;
```

#### Data Transfer Types
* `EnvironmentStatus`: Reports whether `Lightroom.exe` is running, whether `Z:\Photos\_lightroom-catalog-backups` is accessible/writable, available local disk capacity, and available NAS capacity.
* `ProgressEvent`: Real-time streaming structure reporting `phase` (CheckingIntegrity, Compressing, WritingTarget, Verifying), `bytes_processed`, `total_bytes`, `current_rate_mb_s`, and `message`.
* `CatalogInfo`: Path, catalog name, last modified date, `.lrcat` size, preview cache size on disk, active lock status, and count of local/NAS backups found.

---

### 6. Retention & Pruning Engine (`core/retention.rs`)

* **Default Policy:** Retain the latest $N=3$ backups per catalog in each configured destination independently (local `Backups/` and NAS `_lightroom-catalog-backups/<CatalogName>/`).
* **Evaluation Algorithm:**
  1. Inspect the target directory for files matching `<CatalogName>_backup_*.tar.zst`.
  2. Parse creation timestamps from file metadata and `manifest.json`.
  3. Sort descending by creation date.
  4. Designate items at index $\ge N$ as expired candidates.
  5. If auto-prune is enabled in settings, delete expired candidates immediately after a successful snapshot. If manual mode is active, display candidates in the UI with a "Reclaim Storage" button.
* **Garbage Collection of Orphaned Temp Files:**
  On startup and before any snapshot, the engine scans the destination directory for `.tmp_*` files. Any temp files with creation times older than 24 hours are safely deleted to prevent SMB disk bloat from interrupted operations.

---

### 7. UI Architecture (AdGuard Home Aesthetic)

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
  * Top Bar: Application Title, Global Environment Indicator (`Lightroom Running` warning badge, `NAS SMB: Connected` green pill), Theme Toggle (Dark / Light).
  * Main View: Search bar, "Scan Directory" button, and responsive grid of Catalog Cards.
  * Catalog Card: Catalog name, location, database size, preview size (with "Not Backed Up" badge), local backup count, NAS backup count, and action buttons (`Snapshot Now`, `View Backups`, `Restore`).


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
| `src-tauri/Cargo.toml` | Create | Declares backend dependencies: `tauri = "^2.0"`, `rusqlite = { version = "0.31", features = ["bundled"] }`, `zstd = "0.13"`, `tar = "0.4"`, `blake3 = "1.5"`, `sysinfo = "0.30"`, `walkdir = "2.5"`, `serde = "1.0"`, `serde_json = "1.0"`, `chrono = "0.4"`, `tokio = { version = "1.0", features = ["full"] }`. |
| `src-tauri/tauri.conf.json` | Create | Configures Tauri v2 application windowing (minimum size 1024x720, title "Lightroom Catalog Manager"), native menu disabled, Webview2 settings, security permissions, and IPC allowlists. |
| `package.json` | Create | Node.js frontend dependencies: `react`, `react-dom`, `@tauri-apps/api`, `@tauri-apps/plugin-shell`, `lucide-react`, `tailwindcss`, `postcss`, `autoprefixer`, `typescript`, `vite`. |
| `tsconfig.json` | Create | TypeScript compiler configuration with strict mode and path aliasing. |
| `vite.config.ts` | Create | Vite bundler configuration optimized for Tauri v2 dev server and production builds. |
| `tailwind.config.js` | Create | Tailwind CSS configuration defining AdGuard Home design tokens (`surface-dark`, `surface-card`, `emerald-brand`, `alert-red`, `accent-blue`). |
| `src-tauri/src/models.rs` | Create | Shared Rust Data Transfer Objects (DTOs): `CatalogInfo`, `SnapshotRequest`, `SnapshotReport`, `RestoreRequest`, `RestoreReport`, `RetentionReport`, `EnvironmentStatus`, `ProgressEvent`, and `Manifest`. |
| `src-tauri/src/core/scanner.rs` | Create | Directory scanner that discovers active `.lrcat` catalog roots under `C:\Lightroom Catalogs` (or custom paths), calculates disk usage of databases vs `.lrdata` caches, and indexes local/NAS backup archives. |
| `src-tauri/src/core/process.rs` | Create | Windows process and lock detector. Uses `sysinfo` to verify `Lightroom.exe` is terminated and checks for `.lrcat.lock` presence to prevent write collisions. |
| `src-tauri/src/core/integrity.rs` | Create | SQLite verification engine. Opens `.lrcat` and `.lrcat-data` in read-only mode, runs `PRAGMA integrity_check;`, verifies WAL journal states (`.lrcat-wal`), and blocks invalid/corrupt operations. |
| `src-tauri/src/core/archiver.rs` | Create | Streaming archive pipeline (`tar` + `zstd` + `blake3`). Streams directly to a `.tmp_<uuid>.tar.zst` file on destination volumes (local and SMB), flushes with `sync_all()`, and executes atomic rename. |
| `src-tauri/src/core/restorer.rs` | Create | Atomic quarantine restoration pipeline. Verifies target disk capacity, renames live directory to quarantine backup, extracts archive into staging folder, verifies SQLite integrity, and promotes staging to live. |
| `src-tauri/src/core/retention.rs` | Create | Retention evaluator. Enforces "keep latest $N=3$" policy independently across local and NAS storage, deletes expired archives, and cleans up orphaned `.tmp_*` files older than 24 hours. |
| `src-tauri/src/commands/mod.rs` | Create | Module definitions for Tauri IPC command handlers. |
| `src-tauri/src/commands/catalog_commands.rs` | Create | IPC commands: `scan_catalogs(custom_root)` and `check_environment()`. |
| `src-tauri/src/commands/backup_commands.rs` | Create | IPC commands: `create_snapshot()`, `restore_snapshot()`, `evaluate_retention()`, and `prune_backups()`. |
| `src-tauri/src/main.rs` | Create | Rust backend entrypoint: initializes Tauri runtime, registers IPC handlers, and configures event channels. |
| `src/types/index.ts` | Create | TypeScript definitions mirroring backend Rust models. |
| `src/services/ipc.ts` | Create | Client API service wrapping Tauri `invoke` and streaming `Channel` listeners. |
| `src/styles/globals.css` | Create | Global CSS with Tailwind base styles and AdGuard Home dark/light theme CSS variables. |
| `src/components/TopBar.tsx` | Create | Navigation header showing application title, environment badges (`Lightroom Active` alert, `NAS Target` status pill), and theme toggle. |
| `src/components/CatalogCard.tsx` | Create | Catalog card presenting database name, `.lrcat` size, preview cache size ("Excluded"), backup counts, lock status, and action buttons. |
| `src/components/CatalogGrid.tsx` | Create | Main view grid displaying catalog cards with search filter and custom folder scanner. |
| `src/components/SnapshotModal.tsx` | Create | Real-time progress modal displaying live byte counters, streaming transfer rate (MB/s), phase stepper, and completion summary. |
| `src/components/RestoreModal.tsx` | Create | Guided restoration stepper guiding user through quarantine creation, backup verification, and catalog promotion. |
| `src/components/BackupsDrawer.tsx` | Create | Slide-out table listing historical local and NAS backups with timestamps, sizes, integrity check badges, and manual prune actions. |
| `src/components/SettingsModal.tsx` | Create | Settings dialog for configuring scan paths, NAS target path, retention count limit ($N$), and zstd compression level. |
| `src/App.tsx` | Create | Main UI shell managing view state, theme switching, and global environment polling. |
| `src/main.tsx` | Create | React entrypoint mounting application to DOM. |
| `tests/integrity_tests.rs` | Create | Integration tests for SQLite `PRAGMA integrity_check;` validation against healthy, locked, and damaged mock databases. |
| `tests/archiver_tests.rs` | Create | Integration tests for `.tar.zst` streaming, BLAKE3 validation, and atomic `.tmp` file renaming over local and simulated network paths. |
| `tests/retention_tests.rs` | Create | Unit tests validating the retention sorting algorithm, expiration index computation, and 24-hour orphaned temp file cleanup. |
| `README.md` | Create | Project documentation, setup guide, architecture overview, and build instructions. |

---

### Step-by-Step Implementation Sequence

#### Step 1: Project Scaffold & Dependency Configuration
1. Initialize Tauri v2 project structure with React + TypeScript template.
2. Populate `src-tauri/Cargo.toml` with required system crates (`rusqlite`, `zstd`, `tar`, `blake3`, `sysinfo`, `walkdir`, `chrono`, `serde`).
3. Configure `tailwind.config.js` with the AdGuard Home color palette and custom styling tokens.

#### Step 2: Core Rust Engine Development
1. Implement `core/process.rs`: Windows process check for `Lightroom.exe` using `sysinfo` and `.lrcat.lock` file existence check.
2. Implement `core/integrity.rs`: Read-only connection to SQLite databases (`.lrcat` and `.lrcat-data`), execution of `PRAGMA integrity_check;`, and WAL file tracking.
3. Implement `core/archiver.rs`: Single-pass pipeline wrapping `tar::Builder`, `zstd::Encoder`, and continuous `blake3::Hasher`. Direct streaming to `.tmp_<uuid>.tar.zst`, buffer synchronization via `sync_all()`, and atomic rename.
4. Implement `core/retention.rs`: Discovery of `<CatalogName>_backup_*.tar.zst`, metadata parsing, descending timestamp sort, identification of expired candidates exceeding limit $N=3$, and orphaned temp file cleanup.
5. Implement `core/restorer.rs`: Pre-flight space validation ($\ge 2\times$ uncompressed archive size), atomic rename to quarantine folder, staging extraction, SQLite verification on extracted database, and live atomic swap.

#### Step 3: Tauri IPC Layer & Command Handlers
1. Define shared data structures in `src-tauri/src/models.rs`.
2. Implement IPC commands in `src-tauri/src/commands/`:
   * `scan_catalogs`: Returns discovered catalog list with size metrics.
   * `check_environment`: Checks Lightroom process status and `Z:\` path reachability.
   * `create_snapshot`: Accepts catalog path, streams progress events via `tauri::ipc::Channel`, and executes archival.
   * `restore_snapshot`: Executes the 5-phase guided restoration workflow with channel progress reporting.
   * `evaluate_retention` and `prune_backups`: Manages local and NAS backup counts.
3. Register commands in `src-tauri/src/main.rs`.

#### Step 4: Frontend UI Components (AdGuard Home Style)
1. Build `TopBar.tsx` with global status indicators (amber pill if Lightroom running, green pill for NAS reachable, red if offline) and theme toggle.
2. Build `CatalogCard.tsx` with catalog metrics, "Excluded" preview tag, and primary action triggers.
3. Build `SnapshotModal.tsx` with live streaming progress bar, MB/s throughput indicator, and phase checklist.
4. Build `RestoreModal.tsx` with explicit safety warnings, quarantine confirmation, and verification status.
5. Build `BackupsDrawer.tsx` with local/NAS archive tables and manual deletion controls.
6. Assemble main view in `App.tsx` with initial startup environment check and catalog scan.

#### Step 5: Verification & End-to-End Testing
1. Run `cargo test` across `tests/integrity_tests.rs`, `tests/archiver_tests.rs`, and `tests/retention_tests.rs`.
2. Test end-to-end against real test catalogs in `C:\Lightroom Catalogs\` and mock SMB mount `Z:\`.
3. Verify failure modes: aborting snapshot when Lightroom is open, aborting snapshot on corrupted database, and rolling back restoration if staging extraction fails.
