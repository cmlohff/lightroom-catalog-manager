<div align="center">
  <img src="public/icon.svg" alt="Lightroom Catalog Manager" width="84" height="84" />
  <h1>Lightroom Catalog Manager</h1>
  <p>A fast, on-demand desktop companion for backing up, restoring, and syncing Adobe Lightroom Classic catalogs across machines and NAS storage.</p>

  <p>
    <a href="https://github.com/cmlohff/lightroom-catalog-manager/releases/latest"><img src="https://img.shields.io/github/v/release/cmlohff/lightroom-catalog-manager?label=Release&color=2ea043" alt="Latest Release" /></a>
    <a href="https://github.com/cmlohff/lightroom-catalog-manager/actions/workflows/frontend-ci.yml"><img src="https://github.com/cmlohff/lightroom-catalog-manager/actions/workflows/frontend-ci.yml/badge.svg" alt="Frontend CI" /></a>
    <a href="https://github.com/cmlohff/lightroom-catalog-manager/actions/workflows/rust-ci.yml"><img src="https://github.com/cmlohff/lightroom-catalog-manager/actions/workflows/rust-ci.yml/badge.svg" alt="Rust CI" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="MIT License" /></a>
  </p>
  <p>
    <a href="https://v2.tauri.app/"><img src="https://img.shields.io/badge/Tauri-v2-blue.svg" alt="Tauri v2" /></a>
    <a href="https://www.rust-lang.org/"><img src="https://img.shields.io/badge/Rust-1.80+-orange.svg" alt="Rust 1.80+" /></a>
    <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-19-61dafb.svg" alt="React 19" /></a>
    <a href="https://tailwindcss.com/"><img src="https://img.shields.io/badge/Tailwind-v4-38bdf8.svg" alt="Tailwind CSS v4" /></a>
  </p>
</div>

Lightroom Classic catalogs are precious, fragile, and awkward to move between a desktop workstation and a travel laptop. Built-in backups can be slow, preview caches eat gigabytes of space, and juggling catalogs across machines risks accidental overwrites.

**Lightroom Catalog Manager** is a lightweight desktop app built with Tauri, Rust, and React that gives you verified catalog backups, safe in-place recovery, multi-machine check-out/check-in, travel RAW staging, and global preset sync in one place.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dashboard-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/dashboard-light.png" />
    <img src="docs/screenshots/dashboard-dark.png" alt="Lightroom Catalog Manager Dashboard" width="900" />
  </picture>
</p>

> [!NOTE]
> Lightroom Catalog Manager is **on-demand by default** with zero background footprint. An optional **System Tray Mode** can be enabled in **Settings → Tray** for close-to-tray, Start with Windows, and **nudge-only** notifications when Lightroom closes or your NAS reconnects—it never modifies catalogs or files automatically in the background. Before modifying any catalog, it verifies that Lightroom Classic is closed and no lock files are active.

## Download & Install (Windows)

