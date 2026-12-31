use lightroom_catalog_manager_lib::models::*;
use std::fs;
use std::path::PathBuf;
use ts_rs::{Config, TS};

fn generated_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("src")
        .join("types")
        .join("generated")
}

fn export_entries(cfg: &Config) -> Vec<(&'static str, String)> {
    vec![
        ("AppSettings.ts", AppSettings::export_to_string(cfg).expect("AppSettings")),
        ("BackupEntry.ts", BackupEntry::export_to_string(cfg).expect("BackupEntry")),
        ("BackupFileMeta.ts", BackupFileMeta::export_to_string(cfg).expect("BackupFileMeta")),
        ("CatalogInfo.ts", CatalogInfo::export_to_string(cfg).expect("CatalogInfo")),
        (
            "CatalogMediaSummary.ts",
            CatalogMediaSummary::export_to_string(cfg).expect("CatalogMediaSummary"),
        ),
        (
            "CheckinConflictReport.ts",
            CheckinConflictReport::export_to_string(cfg).expect("CheckinConflictReport"),
        ),
        ("CheckinReport.ts", CheckinReport::export_to_string(cfg).expect("CheckinReport")),
        ("CheckinRequest.ts", CheckinRequest::export_to_string(cfg).expect("CheckinRequest")),
        ("CheckoutLease.ts", CheckoutLease::export_to_string(cfg).expect("CheckoutLease")),
        ("CheckoutReport.ts", CheckoutReport::export_to_string(cfg).expect("CheckoutReport")),
        ("CheckoutRequest.ts", CheckoutRequest::export_to_string(cfg).expect("CheckoutRequest")),
        ("CheckoutStatus.ts", CheckoutStatus::export_to_string(cfg).expect("CheckoutStatus")),
        (
            "EnvironmentStatus.ts",
            EnvironmentStatus::export_to_string(cfg).expect("EnvironmentStatus"),
        ),
        (
            "InspectCatalogMediaRequest.ts",
            InspectCatalogMediaRequest::export_to_string(cfg).expect("InspectCatalogMediaRequest"),
        ),
        ("LastCheckin.ts", LastCheckin::export_to_string(cfg).expect("LastCheckin")),
        (
            "LocalPresetsSyncState.ts",
            LocalPresetsSyncState::export_to_string(cfg).expect("LocalPresetsSyncState"),
        ),
        ("LocalSyncState.ts", LocalSyncState::export_to_string(cfg).expect("LocalSyncState")),
        (
            "MediaFolderInfo.ts",
            MediaFolderInfo::export_to_string(cfg).expect("MediaFolderInfo"),
        ),
        (
            "MediaManifest.ts",
            MediaManifest::export_to_string(cfg).expect("MediaManifest"),
        ),
        (
            "MediaManifestFolder.ts",
            MediaManifestFolder::export_to_string(cfg).expect("MediaManifestFolder"),
        ),
        (
            "MediaRootLocation.ts",
            MediaRootLocation::export_to_string(cfg).expect("MediaRootLocation"),
        ),
        (
            "PrepareTravelBundleReport.ts",
            PrepareTravelBundleReport::export_to_string(cfg).expect("PrepareTravelBundleReport"),
        ),
        (
            "PrepareTravelBundleRequest.ts",
            PrepareTravelBundleRequest::export_to_string(cfg).expect("PrepareTravelBundleRequest"),
        ),
        ("PresetFileEntry.ts", PresetFileEntry::export_to_string(cfg).expect("PresetFileEntry")),
        (
            "PresetsDiffSummary.ts",
            PresetsDiffSummary::export_to_string(cfg).expect("PresetsDiffSummary"),
        ),
        ("PresetsManifest.ts", PresetsManifest::export_to_string(cfg).expect("PresetsManifest")),
        (
            "PresetsPullReport.ts",
            PresetsPullReport::export_to_string(cfg).expect("PresetsPullReport"),
        ),
        (
            "PresetsPushReport.ts",
            PresetsPushReport::export_to_string(cfg).expect("PresetsPushReport"),
        ),
        (
            "PresetsSyncStatus.ts",
            PresetsSyncStatus::export_to_string(cfg).expect("PresetsSyncStatus"),
        ),
        ("ProgressEvent.ts", ProgressEvent::export_to_string(cfg).expect("ProgressEvent")),
        ("PruneReport.ts", PruneReport::export_to_string(cfg).expect("PruneReport")),
        (
            "PullCheckinReport.ts",
            PullCheckinReport::export_to_string(cfg).expect("PullCheckinReport"),
        ),
        (
            "PullCheckinRequest.ts",
            PullCheckinRequest::export_to_string(cfg).expect("PullCheckinRequest"),
        ),
        ("PullMode.ts", PullMode::export_to_string(cfg).expect("PullMode")),
        (
            "PushBackupToNasRequest.ts",
            PushBackupToNasRequest::export_to_string(cfg).expect("PushBackupToNasRequest"),
        ),
        (
            "ReplicationReport.ts",
            ReplicationReport::export_to_string(cfg).expect("ReplicationReport"),
        ),
        ("RestoreReport.ts", RestoreReport::export_to_string(cfg).expect("RestoreReport")),
        ("RestoreRequest.ts", RestoreRequest::export_to_string(cfg).expect("RestoreRequest")),
        ("RetentionReport.ts", RetentionReport::export_to_string(cfg).expect("RetentionReport")),
        (
            "ReturnMediaReport.ts",
            ReturnMediaReport::export_to_string(cfg).expect("ReturnMediaReport"),
        ),
        (
            "ReturnMediaRequest.ts",
            ReturnMediaRequest::export_to_string(cfg).expect("ReturnMediaRequest"),
        ),
        (
            "SmartPreviewsBundleReport.ts",
            SmartPreviewsBundleReport::export_to_string(cfg).expect("SmartPreviewsBundleReport"),
        ),
        ("SnapshotReport.ts", SnapshotReport::export_to_string(cfg).expect("SnapshotReport")),
        ("SnapshotRequest.ts", SnapshotRequest::export_to_string(cfg).expect("SnapshotRequest")),
        (
            "StageMediaReport.ts",
            StageMediaReport::export_to_string(cfg).expect("StageMediaReport"),
        ),
        (
            "StageMediaRequest.ts",
            StageMediaRequest::export_to_string(cfg).expect("StageMediaRequest"),
        ),
        (
            "UnreferencedNasFolderNotice.ts",
            UnreferencedNasFolderNotice::export_to_string(cfg).expect("UnreferencedNasFolderNotice"),
        ),
    ]
}

