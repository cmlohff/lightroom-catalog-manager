# Target: `docs/designs/lightroom_catalog_manager.md` (Lines 1..372)

## Reviewer Status

| Reviewer | Status |
| --- | --- |
| `egm-design` | completed |
| `egm-structural` | completed |
| `egm-style` | completed |

## Prioritized Findings (Blockers -> Major -> Nits)

### Circular Hashing Dependency in Internal Manifest - Severity: Blocker
* **Reviewer Lens:** `egm-design`
* **Affected Scope:** Lines 227–253 (Section 4: Archive Layout & Manifest Specification)
* **Discrepancy Description**: `manifest.json` is defined as an internal member of the archive (`<archive-root>/manifest.json` inside the `.tar.zst`), yet line 251 specifies `"archive_blake3": "4a5c6d7e..."` inside that same `manifest.json`. It is mathematically impossible for an archived payload file to record the cryptographic hash of the outer compressed archive containing it without creating an unresolved circular dependency.
* **Rationale & Recommendation**: Remove `"archive_blake3"` from internal `manifest.json`. Internal `manifest.json` should strictly store member file hashes (`files[].blake3`). If outer archive checksumming is required for pre-flight verification during restoration (as shown in Step 192), write the final archive BLAKE3 digest to an external companion sidecar file (e.g., `<CatalogName>_backup_<timestamp>.tar.zst.blake3`) or compute and store it in an application-level state/index database.

### Ephemeral SQLite Shared Memory (`-shm`) Inclusion in Backup Archive - Severity: Blocker
* **Reviewer Lens:** `egm-design`
* **Affected Scope:** Lines 218, 220 (Section 4: Archive Layout & Manifest Specification)
* **Discrepancy Description**: The archive specification includes `<CatalogName>.lrcat-shm` and `<CatalogName>.lrcat-data-shm`. In SQLite WAL mode, `-shm` (shared memory) files are volatile, OS-specific memory-mapped indices used solely for inter-process synchronization while active connections are open. The SQLite official documentation explicitly warns that `-shm` files must never be backed up or transferred across systems, as restoring them causes catalog corruption or crashes due to architecture/pointer differences.
* **Rationale & Recommendation**: Explicitly exclude all `*.lrcat-shm` and `*.lrcat-data-shm` files from archive bundling. Furthermore, when Lightroom terminates cleanly, WAL files are checkpointed and removed. If WAL files (`*.lrcat-wal`) are present on disk upon application start, the engine should execute a safe SQLite checkpoint (`PRAGMA wal_checkpoint(PASSIVE);`) or leverage SQLite's Online Backup API (`rusqlite::backup`) to produce a clean, consolidated database rather than raw-copying uncheckpointed WAL files into the archive.

### Restoration Pre-flight Disk Check Evaluates Compressed Size Rather Than Extracted Footprint - Severity: Blocker
* **Reviewer Lens:** `egm-design`
* **Affected Scope:** Lines 190–191 (Section 3: Safe Guided Restoration Pipeline) vs. Line 432 (Step 5)
* **Discrepancy Description**: The restoration pipeline flowchart at line 190 validates disk space using: `Sufficient Local Space? (Free >= 2x Archive Size)`. The archive size is the compressed `.tar.zst` payload (e.g., 1–3 GB), whereas the uncompressed catalog databases frequently exceed 20–50 GB. Checking free space against `2x Archive Size` will falsely pass on full or constrained SSDs, causing catastrophic disk exhaustion and restoration failure midway through extraction. In addition, this directly contradicts Line 432 which specifies `Pre-flight space validation (>= 2x uncompressed archive size)`.
* **Rationale & Recommendation**: Update line 190 to compute required disk space against the uncompressed payload size: $\text{Free Space} \ge \text{Sum}(\text{manifest.json uncompressed file sizes}) \times 1.2$ (or $\ge 2\times \text{uncompressed catalog size}$). The restoration engine must parse `manifest.json` to calculate the true uncompressed byte requirement prior to extracting staged files.

