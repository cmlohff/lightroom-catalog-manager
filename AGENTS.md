# Lightroom Catalog Manager Workspace Rules

## Build & Publishing Invariant

Whenever application code changes (Rust backend or React frontend) are completed and verified with tests, you **MUST** compile a release build and publish the resulting versioned executable to the destination directory (unless the user explicitly asks to skip building/publishing):
`C:\Users\cmloh\My Drive\Software\lightroom-catalog-manager`

### Requirements
1. **Local Build vs. Release Publishing:**
   - Pure local build (no version bump, no publishing): `npm.cmd run build` (runs `build:frontend` + `npx tauri build --no-bundle`).
   - Automated release & publish (runs verification gate, bumps version across manifests, compiles standalone `.exe`, publishes it, and clears older release binaries from the destination directory):
     ```powershell
     node scripts/publish.mjs --out "C:\Users\cmloh\My Drive\Software\lightroom-catalog-manager"
     ```
     *(Or set `$env:LCM_PUBLISH_DIR = "C:\Users\cmloh\My Drive\Software\lightroom-catalog-manager"` and run `npm.cmd run release` / `npm.cmd run release:minor` / `.\scripts\publish.ps1`.)*
2. **Versioned Executable Naming & Semantic Bumping:** The published executable filename **MUST** adhere to:
   ```text
   lightroom-catalog-manager_<MAJOR>.<MINOR>.<PATCH>.exe
   ```
   (synchronized across `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml`).
   - **Patch (`--patch` or default):** Bump `PATCH` for bug fixes, data safety checks, integrity guards, and maintenance.
   - **Minor (`--minor`):** Bump `MINOR` when adding new features, extra drawer tools, settings, or backward-compatible capabilities.
   - **Major (`--major`):** Bump `MAJOR` for architectural rewrites, breaking schema shifts, or major fundamental changes to what the application does.
3. **Clear Older Releases:** After copying the new versioned executable, `scripts/publish.mjs` automatically deletes any older `lightroom-catalog-manager_*.exe` (and older installer `.exe`/`.msi`) files in the target release directory so only the latest release remains.
4. **Availability & Fallbacks:** If `C:\Users\cmloh\My Drive\Software\lightroom-catalog-manager` is inaccessible or disconnected, alert the user and fall back to `./published/` while preserving the versioned naming convention.

## Verification & Codebase Invariants

Before publishing a release, run the unified verification gate and confirm it passes with zero errors/warnings (`scripts/publish.mjs` invokes this automatically and fails fast if the Git working tree is dirty unless `--allow-dirty` is passed):
```powershell
npm.cmd run verify
```
`verify.mjs` runs `tsc --noEmit`, Biome lint/format, Vitest, `cargo test` (including `ts-rs` DTO drift & registration checks), `cargo clippy --all-targets -- -D warnings`, and static hygiene/budget checks. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the living architecture reference.

When modifying `.lrcat` SQLite mutations (`core/media/remap.rs`, `inspector.rs`), `archiver`, or `restorer`, also run the opt-in real-catalog smoke test against a disposable clone of a real Lightroom Classic catalog (never hardcode the path in repo files):
```powershell
$env:LCM_SMOKE_CATALOG = "<path-to-test-catalog-or-lrcat>"
cargo test --manifest-path src-tauri/Cargo.toml --test real_catalog_smoke -- --ignored --nocapture
```

