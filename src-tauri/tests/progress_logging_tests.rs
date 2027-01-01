use lightroom_catalog_manager_lib::core::archiver::{
    execute_snapshot_cancellable, replicate_archive_to_nas, SnapshotExecutionOptions,
};
use lightroom_catalog_manager_lib::core::logging::{
    prune_old_logs, read_recent_logs, MAX_LOG_FILES,
};
use lightroom_catalog_manager_lib::core::progress::{
    is_cancelled_io_err, OperationRegistry, ProgressReader, ProgressWriter, OPERATION_CANCELLED,
};
use lightroom_catalog_manager_lib::core::scanner::scan_catalogs_in_root;
use rusqlite::Connection;
use std::fs;
use std::io::{Cursor, Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tempfile::tempdir;

fn create_test_catalog(dir: &std::path::Path, name: &str, payload_bytes: usize) -> std::path::PathBuf {
    let cat_dir = dir.join(name);
    fs::create_dir_all(&cat_dir).unwrap();
    let lrcat = cat_dir.join(format!("{}.lrcat", name));
    let conn = Connection::open(&lrcat).unwrap();
    conn.execute("CREATE TABLE photos (id INTEGER PRIMARY KEY, blob BLOB);", [])
        .unwrap();
    if payload_bytes > 0 {
        // Insert incompressible-ish pseudo-random bytes so streaming takes multiple chunks
        let mut data = vec![0u8; payload_bytes];
        let mut x: u32 = 0x1234_5678;
        for b in &mut data {
            x = x.wrapping_mul(1664525).wrapping_add(1013904223);
            *b = (x >> 24) as u8;
        }
        conn.execute("INSERT INTO photos (id, blob) VALUES (1, ?1);", [&data])
            .unwrap();
    } else {
        conn.execute("INSERT INTO photos (id, blob) VALUES (1, X'DEADBEEF');", [])
            .unwrap();
    }
    drop(conn);
    cat_dir
}

#[test]
fn test_progress_reader_writer_accounting_and_cancellation() {
    // 1. OperationRegistry registration, cancel, and RAII auto-unregister
    let registry = OperationRegistry::default();
    {
        let (flag, _guard) = registry.register("op-1");
        assert!(registry.contains("op-1"));
        assert!(!flag.load(Ordering::Relaxed));
        assert!(registry.cancel("op-1"));
        assert!(flag.load(Ordering::Relaxed));
        assert!(!registry.cancel("non-existent"));
    }
    assert!(
        !registry.contains("op-1"),
        "OperationGuard must unregister op_id on drop"
    );

    // 2. ProgressReader byte accounting + final emission
    let payload = vec![42u8; 256 * 1024];
    let cancel_flag = AtomicBool::new(false);
    let events: Arc<Mutex<Vec<(u64, u64)>>> = Arc::new(Mutex::new(Vec::new()));
    let events_cb = Arc::clone(&events);

    let mut reader = ProgressReader::new(
        Cursor::new(payload.clone()),
        payload.len() as u64,
        &cancel_flag,
        move |bytes, total, _rate| {
            events_cb.lock().unwrap().push((bytes, total));
        },
    );

    let mut out = Vec::new();
    reader.read_to_end(&mut out).unwrap();
    assert_eq!(out.len(), payload.len());
    assert_eq!(reader.bytes_processed(), payload.len() as u64);
    let recorded = events.lock().unwrap();
    assert!(
        !recorded.is_empty(),
        "ProgressReader must emit at least the final event on EOF"
    );
    assert_eq!(recorded.last().copied(), Some((payload.len() as u64, payload.len() as u64)));

    // 3. ProgressReader immediate abort when cancel_flag is flipped mid-stream
    let cancel_mid = AtomicBool::new(false);
    let mut reader2 = ProgressReader::new(
        Cursor::new(vec![7u8; 64 * 1024]),
        64 * 1024,
        &cancel_mid,
        |_, _, _| {},
    );
    let mut chunk = [0u8; 4096];
    assert_eq!(reader2.read(&mut chunk).unwrap(), 4096);
    cancel_mid.store(true, Ordering::SeqCst);
    let err = reader2.read(&mut chunk).unwrap_err();
    assert!(
        is_cancelled_io_err(&err),
        "Expected OPERATION_CANCELLED io::Error, got: {:?}",
        err
    );

    // 4. ProgressWriter byte accounting + immediate abort on cancel
    let writer_cancel = AtomicBool::new(false);
    let writer_events: Arc<Mutex<Vec<(u64, u64)>>> = Arc::new(Mutex::new(Vec::new()));
    let writer_events_cb = Arc::clone(&writer_events);
    let mut writer = ProgressWriter::new(Vec::new(), 8192, &writer_cancel, move |b, t, _| {
        writer_events_cb.lock().unwrap().push((b, t));
    });
    writer.write_all(&[1u8; 4096]).unwrap();
    assert_eq!(writer.bytes_processed(), 4096);
    writer_cancel.store(true, Ordering::SeqCst);
    let w_err = writer.write(&[2u8; 4096]).unwrap_err();
    assert!(is_cancelled_io_err(&w_err));

    // Normal ProgressWriter emit_final via into_inner
    let ok_cancel = AtomicBool::new(false);
    let final_seen = Arc::new(AtomicBool::new(false));
    let final_seen_cb = Arc::clone(&final_seen);
    let mut ok_writer = ProgressWriter::new(Vec::new(), 1024, &ok_cancel, move |b, t, _| {
        if b == 1024 && t == 1024 {
            final_seen_cb.store(true, Ordering::SeqCst);
        }
    });
    ok_writer.write_all(&[9u8; 1024]).unwrap();
    let inner = ok_writer.into_inner();
    assert_eq!(inner.len(), 1024);
    assert!(final_seen.load(Ordering::SeqCst));
}

#[test]
fn test_snapshot_cancellation_mid_compression_and_mid_nas_copy_cleans_up_tmp() {
    let dir = tempdir().unwrap();
    let catalog_dir = create_test_catalog(dir.path(), "CancelTest", 2 * 1024 * 1024);
    let nas_dir = dir.path().join("MockNAS");
    fs::create_dir_all(&nas_dir).unwrap();

    // 1. Cancel mid-compression (flip cancel flag as soon as Compressing phase starts)
    let cancel_compress = Arc::new(AtomicBool::new(false));
    let cancel_compress_cb = Arc::clone(&cancel_compress);

    let res = execute_snapshot_cancellable(
        &SnapshotExecutionOptions {
            catalog_dir: catalog_dir.to_str().unwrap(),
            catalog_name: Some("CancelTest"),
            replicate_to_nas: true,
            nas_target_root: nas_dir.to_str().unwrap(),
            compression_level: 1,
            enforce_process_check: false,
        },
        &cancel_compress,
        move |ev| {
            if ev.phase == "Compressing" {
                cancel_compress_cb.store(true, Ordering::SeqCst);
            }
        },
    );

    assert_eq!(
        res.unwrap_err(),
        OPERATION_CANCELLED,
        "Cancelling during Compressing must return OPERATION_CANCELLED"
    );

    // Verify no .tmp_staging_* or .tmp_*.tar.zst or partial .tar.zst remains
    for entry in fs::read_dir(&catalog_dir).unwrap().flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        assert!(
            !name.starts_with(".tmp_"),
            "Staging temp dir/file leaked after compression cancel: {}",
            name
        );
    }
    let local_backups_dir = catalog_dir.join("Backups");
    if local_backups_dir.exists() {
        for entry in fs::read_dir(&local_backups_dir).unwrap().flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            assert!(
                !name.starts_with(".tmp_") && !name.ends_with(".tar.zst"),
                "Partial or temp local archive leaked after compression cancel: {}",
                name
            );
        }
    }

    // 2. Cancel mid-NAS copy (flip cancel flag as soon as ReplicatingToNAS starts)
    let cancel_nas = Arc::new(AtomicBool::new(false));
    let cancel_nas_cb = Arc::clone(&cancel_nas);

    let res_nas = execute_snapshot_cancellable(
        &SnapshotExecutionOptions {
            catalog_dir: catalog_dir.to_str().unwrap(),
            catalog_name: Some("CancelTest"),
            replicate_to_nas: true,
            nas_target_root: nas_dir.to_str().unwrap(),
            compression_level: 1,
            enforce_process_check: false,
        },
        &cancel_nas,
        move |ev| {
            if ev.phase == "ReplicatingToNAS" {
                cancel_nas_cb.store(true, Ordering::SeqCst);
            }
        },
    );

    assert_eq!(
        res_nas.unwrap_err(),
        OPERATION_CANCELLED,
        "Cancelling during ReplicatingToNAS must return OPERATION_CANCELLED"
    );

    let nas_catalog_dir = nas_dir.join("CancelTest");
    if nas_catalog_dir.exists() {
        for entry in fs::read_dir(&nas_catalog_dir).unwrap().flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            assert!(
                !name.starts_with(".tmp_") && !name.ends_with(".tar.zst"),
                "Partial or temp NAS archive leaked after NAS cancel: {}",
                name
            );
        }
    }
}