fn normalize_lf(s: &str) -> String {
    s.replace("\r\n", "\n")
}

#[test]
fn test_ts_bindings_are_in_sync() {
    let dir = generated_dir();
    let cfg = Config::default();
    let mut entries = export_entries(&cfg);

    let mut barrel = String::from(
        "// This file was generated by `UPDATE_TS_BINDINGS=1 cargo test --test ts_bindings_tests`.\n",
    );
    for (filename, _) in &entries {
        let stem = filename.strip_suffix(".ts").unwrap_or(filename);
        barrel.push_str(&format!("export type {{ {stem} }} from \"./{stem}\";\n"));
    }
    entries.push(("index.ts", barrel));

    let update = std::env::var("UPDATE_TS_BINDINGS")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false);

    if update {
        fs::create_dir_all(&dir).expect("create generated dir");
        for (filename, content) in &entries {
            fs::write(dir.join(filename), normalize_lf(content)).expect("write ts binding");
        }
        return;
    }

    let mut drifted = Vec::new();
    for (filename, expected) in &entries {
        let path = dir.join(filename);
        match fs::read_to_string(&path) {
            Ok(actual) => {
                if normalize_lf(&actual) != normalize_lf(expected) {
                    drifted.push(format!("{filename} (content differs)"));
                }
            }
            Err(_) => drifted.push(format!("{filename} (missing)")),
        }
    }

    assert!(
        drifted.is_empty(),
        "Generated TypeScript DTO bindings are out of sync:\n  - {}\nRun: $env:UPDATE_TS_BINDINGS=1; cargo test --manifest-path src-tauri/Cargo.toml --test ts_bindings_tests",
        drifted.join("\n  - ")
    );
}

#[test]
fn test_all_ts_derived_models_are_registered() {
    let models_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("src")
        .join("models");
    let cfg = Config::default();
    let registered: std::collections::HashSet<String> = export_entries(&cfg)
        .into_iter()
        .filter_map(|(file, _)| file.strip_suffix(".ts").map(String::from))
        .collect();

    let mut missing = Vec::new();
    for entry in fs::read_dir(&models_dir).expect("read src/models") {
        let path = entry.expect("model entry").path();
        if path.extension().and_then(|e| e.to_str()) != Some("rs") {
            continue;
        }
        let content = fs::read_to_string(&path).expect("read model source");
        let lines: Vec<&str> = content.lines().collect();
        let mut pending_ts_derive = false;
        let mut in_derive_attr = false;
        let mut derive_buf = String::new();

        for line in lines {
            let trimmed = line.trim();
            if in_derive_attr {
                derive_buf.push(' ');
                derive_buf.push_str(trimmed);
                if trimmed.contains(")]") {
                    in_derive_attr = false;
                    let has_ts_token = derive_buf
                        .split(|c: char| !c.is_alphanumeric() && c != '_')
                        .any(|tok| tok == "TS");
                    if has_ts_token {
                        pending_ts_derive = true;
                    }
                    derive_buf.clear();
                }
                continue;
            }
            if trimmed.starts_with("#[derive(") {
                if trimmed.contains(")]") {
                    let has_ts_token = trimmed
                        .split(|c: char| !c.is_alphanumeric() && c != '_')
                        .any(|tok| tok == "TS");
                    if has_ts_token {
                        pending_ts_derive = true;
                    }
                } else {
                    in_derive_attr = true;
                    derive_buf.clear();
                    derive_buf.push_str(trimmed);
                }
            } else if pending_ts_derive
                && (trimmed.starts_with("pub struct ") || trimmed.starts_with("pub enum "))
            {
                let rest = trimmed
                    .strip_prefix("pub struct ")
                    .or_else(|| trimmed.strip_prefix("pub enum "))
                    .unwrap_or("");
                let name: String = rest
                    .chars()
                    .take_while(|c| c.is_alphanumeric() || *c == '_')
                    .collect();
                if !name.is_empty() && !registered.contains(&name) {
                    missing.push(format!(
                        "{} (in {})",
                        name,
                        path.file_name().unwrap_or_default().to_string_lossy()
                    ));
                }
                pending_ts_derive = false;
            } else if pending_ts_derive
                && !trimmed.starts_with("#[")
                && !trimmed.starts_with("//")
                && !trimmed.is_empty()
            {
                pending_ts_derive = false;
            }
        }
    }

    assert!(
        missing.is_empty(),
        "Found #[derive(TS)] model(s) not registered in ts_bindings_tests.rs export_entries():\n  - {}",
        missing.join("\n  - ")
    );
}
