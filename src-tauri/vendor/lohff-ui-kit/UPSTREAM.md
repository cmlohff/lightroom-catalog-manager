# Vendored `lohff-ui-kit` (Rust)

- **Upstream Repository:** `https://github.com/cmlohff/lohff-ui-kit`
- **Source Subdirectory:** `targets/rust/`
- **Pinned Commit (SHA-256):** `52b1a5b5031d94b30b99e97a8640b189eb86f0bb686914d865f23a58a0723a1c`
- **Crate Version:** `0.5.0`

## Why Vendored?

Cargo (including 1.99.1) cannot fetch SHA-256 Git dependencies directly: `libgit2` rejects `unknown remote object format 'sha256'`, and even with `net.git-fetch-with-cli = true` Cargo initializes its bare cache repository as SHA-1 (`fatal: mismatched algorithms: client sha1; server sha256`).

Vendoring this zero-dependency generated crate mirrors `src/styles/ui-kit/` and keeps builds fully self-contained across machines, CI, and public contributors (no access to the upstream repository is required to build or test this project). Licensed under the MIT License (see `LICENSE` in this directory). To update, copy `targets/rust/{Cargo.toml,README.md,src/lib.rs}` from the latest `lohff-ui-kit` commit and update the commit hash above.
