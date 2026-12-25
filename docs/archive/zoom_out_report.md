# Skeptical Architect Review: Lightroom Catalog Manager Design

**Target Document:** [`docs/designs/lightroom_catalog_manager.md`](file:///c:/Projects/lightroom-catalog-manager/docs/designs/lightroom_catalog_manager.md#L1-L455)  
**Evaluation Standard:** Zoom-Out Standard (Contrarian, YAGNI, Simplicity, Anti-Weeds, Root-Problem Focus)

---

### Executive Summary

The proposal outlines a desktop application built with Tauri v2, Rust, and React to address real pain points: unpruned backup accumulation, preview bloat, and manual restoration risks. However, the architectural design suffers from **critical restoration flaws (orphaning preview caches)**, **reinventing SQLite database backup semantics (risky WAL/SHM bundling vs. native backup APIs)**, **premature pipeline complexity (streaming dual-writers over network SMB shares)**, **speculative manifest schemas (YAGNI)**, and **significant altitude drops into boilerplate configuration and CSS hex tokens**.

Below are the detailed findings and simplification recommendations.

---

### Finding 1: Restoration Quarantine Destroys/Orphans Preview Caches

* **Severity:** **Blocker**
* **Affected Scope:** Section 3 (Lines 182–203: [`core/restorer.rs`](file:///c:/Projects/lightroom-catalog-manager/docs/designs/lightroom_catalog_manager.md#L182-L203)) and Section 2.G (Lines 349–356)
* **Simplicity Rationale & Architectural Risk:**
  * **The Problem:** The design intentionally excludes preview caches (`*.lrdata`, 100 GB–500 GB) from backups to keep archives lean (G-2, NG-4). However, the restoration workflow at Line 194 performs a directory-level quarantine: `Rename Catalog Dir to <CatalogName>_quarantine_<timestamp>`. Because the preview caches live *inside* the catalog directory (e.g., `C:\Lightroom Catalogs\Master\Master Previews.lrdata`), renaming the entire catalog directory moves all existing, perfectly valid preview caches into the quarantine folder. When the staging folder (containing only `.lrcat` and `.lrcat-data`) is promoted to `C:\Lightroom Catalogs\Master`, the live catalog is left with **zero previews**. Lightroom is then forced to spend hours or days regenerating 100+ GB of previews across tens of thousands of raw files, defeating the entire user experience.
  * **Simpler Alternative:** Do not rename the entire catalog folder. Isolate quarantine and replacement strictly to the target database and settings files:
    1. Rename only `<CatalogName>.lrcat` and `<CatalogName>.lrcat-data` to `<CatalogName>.lrcat.quarantine_<ts>`.
    2. Extract and verify restored database files in place or from staging.
    3. Existing preview caches remain intact in their original location, avoiding massive disk I/O, preview regeneration delays, and accidental deletion during quarantine cleanup.

---

### Finding 2: Reinventing SQLite Backup & Dangerous Bundling of `.shm` / WAL Files

* **Severity:** **Blocker**
* **Affected Scope:** Section 2.B (Lines 114–125: [`core/integrity.rs`](file:///c:/Projects/lightroom-catalog-manager/docs/designs/lightroom_catalog_manager.md#L114-L125)) and Section 4 (Lines 217–220: [`manifest.json`](file:///c:/Projects/lightroom-catalog-manager/docs/designs/lightroom_catalog_manager.md#L217-L220))
* **Simplicity Rationale & Architectural Risk:**
  * **The Problem:** The design attempts to preserve uncommitted transactions by bundling `.lrcat-wal` and `.lrcat-shm` into the TAR archive (Lines 124–125, 218, 220). This violates SQLite core architecture:
    1. SQLite `.shm` (shared-memory) files contain platform- and memory-specific index state. The official SQLite specification explicitly warns: *“Never copy, backup, or restore `.shm` files; doing so can cause database corruption.”*
    2. A read-only SQLite connection (`SQLITE_OPEN_READ_ONLY`, Line 121) cannot execute WAL recovery or checkpointing.
  * **Simpler Alternative:** SQLite already provides native, atomic, crash-consistent backup capabilities:
    * When Lightroom is closed and unlocked, use SQLite's built-in `VACUUM INTO 'staging_backup.lrcat'` or the native SQLite Online Backup API (`sqlite3_backup_*` exposed via `rusqlite`).
    * **Benefits:** Merges all WAL transactions automatically, compacts freed database pages (shrinking backup size before compression), and outputs a single, 100% consistent `.lrcat` file. Zero bespoke handling of WAL/SHM files is required.

---

### Finding 3: Premature Pipeline Complexity: Direct-to-SMB Parallel Streaming (`DualWriter`)

* **Severity:** **Major**
* **Affected Scope:** Section 2.C (Lines 126–147: [`core/archiver.rs`](file:///c:/Projects/lightroom-catalog-manager/docs/designs/lightroom_catalog_manager.md#L126-L147)) and Sequence Diagram (Lines 164–172)
* **Simplicity Rationale:**
  * **The Problem:** The design constructs a multi-stream `DualWriter` that pipes compressed TAR output directly over an SMB network mount (`Z:\`) concurrently with the local write. SMB network connections are inherently subject to latency spikes, transient timeouts, and SMB lock contention. Coupling the CPU compression pipeline directly to network SMB socket writes causes network stalls to block or fail local archive creation.
  * **Simpler Alternative:** Decouple local creation from network replication:
    1. Compress and write the archive to local SSD (`<CatalogDir>/Backups/`).
    2. Verify the local BLAKE3 checksum.
    3. Asynchronously or sequentially copy the verified archive file to the NAS SMB share (`Z:\...`) with standard buffered I/O.
    * This guarantees that local backups succeed even if the SMB share experiences transient latency or disconnects, eliminating the need for a complex custom multi-writer streaming abstraction.

---

### Finding 4: YAGNI: Speculative `manifest.json` and Single-Pass Streaming Contradiction

* **Severity:** **Major**
* **Affected Scope:** Section 4 (Lines 207–254: [Archive Layout & Manifest Specification](file:///c:/Projects/lightroom-catalog-manager/docs/designs/lightroom_catalog_manager.md#L207-L254))
* **Simplicity Rationale:**
  * **The Problem:**
    1. **Contradiction with Streaming:** The TAR format is sequential. Placing `manifest.json` at the root of the archive (before the files) while requiring it to contain exact pre-calculated `size_bytes` and `blake3` hashes for each database file requires reading all files upfront to calculate hashes *before* streaming begins, completely defeating single-pass streaming.
    2. **YAGNI Metadata:** The manifest includes speculative fields like `catalog_uuid` and `source_machine`. Non-Goal NG-1 explicitly states that no multi-machine catalog sync or conflict merging will ever be performed in V1. Standard TAR headers already record filenames, relative paths, modified dates, and file sizes.
  * **Simpler Alternative:** Eliminate the internal `manifest.json`. Store an external checksum file (`<backup_name>.tar.zst.blake3`) alongside the archive in the backup directory. The archive structure is self-describing through standard TAR headers.

---

### Finding 5: Flawed Space Validation Formula in Guided Restoration

* **Severity:** **Major**
* **Affected Scope:** Section 3 (Line 190: [Guided Restoration Pipeline](file:///c:/Projects/lightroom-catalog-manager/docs/designs/lightroom_catalog_manager.md#L190))
* **Simplicity Rationale:**
  * **The Problem:** Line 190 checks: `Free >= 2x Archive Size`. Because SQLite databases compress by 60–75% with zstd, a 10 GB uncompressed catalog may compress into an archive of ~2.5 GB. Testing for `2x Archive Size` (5 GB) will pass even when disk space is completely insufficient to unpack the 10 GB database, leading to out-of-disk failures midway through extraction.
  * **Simpler Alternative:** Check free disk space against the actual uncompressed database size (stored in external metadata or read from the TAR header) plus a fixed safety margin (e.g., `Free >= Uncompressed Size + 1 GB`).

---

### Finding 6: Altitude Drops: Implementation Weeds and Boilerplate Enumeration

* **Severity:** **Nit**
* **Affected Scope:** Section 5 (Lines 257–293), Section 7 (Lines 315–330), and Detailed Implementation Plan (Lines 379–417)
* **Simplicity Rationale:**
  * **The Problem:** The design document drops from high-level system architecture into low-level implementation weeds:
    * Exact CSS hex color codes (`#1E2227`, `#262B33`, `#2ECC71`, `#E74C3C`, `#3498DB`).
    * Full Rust IPC function signatures with concrete type annotations before the contract has stabilized.
    * An exhaustive 36-row file enumeration table detailing standard boilerplate (`vite.config.ts`, `tailwind.config.js`, `tsconfig.json`, `package.json`, `src/styles/globals.css`).
  * **Simpler Alternative:** Replace boilerplate file enumeration and UI hex color tokens with an architectural module map and interface boundaries. Leave CSS tokens and config scaffolding to implementation tasks.

---

### Summary of Recommended Architectural Adjustments

| Issue | Proposed in Design | Recommended Simplification |
| :--- | :--- | :--- |
| **Preview Cache Safety** | Rename entire catalog directory to quarantine | Quarantine only `.lrcat` and `.lrcat-data` files; preserve `Previews.lrdata` in place |
| **SQLite WAL / SHM** | Manually package `.wal` and `.shm` files into tar | Use SQLite `VACUUM INTO` or Online Backup API to produce a clean, unified `.lrcat` |
| **SMB Transfer** | Parallel streaming `DualWriter` directly over SMB | Write local archive first, verify, then stream/copy to SMB target |
| **Archive Manifest** | Embedded `manifest.json` with per-file BLAKE3 hashes | Omit internal manifest; use external `.blake3` file alongside archive |
| **Space Pre-flight** | `Free >= 2x Archive Size` | `Free >= Uncompressed Database Size + Margin` |
| **Document Altitude** | Concrete hex codes & 36 boilerplate file rows | Focus on module boundaries, error protocols, and data flow |