#[test]
fn test_deferred_replicate_archive_to_nas_and_idempotent_skip() {
    let dir = tempdir().unwrap();
    let scan_root = dir.path().join("Catalogs");
    fs::create_dir_all(&scan_root).unwrap();
    let catalog_dir = create_test_catalog(&scan_root, "DeferredCat", 128 * 1024);
    let nas_root = dir.path().join("MockNAS");
    fs::create_dir_all(&nas_root).unwrap();

    // 1. Create a local-only snapshot (simulating offline travel snapshot)
    let no_cancel = AtomicBool::new(false);
    let snap = execute_snapshot_cancellable(
        &SnapshotExecutionOptions {
            catalog_dir: catalog_dir.to_str().unwrap(),
            catalog_name: Some("DeferredCat"),
            replicate_to_nas: false, // local only
            nas_target_root: nas_root.to_str().unwrap(),
            compression_level: 1,
            enforce_process_check: false,
        },
        &no_cancel,
        |_| {},
    )
    .expect("Local-only snapshot must succeed");
    assert!(!snap.nas_replicated);

    // Scanner should report pending_nas_push_count == 1 when NAS is reachable
    let scanned_before = scan_catalogs_in_root(&scan_root, &nas_root, "machine-1").unwrap();
    assert_eq!(scanned_before.len(), 1);
    assert_eq!(scanned_before[0].pending_nas_push_count, 1);

    // 2. Push the local archive to NAS via replicate_archive_to_nas (resolving hash from local sidecar)
    let nas_catalog_dir = nas_root.join("DeferredCat");
    let local_archive = std::path::PathBuf::from(&snap.local_backup_path);
    let mut phases_seen = Vec::new();
    let phases_ref = Mutex::new(&mut phases_seen);

    let rep = replicate_archive_to_nas(
        &local_archive,
        None, // read local .blake3 sidecar automatically
        &nas_catalog_dir,
        &no_cancel,
        |ev| {
            phases_ref.lock().unwrap().push(ev.phase);
        },
    )
    .expect("Deferred replication must succeed");

    assert!(!rep.already_synced);
    assert_eq!(rep.blake3_hash, snap.blake3_hash);
    assert_eq!(rep.bytes_copied, snap.compressed_bytes);

    let nas_archive = std::path::PathBuf::from(&rep.nas_archive_path);
    assert!(nas_archive.is_file(), "NAS archive must exist");
    let nas_sidecar = std::path::PathBuf::from(format!("{}.blake3", rep.nas_archive_path));
    assert!(nas_sidecar.is_file(), "NAS .blake3 sidecar must exist");
    assert!(fs::read_to_string(&nas_sidecar)
        .unwrap()
        .starts_with(&snap.blake3_hash));

    // Scanner should now report pending_nas_push_count == 0
    let scanned_after = scan_catalogs_in_root(&scan_root, &nas_root, "machine-1").unwrap();
    assert_eq!(scanned_after[0].pending_nas_push_count, 0);

    // 3. Calling replicate_archive_to_nas again should short-circuit idempotently
    let rep2 = replicate_archive_to_nas(
        &local_archive,
        None,
        &nas_catalog_dir,
        &no_cancel,
        |_| {},
    )
    .expect("Idempotent second replication must succeed");
    assert!(rep2.already_synced, "Second push must short-circuit as already_synced");
    assert_eq!(rep2.bytes_copied, 0);
    assert_eq!(rep2.blake3_hash, snap.blake3_hash);
}

