# Lightroom Catalog Manager

[![Tauri v2](https://img.shields.io/badge/Tauri-v2-blue.svg)](https://v2.tauri.app/)
[![Rust](https://img.shields.io/badge/Rust-1.80+-orange.svg)](https://www.rust-lang.org/)
[![React](https://img.shields.io/badge/React-19-61dafb.svg)](https://react.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-v4-38bdf8.svg)](https://tailwindcss.com/)

An on-demand desktop companion built with **Tauri v2**, **Rust**, and **React 19** to protect Adobe Lightroom Classic catalogs from database corruption, storage exhaustion, and data loss—plus multi-machine check-out/check-in workflows and global presets 3-way sync.

---

## Key Features & Safety Invariants

* **Preview Cache Exclusion (Saves 85–95% Storage):** Captures strictly the core database (`.lrcat`), develop/AI masking engine (`.lrcat-data`), and local presets (`Lightroom Settings/`), while explicitly excluding rebuildable image preview caches (`*.lrdata`).
* **SQLite Integrity Diagnostics & Compaction:** Verifies database health via `PRAGMA integrity_check;` before committing any archive. Uses SQLite's native `VACUUM INTO` / `rusqlite::backup` API to checkpoint uncommitted WAL journals, defragment pages, and output a consistent database.
* **Decoupled Two-Phase Archival:** Compresses the local archive to `<CatalogDir>/Backups/` first and verifies its BLAKE3 checksum sidecar. Only then is the archive copied to your configured NAS SMB share (mapped drive or UNC path). If the network disconnects or stalls, the local backup remains committed and NAS replication can be pushed later.
* **Surgical In-Place Quarantine Restoration:** Restoring a backup renames *only* the live database files (`.lrcat` and `.lrcat-data`, plus WAL/SHM journals) in place to `*.quarantined_<timestamp>`. Existing `Previews.lrdata` caches remain untouched.
* **Multi-Machine Check-Out / Check-In & Travel Smart Previews:** Atomic NAS lease coordination between desktop and laptop, divergence conflict detection, optional Smart Previews travel bundling, pull check-in, and force-release recovery.
* **Global Presets Backup & 3-Way Sync:** Allowlisted CameraRaw/Lightroom presets diffing, push/pull merge with conflict sibling preservation, machine preference backups, and local rollback archives.
* **Travel RAW Sync & `.lrcat` Root Path Remapping:** Inspect `.lrcat` folder references, stage selected RAW shoot folders from NAS → external SSD (with optional "Copy RAWs only" pre-stage toggle and optional BLAKE3 verification), sync new/updated RAWs & `.xmp` sidecars back to NAS, and atomically remap `AgLibraryRootFolder` paths inside a `BEGIN IMMEDIATE` transaction with pre-remap backup and integrity verification.
* **Deterministic Filename Retention:** Parsing creation timestamps directly from deterministic archive filenames (`<CatalogName>_backup_YYYY-MM-DD_HHMMSS.tar.zst`), avoiding network round-trip overhead across SMB.
* **Curated `lohff-ui-kit` Themes:** Multiple dark/light themes (`darkroom`, `charcoal`, `antigravity`, `neutral`) with live preview, native window chrome sync, and `script-src 'self'` CSP compliance.

---

## Project Structure

```text
lightroom-catalog-manager/
├── scripts/                         # Build, verify, and publish tooling
│   ├── publish.mjs                  # Fail-fast version bump & release publisher
│   ├── publish.ps1                  # Thin PowerShell wrapper around publish.mjs
│   └── verify.mjs                   # Unified tsc + Biome + Vitest + Cargo verify gate
├── .github/workflows/
│   ├── frontend-ci.yml              # Ubuntu frontend CI (tsc, Biome, Vitest)
│   └── rust-ci.yml                  # Windows Rust CI (cargo test, ts-rs drift, clippy)
├── src-tauri/                       # Rust Backend (Tauri v2)
│   ├── capabilities/default.json    # Window permission configuration
│   ├── rustfmt.toml                 # Rust formatting defaults
│   ├── vendor/lohff-ui-kit/         # Vendored zero-dep Rust theme tokens crate (see VENDOR.md)
│   ├── src/
│   │   ├── commands/                # Tauri IPC endpoints
│   │   │   ├── backup_commands.rs   # Snapshot, push, restore, retention, quarantine
│   │   │   ├── catalog_commands.rs  # Scanning, env checks, settings, theme, logs
│   │   │   ├── checkout_commands.rs # Travel bundle, check-out/in, lease IPC
│   │   │   ├── media_commands.rs    # Travel RAW inspect, stage, return sync IPC
│   │   │   └── presets_commands.rs  # Global presets sync & rollback IPC
│   │   ├── core/                    # Core engines & utilities
│   │   │   ├── archiver.rs          # Streaming tar.zst snapshot & NAS replication
│   │   │   ├── checkout/            # Lease state machine, Smart Previews & workflows
│   │   │   ├── config.rs            # Settings persistence & migrations
│   │   │   ├── integrity.rs         # SQLite PRAGMA check, VACUUM INTO & RocksDB check
│   │   │   ├── io_utils.rs          # Shared HashingWriter, atomic writes & BLAKE3 helpers
│   │   │   ├── logging.rs           # Rotating tracing-appender logs
│   │   │   ├── media/               # .lrcat media inspector, transfer pool, remap & workflows
│   │   │   ├── platform.rs          # Isolated Win32 FFI (MoveFileExW, GetDiskFreeSpaceExW)
│   │   │   ├── presets/             # Allowlist, archive, 3-way diff, sync & rollback
│   │   │   ├── process.rs           # Adobe process & .lrcat.lock detector
│   │   │   ├── progress.rs          # Cancellable operation registry & progress I/O
│   │   │   ├── restorer.rs          # Surgical in-place quarantine restorer
│   │   │   ├── retention.rs         # Deterministic timestamp pruning
│   │   │   └── scanner.rs           # Catalog discovery & cache measurement
│   │   ├── models/                  # Domain-split DTOs with ts-rs derivation
│   │   ├── lib.rs                   # App initialization & IPC registration
│   │   └── main.rs                  # Windows entrypoint
│   └── tests/                       # Rust integration tests (incl. ts_bindings_tests.rs)
├── src/                             # Frontend (React 19 + TypeScript + Tailwind v4)
│   ├── __tests__/                   # Vitest + Testing Library component tests
│   ├── components/                  # Application views & modals
│   │   ├── ui/                      # lohff-ui-kit / Radix UI primitives
│   │   ├── backups/                 # BackupArchiveRow & QuarantineTab
│   │   ├── catalog/                 # CatalogCard, Banners, Metrics & Actions
│   │   ├── checkout/                # CheckoutModal, CheckinModal, Forms & Reports
│   │   ├── media/                   # TravelMediaModal, StageMediaTab & ReturnMediaTab
│   │   ├── presets/                 # PresetsSyncModal, SyncTab, RollbacksTab & ConflictList
│   │   ├── settings/                # SettingsModal, PathsTab, BackupTab, Appearance & Logs
│   │   ├── snapshot/                # SnapshotModal, OptionsForm & SuccessReport
│   │   ├── TopBar.tsx
│   │   ├── CatalogGrid.tsx
│   │   ├── RestoreModal.tsx
│   │   ├── BackupsDrawer.tsx
│   │   ├── PullCheckinModal.tsx
│   │   └── ForceReleaseModal.tsx
│   ├── hooks/                       # Shared hooks (useCancellableOperation)
│   ├── lib/                         # Theme, error formatting & utility helpers
│   ├── services/ipc.ts              # Type-safe Tauri IPC wrapper
│   ├── styles/
│   │   ├── globals.css
│   │   └── ui-kit/                  # Vendored lohff-ui-kit tokens, themes & OFL fonts
│   ├── types/
│   │   ├── generated/               # Auto-generated by ts-rs (drift-checked in cargo test)
│   │   └── index.ts                 # Re-exports generated DTOs + theme union types
│   ├── utils/format.ts
│   ├── App.tsx
│   └── main.tsx
├── docs/
│   ├── ARCHITECTURE.md              # Living architecture reference, state files & invariants
│   └── archive/                     # Historical v1.0 design spec, requirements & Goldfish reviews
├── package.json
├── tsconfig.json
├── vite.config.ts
└── vitest.config.ts
```

---

## Development, Testing & Release

### Prerequisites
* **Node.js:** v20+ (CI runs on v24; tested locally through v26+)
* **Rust:** 1.80+ (tested on 1.99+)
* **C++ Build Tools:** Visual Studio Build Tools with MSVC on Windows

### Commands
```powershell
# 1. Install frontend dependencies
npm.cmd install

# 2. Run in development mode (Vite + Tauri desktop window)
npm.cmd run tauri dev

# 3. Full verification gate (tsc + Biome + Vitest + cargo test + ts-rs drift + clippy)
npm.cmd run verify

# 4. Run individual checks
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
cargo test --manifest-path src-tauri/Cargo.toml

# 5. Pure local build (no version bump, no publishing)
npm.cmd run build

# 6. Release & publish (runs verify gate, bumps version, builds standalone .exe, publishes)
node scripts/publish.mjs --patch --out "D:\Releases\lightroom-catalog-manager"
# or via PowerShell wrapper
.\scripts\publish.ps1 -Out "D:\Releases\lightroom-catalog-manager" -Bump patch
```

*(On Windows PowerShell 5.1, use `npm.cmd` / `npx.cmd` when script execution policy blocks `.ps1` shims.)*

---

## License

This project is licensed under the [MIT License](LICENSE).  
Copyright © 2026 Christopher Lohff. All rights reserved.
