# Contributing to Lightroom Catalog Manager

Thank you for your interest in contributing to **Lightroom Catalog Manager**!

## Prerequisites

- **Windows 10 / 11** with Visual Studio Build Tools (MSVC C++ toolchain)
- **Node.js 20+** (24 LTS recommended)
- **Rust 1.80+** (stable toolchain with `clippy` and `rustfmt`)

## Local Development

```powershell
npm.cmd install
npm.cmd run tauri dev
```

*(On Windows PowerShell 5.1, use `npm.cmd` and `npx.cmd` if `.ps1` script execution is restricted.)*

## Verification Gate

Before opening a pull request, run the unified verification suite and confirm it passes with zero errors or warnings:

```powershell
npm.cmd run verify
```

This runs:
- TypeScript typecheck (`tsc --noEmit`)
- Biome lint & format check (`npm.cmd run lint`)
- Frontend unit & component tests (`Vitest`)
- Rust unit & integration tests (`cargo test`, including `ts-rs` DTO drift checks)
- Clippy with warnings denied (`cargo clippy --all-targets -- -D warnings`)
- Static IPC and guardrail checks

### Regenerating TypeScript DTO Bindings

If you modify any Rust `#[derive(TS)]` struct or enum in `src-tauri/src/models/`, register any new types in `src-tauri/tests/ts_bindings_tests.rs` and regenerate `src/types/generated/`:

```powershell
$env:UPDATE_TS_BINDINGS = "1"
cargo test --manifest-path src-tauri/Cargo.toml --test ts_bindings_tests
```

### Real-Catalog Smoke Test (Optional)

When modifying `.lrcat` SQLite logic (`core/media/remap.rs`, `inspector.rs`), `archiver`, or `restorer`, run the opt-in smoke test against a **disposable copy** of a Lightroom Classic catalog:

```powershell
$env:LCM_SMOKE_CATALOG = "<path-to-disposable-catalog-or-lrcat>"
cargo test --manifest-path src-tauri/Cargo.toml --test real_catalog_smoke -- --ignored --nocapture
```

## Architecture & Safety Invariants

Please read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) before making non-trivial changes. In particular:
- Never mutate a `.lrcat` file without verifying Lightroom Classic is closed and no `.lrcat.lock` exists.
- All `.lrcat` SQLite writes must run inside a `BEGIN IMMEDIATE` transaction with a pre-remap backup and pre/post `PRAGMA integrity_check`.
- Never hardcode machine-specific paths in code, defaults, or scripts.
- Keep pull requests focused and include unit/integration tests for new behavior or bug fixes.