Download the latest release from **[GitHub Releases](https://github.com/cmlohff/lightroom-catalog-manager/releases/latest)**:

- **Windows Installer (Recommended):** `Lightroom.Catalog.Manager_<version>_x64-setup.exe` — NSIS installer supporting both per-user (no admin prompt) and all-users (`C:\Program Files`) installation, Start Menu shortcut, and verified in-app auto-updates.
- **Standalone Executable:** `lightroom-catalog-manager_<version>.exe` — Single-file binary for zero-install use.
- **Checksums:** Verify your download against `SHA256SUMS.txt` attached to each release:
  ```powershell
  Get-FileHash .\Lightroom*.exe -Algorithm SHA256
  ```

> [!NOTE]
> **Windows SmartScreen:** Releases are not yet Authenticode-signed, so Windows Defender SmartScreen may display *"Windows protected your PC"* on first launch. Click **More info → Run anyway** after verifying the SHA-256 checksum if desired.

## Features

- **Lean, verified backups** — Captures your `.lrcat` database, `.lrcat-data` AI/develop data, and local `Lightroom Settings/` while excluding rebuildable `*.lrdata` preview caches (typically 85–95% smaller). Every snapshot checks SQLite integrity, compacts the catalog, compresses with Zstandard, and verifies a BLAKE3 checksum.
- **Local-first NAS replication** — Commits and verifies backups locally first, then replicates them to your NAS (mapped drive or UNC path). If your network drops mid-transfer, the local backup remains intact and can be pushed to the NAS later.
- **Safe in-place restore** — Restoring a backup moves only the live database files aside into a timestamped quarantine, leaving your preview caches untouched so Lightroom doesn't have to regenerate them.
- **Multi-machine check-out & check-in** — Move a catalog cleanly between your desktop and laptop using a shared NAS lease, with divergence conflict detection, optional Smart Previews travel bundling, pull check-in, and force-release recovery.
- **Travel RAW staging & path remapping** — Inspect which shoot folders a catalog uses, copy selected RAW folders from your NAS to an external SSD before a trip, sync new or edited RAWs and `.xmp` sidecars back when you return, and safely remap catalog folder paths between NAS and SSD.
- **Global presets 3-way sync** — Compare, push, and pull CameraRaw and Lightroom presets across machines with conflict preservation, machine preference backups, and local rollback snapshots.
- **Automatic retention** — Prunes older local and NAS archives automatically based on your configured retention limit.
- **Dark & light themes** — Includes curated themes (`darkroom`, `charcoal`, `antigravity`, and `neutral`) with native window chrome integration.
- **Verified in-app updates** — Checks GitHub Releases on startup (opt-out in Settings) and verifies cryptographic signatures before installing; never interrupts an active backup or sync operation.
- **Opt-in System Tray Mode** — Off by default; enable in **Settings → Tray** for single-instance focus, close-to-tray with operation-guarded Quit, optional Start with Windows (minimized), and read-only Windows toast reminders when Lightroom Classic closes or your NAS reconnects with pending work.

## Workflows at a Glance

| Workflow | What it does |
| :--- | :--- |
| **Snapshot** | Checks catalog health, compacts the database, creates a verified `.tar.zst` archive locally, replicates to your NAS, and prunes old backups. |
| **Restore** | Quarantines the current `.lrcat` and `.lrcat-data` files in place and extracts the selected backup without touching preview caches. |
| **Check-Out / Check-In** | Claims an exclusive lease on the NAS for the current machine, optionally bundles Smart Previews for travel, and checks the updated catalog back in when you're done. |
| **Travel Media** | Copies chosen RAW shoot folders between your NAS and an external SSD and updates the catalog's folder links inside a verified, backed-up database transaction. |
| **Global Presets** | Runs a 3-way diff between your machine and the NAS so you can merge preset changes without losing edits on either side. |

## Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/travel-media-dark.png" alt="Travel RAWs & Path Remapping" /><br />
      <sub><b>Travel RAWs &amp; Path Remapping</b> — Stage shoot folders to an external SSD and remap catalog paths safely</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/presets-sync-dark.png" alt="Global Presets 3-Way Sync" /><br />
      <sub><b>Global Presets 3-Way Sync</b> — Inspect, merge, and push Camera Raw &amp; Lightroom presets across machines</sub>
    </td>
  </tr>
</table>

<details>
<summary>View Light Mode dashboard</summary>
<br />
<p align="center">
  <img src="docs/screenshots/dashboard-light.png" alt="Lightroom Catalog Manager Light Mode" width="900" />
</p>
</details>

## Getting Started

### Prerequisites

- **Windows** (with Visual Studio Build Tools / MSVC)
- **Node.js** 20+
- **Rust** 1.80+

### Run in Development

```powershell
npm.cmd install
npm.cmd run tauri dev
```

> [!TIP]
> On Windows PowerShell 5.1, use `npm.cmd` and `npx.cmd` if your execution policy blocks `.ps1` shims.

### Verify & Build

Run the full verification suite (TypeScript typecheck, Biome lint/format, Vitest, Cargo tests, and Clippy):

```powershell
npm.cmd run verify
```

Build a standalone local executable without bumping the version:

```powershell
npm.cmd run build
```

Cut a versioned release and publish the standalone `.exe` to a target folder:

```powershell
node scripts/publish.mjs --patch --out "D:\Releases\lightroom-catalog-manager"
```

You can also use the PowerShell wrapper:

```powershell
.\scripts\publish.ps1 -Out "D:\Releases\lightroom-catalog-manager" -Bump patch
```

## Architecture, Contributing & Security

- **Architecture & Internals:** See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the project layout, on-disk state files, Tauri IPC command modules, and database safety invariants.
- **Contributing:** See [CONTRIBUTING.md](CONTRIBUTING.md) for development setup and verification gates.
- **Security & Data Safety:** See [SECURITY.md](SECURITY.md) for vulnerability reporting and catalog backup guidance.
- **License:** [MIT License](LICENSE) — see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for bundled font and dependency attributions.
