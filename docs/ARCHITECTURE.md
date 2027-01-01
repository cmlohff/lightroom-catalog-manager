# Lightroom Catalog Manager — Architecture

This document is the living architectural reference for **Lightroom Catalog Manager**.

---

## Current Scope (6 Domains)

1. **Catalog Backup, Retention & Surgical Restore** (`backup_commands`, `core::archiver`, `core::restorer`, `core::retention`, `core::integrity`)
   - Captures `.lrcat`, `.lrcat-data` (RocksDB/directory), and local `Lightroom Settings/` into deterministic `<CatalogName>_backup_YYYY-MM-DD_HHMMSS.tar.zst` archives with `.blake3` sidecars while excluding rebuildable `*.lrdata` preview caches.
   - Commits locally to `<CatalogDir>/Backups/` first, then replicates to NAS SMB targets (with deferred Push-to-NAS retry).
   - Restores in-place by quarantining only database files (`*.quarantined_<timestamp>`), preserving preview caches.
2. **Multi-Machine Check-Out / Check-In & Lease Coordination** (`checkout_commands`, `core::checkout`)
   - Atomic NAS lease coordination (`checkout_lease.json`), divergence conflict detection, pull check-in, and force-release recovery across desktop and travel machines.
3. **Smart Previews Travel Bundling** (`checkout_commands`, `core::checkout::smart_previews`)
   - Opt-in bundling of `<CatalogName> Smart Previews.lrdata` onto the NAS for travel check-out.
4. **Global Presets 3-Way Sync & Rollbacks** (`presets_commands`, `core::presets`)
   - Allowlisted CameraRaw/Lightroom presets diffing, 3-way push/pull merge with conflict sibling preservation, optional machine preferences backup, and local rollback archives.
5. **Travel RAW Media Staging & Return Sync** (`media_commands`, `core::media::inspector`, `core::media::transfer`, `core::media::workflow`)
   - Inspects `.lrcat` folder references, stages selected RAW shoot folders from NAS → external SSD (with optional "Copy RAWs only" pre-stage toggle and optional BLAKE3 verification), and syncs new/updated RAWs & `.xmp` sidecars back to NAS.
6. **`.lrcat` SQLite Root Path Remapping** (`media_commands`, `core::media::remap`)
   - Rewrites `AgLibraryRootFolder` paths between NAS and SSD roots safely inside a `BEGIN IMMEDIATE` transaction with a pre-remap safety backup and pre/post `PRAGMA integrity_check`.

### Hard Scope Boundary
- **No Unattended Background Mutations:** The app is on-demand by default (`tray_enabled: false`). When the user explicitly opts into **System Tray Mode** (`core::tray`, `core::tray_watcher`), the 10-second watcher is strictly read-only and **nudge-only**—it sends Windows toast reminders on Lightroom exit or NAS reconnect, never mutating catalogs, leases, or files unattended.

---

## State Files & On-Disk Layout

| Location | File / Directory | Purpose |
| :--- | :--- | :--- |
| `%APPDATA%\LightroomCatalogManager\` | `settings.json` | Persisted `AppSettings` (catalog root, NAS target, photo roots, theme, retention, machine ID, startup update check) |
| `%APPDATA%\LightroomCatalogManager\` | `logs/` | Rotating daily `tracing-appender` logs |
| `%APPDATA%\LightroomCatalogManager\` | `presets_sync_state.json`, `presets_rollbacks/` | Local 3-way presets sync baseline & pre-pull rollback archives |
| `<CatalogDir>\Backups\` | `*.tar.zst`, `*.blake3`, `*.lrcat.pre_remap_*` | Local verified catalog snapshots & pre-remap `.lrcat` safety backups (auto-pruned to latest 5) |
| `<CatalogDir>\` | `*.quarantined_<timestamp>`, `.lcm_sync_state.json` | In-place quarantined DB files from restore & local checkout sync state |
| `<NAS>\<CatalogName>\` | `*.tar.zst`, `*.blake3`, `checkout_lease.json`, `last_checkin.json`, `media_manifest.json`, `smart_previews_*.tar.zst` | Replicated backups, active multi-machine lease, check-in manifest, media manifest, and travel Smart Previews bundle |
| `<NAS>\_global_presets\` | `latest_presets.json`, `presets_*.tar.zst`, `machine_prefs/` | Global presets sync manifest, archives, and per-machine preference backups |

---

## Registered Tauri IPC Command Modules

All 31 IPC endpoints are registered in [src-tauri/src/lib.rs](../src-tauri/src/lib.rs) across 5 command modules (alongside Tauri's `single-instance`, `autostart`, `notification`, `dialog`, `process`, and signed `updater` plugins, plus `core::tray` and `core::tray_watcher` for opt-in tray support):
- `backup_commands`: snapshots, restore, NAS replication, retention evaluation/pruning, quarantine management.
- `catalog_commands`: catalog scanning, environment/disk/process checks, settings, native window theme, logs, cancellation.
- `checkout_commands`: travel bundle prep, check-out, conflict check, check-in, pull check-in, force-release lease.
- `media_commands`: catalog media inspection, NAS → SSD staging, SSD → NAS return sync.
- `presets_commands`: global presets diff status, push, pull, rollback list/restore.

---

## Core Safety Invariants

1. **Process & Lock Guard:** Mutations abort if `Lightroom.exe` is running or `.lrcat.lock` exists.
2. **SQLite Integrity & Compaction:** Every snapshot runs `PRAGMA integrity_check` and compacts via `VACUUM INTO` / backup API. Every `.lrcat` root remap creates a pre-remap safety backup, executes inside `BEGIN IMMEDIATE`, and verifies pre/post `PRAGMA integrity_check`.
3. **Multi-Root `.lrcat` Matching:** Match `AgLibraryRootFolder.absolutePath` via case-insensitive forward-slash prefix matching; never assume `AgLibraryRootFolder.name` is unique (Lightroom often creates multiple rows named `"raw"` with `pathFromRoot = ""`).
4. **Batched SMB Directory Scans:** Always inspect NAS directories with a single `fs::read_dir()` per directory rather than per-file `fs::metadata()` / `Path::is_file()` loops.
5. **Typed IPC & Zero Drift:** Rust `#[derive(TS)]` DTOs in `src-tauri/src/models/` generate `src/types/generated/*.ts` and are enforced in `ts_bindings_tests.rs`.
6. **Strict CSP & Theme Tokens:** `script-src 'self'` (no inline `<script>` in `index.html`); UI uses semantic `lohff-ui-kit` tokens (`bg-background`, `bg-card`, `text-foreground`, etc.).