### Catalog Quarantine Moves Preview Caches Leaving Restored Catalogs Without Thumbnails - Severity: Major
* **Reviewer Lens:** `egm-design`
* **Affected Scope:** Lines 53–56 (CUJ 2) and Line 194 (Section 3: Safe Guided Restoration Pipeline)
* **Discrepancy Description**: In CUJ 2 and Section 3, the restoration pipeline renames `C:\Lightroom Catalogs\Master-2026\` to `C:\Lightroom Catalogs\Master-2026_quarantined_<timestamp>\` and promotes the uncompressed staging folder to `C:\Lightroom Catalogs\Master-2026\`. Because previews (`.lrdata`) are deliberately excluded from backups (G-2 and NG-4), moving the entire folder strands 50–200 GB of intact preview caches inside the quarantine folder. Upon opening the restored catalog, Lightroom finds no previews and triggers a multi-hour background regeneration of all thumbnails.
* **Rationale & Recommendation**: Define precise quarantine scope. If preview caches are healthy, the restoration engine should either quarantine only the catalog database files (`.lrcat`, `.lrcat-data`, settings) while preserving the parent catalog folder and `.lrdata` trees, or provide an atomic step / user prompt to migrate existing `.lrdata` folders from the quarantine folder into the newly promoted catalog directory after verification succeeds.

### Coupled Parallel Dual-Target Streaming Lacks Network Fault Isolation - Severity: Major
* **Reviewer Lens:** `egm-design`
* **Affected Scope:** Lines 139–142, 164–172 (Section 2.C: Streaming Archival Engine)
* **Discrepancy Description**: The sequence diagram depicts simultaneous parallel streaming to both local disk (`C:`) and SMB NAS (`Z:`). If implemented as a synchronous tee-writer / dual-stream, network latency, SMB buffer stalls, or SMB write timeouts will bottleneck the local SSD writing speed. More critically, if the SMB connection drops midway, the design does not specify whether the entire snapshot fails, or whether the local snapshot is retained while the NAS snapshot fails independently.
* **Rationale & Recommendation**: Decouple local disk streaming from SMB remote streaming, or specify fault isolation semantics: the local snapshot must complete independently, and remote SMB transfer should stream asynchronously or fail independently with an alert badge without aborting or rolling back a successful local backup.

### Undefined Data Transfer Structs in Tauri IPC Command Signatures - Severity: Major
* **Reviewer Lens:** `egm-structural`
* **Affected Scope:** Lines 259–298 (Section 5: Tauri IPC Command Interface)
* **Discrepancy Description**: Section 5 declares IPC command signatures referencing `BackupTargetConfig`, `SnapshotReport`, `RestoreReport`, `RetentionReport`, and `PruneReport`. However, subsection "Data Transfer Types" (lines 294–298) only defines `EnvironmentStatus`, `ProgressEvent`, and `CatalogInfo`. The fields, types, and error structures for the remaining 5 types are completely omitted.
* **Rationale & Recommendation**: Document full Rust struct definitions for all data transfer models exposed across the IPC boundary, explicitly detailing fields such as target destination paths, credential flags, processed bytes, compression ratios, and pruned path lists.

### Inefficient Remote Manifest Reading Across SMB for Retention Sorting - Severity: Major
* **Reviewer Lens:** `egm-design`
* **Affected Scope:** Lines 305–307 (Section 6: Retention & Pruning Engine)
* **Discrepancy Description**: Retention rule 2 specifies: "Parse creation timestamps from file metadata and `manifest.json`". Each archive on the NAS is a compressed `.tar.zst` file. Decompressing tar headers across an SMB share for dozens of remote backups to inspect `manifest.json` introduces significant network I/O latency and SMB round-trip overhead. Given that archive filenames strictly adhere to a deterministic timestamp format (`<CatalogName>_backup_YYYY-MM-DD_HHMMSS.tar.zst`, line 209), remote archive decompression is redundant.
* **Rationale & Recommendation**: Specify that retention sorting parses timestamps directly from the deterministic filename syntax. Opening and inspecting `manifest.json` should only be used as a fallback if filename parsing fails or if explicit checksum verification is requested.

### Missing Operation Cancellation and Window Close Lifecycle Handling - Severity: Major
* **Reviewer Lens:** `egm-structural`
* **Affected Scope:** Lines 259–298 (Section 5) & Lines 315–330 (Section 7)
* **Discrepancy Description**: The specification omits any mechanism for cancelling in-flight snapshot or restoration operations. If a 30 GB archive transfer or deep SQLite integrity check is running, the user has no UI trigger or IPC command to abort. Furthermore, the design does not specify handling for `tauri::WindowEvent::CloseRequested`—if the user closes the window during an active quarantine swap or staging extraction, the process could exit abruptly, leaving orphaned temporary files, locked catalogs, or an unpromoted staging folder.
* **Rationale & Recommendation**: Introduce an explicit cancellation token / IPC command (e.g., `cancel_operation(id: String)`) and specify window close event interception in Tauri to prompt the user or cleanly finalize/rollback atomic operations before terminating.

### Mapped Network Drive Dependency Without UNC Path or Reconnection Handling - Severity: Major
* **Reviewer Lens:** `egm-design`
* **Affected Scope:** Lines 11, 28, 58–61 (Overview, G-4, CUJ 3)
* **Discrepancy Description**: The specification hardcodes and relies on mapped drive letter `Z:\` for TrueNAS SMB backups. In Windows, mapped network drives are session-bound, frequently unmount upon restart, and are invisible to processes launched under different user tokens or elevation. The specification does not define direct UNC path support (`\\<nas-host>\<share>\...`) or automatic SMB reconnection probing.
* **Rationale & Recommendation**: Add first-class support for UNC paths (`\\server\share\...`) alongside drive letters, and add an automated SMB path ping / reconnection attempt before marking the remote target as offline in the environment monitor.

### Inconsistent Catalog Directory vs. Database Path Parameter Nomenclature - Severity: Nit
* **Reviewer Lens:** `egm-style`
* **Affected Scope:** Lines 269–286 (Section 5: Tauri IPC Command Interface)
* **Discrepancy Description**: IPC command signatures alternate between `catalog_path: String` (in `create_snapshot` and `evaluate_retention`) and `target_catalog_dir: String` (in `restore_snapshot`). It is ambiguous whether `catalog_path` represents the catalog parent folder (`C:\Lightroom Catalogs\Travel-2026`) or the primary database file (`...Travel-2026.lrcat`).
* **Rationale & Recommendation**: Standardize parameter naming across all commands: use `catalog_dir: String` when referring to the catalog directory and `catalog_file: String` when referring specifically to `.lrcat`.

### Case-Sensitivity Flaw in Windows Process Detection - Severity: Nit
* **Reviewer Lens:** `egm-design`
* **Affected Scope:** Line 110 (Section 2.A: Scanner & Process Monitor)
* **Discrepancy Description**: Line 110 specifies inspecting active Windows process lists for `"Lightroom.exe"`. On Windows, process names can be reported with varied casing or localized names (e.g., `lightroom.exe` or `Adobe Lightroom Classic.exe`). A direct case-sensitive string comparison in Rust may fail to detect running instances.
* **Rationale & Recommendation**: Specify case-insensitive comparison (e.g., `name.eq_ignore_ascii_case("Lightroom.exe")`) and document detection for the complete Adobe Lightroom executable family.

### Ambiguity in Detecting "Store Presets with Catalog" Configuration - Severity: Nit
* **Reviewer Lens:** `egm-style`
* **Affected Scope:** Line 26 (Goal G-2) vs Line 221 (Section 4)
* **Discrepancy Description**: Line 26 references archiving "local preset folders (`Lightroom Settings`)", whereas line 221 specifies `settings/ [if "Store presets with catalog" enabled]`. The specification does not clarify whether the archiver must parse internal Lightroom preference files to detect if this setting is enabled, or if it simply detects the existence of `<CatalogDir>/Lightroom Settings/` on disk.
* **Rationale & Recommendation**: Clarify that the archiver checks purely for the physical existence of `<CatalogDir>/Lightroom Settings/` on the filesystem, eliminating runtime dependencies on Lightroom application preference parsing.
