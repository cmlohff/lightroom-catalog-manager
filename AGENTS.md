# Lightroom Catalog Manager Workspace Rules

## Build & Publishing Invariant

For every successful production or release build of this project, you **MUST** publish the resulting executable to the destination directory:
`C:\Users\cmloh\My Drive\Software\lightroom-catalog-manager`

### Requirements
1. **Automated Publishing:** Run the build and publish workflow via:
   ```bash
   npm run build
   ```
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

Anytime code or file changes are made, tested, and finalized, they **MUST** be committed and pushed to the remote GitHub repository (`https://github.com/cmlohff/lightroom-catalog-manager.git`) to keep the remote branch continuously in sync.
