use crate::core::progress::OperationRegistry;
use crate::core::tray_watcher::{TrayNudge, TrayWatcherController};
use crate::models::AppSettings;
use std::sync::Mutex;
use tauri::menu::{MenuBuilder, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Wry};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_notification::NotificationExt;

pub const TRAY_ID: &str = "lcm-tray";
pub const MENU_OPEN: &str = "tray_open";
pub const MENU_STATUS: &str = "tray_status";
pub const MENU_CHECK_UPDATES: &str = "tray_check_updates";
pub const MENU_QUIT: &str = "tray_quit";

pub const EVENT_TRAY_CHECK_UPDATES: &str = "tray-check-for-updates";
pub const EVENT_TRAY_QUIT_BLOCKED: &str = "tray-quit-blocked";

/// Managed Tauri state holding a handle to the dynamic status menu item.
#[derive(Default)]
pub struct TrayMenuState {
    status_item: Mutex<Option<MenuItem<Wry>>>,
}

impl TrayMenuState {
    fn set_item(&self, item: Option<MenuItem<Wry>>) {
        let mut guard = self.status_item.lock().unwrap_or_else(|e| e.into_inner());
        *guard = item;
    }

    fn set_text(&self, text: &str) {
        let guard = self.status_item.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(item) = guard.as_ref() {
            if let Err(e) = item.set_text(text) {
                tracing::warn!(error = %e, "Failed to update tray status menu item");
            }
        }
    }
}

/// Restores, shows, and focuses the primary application window.
pub fn show_and_focus_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Updates the tray menu's disabled status row and tray tooltip.
pub fn update_tray_status(app: &AppHandle, status_label: &str) {
    if let Some(menu_state) = app.try_state::<TrayMenuState>() {
        menu_state.set_text(status_label);
    }
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let tooltip = format!("Lightroom Catalog Manager\n{}", status_label);
        let _ = tray.set_tooltip(Some(&tooltip));
    }
}

/// Sends a read-only Windows toast notification via `tauri-plugin-notification`.
pub fn send_nudge_notification(app: &AppHandle, nudge: &TrayNudge) {
    if let Err(e) = app
        .notification()
        .builder()
        .title(&nudge.title)
        .body(&nudge.body)
        .show()
    {
        tracing::warn!(
            error = %e,
            title = %nudge.title,
            "Failed to display tray notification"
        );
    }
}

/// Synchronizes the system tray icon, Windows autostart registry entry, and background watcher
/// with the latest `AppSettings`.
pub fn apply_tray_and_autostart(app: &AppHandle, settings: &AppSettings) {
    sync_autostart(app, settings.tray_enabled && settings.launch_at_login);

    if settings.tray_enabled {
        ensure_tray_icon(app);
    } else {
        remove_tray_icon(app);
    }

    if let Some(watcher) = app.try_state::<TrayWatcherController>() {
        watcher.sync(app, settings);
    }
}

fn sync_autostart(app: &AppHandle, should_enable: bool) {
    let autostart = app.autolaunch();
    let is_enabled = autostart.is_enabled().unwrap_or(false);
    if should_enable && !is_enabled {
        if let Err(e) = autostart.enable() {
            tracing::warn!(error = %e, "Failed to enable Windows autostart");
        } else {
            tracing::info!("Enabled Windows autostart (--minimized)");
        }
    } else if !should_enable && is_enabled {
        if let Err(e) = autostart.disable() {
            tracing::warn!(error = %e, "Failed to disable Windows autostart");
        } else {
            tracing::info!("Disabled Windows autostart");
        }
    }
}

fn ensure_tray_icon(app: &AppHandle) {
    if let Some(existing) = app.tray_by_id(TRAY_ID) {
        let _ = existing.set_visible(true);
        return;
    }

    let open_item = match MenuItem::with_id(
        app,
        MENU_OPEN,
        "Open Lightroom Catalog Manager",
        true,
        None::<&str>,
    ) {
        Ok(i) => i,
        Err(e) => {
            tracing::warn!(error = %e, "Failed to build tray open menu item");
            return;
        }
    };
    let status_item = match MenuItem::with_id(
        app,
        MENU_STATUS,
        "Status: Checking...",
        false,
        None::<&str>,
    ) {
        Ok(i) => i,
        Err(e) => {
            tracing::warn!(error = %e, "Failed to build tray status menu item");
            return;
        }
    };
    let updates_item = match MenuItem::with_id(
        app,
        MENU_CHECK_UPDATES,
        "Check for Updates",
        true,
        None::<&str>,
    ) {
        Ok(i) => i,
        Err(e) => {
            tracing::warn!(error = %e, "Failed to build tray updates menu item");
            return;
        }
    };
    let quit_item = match MenuItem::with_id(app, MENU_QUIT, "Quit", true, None::<&str>) {
        Ok(i) => i,
        Err(e) => {
            tracing::warn!(error = %e, "Failed to build tray quit menu item");
            return;
        }
    };

    let menu = match MenuBuilder::new(app)
        .item(&open_item)
        .item(&status_item)
        .separator()
        .item(&updates_item)
        .separator()
        .item(&quit_item)
        .build()
    {
        Ok(m) => m,
        Err(e) => {
            tracing::warn!(error = %e, "Failed to build tray menu");
            return;
        }
    };

    if let Some(menu_state) = app.try_state::<TrayMenuState>() {
        menu_state.set_item(Some(status_item));
    }

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip("Lightroom Catalog Manager")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            MENU_OPEN => show_and_focus_main_window(app),
            MENU_CHECK_UPDATES => {
                show_and_focus_main_window(app);
                let _ = app.emit(EVENT_TRAY_CHECK_UPDATES, ());
            }
            MENU_QUIT => handle_tray_quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_and_focus_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    if let Err(e) = builder.build(app) {
        tracing::warn!(error = %e, "Failed to create system tray icon");
    } else {
        tracing::info!("Created system tray icon");
    }
}

fn remove_tray_icon(app: &AppHandle) {
    if let Some(menu_state) = app.try_state::<TrayMenuState>() {
        menu_state.set_item(None);
    }
    if let Some(tray) = app.remove_tray_by_id(TRAY_ID) {
        let _ = tray.set_visible(false);
        tracing::info!("Removed system tray icon");
    }
}

fn handle_tray_quit(app: &AppHandle) {
    if let Some(registry) = app.try_state::<OperationRegistry>() {
        if registry.has_active() {
            tracing::warn!("Tray quit blocked because an operation is currently active");
            show_and_focus_main_window(app);
            let _ = app.emit(EVENT_TRAY_QUIT_BLOCKED, ());
            return;
        }
    }
    tracing::info!("Exiting application from system tray menu");
    app.exit(0);
}
