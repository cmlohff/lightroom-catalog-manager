use lightroom_catalog_manager_lib::core::config::sanitize_settings;
use lightroom_catalog_manager_lib::core::progress::OperationRegistry;
use lightroom_catalog_manager_lib::core::tray_watcher::{
    format_status_label, CatalogNudgeSnapshot, TrayNudgeKind, WatcherConfig, WatcherState,
    WatcherTick, LR_EXIT_COOLDOWN, NAS_RECONNECT_COOLDOWN,
};
use lightroom_catalog_manager_lib::models::AppSettings;
use std::time::{Duration, Instant};

fn base_watcher_config() -> WatcherConfig {
    WatcherConfig {
        tray_enabled: true,
        notify_on_lightroom_exit: true,
        notify_on_nas_reconnect: true,
        scan_root: String::new(),
        nas_target_path: r"\\nas\backups".to_string(),
        machine_id: "test-machine".to_string(),
    }
}

#[test]
fn test_lightroom_exit_triggers_checkin_and_snapshot_nudges_with_cooldown() {
    let mut state = WatcherState::default();
    let cfg = base_watcher_config();
    let t0 = Instant::now();

    // Initial tick: Lightroom running
    let tr1 = state.record_tick(&WatcherTick {
        lightroom_running: true,
        nas_reachable: true,
        now: t0,
    });
    assert!(!tr1.lr_exited);
    assert!(tr1.status_changed);
    assert!(state.lr_session_started_at().is_some());

    // Lightroom exits with a checked-out catalog -> nudge fires
    let t1 = t0 + Duration::from_secs(30);
    let tr2 = state.record_tick(&WatcherTick {
        lightroom_running: false,
        nas_reachable: true,
        now: t1,
    });
    assert!(tr2.lr_exited);

    let snap_checked_out = CatalogNudgeSnapshot {
        checked_out_here: vec!["Kyoto-Trip-2026".to_string()],
        pending_nas_push_total: 0,
        has_recently_modified_catalog: false,
    };
    let nudges = state.build_nudges(&tr2, &cfg, &snap_checked_out, t1);
    assert_eq!(nudges.len(), 1);
    assert_eq!(nudges[0].kind, TrayNudgeKind::LightroomExit);
    assert!(nudges[0].body.contains("Kyoto-Trip-2026"));

    // Rapid restart + exit within cooldown -> suppressed
    let t2 = t1 + Duration::from_secs(10);
    state.record_tick(&WatcherTick {
        lightroom_running: true,
        nas_reachable: true,
        now: t2,
    });
    let t3 = t2 + Duration::from_secs(10);
    let tr3 = state.record_tick(&WatcherTick {
        lightroom_running: false,
        nas_reachable: true,
        now: t3,
    });
    assert!(tr3.lr_exited);
    assert!(state.build_nudges(&tr3, &cfg, &snap_checked_out, t3).is_empty());

    // After cooldown expires, modified catalog triggers snapshot nudge
    let t4 = t1 + LR_EXIT_COOLDOWN + Duration::from_secs(5);
    let snap_modified = CatalogNudgeSnapshot {
        checked_out_here: vec![],
        pending_nas_push_total: 0,
        has_recently_modified_catalog: true,
    };
    let nudges_after = state.build_nudges(&tr3, &cfg, &snap_modified, t4);
    assert_eq!(nudges_after.len(), 1);
    assert_eq!(nudges_after[0].kind, TrayNudgeKind::LightroomExit);
    assert!(nudges_after[0].body.contains("snapshot"));
}

#[test]
fn test_nas_reconnect_notifies_only_when_work_pending_and_respects_cooldown() {
    let mut state = WatcherState::default();
    let cfg = base_watcher_config();
    let t0 = Instant::now();

    // NAS starts offline
    let tr1 = state.record_tick(&WatcherTick {
        lightroom_running: false,
        nas_reachable: false,
        now: t0,
    });
    assert!(!tr1.nas_reconnected);

    // NAS comes online with no pending work -> no nudge
    let t1 = t0 + Duration::from_secs(20);
    let tr2 = state.record_tick(&WatcherTick {
        lightroom_running: false,
        nas_reachable: true,
        now: t1,
    });
    assert!(tr2.nas_reconnected);
    let empty_snap = CatalogNudgeSnapshot::default();
    assert!(state.build_nudges(&tr2, &cfg, &empty_snap, t1).is_empty());

    // NAS drops and reconnects with pending pushes -> nudge fires
    let t2 = t1 + Duration::from_secs(20);
    state.record_tick(&WatcherTick {
        lightroom_running: false,
        nas_reachable: false,
        now: t2,
    });
    let t3 = t2 + Duration::from_secs(20);
    let tr3 = state.record_tick(&WatcherTick {
        lightroom_running: false,
        nas_reachable: true,
        now: t3,
    });
    let pending_snap = CatalogNudgeSnapshot {
        checked_out_here: vec![],
        pending_nas_push_total: 2,
        has_recently_modified_catalog: false,
    };
    let nudges = state.build_nudges(&tr3, &cfg, &pending_snap, t3);
    assert_eq!(nudges.len(), 1);
    assert_eq!(nudges[0].kind, TrayNudgeKind::NasReconnect);
    assert!(nudges[0].body.contains("2 local backup(s)"));

    // Within cooldown -> suppressed
    let t4 = t3 + Duration::from_secs(30);
    assert!(state.build_nudges(&tr3, &cfg, &pending_snap, t4).is_empty());

    // Past cooldown -> allowed again
    let t5 = t3 + NAS_RECONNECT_COOLDOWN + Duration::from_secs(1);
    assert_eq!(state.build_nudges(&tr3, &cfg, &pending_snap, t5).len(), 1);
}

#[test]
fn test_sanitize_settings_disables_launch_at_login_when_tray_off() {
    let mut settings = AppSettings {
        tray_enabled: false,
        launch_at_login: true,
        ..AppSettings::default()
    };

    let mutated = sanitize_settings(&mut settings);
    assert!(mutated);
    assert!(!settings.launch_at_login);
}

#[test]
fn test_operation_registry_has_active_tracks_guard_lifecycle() {
    let registry = OperationRegistry::default();
    assert!(!registry.has_active());

    {
        let (_flag, _guard) = registry.register("op-tray-test");
        assert!(registry.has_active());
    }

    assert!(!registry.has_active());
}

#[test]
fn test_format_status_label() {
    assert_eq!(
        format_status_label(false, true, true),
        "Status: Adobe Idle · NAS Online"
    );
    assert_eq!(
        format_status_label(true, false, true),
        "Status: Lightroom Running · NAS Offline"
    );
    assert_eq!(
        format_status_label(false, false, false),
        "Status: Adobe Idle · NAS Not Set"
    );
}
