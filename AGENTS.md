# Lightroom Catalog Manager Workspace Rules

## Build & Publishing Invariant

Whenever application code changes (Rust backend or React frontend) are completed and verified with tests, you **MUST** compile a release build and publish the resulting versioned executable to the destination directory (unless the user explicitly asks to skip building/publishing):
`C:\Users\cmloh\My Drive\Software\lightroom-catalog-manager`

### Requirements
1. **Automated Publishing:** Run the build and publish workflow (which bumps the version across manifests, compiles the standalone `.exe`, publishes it, and clears older release binaries from the destination directory) via:
   ```bash
   node scripts/publish.mjs --out "C:\Users\cmloh\My Drive\Software\lightroom-catalog-manager"
   ```
   *(Or set `LCM_PUBLISH_DIR="C:\Users\cmloh\My Drive\Software\lightroom-catalog-manager"` and run `npm.cmd run build` / `npm.cmd run build:minor` / `.\scripts\publish.ps1`.)*
2. **Versioned Executable Naming & Semantic Bumping:** The published executable filename **MUST** adhere to:
   ```text
   lightroom-catalog-manager_<MAJOR>.<MINOR>.<PATCH>.exe
   ```
   (synchronized across `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml`).
   - **Patch (`--patch` or default):** Bump `PATCH` for bug fixes, data safety checks, integrity guards, and maintenance.
   - **Minor (`--minor`):** Bump `MINOR` when adding new features, extra drawer tools, settings, or backward-compatible capabilities.
   - **Major (`--major`):** Bump `MAJOR` for architectural rewrites, breaking schema shifts, or major fundamental changes to what the application does.
3. **Clear Older Releases:** After copying the new versioned executable, `scripts/publish.mjs` automatically deletes any older `lightroom-catalog-manager_*.exe` (and older installer `.exe`/`.msi`) files in the target release directory so only the latest release remains.
4. **Availability & Fallbacks:** If `C:\Users\cmloh\My Drive\Software\lightroom-catalog-manager` is inaccessible or disconnected, alert the user and fall back to `./published/` while preserving the versioned naming convention.

## Git Repository Synchronization

Anytime code or file changes are made, tested, built/published (for app code changes), and finalized, all changes—including the synchronized version bump manifests—**MUST** be committed and pushed to the remote GitHub repository (`https://github.com/cmlohff/lightroom-catalog-manager.git`) to keep the remote branch continuously in sync.
