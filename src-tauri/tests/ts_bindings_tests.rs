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
