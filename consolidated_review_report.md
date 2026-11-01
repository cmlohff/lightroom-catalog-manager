# Consolidated Goldfish Review Report: Lightroom Catalog Manager Design

**Target Document:** [`docs/designs/lightroom_catalog_manager.md`](file:///c:/Projects/lightroom-catalog-manager/docs/designs/lightroom_catalog_manager.md)  
**Date:** 2026-11-01  
**Review Execution Mode:** Uninterrupted Full Flow (Stages 5, 6, 7, 8, and 9)

---

## 1. Executive Summary & Review Dashboard

Five specialized review subagents evaluated the design document across all stages:
* **Stage 5 (Initial Zoom Out):** `egm-zoom-out` (Skeptical Architect)
* **Stage 6 (Comprehension Test):** `egm-comprehension` (Naive Reader)
* **Stage 7 (Critic Review):** `egm-synthesizer` compiling `egm-design`, `egm-structural`, and `egm-style`
* **Stage 8 (Intermediate Zoom Out):** `egm-zoom-out` (Convergence & Anti-Complexity Audit)
* **Stage 9 (Implementation Readiness Test):** `egm-synthesizer` compiling `egm-implementation-readiness`, `egm-codebase-details`, and `egm-style`

### Severity Breakdown
* 🔴 **Blocker**: 5
* 🟡 **Major**: 9
* 🟢 **Nit**: 6
* **Total Actionable Items**: 20

---

## 2. Prioritized Consolidated Action Items

### 🔴 Blockers (Must Resolve Before Implementation)

#### ACT-01: Surgical In-Place Database Quarantine During Restoration (Preserve Previews)
* **Description:** Renaming the entire catalog directory `C:\Lightroom Catalogs\<CatalogName>` into a quarantine directory moves the 100+ GB `Previews.lrdata` cache, leaving the restored catalog with zero previews and forcing Lightroom into days of thumbnail re-rendering.
* **Resolution:** Scope the restoration quarantine exclusively to the files being replaced:
  1. Validate Lightroom is closed (`Lightroom.exe` not running, `.lock` absent).
  2. Drop all active SQLite connection handles.
  3. Rename only `<CatalogName>.lrcat` and `<CatalogName>.lrcat-data` in place to `<CatalogName>.lrcat.quarantined_<timestamp>`.
  4. Extract the backup database files into `<CatalogName>\`.
  5. Run `PRAGMA integrity_check;`. If verification fails, roll back the quarantined files.
  6. The parent catalog folder and `*.lrdata` preview caches are never moved or renamed.

#### ACT-02: Native SQLite Backup via `VACUUM INTO` / `rusqlite::backup` (Eliminate Raw WAL/SHM Bundling)
* **Description:** Bundling volatile `.lrcat-shm` and uncheckpointed `.lrcat-wal` files into an archive risks catalog corruption across systems because `.shm` files contain OS-specific memory-mapped indices.
* **Resolution:** When Lightroom is closed and unlocked, use SQLite's native `VACUUM INTO 'staging_backup.lrcat'` or the SQLite Online Backup API (`rusqlite::backup::Backup`). This automatically checkpoints uncommitted WAL transactions, defragments and compacts the database, excludes volatile `.shm` files, and outputs a 100% consistent `.lrcat` file.

#### ACT-03: Elimination of Internal `manifest.json` & Circular Hashing Dependency
* **Description:** `manifest.json` was defined as an internal archive member while also attempting to record the `archive_blake3` of the outer compressed archive—a circular mathematical impossibility. Furthermore, requiring pre-calculated file hashes inside a root manifest breaks single-pass streaming.
* **Resolution:** 
  1. Eliminate internal `manifest.json`. A TAR archive is already self-describing through standard headers (filenames, paths, uncompressed sizes, timestamps).
  2. Output an external sidecar checksum file: `<backup_name>.tar.zst.blake3` alongside the archive.

#### ACT-04: Accurate Pre-Flight Restoration Disk Space Calculation
* **Description:** Flowchart line 190 checked `Free >= 2x Archive Size`. Because SQLite databases compress by 60–75%, testing against compressed archive size falsely passes on full drives, causing out-of-disk crashes midway through extraction.
* **Resolution:** Check free space against the uncompressed database size plus a safety margin:
  $$\text{Free Space} \ge \text{Uncompressed Database Size} + 1\text{ GB}$$

#### ACT-05: Define Tauri v2 Capabilities & Permissions Configuration
* **Description:** Tauri v2 enforces a mandatory permissions system under `src-tauri/capabilities/default.json`. Without declaring and attaching capability permissions to the window, all frontend `invoke()` calls fail at runtime.
* **Resolution:** Add `src-tauri/capabilities/default.json` to the file map and configure permissions for core IPC commands.

---

### 🟡 Major Action Items (Architectural & Reliability Refinements)

#### ACT-06: Sequential Decoupled Archival (Local First, SMB Copy Second)
* **Description:** Simultaneous parallel streaming (`DualWriter`) over local disk and network SMB (`Z:\`) ties local CPU compression throughput to network latency and SMB stalls.
* **Resolution:** Decouple into two phases:
  1. **Phase 1 (Local):** Compress database to `<CatalogDir>/Backups/<CatalogName>_backup_<timestamp>.tar.zst.tmp` and finalize atomically.
  2. **Phase 2 (Remote Copy):** Copy the completed local archive to `Z:\Photos\_lightroom-catalog-backups\<CatalogName>\` using standard buffered I/O.
  3. **Fault Isolation:** If SMB copy fails or times out, the local backup remains committed and successful, alerting: *"Local snapshot complete; NAS copy deferred (Network offline)"*.

#### ACT-07: Filename-Driven Retention Pruning (Zero SMB Decompression Overhead)
* **Description:** Decompressing archive headers over an SMB network share to read `manifest.json` for retention sorting introduces heavy network round-trip latency during routine scans.
* **Resolution:** Parse creation timestamps directly from deterministic filenames: `<CatalogName>_backup_YYYY-MM-DD_HHMMSS.tar.zst`.

#### ACT-08: Complete & Explicit DTO Model Definitions
* **Description:** The IPC commands reference `SnapshotRequest`, `SnapshotReport`, `RestoreRequest`, `RestoreReport`, `RetentionReport`, and `PruneReport`, but their field schemas were omitted.
* **Resolution:** Replace generic `Vec<BackupTargetConfig>` with explicit fields `{ catalog_dir: String, replicate_to_nas: bool }` and document complete Rust struct schemas in `models.rs`.

#### ACT-09: Relocate Integration Tests to Package Directory (`src-tauri/tests/`)
* **Description:** Integration tests were listed at project root (`tests/*.rs`), but Cargo expects tests under the package root defining `Cargo.toml` (`src-tauri/tests/*.rs`).
* **Resolution:** Update test file paths in the file enumeration table and implementation plan to `src-tauri/tests/`.

#### ACT-10: Explicit Windows SQLite Handle Drop Before File Renaming
* **Description:** On Windows NTFS, `std::fs::rename` will fail with an access violation if an open `rusqlite::Connection` or WAL file lock is still held when staging files are promoted.
* **Resolution:** Explicitly document dropping `rusqlite::Connection` handles prior to executing rename/swap operations in `core/restorer.rs`.

#### ACT-11: Application Settings Persistence Strategy
* **Description:** The design allows user customization of scan paths, NAS targets, and retention limits in `SettingsModal.tsx`, but omitted a storage mechanism, causing settings to reset on exit.
* **Resolution:** Store configuration in `%APPDATA%\LightroomCatalogManager\settings.json` via a dedicated `core/config.rs` service.

#### ACT-12: UNC Network Path Support & Reconnection Handling
* **Description:** Mapped drive letter `Z:\` can unmount or be unavailable across different Windows sessions.
* **Resolution:** Provide first-class support for UNC paths (`\\server\share\...`) alongside drive letters, and probe network reachability before marking targets offline.

#### ACT-13: In-Flight Operation Cancellation & Window Close Interception
* **Description:** Missing cancellation tokens allow long operations to run unmanaged, and closing the application during an atomic swap could corrupt state.
* **Resolution:** Support cancellation tokens on async tasks and intercept `tauri::WindowEvent::CloseRequested` to block exit during active swaps.

#### ACT-14: Quarantine Storage Cleanup Policy
* **Description:** Quarantined databases could accumulate indefinitely on disk.
* **Resolution:** Surface quarantined catalog folders in the Backups Drawer with a "Delete Quarantine" button to let the user easily reclaim disk space once restoration is verified.

---

### 🟢 Nits (Clarity, Hygiene & Standards)

#### ACT-15: Remove Dead Frontend Dependency (`@tauri-apps/plugin-shell`)
* **Resolution:** Delete `@tauri-apps/plugin-shell` from `package.json`. Process inspection is handled natively in Rust via `sysinfo`.

#### ACT-16: Case-Insensitive Windows Process Detection
* **Resolution:** Use `name.eq_ignore_ascii_case("Lightroom.exe")` to ensure detection across varied process reporting cases.

#### ACT-17: Clarify "Store Presets with Catalog" Detection
* **Resolution:** Clarify that the archiver checks purely for the physical existence of `<CatalogDir>/Lightroom Settings/` on disk without parsing Lightroom application preferences.

#### ACT-18: Standardize Parameter Naming in IPC Interface
* **Resolution:** Standardize on `catalog_dir` across all IPC commands.

#### ACT-19: Generic UI Style Definition
* **Resolution:** Define "AdGuard Home aesthetic" generically as a "dark-mode infrastructure dashboard with high-contrast health status badges" alongside design tokens.

#### ACT-20: Synchronize Cargo Dependencies Checklist
* **Resolution:** Ensure `tokio` and `serde_json` are explicitly included in Step 1.2 dependency setup.

---

## 3. Traceability Matrix

| Action Item | Source Review Stage | Severity | Affected Document Sections |
| :--- | :--- | :--- | :--- |
| **ACT-01 (Surgical Quarantine)** | Zoom-Out #1, Critic #4, Interm. #1 | 🔴 Blocker | Section 3 (Lines 182–204), CUJ 2 (Lines 52–56) |
| **ACT-02 (Native SQLite Backup)** | Zoom-Out #2, Critic #2, Interm. #2 | 🔴 Blocker | Section 2.B (Lines 114–125), Section 4 (Lines 217–220) |
| **ACT-03 (Drop Internal Manifest)** | Zoom-Out #4, Comprehension #1, Critic #1, Interm. #4 | 🔴 Blocker | Section 4 (Lines 207–254) |
| **ACT-04 (Space Pre-flight Formula)**| Zoom-Out #5, Comprehension #3, Critic #3, Interm. #6 | 🔴 Blocker | Section 3 (Line 190), Step 2.5 (Line 432) |
| **ACT-05 (Tauri v2 Capabilities)** | Implementation Readiness #1 | 🔴 Blocker | File Table (Line 385), Step 1 (Line 423) |
| **ACT-06 (Sequential SMB Archival)**| Zoom-Out #3, Comprehension #2, Critic #5, Interm. #3 | 🟡 Major | Section 2.C (Lines 126–178), Sequence Diagram |
| **ACT-07 (Filename Retention)** | Comprehension #5, Critic #7, Interm. #4 | 🟡 Major | Section 6 (Lines 305–307) |
| **ACT-08 (Explicit DTO Schemas)** | Comprehension #6, Critic #6, Readiness #3, Interm. #5 | 🟡 Major | Section 5 (Lines 259–298), File Table (Line 390) |
| **ACT-09 (Relocate Test Directory)**| Implementation Readiness #4 | 🟡 Major | File Table (Lines 413–415), Step 5 (Line 453) |
| **ACT-10 (Drop SQLite Handles)** | Implementation Readiness #5 | 🟡 Major | Section 3 (Line 196), Step 2.5 (Line 432) |
| **ACT-11 (Settings Persistence)** | Implementation Readiness #6, Interm. #5 | 🟡 Major | File Table (Lines 410–411), Step 2 |
| **ACT-12 (UNC Path Support)** | Comprehension #9, Critic #9 | 🟡 Major | Section Overview (Line 11), Goal G-4 (Line 28) |
| **ACT-13 (Cancel & Window Close)** | Critic #8 | 🟡 Major | Section 5 (Lines 259–298), Section 7 |
| **ACT-14 (Quarantine Lifecycle)** | Comprehension #4 | 🟡 Major | Section 3, Section 6 |
| **ACT-15 (Prune Shell Plugin)** | Comprehension #10, Readiness #2, Interm. #5 | 🟢 Nit | File Table (Line 386) |
| **ACT-16 (Process Case Detection)** | Critic #11 | 🟢 Nit | Section 2.A (Line 110) |
| **ACT-17 (Preset Detection)** | Critic #12 | 🟢 Nit | Goal G-2 (Line 26), Section 4 (Line 221) |
| **ACT-18 (Parameter Naming)** | Critic #10 | 🟢 Nit | Section 5 (Lines 269–286) |
| **ACT-19 (Generic UI Style)** | Comprehension #7 | 🟢 Nit | Section Overview (Line 31), Section 7 |
| **ACT-20 (Cargo Sync Checklist)** | Implementation Readiness #7 | 🟢 Nit | Step 1.2 (Line 424) |
