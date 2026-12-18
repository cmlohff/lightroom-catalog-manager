use lightroom_catalog_manager_lib::core::retention::{
    evaluate_directory_retention, parse_backup_timestamp, prune_backup_files,
};
use tempfile::tempdir;

#[test]
fn test_parse_backup_timestamp() {
    let filename = "Travel-2026_backup_2026-11-01_133045.tar.zst";
    let dt = parse_backup_timestamp(filename);
    assert!(dt.is_some());
    let dt = dt.unwrap();
    assert_eq!(dt.format("%Y-%m-%d %H:%M:%S").to_string(), "2026-11-01 13:30:45");

    let invalid = "invalid_backup.zip";
    assert!(parse_backup_timestamp(invalid).is_none());
}

#[test]
fn test_evaluate_retention_and_pruning() {
    let dir = tempdir().unwrap();
    let backups_dir = dir.path().join("Backups");
    std::fs::create_dir_all(&backups_dir).unwrap();

    let files = vec![
        "Master_backup_2026-11-01_100000.tar.zst",
        "Master_backup_2026-11-01_110000.tar.zst",
        "Master_backup_2026-11-01_120000.tar.zst",
        "Master_backup_2026-11-01_130000.tar.zst",
        "Master_backup_2026-11-01_140000.tar.zst",
    ];

    for name in &files {
        let fpath = backups_dir.join(name);
        std::fs::write(&fpath, b"mock archive content").unwrap();
        // Also create mock sidecar
        std::fs::write(backups_dir.join(format!("{}.blake3", name)), b"mock_hash").unwrap();
    }

    // Evaluate retention with limit of 3
    let report = evaluate_directory_retention(&backups_dir, "Master", 3, false).unwrap();
    assert_eq!(report.total_backups, 5);
    assert_eq!(report.expired_candidates.len(), 2);

    // The two oldest should be candidates (10:00:00 and 11:00:00)
    let candidate_names: Vec<String> = report.expired_candidates.into_iter().map(|c| c.filename).collect();
    assert_eq!(candidate_names, vec![
        "Master_backup_2026-11-01_110000.tar.zst".to_string(),
        "Master_backup_2026-11-01_100000.tar.zst".to_string(),
    ]);

    // Prune the expired files
    let prune_paths: Vec<String> = candidate_names
        .iter()
        .map(|n| backups_dir.join(n).to_string_lossy().to_string())
        .collect();
    let prune_rep = prune_backup_files(&prune_paths).unwrap();
    assert_eq!(prune_rep.deleted_files.len(), 2);

    // Verify sidecars were also cleaned up
    assert!(!backups_dir.join("Master_backup_2026-11-01_100000.tar.zst").exists());
    assert!(!backups_dir.join("Master_backup_2026-11-01_100000.tar.zst.blake3").exists());
    assert!(backups_dir.join("Master_backup_2026-11-01_140000.tar.zst").exists());
    assert!(prune_rep.warnings.is_empty());
}

#[test]
fn test_retention_prefix_collision_isolation() {
    let dir = tempdir().unwrap();
    let backups_dir = dir.path().join("Backups");
    std::fs::create_dir_all(&backups_dir).unwrap();

    // Two catalogs where one stem is a prefix of the other
    let master_files = [
        "Master_backup_2026-11-01_100000.tar.zst",
        "Master_backup_2026-11-01_110000.tar.zst",
    ];
    let master_2026_files = [
        "Master-2026_backup_2026-11-01_100000.tar.zst",
        "Master-2026_backup_2026-11-01_110000.tar.zst",
        "Master-2026_backup_2026-11-01_120000.tar.zst",
    ];

    for name in master_files.iter().chain(master_2026_files.iter()) {
        std::fs::write(backups_dir.join(name), b"archive").unwrap();
    }

    // Evaluating "Master" with limit 2 must NOT match "Master-2026" backups
    let master_report = evaluate_directory_retention(&backups_dir, "Master", 2, false).unwrap();
    assert_eq!(master_report.total_backups, 2);
    assert!(
        master_report.expired_candidates.is_empty(),
        "Master must not mark Master-2026 backups as expired"
    );

    // Evaluating "Master-2026" with limit 1 must expire only the 2 oldest Master-2026 backups
    let m2026_report = evaluate_directory_retention(&backups_dir, "Master-2026", 1, false).unwrap();
    assert_eq!(m2026_report.total_backups, 3);
    assert_eq!(m2026_report.expired_candidates.len(), 2);
    assert!(m2026_report
        .expired_candidates
        .iter()
        .all(|c| c.filename.starts_with("Master-2026_backup_")));
}
