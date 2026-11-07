# Lightroom Catalog Manager Workspace Rules

## Build & Publishing Invariant

For every successful production or release build of this project, you **MUST** publish the resulting executable to the destination directory:
`Z:\Tools\lightroom-catalog-manager`

### Requirements
1. **Automated Publishing:** Run the build and publish workflow via:
   ```bash
   npm run build
   ```
   or
   ```bash
   node scripts/publish.mjs
   ```
   (or `.\publish.ps1` via PowerShell).
2. **Versioned Executable Naming:** The published executable filename **MUST** adhere to:
   ```text
   lightroom-catalog-manager_<MAJOR>.<MINOR>.<PATCH>.exe
   ```
   (derived directly from `version` in `package.json`).
3. **Availability & Fallbacks:** If `Z:\Tools\lightroom-catalog-manager` is inaccessible or disconnected, alert the user and fall back to `./published/` while preserving the versioned naming convention.
