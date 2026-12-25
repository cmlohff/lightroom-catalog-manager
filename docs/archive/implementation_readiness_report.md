# Implementation Readiness Review Report: Stage 9

**Target:** `docs/designs/lightroom_catalog_manager.md` (`Lines 373..455`)
**Standards Applied:** `implementation-readiness-standard` across `egm-implementation-readiness` and `egm-codebase-details`

---

## Reviewer Status

| Reviewer | Status |
| :--- | :--- |
| `egm-implementation-readiness` | completed |
| `egm-codebase-details` | completed |
| `egm-style` | completed |

---

## Severity Breakdown
* 🔴 **Blocker**: 1
* 🟡 **Major**: 5
* 🟢 **Nit**: 3
* **Total Findings**: 9

---

## Prioritized Findings (Blockers -> Major -> Nits)

### 1. Missing Tauri v2 Capabilities and Permissions Configuration - Severity: Blocker
* **Reviewer Lens:** `egm-implementation-readiness` / `egm-codebase-details`
* **Affected Scope:** Lines 385, 397–400 (`src-tauri/tauri.conf.json`, `src-tauri/src/main.rs`)
* **Discrepancy Description**: Tauri v2 enforces a mandatory capabilities and permissions system (typically located under `src-tauri/capabilities/default.json`). In Tauri v2, IPC commands and plugin APIs cannot be called by the frontend WebView unless explicitly enabled in a capability file. The File Enumeration table lists `src-tauri/tauri.conf.json` but omits the capability file entirely.
* **Rationale & Recommendation**: Without defining `src-tauri/capabilities/default.json` and attaching it to the application window, all `invoke()` calls (`scan_catalogs`, `create_snapshot`, etc.) will fail at runtime with authorization errors. Add `src-tauri/capabilities/default.json` to the File Enumeration table and Step 1/Step 3 in the implementation plan.

---

### 2. Omission of `tauri-plugin-shell` in `src-tauri/Cargo.toml` - Severity: Major
* **Reviewer Lens:** `egm-codebase-details`
* **Affected Scope:** Lines 384, 386 (`src-tauri/Cargo.toml`, `package.json`)
* **Discrepancy Description**: Line 386 includes `@tauri-apps/plugin-shell` in `package.json`, but Line 384 omits the corresponding backend crate `tauri-plugin-shell = "2.0"` in `src-tauri/Cargo.toml`.
* **Rationale & Recommendation**: In Tauri v2, official plugins require dual registration in both `package.json` (frontend bindings) and `Cargo.toml` (Rust plugin runtime), plus initialization in `main.rs` via `.plugin(tauri_plugin_shell::init())`. Add `tauri-plugin-shell = "2.0"` to Line 384 and specify its registration in `main.rs`. (Note: alternatively, if shell execution is unneeded as flagged by the comprehension review, remove `@tauri-apps/plugin-shell` completely from both packages).

---

### 3. Missing DTO Definitions in `src-tauri/src/models.rs` - Severity: Major
* **Reviewer Lens:** `egm-implementation-readiness`
* **Affected Scope:** Line 390 (`src-tauri/src/models.rs`) vs Section 5 (Lines 271, 291)
* **Discrepancy Description**: Line 390 enumerates `CatalogInfo`, `SnapshotRequest`, `SnapshotReport`, `RestoreRequest`, `RestoreReport`, `RetentionReport`, `EnvironmentStatus`, `ProgressEvent`, and `Manifest`. However, the IPC command signatures defined in Section 5 require `BackupTargetConfig` (for `create_snapshot`) and `PruneReport` (for `prune_backups`). Neither type is listed in `models.rs`.
* **Rationale & Recommendation**: An engineer implementing the backend will encounter missing types when compiling the command signatures in `commands/backup_commands.rs`. Add `BackupTargetConfig` and `PruneReport` to the models list in Line 390.

---

