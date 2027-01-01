use crate::core::platform::normalize_windows_path;
use crate::core::process::is_lightroom_running;
use crate::core::scanner::scan_catalogs_in_root;
use crate::core::tray::{send_nudge_notification, update_tray_status};
use crate::models::{AppSettings, CheckoutStatus};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};
use tokio::sync::watch;

pub const WATCHER_POLL_INTERVAL: Duration = Duration::from_secs(10);
pub const LR_EXIT_DEBOUNCE: Duration = Duration::from_secs(3);
pub const LR_EXIT_COOLDOWN: Duration = Duration::from_secs(120);
pub const NAS_RECONNECT_COOLDOWN: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WatcherConfig {
    pub tray_enabled: bool,
    pub notify_on_lightroom_exit: bool,
    pub notify_on_nas_reconnect: bool,
    pub scan_root: String,
    pub nas_target_path: String,
    pub machine_id: String,
}

impl From<&AppSettings> for WatcherConfig {
    fn from(s: &AppSettings) -> Self {
        Self {
            tray_enabled: s.tray_enabled,
            notify_on_lightroom_exit: s.notify_on_lightroom_exit,
            notify_on_nas_reconnect: s.notify_on_nas_reconnect,
            scan_root: normalize_windows_path(&s.scan_root),
            nas_target_path: normalize_windows_path(&s.nas_target_path),
            machine_id: s.machine_id.clone(),
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct WatcherTick {
    pub lightroom_running: bool,
    pub nas_reachable: bool,
    pub now: Instant,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct WatcherTransitions {
    pub lr_exited: bool,
    pub nas_reconnected: bool,
    pub status_changed: bool,
}

#[derive(Debug, Clone, Default)]
pub struct CatalogNudgeSnapshot {
    pub checked_out_here: Vec<String>,
    pub pending_nas_push_total: usize,
    pub has_recently_modified_catalog: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayNudgeKind {
    LightroomExit,
    NasReconnect,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrayNudge {
    pub kind: TrayNudgeKind,
    pub title: String,
    pub body: String,
}

#[derive(Debug, Default)]
pub struct WatcherState {
    prev_lr_running: Option<bool>,
    lr_session_started_at: Option<SystemTime>,
    prev_nas_reachable: Option<bool>,
    last_lr_nudge_at: Option<Instant>,
    last_nas_nudge_at: Option<Instant>,
}

impl WatcherState {
    /// Records the latest environment observation and returns any state transitions.
    pub fn record_tick(&mut self, tick: &WatcherTick) -> WatcherTransitions {
        let lr_started = matches!(self.prev_lr_running, Some(false) | None) && tick.lightroom_running;
        if lr_started {
            self.lr_session_started_at = Some(SystemTime::now());
        }

        let lr_exited = self.prev_lr_running == Some(true) && !tick.lightroom_running;
        let nas_reconnected = self.prev_nas_reachable == Some(false) && tick.nas_reachable;
        let status_changed = self.prev_lr_running != Some(tick.lightroom_running)
            || self.prev_nas_reachable != Some(tick.nas_reachable);

        self.prev_lr_running = Some(tick.lightroom_running);
        self.prev_nas_reachable = Some(tick.nas_reachable);

        WatcherTransitions {
            lr_exited,
            nas_reconnected,
            status_changed,
        }
    }

    pub fn lr_session_started_at(&self) -> Option<SystemTime> {
        self.lr_session_started_at
    }

    /// Evaluates transitions against cooldowns, user preferences, and catalog state to produce
    /// read-only nudge notifications. Never mutates catalogs or files.
    pub fn build_nudges(
        &mut self,
        transitions: &WatcherTransitions,
        cfg: &WatcherConfig,
        snap: &CatalogNudgeSnapshot,
        now: Instant,
    ) -> Vec<TrayNudge> {
        let mut nudges = Vec::new();

        if transitions.lr_exited && cfg.notify_on_lightroom_exit {
            let cooldown_ok = self
                .last_lr_nudge_at
                .map(|last| now.duration_since(last) >= LR_EXIT_COOLDOWN)
                .unwrap_or(true);

            if cooldown_ok {
                let body = if !snap.checked_out_here.is_empty() {
                    let names = snap.checked_out_here.join(", ");
                    Some(format!(
                        "{} checked out on this PC. Open Lightroom Catalog Manager to check in or snapshot.",
                        names
                    ))
                } else if snap.has_recently_modified_catalog {
                    Some(
                        "Your Lightroom catalog was updated. Open Lightroom Catalog Manager to create a verified snapshot."
                            .to_string(),
                    )
                } else {
                    None
                };

                if let Some(body) = body {
                    self.last_lr_nudge_at = Some(now);
                    nudges.push(TrayNudge {
                        kind: TrayNudgeKind::LightroomExit,
                        title: "Lightroom Classic Closed".to_string(),
                        body,
                    });
                }
            }
        }

        if transitions.nas_reconnected && cfg.notify_on_nas_reconnect {
            let cooldown_ok = self
                .last_nas_nudge_at
                .map(|last| now.duration_since(last) >= NAS_RECONNECT_COOLDOWN)
                .unwrap_or(true);

            if cooldown_ok {
                let body = if snap.pending_nas_push_total > 0 && !snap.checked_out_here.is_empty() {
                    format!(
                        "{} local backup(s) waiting to push and {} checked-out catalog(s) ready for check-in.",
                        snap.pending_nas_push_total,
                        snap.checked_out_here.len()
                    )
                } else if snap.pending_nas_push_total > 0 {
                    format!(
                        "{} local backup(s) are waiting to replicate to your NAS.",
                        snap.pending_nas_push_total
                    )
                } else if !snap.checked_out_here.is_empty() {
                    let names = snap.checked_out_here.join(", ");
                    format!("{} is checked out and ready to check in.", names)
                } else {
                    String::new()
                };

                if !body.is_empty() {
                    self.last_nas_nudge_at = Some(now);
                    nudges.push(TrayNudge {
                        kind: TrayNudgeKind::NasReconnect,
                        title: "NAS Reconnected".to_string(),
                        body,
                    });
                }
            }
        }

        nudges
    }
}

pub fn format_status_label(
    lightroom_running: bool,
    nas_reachable: bool,
    nas_configured: bool,
) -> String {
    let adobe = if lightroom_running {
        "Lightroom Running"
    } else {
        "Adobe Idle"
    };
    let nas = if !nas_configured {
        "NAS Not Set"
    } else if nas_reachable {
        "NAS Online"
    } else {
        "NAS Offline"
    };
    format!("Status: {} · {}", adobe, nas)
}

fn inspect_catalog_nudge_snapshot(
    cfg: &WatcherConfig,
    lr_started_at: Option<SystemTime>,
) -> CatalogNudgeSnapshot {
    let root = PathBuf::from(&cfg.scan_root);
    let nas_root = PathBuf::from(&cfg.nas_target_path);
    let Ok(catalogs) = scan_catalogs_in_root(&root, &nas_root, &cfg.machine_id) else {
        return CatalogNudgeSnapshot::default();
    };

    let mut checked_out_here = Vec::new();
    let mut pending_nas_push_total = 0usize;
    let mut has_recently_modified_catalog = false;

    for cat in catalogs {
        if matches!(cat.checkout_status, CheckoutStatus::CheckedOutHere { .. }) {
            checked_out_here.push(cat.catalog_name.clone());
        }
        pending_nas_push_total += cat.pending_nas_push_count;

        if !cat.is_nas_only && !has_recently_modified_catalog {
            if let Ok(meta) = std::fs::metadata(&cat.lrcat_file_path) {
                if let Ok(modified) = meta.modified() {
                    if let Some(started) = lr_started_at {
                        if modified >= started {
                            has_recently_modified_catalog = true;
                        }
                    } else {
                        has_recently_modified_catalog = true;
                    }
                }
            }
        }
    }

    CatalogNudgeSnapshot {
        checked_out_here,
        pending_nas_push_total,
        has_recently_modified_catalog,
    }
}

/// Managed Tauri state controlling the opt-in background watcher lifecycle.
/// When `tray_enabled == false`, no background polling loop runs.
#[derive(Default)]
pub struct TrayWatcherController {
    tray_enabled: Arc<AtomicBool>,
    running: Arc<AtomicBool>,
    config_tx: Mutex<Option<watch::Sender<WatcherConfig>>>,
}

impl TrayWatcherController {
    pub fn is_tray_enabled(&self) -> bool {
        self.tray_enabled.load(Ordering::Relaxed)
    }

    pub fn sync(&self, app: &tauri::AppHandle, settings: &AppSettings) {
        let cfg = WatcherConfig::from(settings);
        self.tray_enabled.store(cfg.tray_enabled, Ordering::Relaxed);

        let mut tx_guard = self.config_tx.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(tx) = tx_guard.as_ref() {
            if tx.send(cfg.clone()).is_ok() {
                if !cfg.tray_enabled {
                    *tx_guard = None;
                }
                return;
            }
            *tx_guard = None;
        }

        if !cfg.tray_enabled {
            return;
        }

        if self
            .running
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return;
        }

        let (tx, rx) = watch::channel(cfg);
        *tx_guard = Some(tx);
        drop(tx_guard);

        let app_handle = app.clone();
        let running_flag = Arc::clone(&self.running);
        tauri::async_runtime::spawn(async move {
            run_watcher_loop(app_handle, rx).await;
            running_flag.store(false, Ordering::SeqCst);
        });
    }
}

async fn run_watcher_loop(app: tauri::AppHandle, mut rx: watch::Receiver<WatcherConfig>) {
    tracing::info!("Starting opt-in tray background watcher");
    let mut state = WatcherState::default();
    let mut ticker = tokio::time::interval(WATCHER_POLL_INTERVAL);

    loop {
        tokio::select! {
            _ = ticker.tick() => {}
            changed = rx.changed() => {
                if changed.is_err() {
                    break;
                }
            }
        }

        let cfg = rx.borrow().clone();
        if !cfg.tray_enabled {
            break;
        }

        let nas_path = cfg.nas_target_path.clone();
        let nas_configured = !nas_path.is_empty();
        let probe = tokio::task::spawn_blocking(move || {
            let lr = is_lightroom_running();
            let nas = !nas_path.is_empty() && Path::new(&nas_path).exists();
            (lr, nas)
        })
        .await;

        let Ok((lightroom_running, nas_reachable)) = probe else {
            continue;
        };

        let now = Instant::now();
        let transitions = state.record_tick(&WatcherTick {
            lightroom_running,
            nas_reachable,
            now,
        });

        if transitions.status_changed {
            let label = format_status_label(lightroom_running, nas_reachable, nas_configured);
            update_tray_status(&app, &label);
        }

        let needs_scan = (transitions.lr_exited && cfg.notify_on_lightroom_exit)
            || (transitions.nas_reconnected && cfg.notify_on_nas_reconnect);
        if !needs_scan {
            continue;
        }

        if transitions.lr_exited {
            tokio::time::sleep(LR_EXIT_DEBOUNCE).await;
            if !rx.borrow().tray_enabled {
                break;
            }
        }

        let scan_cfg = cfg.clone();
        let lr_started_at = state.lr_session_started_at();
        let snap = tokio::task::spawn_blocking(move || {
            inspect_catalog_nudge_snapshot(&scan_cfg, lr_started_at)
        })
        .await
        .unwrap_or_default();

        let nudges = state.build_nudges(&transitions, &cfg, &snap, Instant::now());
        for nudge in nudges {
            tracing::info!(
                kind = ?nudge.kind,
                title = %nudge.title,
                "Sending tray nudge notification"
            );
            send_nudge_notification(&app, &nudge);
        }
    }

    tracing::info!("Stopped opt-in tray background watcher");
}
