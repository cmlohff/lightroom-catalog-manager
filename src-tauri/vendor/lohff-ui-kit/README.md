# `lohff-ui-kit` — Rust Token Crate

Zero-dependency Rust crate auto-generated from `primitives/tokens/foundation.json` and `primitives/tokens/themes/*.json` by `scripts/build_rust.py`.

## Usage

Add as a path or git dependency in your `Cargo.toml`:
```toml
[dependencies]
lohff-ui-kit = { path = "../lohff-ui-kit/targets/rust" }
# or:
# lohff-ui-kit = { git = "https://github.com/cmlohff/lohff-ui-kit.git", tag = "v0.1.0" }
```

Use in Tauri native helpers, Slint, egui, ratatui, or GPUI:
```rust
use lohff_ui_kit::{theme, Mode, ThemeId};

let tokens = theme(ThemeId::Harbor, Mode::Dark);
let bg_rgba: u32 = tokens.bg.to_u32_rgba();
let accent_f32: [f32; 4] = tokens.accent.to_f32_array();
```

## Verify Locally

```bash
cargo test
```
