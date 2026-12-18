# Lightroom Catalog Manager Workspace Rules

## Build & Publishing Invariant

Whenever application code changes (Rust backend or React frontend) are completed and verified with tests, you **MUST** compile a release build and publish the resulting versioned executable to the destination directory (unless the user explicitly asks to skip building/publishing):
`C:\Users\cmloh\My Drive\Software\lightroom-catalog-manager`

### Requirements
1. **Automated Publishing:** Run the build and publish workflow (which bumps the version across manifests, compiles the standalone `.exe`, and publishes it) via:
   ```bash
   npm run build
   ```
   *(On Windows PowerShell 5.1, invoke `npm.cmd run build`.)*
   or
   ```bash
   node scripts/publish.mjs
   ```
   (or `.\scripts\publish.ps1` via PowerShell).
2. **Versioned Executable Naming & Semantic Bumping:** The published executable filename **MUST** adhere to:
   ```text
   lightroom-catalog-manager_<MAJOR>.<MINOR>.<PATCH>.exe
   ```
   (synchronized across `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml`).
   - **Patch (`npm run build:patch` or default `npm run build`):** Bump `PATCH` for bug fixes, data safety checks, integrity guards, and maintenance.
   - **Minor (`npm run build:minor`):** Bump `MINOR` when adding new features, extra drawer tools, settings, or backward-compatible capabilities.
   - **Major (`npm run build:major`):** Bump `MAJOR` for architectural rewrites, breaking schema shifts, or major fundamental changes to what the application does.
3. **Availability & Fallbacks:** If `C:\Users\cmloh\My Drive\Software\lightroom-catalog-manager` is inaccessible or disconnected, alert the user and fall back to `./published/` while preserving the versioned naming convention.

## Git Repository Synchronization

Anytime code or file changes are made, tested, built/published (for app code changes), and finalized, all changes—including the synchronized version bump manifests—**MUST** be committed and pushed to the remote GitHub repository (`https://github.com/cmlohff/lightroom-catalog-manager.git`) to keep the remote branch continuously in sync.