#[test]
fn test_log_pruning_retains_most_recent_14_files_and_reads_recent_lines() {
    let dir = tempdir().unwrap();
    let logs_dir = dir.path().join("logs");
    fs::create_dir_all(&logs_dir).unwrap();

    // Create 20 daily log files: lcm.log.2026-12-01 through lcm.log.2026-12-20
    for day in 1..=20u32 {
        let filename = format!("lcm.log.2026-12-{:02}", day);
        fs::write(
            logs_dir.join(&filename),
            format!("2026-12-{:02}T10:00:00Z INFO line_a_{}\n2026-12-{:02}T10:01:00Z INFO line_b_{}\n", day, day, day, day),
        )
        .unwrap();
    }
    // Also place an unrelated file to verify pruning ignores non-log files
    fs::write(logs_dir.join("notes.txt"), "keep me").unwrap();

    let deleted = prune_old_logs(&logs_dir, MAX_LOG_FILES);
    assert_eq!(deleted, 6, "20 - 14 = 6 oldest log files should be pruned");

    // Oldest 6 (01..=06) must be gone, newest 14 (07..=20) must remain
    for day in 1..=6u32 {
        assert!(!logs_dir.join(format!("lcm.log.2026-12-{:02}", day)).exists());
    }
    for day in 7..=20u32 {
        assert!(logs_dir.join(format!("lcm.log.2026-12-{:02}", day)).exists());
    }
    assert!(logs_dir.join("notes.txt").exists());

    // read_recent_logs returns the newest lines in chronological order
    let recent = read_recent_logs(&logs_dir, 3).unwrap();
    assert_eq!(recent.len(), 3);
    assert!(recent[0].contains("line_b_19"));
    assert!(recent[1].contains("line_a_20"));
    assert!(recent[2].contains("line_b_20"));
}

#[test]
fn test_retention_clamps_zero_to_one() {
    let dir = tempdir().unwrap();
    let backups_dir = dir.path().join("Backups");
    fs::create_dir_all(&backups_dir).unwrap();

    fs::write(
        backups_dir.join("ClampCat_backup_2026-01-01_100000.tar.zst"),
        b"older",
    )
    .unwrap();
    fs::write(
        backups_dir.join("ClampCat_backup_2026-01-02_100000.tar.zst"),
        b"newest",
    )
    .unwrap();

    let report = lightroom_catalog_manager_lib::core::retention::evaluate_directory_retention(
        &backups_dir,
        "ClampCat",
        0,
        false,
    )
    .expect("retention evaluation should succeed");

    assert_eq!(report.total_backups, 2);
    assert_eq!(
        report.expired_candidates.len(),
        1,
        "max_copies=0 must clamp to 1 and preserve the newest backup"
    );
    assert_eq!(
        report.expired_candidates[0].filename,
        "ClampCat_backup_2026-01-01_100000.tar.zst"
    );
}