### 4. Integration Test Directory Misplacement (`tests/` vs `src-tauri/tests/`) - Severity: Major
* **Reviewer Lens:** `egm-codebase-details` / `egm-implementation-readiness`
* **Affected Scope:** Lines 413–415, Line 453 (`tests/*.rs`)
* **Discrepancy Description**: Integration tests are specified as `tests/integrity_tests.rs`, `tests/archiver_tests.rs`, and `tests/retention_tests.rs` at the project workspace root. However, the Rust crate lives under `src-tauri/`.
* **Rationale & Recommendation**: Cargo expects integration tests to reside in the `tests/` directory of the package defining `Cargo.toml` (`src-tauri/tests/`). Running `cargo test` from `src-tauri` will ignore tests at the project root unless a root-level workspace member configuration is explicitly wired. Relocate these paths to `src-tauri/tests/integrity_tests.rs`, `src-tauri/tests/archiver_tests.rs`, and `src-tauri/tests/retention_tests.rs`.

---

### 5. Windows Atomic Directory Swap & SQLite Handle Lock Sequence - Severity: Major
* **Reviewer Lens:** `egm-implementation-readiness`
* **Affected Scope:** Lines 395, 432 (`src-tauri/src/core/restorer.rs`)
* **Discrepancy Description**: The restoration pipeline specifies running `PRAGMA integrity_check;` on the extracted database in staging, followed by promoting staging to live via an atomic rename. On Windows NTFS, `std::fs::rename` will fail with an access violation or `ERROR_ALREADY_EXISTS` if open file handles (such as an active `rusqlite::Connection` or WAL lock) exist on staging files, or if the destination directory has lingering handles.
* **Rationale & Recommendation**: The plan must explicitly mandate closing/dropping the `rusqlite::Connection` before invoking directory rename operations, and document the Windows-specific directory replacement sequence (or rollback steps if directory locks prevent live promotion).

---

### 6. Missing Application Settings Persistence Mechanism - Severity: Major
* **Reviewer Lens:** `egm-implementation-readiness` / `egm-codebase-details`
* **Affected Scope:** Lines 410, 411 (`SettingsModal.tsx`, `App.tsx`)
* **Discrepancy Description**: Line 410 describes `SettingsModal.tsx` allowing the user to configure custom scan paths, NAS target path, retention limit $N$, and zstd compression level. However, no persistence layer (e.g. `tauri-plugin-store`, or a Rust config manager saving to `%APPDATA%\LightroomCatalogManager\config.json`) is specified in the file table or step sequence.
* **Rationale & Recommendation**: Without a defined storage strategy for user preferences, settings will reset to hardcoded defaults every time the application is closed. Define a config storage mechanism (such as `src-tauri/src/core/config.rs` or `tauri-plugin-store`) in the plan.

---

### 7. Incomplete Dependency Enumeration in Step 1.2 - Severity: Nit
* **Reviewer Lens:** `egm-style`
* **Affected Scope:** Line 424 (Step 1.2) vs Line 384 (`src-tauri/Cargo.toml`)
* **Discrepancy Description**: Step 1.2 lists crates to populate in `Cargo.toml` as `rusqlite`, `zstd`, `tar`, `blake3`, `sysinfo`, `walkdir`, `chrono`, `serde`, but omits `tokio` and `serde_json`, which are both explicitly declared in Line 384.
* **Rationale & Recommendation**: Add `tokio` and `serde_json` to Step 1.2 to keep the step checklist synchronized with the file enumeration table.

---

### 8. Hardcoded Retention Limit $N=3$ in Step 2.4 - Severity: Nit
* **Reviewer Lens:** `egm-style`
* **Affected Scope:** Line 431 (Step 2.4) vs Lines 285, 410
* **Discrepancy Description**: Step 2.4 hardcodes "identification of expired candidates exceeding limit $N=3$", whereas the IPC command signature (`evaluate_retention(catalog_path, max_copies)`) and `SettingsModal.tsx` allow a user-configured limit.
* **Rationale & Recommendation**: Clarify that $N$ defaults to 3 but is parameterized via user settings and the `max_copies` IPC argument.

---

### 9. Frontend Channel Cleanup & Lifecycle Handling - Severity: Nit
* **Reviewer Lens:** `egm-codebase-details` / `egm-style`
* **Affected Scope:** Line 402 (`src/services/ipc.ts`), Lines 407, 408 (`SnapshotModal.tsx`, `RestoreModal.tsx`)
* **Discrepancy Description**: Tauri v2 streaming `Channel<ProgressEvent>` listeners in React require explicit unmount cleanup or abort cancellation to prevent state updates on unmounted components if the user closes the modal during transfer.
* **Rationale & Recommendation**: Note in `src/services/ipc.ts` that streaming channel handlers must support teardown and cancellation when modals unmount.