### Guardrails
1. **No Hardcoded Personal Paths:** Do not hardcode machine-specific paths (e.g., `C:\Users\cmloh\...`, `C:\Lightroom Catalogs`, `Z:\Photos\...`) in application code, defaults, or `scripts/publish.*`. Pass the Google Drive release path via `--out` or `LCM_PUBLISH_DIR` at publish time.
2. **Semantic `lohff-ui-kit` Theme Tokens:** Use Tailwind v4 semantic tokens bridged from `lohff-ui-kit` (`bg-background`, `bg-card`, `text-foreground`, `text-muted-foreground`, `border-border`, `bg-positive`, `var(--ui-*)`, and primitives in `src/components/ui/*`) rather than hardcoded dark-only classes (e.g., `text-white` on card surfaces) so all themes and Dark/Light Mode remain legible.
3. **Strict CSP Compatibility:** `src-tauri/tauri.conf.json` enforces `script-src 'self'`. Never add inline `<script>` blocks to `index.html`; run startup logic (such as theme hydration) in `src/main.tsx`.
4. **Batch SMB Directory Scans (`fs::read_dir`):** Never call `Path::is_file()` or `fs::metadata()` in a per-file loop over NAS SMB paths. Batch folder inspection with a single `fs::read_dir()` per directory so Windows SMB returns filenames, sizes, and modified times inline without per-file network round-trips.
5. **Lightroom `.lrcat` Multi-Root & Safety Rules:** Lightroom frequently creates one `AgLibraryRootFolder` row per imported shoot folder (often sharing `name = "raw"` and `pathFromRoot = ""`). Match `AgLibraryRootFolder.absolutePath` using case-insensitive, forward-slash prefix matching and display relative paths from the configured photo root. Perform all `.lrcat` writes inside a `BEGIN IMMEDIATE` transaction with a pre-remap safety backup and pre/post `PRAGMA integrity_check`. When staging only a subset of folders under a shared `AgLibraryRootFolder`, never rewrite the shared root in place—split/create a target `AgLibraryRootFolder` and move only `only_folder_ids`. Never swallow SQLite `COUNT(*)` or rollback errors, and remove stray `-wal`/`-shm`/`-journal` sidecars before restoring a backup on rollback.
6. **Radix UI, Biome & `ts-rs` Conventions:** Pair Radix `<Checkbox id="..." />` with `<Label htmlFor="...">` (never wrap `<Checkbox>` inside a bare `<label>`, which fails Biome's `noLabelWithoutControl`). Whenever Rust `#[derive(TS)]` DTOs change, register any new DTO in `src-tauri/tests/ts_bindings_tests.rs` (enforced by `test_all_ts_derived_models_are_registered`) and regenerate bindings with `$env:UPDATE_TS_BINDINGS="1"; cargo test --manifest-path src-tauri/Cargo.toml --test ts_bindings_tests`.
7. **Rust `unwrap_used` & Typed Option Structs:** `src-tauri/src/lib.rs` denies `clippy::unwrap_used` in production code and `scripts/verify.mjs` enforces `MAX_TOO_MANY_ARGS_ALLOWS = 0`. Use poison-safe mutex handling (`.unwrap_or_else(|e| e.into_inner())`) and typed `*Options<'a>` structs instead of `.unwrap()` or `#[allow(clippy::too_many_arguments)]`.
8. **Unified Streaming IPC & Doc Sync:** All streaming/cancellable Tauri commands must use `on_progress: Channel<ProgressEvent>` in Rust (`onProgress` in `src/services/ipc.ts`)—never `on_event`. `scripts/verify.mjs` enforces that every `invoke("...")` in `src/services/ipc.ts` is registered in `src-tauri/src/lib.rs` and that vendored `lohff-ui-kit` versions match `VENDOR.md`. When adding a new command module in `src-tauri/src/lib.rs`, document it in `docs/ARCHITECTURE.md` and `README.md`. Ignore `docs/archive/` during routine implementation searches (it holds historical v1.0 specs only).
9. **Frontend Domain Decomposition & Vitest jsdom Mocking:** Decompose complex modals and cards into container-agnostic domain folders (`src/components/<domain>/`) separating `<Dialog>` shells from inner views, keeping source files within the per-language soft budgets checked by `verify.mjs` (450 lines for TS/TSX, 600 lines for Rust). When testing `App` or components that render `@number-flow/react` in jsdom, mock `@number-flow/react` (`vi.mock("@number-flow/react", () => ({ default: ({ value }: { value: number }) => <span>{value}</span> }))`) to avoid jsdom custom-element `willUpdate()` crashes.
10. **Hard Gates vs. Soft Budgets:** Keep hard failures in `verify.mjs` and CI strictly for objective correctness/drift; keep subjective structural thresholds (file line counts, doc-sync reminders) as non-blocking `[WARN]` outputs.
11. **Settings, Retention & Check-In Atomicity:** Always write `settings.json` via `write_json_atomic` and clamp `retention_count >= 1`, `presets_retention_count >= 1`, `media_transfer_workers` (`1..=8`), and `zstd_compression_level` (`1..=22`) via `sanitize_settings`. Never overwrite `settings.json` on transient read/parse failure (returning in-memory defaults preserves `machine_id` and active checkout lease ownership). During check-in, validate NAS lease ownership and `CONFLICT_DETECTED` *before* mutating local `.lrcat` roots or returning RAWs.
12. **Command Layer & Frontend Modal Invariants:** Keep shared Rust helpers (`normalize_windows_path`, `post_snapshot_housekeeping`, `resolve_catalog_stem_for_guard`) in `core/`—never import across sibling `commands/*.rs` modules. In React, wire `onRunningChange` into every modal/drawer that runs async mutations (including delete/save/release actions) so the global `Escape` handler cannot unmount it mid-IPC; prefer light typed prop grouping (`CatalogActions`, `{ media, presets, actions }`) over React Context.

## Git Repository Synchronization

Anytime code or file changes are made, tested, built/published (for app code changes), and finalized, all changes—including the synchronized version bump manifests—**MUST** be committed and pushed to the remote GitHub repository (`https://github.com/cmlohff/lightroom-catalog-manager.git`) to keep the remote branch continuously in sync.
