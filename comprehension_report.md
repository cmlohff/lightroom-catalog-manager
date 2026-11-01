# Paraphrase: Feature Specification

### What this proposes
`lightroom-catalog-manager` is an on-demand desktop application built with Tauri v2 (Rust backend, React/Tailwind frontend) designed to protect Adobe Lightroom Classic catalog databases from corruption, data loss, and storage exhaustion. It automatically discovers catalogs in `C:\Lightroom Catalogs`, verifies their database health using read-only SQLite integrity diagnostics (`PRAGMA integrity_check;`), and generates compressed, verified `.tar.zst` snapshot archives containing only essential database files (`.lrcat`, `.lrcat-data`, SQLite journals, and develop presets) while strictly excluding hundreds of gigabytes of ephemeral `.lrdata` preview caches. Backups are streamed directly and promoted atomically to both local storage and a network-attached storage SMB share (`Z:\`), governed by an independent 3-copy retention policy, and restored via a zero-loss atomic quarantine and staging workflow.

### How the existing system works, per this document
Currently, Adobe Lightroom Classic records all editing states, virtual copies, and metadata in SQLite databases (`.lrcat` and companion `.lrcat-data`), but only offers automated backups upon closing the application, lacking external on-demand triggers or independent database integrity verification. Lightroom's native backups copy files locally without automated retention policies, causing unpruned multi-gigabyte archives to accumulate and exhaust SSD capacity. Furthermore, full folder backups routinely capture `.lrdata` preview caches that balloon archives to hundreds of gigabytes, overwhelming network bandwidth and storage pools when copied to NAS drives despite previews being rebuildable by Lightroom. Finally, manual restoration requires unpacking files directly over live catalog directories, which risks permanent catalog destruction if extraction fails or unpacks an incompatible archive.

---

# Paraphrase: Detailed Implementation Plan

### What this proposes (Technical Implementation)
The detailed implementation plan defines a single-phase development blueprint for a Tauri v2 desktop application, coordinating 24 enumerated project files across a native Rust backend (`src-tauri/`), a React/TypeScript/Tailwind frontend (`src/`), and automated integration test suites (`tests/`). System modules are cleanly separated: `sysinfo` monitors running `Lightroom.exe` instances and `.lock` files, `rusqlite` validates SQLite database and WAL health, a streaming pipeline (`tar` + `zstd` + `blake3`) packages and flushes archives atomically to local and SMB targets, and a quarantine staging engine handles safe catalog restoration with rollback capabilities. The frontend mirrors an AdGuard Home dark/light dashboard aesthetic with dedicated components for real-time streaming progress, catalog cards, restoration steppers, and retention configuration.

### How the execution flow operates, per this document
Development follows a five-step sequence: first scaffolding the Tauri v2, Cargo, and Tailwind configurations; second, implementing core Rust engine services (process monitoring, SQLite integrity checking, streaming archiver, retention evaluator, and quarantine restorer); third, binding these services to asynchronous Tauri IPC commands and progress event channels; fourth, building the React UI components (top bar, catalog grid, modals, and settings); and fifth, validating the system via Cargo integration tests and end-to-end failure mode simulations (handling open application locks, corrupt databases, and mid-flight extraction aborts).

---

# Findings

### 1. Circular Hashing Dependency in Archive Manifest Schema
* **Severity**: Blocker
* **Affected Scope**: Section 4: *Archive Layout & Manifest Specification* (Lines 212–253, specifically Line 213, Line 251, and Line 145).
* **Discrepancy Description & Rationale**: 
  Line 213 specifies that `manifest.json` is packaged *inside* the archive at `<archive-root>/manifest.json`. However, the schema definition for `manifest.json` on line 251 includes the property `"archive_blake3": "4a5c6d7e..."`, which is defined as the BLAKE3 hash of the final compressed `.tar.zst` archive. It is mathematically impossible for a file stored inside a compressed archive to contain the cryptographic digest of the outer archive itself; writing the hash into `manifest.json` alters the uncompressed content, which changes the archive stream, invalidating the hash in an infinite circular loop. Furthermore, line 145 states that during archival, "The BLAKE3 hash is finalized and verified against internal checksum trackers," without specifying what tracker exists before the archive is finished. 
  *Recommendation*: Separate archive-level checksums from internal file checksums. Keep individual file BLAKE3 hashes inside `manifest.json` within the archive, but output the outer archive checksum either as a sidecar file (e.g., `<CatalogName>_backup_<timestamp>.tar.zst.blake3`) or in an external database/metadata record on disk.

---

### 2. Undefined Multi-Target Streaming Pipeline & Partial Failure Semantics
* **Severity**: Blocker
* **Affected Scope**: Section 2.C (Lines 126–178), Section 5 (Lines 269–273), and Section Detailed Implementation Plan Step 2.3 (Line 430).
* **Discrepancy Description & Rationale**: 
  CUJ 1 (line 50) and the Sequence Diagram (lines 164–172) indicate that a single snapshot is streamed concurrently to both local storage (`C:\`) and network SMB storage (`Z:\`). However, the archiver architecture in Section 2.C defines `DualWriter` as splitting to only two destinations: `BLAKE3 Hasher` and `std::fs::File (Writes directly to .tmp_<uuid>.tar.zst on destination)` (lines 139–142). If `DualWriter` only writes to one file and one hasher, it cannot simultaneously write to two destination volumes. More importantly, the design does not specify error handling or transaction boundaries for multi-target writes: if the SMB connection drops or times out mid-transfer while the local write succeeds, does the entire operation abort and roll back, or does the local snapshot commit while the NAS target reports a partial failure? Additionally, line 271 introduces `targets: Vec<BackupTargetConfig>`, but `BackupTargetConfig` is never declared or defined in `src-tauri/src/models.rs` (line 390) or elsewhere in the document.

---

### 3. Contradictory Pre-Flight Restoration Disk Space Calculation
* **Severity**: Major
* **Affected Scope**: Section 3 (Lines 190–191) vs. Section Detailed Implementation Plan Step 2.5 (Line 432).
* **Discrepancy Description & Rationale**: 
  In Section 3 (Flowchart TD, line 190), the pre-flight disk check for catalog restoration is specified as: `Sufficient Local Space? (Free >= 2x Archive Size)`. In Step 2.5 of the implementation plan (line 432), the formula is stated as: `Pre-flight space validation (>= 2x uncompressed archive size)`. Because `.tar.zst` archives are compressed with Zstandard, the uncompressed database files are frequently 2x to 4x larger than the compressed archive. Checking only `2x Archive Size` would allow a restore to proceed on a drive that does not have enough capacity to extract the full uncompressed `.lrcat` and `.lrcat-data` files, causing an out-of-disk failure mid-extraction. 
  *Recommendation*: Standardize on checking against the uncompressed size (which can be read from `manifest.json`), and clarify whether the required space must account for the temporary staging folder plus the live catalog.

---

### 4. Unmanaged Quarantine Storage Exhaustion
* **Severity**: Major
* **Affected Scope**: Section 3: *Safe Guided Restoration Pipeline* (Lines 182–204) and Section 6: *Retention & Pruning Engine* (Lines 301–312).
* **Discrepancy Description & Rationale**: 
  Section 3 specifies that during guided restoration, the existing catalog folder is renamed to `<CatalogName>_quarantine_<timestamp>` (line 194). However, nowhere in the document (neither in Section 3, Section 6 "Retention & Pruning Engine", nor the UI drawer) is there any lifecycle management, cleanup policy, or user prompt defined for these quarantined folders. Because Lightroom catalogs can be multi-gigabyte or tens of gigabytes in size, leaving quarantined directories indefinitely on disk directly contradicts Problem 2 ("Exponential Disk Space Consumption") and Goal 4. The specification should explicitly state whether quarantine folders are retained indefinitely, flagged in the UI for manual deletion, or subject to automated pruning.

---

### 5. High-Latency SMB Retention Algorithm via Compressed Archive Manifest Reading
* **Severity**: Major
* **Affected Scope**: Section 6: *Retention & Pruning Engine* (Lines 304–309).
* **Discrepancy Description & Rationale**: 
  Line 306 specifies that to evaluate retention, the engine will "Parse creation timestamps from file metadata and manifest.json" for all files matching `<CatalogName>_backup_*.tar.zst`. Reading `manifest.json` from within every historical compressed archive over a network SMB share introduces severe network latency and decompression overhead during routine scans. Given that line 209 defines the archive naming convention as `<CatalogName>_backup_YYYY-MM-DD_HHMMSS.tar.zst`, the engine can extract timestamps directly from the filename or filesystem metadata without decompressing remote archive headers over SMB.

---

### 6. Inconsistent IPC Command Signatures vs. DTO Model Definitions
* **Severity**: Major
* **Affected Scope**: Section 5: *Tauri IPC Command Interface* (Lines 269–281) vs. Section Detailed Implementation Plan File Table (Line 390).
* **Discrepancy Description & Rationale**: 
  The Tauri IPC interface in Section 5 defines `create_snapshot` (lines 269–273) as taking flattened parameters `(catalog_path: String, targets: Vec<BackupTargetConfig>, on_progress: Channel)` and `restore_snapshot` (lines 276–280) as taking `(backup_file_path: String, target_catalog_dir: String, on_progress: Channel)`. However, the File Table in the implementation plan (line 390) specifies that `SnapshotRequest` and `RestoreRequest` DTO structs are declared in `src-tauri/src/models.rs`. Furthermore, `BackupTargetConfig` (line 271) is never declared in `models.rs`. It is unclear whether IPC commands use wrapped DTO request structs or positional arguments, and what fields `BackupTargetConfig` contains.

---

### 7. Unexplained External UI Reference ("AdGuard Home Aesthetic")
* **Severity**: Nit
* **Affected Scope**: Section Overview (Line 31), Section 1 (Line 67), Section 7 (Line 315), Section Detailed Implementation Plan (Line 389).
* **Discrepancy Description & Rationale**: 
  The document repeatedly references styling the UI after the "AdGuard Home aesthetic" without explaining what AdGuard Home is or linking to its design specifications. To a fresh reader who has not used AdGuard Home (an open-source network DNS blocker), this introduces external institutional context. The design document should explicitly define this style generically (e.g., "dark-mode infrastructure dashboard aesthetic with high-contrast health status badges") alongside its design tokens.

---

### 8. Undefined SQLite Shared Memory Files (`.shm`) and Catalog UUID Source
* **Severity**: Nit
* **Affected Scope**: Section 4: *Archive Layout & Manifest Specification* (Lines 218, 220, 232).
* **Discrepancy Description & Rationale**: 
  Lines 218 and 220 include `<CatalogName>.lrcat-shm` and `<CatalogName>.lrcat-data-shm` in the archive layout. Unlike `.lrcat` and `.lrcat-wal`, the role of `.shm` (SQLite shared-memory index file) is never explained in Section 2.B. In standard SQLite WAL operation, `.shm` files are ephemeral index caches that are automatically reconstructed from `.wal` files and do not contain persistent data. In addition, line 232 lists `"catalog_uuid": "3F2504E0-4F89-11D3-9A0C-0305E82C3301"` in `manifest.json` without explaining how this UUID is sourced (e.g., extracted from Lightroom's internal `Adobe_variablesTable` or generated as an application-specific GUID).

---

### 9. Ambiguity Between Hardcoded Paths and User-Configurable Settings
* **Severity**: Nit
* **Affected Scope**: Section Overview (Line 11), Section 2.A (Line 108), Section Detailed Implementation Plan (Line 410, Line 438).
* **Discrepancy Description & Rationale**: 
  Lines 11, 48, 95, and 438 explicitly refer to `C:\Lightroom Catalogs` and `Z:\Photos\_lightroom-catalog-backups` as fixed paths, and line 438 states that `check_environment()` checks `Z:\` path reachability. However, line 25 and line 410 note that custom catalog scan roots and NAS target paths can be configured in `SettingsModal.tsx`. The document should clarify that `C:\Lightroom Catalogs` and `Z:\` are default configuration values rather than hardcoded paths.

---

### 10. Unused Frontend Dependency `@tauri-apps/plugin-shell`
* **Severity**: Nit
* **Affected Scope**: Section Detailed Implementation Plan File Table (Line 386).
* **Discrepancy Description & Rationale**: 
  `package.json` (line 386) includes `@tauri-apps/plugin-shell` as a frontend dependency. However, process detection is executed entirely in the Rust backend via `sysinfo` (line 392), and no frontend shell execution or external CLI invocation is specified in the architecture. Including shell execution plugins without an architectural requirement introduces unnecessary attack surface and bundle overhead.
