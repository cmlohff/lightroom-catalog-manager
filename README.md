# Lightroom Catalog Manager

[![Tauri v2](https://img.shields.io/badge/Tauri-v2-blue.svg)](https://v2.tauri.app/)
[![Rust](https://img.shields.io/badge/Rust-1.80+-orange.svg)](https://www.rust-lang.org/)
[![React](https://img.shields.io/badge/React-18-61dafb.svg)](https://react.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-v3-38bdf8.svg)](https://tailwindcss.com/)

An on-demand desktop companion built with **Tauri v2** and **Rust** to protect Adobe Lightroom Classic catalogs from database corruption, storage exhaustion, and data loss.

---

## Key Features & Safety Invariants

* **Preview Cache Exclusion (Saves 85–95% Storage):** Captures strictly the core database (`.lrcat`), develop/AI masking engine (`.lrcat-data`), and user presets (`Lightroom Settings/`), while explicitly excluding hundreds of gigabytes of rebuildable image preview caches (`*.lrdata`).
* **SQLite Integrity Diagnostics & Compaction:** Verifies database health via `PRAGMA integrity_check;` before committing any archive. Leverages SQLite's native `VACUUM INTO` / `rusqlite::backup` API to checkpoint uncommitted WAL journals, defragment pages, and output a 100% consistent database.
* **Decoupled Two-Phase Archival:** Compresses the local archive to `<CatalogDir>/Backups/` first and verifies the cryptographic BLAKE3 checksum. Only then is the archive copied to your configured NAS SMB share (mapped drive or UNC path `\\server\share\...`). If the network disconnects or stalls, the local backup remains safely committed.
* **Surgical In-Place Quarantine Restoration:** Restoring a backup renames *only* the live database files (`.lrcat` and `.lrcat-data`) in place to `*.quarantined_<timestamp>`. The catalog folder and all existing `Previews.lrdata` caches remain completely untouched, eliminating days of thumbnail re-rendering.
* **Deterministic Filename Retention:** Pruning parses creation timestamps directly from deterministic archive filenames (`<CatalogName>_backup_YYYY-MM-DD_HHMMSS.tar.zst`), avoiding network round-trip overhead across SMB.
* **AdGuard Home-Inspired UI:** Dark-mode infrastructure dashboard aesthetic with high-contrast health status badges (amber pill when Lightroom is running, emerald pill when healthy/connected, red alert when target is offline).

---

## Project Structure

```text
lightroom-catalog-manager/
├── src-tauri/                       # Rust Backend (Tauri v2)
│   ├── capabilities/                # Window permission configuration
│   │   └── default.json
│   ├── src/
│   │   ├── commands/                # Tauri IPC endpoints
│   │   │   ├── catalog_commands.rs  # Scanning & environment checks
│   │   │   └── backup_commands.rs   # Snapshot, restore & retention IPC
│   │   ├── core/                    # Core system engines
│   │   │   ├── archiver.rs          # Decoupled streaming tar.zst pipeline
│   │   │   ├── config.rs            # Settings persistence (%APPDATA%)
│   │   │   ├── integrity.rs         # SQLite PRAGMA check & VACUUM INTO
│   │   │   ├── process.rs           # Windows process & lockfile detector
│   │   │   ├── restorer.rs          # Surgical in-place quarantine restorer
│   │   │   ├── retention.rs         # Deterministic timestamp pruning
│   │   │   └── scanner.rs           # Catalog discovery & cache measurement
│   │   ├── models.rs                # Shared Data Transfer Objects (DTOs)
│   │   ├── lib.rs                   # App initialization & IPC registration
│   │   └── main.rs                  # Windows entrypoint
│   └── tests/                       # Rust integration tests
│       ├── archiver_tests.rs
│       ├── integrity_tests.rs
│       └── retention_tests.rs
├── src/                             # Frontend (React 18 + TypeScript + Tailwind)
│   ├── components/
│   │   ├── TopBar.tsx               # Environment badges & theme toggle
│   │   ├── CatalogCard.tsx          # Catalog card with metrics & triggers
│   │   ├── CatalogGrid.tsx          # Responsive grid with search filter
│   │   ├── SnapshotModal.tsx        # Real-time progress bar & stepper
│   │   ├── RestoreModal.tsx         # Guided recovery stepper
│   │   ├── BackupsDrawer.tsx        # Backup history & quarantine cleanup
│   │   └── SettingsModal.tsx        # Directory & retention configuration
│   ├── services/
│   │   └── ipc.ts                   # Type-safe Tauri IPC wrapper
│   ├── styles/
│   │   └── globals.css              # Dark/light theme design tokens
│   ├── types/
│   │   └── index.ts                 # TypeScript interfaces
│   ├── App.tsx                      # Main application shell
│   └── main.tsx                     # React DOM root
├── docs/designs/
│   └── lightroom_catalog_manager.md # Full technical design document
├── package.json
└── vite.config.ts
```

---

## Development & Testing

### Prerequisites
* **Node.js:** v18+ (tested on v26+)
* **Rust:** 1.80+ (tested on 1.99+)
* **C++ Build Tools:** Visual Studio Build Tools with MSVC on Windows

### Build & Run
```bash
# 1. Install frontend dependencies
npm install

# 2. Run in development mode (starts Vite + Tauri desktop window)
npm run tauri dev

# 3. Run full Rust integration test suite
cargo test --manifest-path src-tauri/Cargo.toml

# 4. Build standalone executable and publish (defaults to ./published/; override via LCM_PUBLISH_DIR or --out)
npm run build
# or
node scripts/publish.mjs --out "D:\Releases\lightroom-catalog-manager"
# or via PowerShell
.\scripts\publish.ps1 -Out "D:\Releases\lightroom-catalog-manager"
```

---

## License

This project is licensed under the [MIT License](LICENSE).  
Copyright © 2026 Christopher Lohff. All rights reserved.
