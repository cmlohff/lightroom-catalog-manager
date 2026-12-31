use crate::commands::catalog_commands::normalize_windows_path;
use crate::core::config::load_settings;
use crate::core::media::{
    inspect_catalog_media as core_inspect_catalog_media, stage_catalog_media_cancellable,
    sync_catalog_media_to_nas_cancellable, write_nas_media_manifest, ReturnMediaOptions,
    StageMediaOptions,
};
use crate::core::progress::{OperationRegistry, OPERATION_CANCELLED};
use crate::models::{
    CatalogMediaSummary, InspectCatalogMediaRequest, ProgressEvent, ReturnMediaReport,
    ReturnMediaRequest, StageMediaReport, StageMediaRequest,
};
use std::path::Path;
use tauri::ipc::Channel;
use tauri::State;

fn resolve_ssd_photo_root(override_root: Option<&str>, default_root: &str) -> String {
    let raw = override_root
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(default_root);
    normalize_windows_path(raw)
}

#[tauri::command]
pub async fn inspect_catalog_media(
    request: InspectCatalogMediaRequest,
) -> Result<CatalogMediaSummary, String> {
    let settings = load_settings();
    let nas_target = normalize_windows_path(&settings.nas_target_path);
    let nas_photo_root = normalize_windows_path(&settings.nas_photo_root);
    let ssd_photo_root = resolve_ssd_photo_root(
        request.ssd_photo_root_override.as_deref(),
        &settings.travel_ssd_photo_root,
    );

    tokio::task::spawn_blocking(move || {
        core_inspect_catalog_media(
            Path::new(&request.catalog_dir),
            &request.catalog_name,
            Path::new(&nas_target),
            request.is_nas_only,
            &nas_photo_root,
            &ssd_photo_root,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn stage_catalog_media(
    request: StageMediaRequest,
    on_progress: Channel<ProgressEvent>,
    registry: State<'_, OperationRegistry>,
) -> Result<StageMediaReport, String> {
    let settings = load_settings();
    let nas_photo_root = normalize_windows_path(&settings.nas_photo_root);
    let ssd_photo_root = resolve_ssd_photo_root(
        request.ssd_photo_root_override.as_deref(),
        &settings.travel_ssd_photo_root,
    );
    let worker_count = settings.media_transfer_workers;
    let op_id = request
        .operation_id
        .clone()
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let (cancel_flag, op_guard) = registry.register(&op_id);

    tracing::info!(
        operation_id = %op_id,
        catalog = %request.catalog_name,
        folders = request.selected_folders.len(),
        workers = worker_count,
        verify_blake3 = request.verify_blake3,
        "Starting Travel RAW staging (NAS -> SSD)"
    );

    tokio::task::spawn_blocking(move || {
        let _op_guard = op_guard;
        let result = stage_catalog_media_cancellable(
            &StageMediaOptions {
                catalog_dir: Path::new(&request.catalog_dir),
                catalog_name: &request.catalog_name,
                nas_photo_root: &nas_photo_root,
                ssd_photo_root: &ssd_photo_root,
                selected_folders: &request.selected_folders,
                worker_count,
                verify_blake3: request.verify_blake3,
                skip_remap: request.skip_remap,
                enforce_process_check: true,
            },
            &cancel_flag,
            |ev| {
                let _ = on_progress.send(ev);
            },
        );

        match &result {
            Ok(rep) => {
                tracing::info!(
                    operation_id = %op_id,
                    catalog = %rep.catalog_name,
                    files_copied = rep.files_copied,
                    files_skipped = rep.files_skipped,
                    bytes_copied = rep.bytes_copied,
                    roots_remapped = rep.roots_remapped,
                    "Travel RAW staging completed"
                );
                let _ = on_progress.send(ProgressEvent {
                    phase: "Complete".to_string(),
                    bytes_processed: rep.bytes_copied,
                    total_bytes: rep.bytes_copied,
                    rate_mb_s: 0.0,
                    message: if request.skip_remap {
                        format!(
                            "Pre-staged {} file(s) to Travel SSD (this PC's catalog left mapped to NAS).",
                            rep.files_copied
                        )
                    } else {
                        format!(
                            "Staged {} file(s) and remapped {} root(s) to Travel SSD.",
                            rep.files_copied, rep.roots_remapped
                        )
                    },
                });
            }
            Err(e) if e == OPERATION_CANCELLED => {
                tracing::warn!(operation_id = %op_id, "Travel RAW staging cancelled");
            }
            Err(e) => {
                tracing::error!(operation_id = %op_id, error = %e, "Travel RAW staging failed");
            }
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn sync_catalog_media_to_nas(
    request: ReturnMediaRequest,
    on_progress: Channel<ProgressEvent>,
    registry: State<'_, OperationRegistry>,
) -> Result<ReturnMediaReport, String> {
    let settings = load_settings();
    let nas_target = normalize_windows_path(&settings.nas_target_path);
    let nas_photo_root = normalize_windows_path(&settings.nas_photo_root);
    let ssd_photo_root = resolve_ssd_photo_root(
        request.ssd_photo_root_override.as_deref(),
        &settings.travel_ssd_photo_root,
    );
    let worker_count = settings.media_transfer_workers;
    let op_id = request
        .operation_id
        .clone()
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let (cancel_flag, op_guard) = registry.register(&op_id);

    tracing::info!(
        operation_id = %op_id,
        catalog = %request.catalog_name,
        workers = worker_count,
        verify_blake3 = request.verify_blake3,
        "Starting Travel RAW return sync (SSD -> NAS)"
    );

    tokio::task::spawn_blocking(move || {
        let _op_guard = op_guard;
        let result = sync_catalog_media_to_nas_cancellable(
            &ReturnMediaOptions {
                catalog_dir: Path::new(&request.catalog_dir),
                catalog_name: &request.catalog_name,
                nas_photo_root: &nas_photo_root,
                ssd_photo_root: &ssd_photo_root,
                worker_count,
                verify_blake3: request.verify_blake3,
                enforce_process_check: true,
            },
            &cancel_flag,
            |ev| {
                let _ = on_progress.send(ev);
            },
        );

        match &result {
            Ok(rep) => {
                // Best-effort refresh of NAS media manifest if NAS catalog folder exists
                let nas_catalog_dir = Path::new(&nas_target).join(&request.catalog_name);
                if nas_catalog_dir.is_dir() {
                    let lrcat = Path::new(&request.catalog_dir)
                        .join(format!("{}.lrcat", request.catalog_name));
                    let _ = write_nas_media_manifest(
                        &request.catalog_name,
                        &lrcat,
                        &nas_catalog_dir,
                        &nas_photo_root,
                        &ssd_photo_root,
                    );
                }

                tracing::info!(
                    operation_id = %op_id,
                    catalog = %rep.catalog_name,
                    files_copied = rep.files_copied,
                    files_skipped = rep.files_skipped,
                    bytes_copied = rep.bytes_copied,
                    roots_remapped = rep.roots_remapped,
                    roots_merged = rep.roots_merged,
                    unreferenced_folders = rep.unreferenced_nas_folders.len(),
                    "Travel RAW return sync completed"
                );
                let _ = on_progress.send(ProgressEvent {
                    phase: "Complete".to_string(),
                    bytes_processed: rep.bytes_copied,
                    total_bytes: rep.bytes_copied,
                    rate_mb_s: 0.0,
                    message: format!(
                        "Synced {} file(s) to NAS and remapped {} root(s).",
                        rep.files_copied,
                        rep.roots_remapped + rep.roots_merged
                    ),
                });
            }
            Err(e) if e == OPERATION_CANCELLED => {
                tracing::warn!(operation_id = %op_id, "Travel RAW return sync cancelled");
            }
            Err(e) => {
                tracing::error!(operation_id = %op_id, error = %e, "Travel RAW return sync failed");
            }
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}
