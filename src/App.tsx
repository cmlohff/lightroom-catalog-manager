import { useCallback, useEffect, useRef, useState } from "react";
import { BackupsDrawer } from "./components/BackupsDrawer";
import { CatalogGrid } from "./components/CatalogGrid";
import { CheckinModal } from "./components/CheckinModal";
import { CheckoutModal } from "./components/CheckoutModal";
import { ForceReleaseModal } from "./components/ForceReleaseModal";
import { PresetsSyncModal } from "./components/PresetsSyncModal";
import { PullCheckinModal } from "./components/PullCheckinModal";
import { RestoreModal } from "./components/RestoreModal";
import { SettingsModal } from "./components/SettingsModal";
import { SnapshotModal } from "./components/SnapshotModal";
import { TopBar } from "./components/TopBar";
import { Toaster, toast } from "./components/ui/sonner";
import { TooltipProvider } from "./components/ui/tooltip";
import { formatIpcError } from "./lib/errors";
import {
  applyDocumentTheme,
  cacheTheme,
  normalizeThemeMode,
  normalizeThemePreset,
  readCachedTheme,
} from "./lib/theme";
import { api } from "./services/ipc";
import type {
  AppSettings,
  CatalogInfo,
  EnvironmentStatus,
  PresetsDiffSummary,
  ThemeMode,
  ThemePreset,
} from "./types";

export function App() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [env, setEnv] = useState<EnvironmentStatus | null>(null);
  const [catalogs, setCatalogs] = useState<CatalogInfo[]>([]);
  const [scanning, setScanning] = useState(false);
  const [themePreset, setThemePreset] = useState<ThemePreset>(() => readCachedTheme().preset);
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => readCachedTheme().mode);
  const darkMode = themeMode === "dark";

  // Active Modals & Drawers
  const [snapshotCatalog, setSnapshotCatalog] = useState<CatalogInfo | null>(null);
  const [restoreCatalog, setRestoreCatalog] = useState<CatalogInfo | null>(null);
  const [restoreInitialBackupPath, setRestoreInitialBackupPath] = useState<string | null>(null);
  const [backupsCatalog, setBackupsCatalog] = useState<CatalogInfo | null>(null);
  const [checkoutCatalog, setCheckoutCatalog] = useState<CatalogInfo | null>(null);
  const [checkinCatalog, setCheckinCatalog] = useState<CatalogInfo | null>(null);
  const [pullCheckinCatalog, setPullCheckinCatalog] = useState<CatalogInfo | null>(null);
  const [forceReleaseCatalog, setForceReleaseCatalog] = useState<CatalogInfo | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isPresetsOpen, setIsPresetsOpen] = useState(false);
  const [presetsStatus, setPresetsStatus] = useState<PresetsDiffSummary | null>(null);
  const [operationRunning, setOperationRunning] = useState(false);
  const envCheckInFlightRef = useRef(false);
  const presetsCheckInFlightRef = useRef(false);
  const prevNasReachableRef = useRef<boolean | null>(null);

  const applyAndSyncTheme = useCallback((preset: ThemePreset, mode: ThemeMode) => {
    setThemePreset(preset);
    setThemeMode(mode);
    applyDocumentTheme(preset, mode);
    cacheTheme(preset, mode);
    api.applyWindowTheme(preset, mode).catch((err) => {
      console.warn("Native window theme sync failed:", err);
    });
  }, []);

  const refreshPresetsStatus = useCallback(async () => {
    if (presetsCheckInFlightRef.current) return;
    presetsCheckInFlightRef.current = true;
    try {
      const diff = await api.getPresetsSyncStatus();
      setPresetsStatus(diff);
    } catch (err) {
      console.error("Presets sync status error:", err);
    } finally {
      presetsCheckInFlightRef.current = false;
    }
  }, []);

  const checkEnvironment = useCallback(
    async (nasPath?: string) => {
      if (envCheckInFlightRef.current) return;
      envCheckInFlightRef.current = true;
      try {
        const status = await api.checkEnvironment(nasPath);
        const wasReachable = prevNasReachableRef.current;
        prevNasReachableRef.current = status.nas_reachable;
        setEnv(status);
        // Refresh presets status automatically when NAS transitions from offline -> online
        if (wasReachable === false && status.nas_reachable) {
          void refreshPresetsStatus();
        }
      } catch (err) {
        console.error("Environment check error:", err);
      } finally {
        envCheckInFlightRef.current = false;
      }
    },
    [refreshPresetsStatus],
  );

  const scanCatalogs = useCallback(async (root?: string) => {
    setScanning(true);
    try {
      const list = await api.scanCatalogs(root);
      setCatalogs(list);
    } catch (err) {
      console.error("Catalog scan error:", err);
    } finally {
      setScanning(false);
    }
  }, []);

  const handleRefresh = useCallback(
    async (overrideSettings?: AppSettings) => {
      const activeSettings = overrideSettings ?? settings;
      if (activeSettings) {
        await checkEnvironment(activeSettings.nas_target_path);
        await Promise.all([scanCatalogs(activeSettings.scan_root), refreshPresetsStatus()]);
      }
    },
    [settings, checkEnvironment, scanCatalogs, refreshPresetsStatus],
  );

  const initApp = useCallback(async () => {
    try {
      const appSettings = await api.getSettings();
      setSettings(appSettings);
      const effectivePreset = normalizeThemePreset(appSettings.theme_preset);
      const effectiveMode = normalizeThemeMode(
        appSettings.theme_mode ?? (appSettings.dark_mode ? "dark" : "light"),
      );
      applyAndSyncTheme(effectivePreset, effectiveMode);

      await checkEnvironment(appSettings.nas_target_path);
      await Promise.all([scanCatalogs(appSettings.scan_root), refreshPresetsStatus()]);
    } catch (err) {
      console.error("Initialization error:", err);
    }
  }, [applyAndSyncTheme, checkEnvironment, scanCatalogs, refreshPresetsStatus]);

  // Load initial settings and environment
  useEffect(() => {
    void initApp();
  }, [initApp]);

  // Keyboard shortcuts (Esc to close drawers/modals unless an operation is running, Ctrl+R / F5 to refresh)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (operationRunning) {
          return;
        }
        setSnapshotCatalog(null);
        setRestoreCatalog(null);
        setRestoreInitialBackupPath(null);
        setBackupsCatalog(null);
        setCheckoutCatalog(null);
        setCheckinCatalog(null);
        setPullCheckinCatalog(null);
        setForceReleaseCatalog(null);
        setIsSettingsOpen(false);
        setIsPresetsOpen(false);
      } else if ((e.ctrlKey && e.key.toLowerCase() === "r") || e.key === "F5") {
        e.preventDefault();
        handleRefresh();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleRefresh, operationRunning]);

  // Window size and maximize persistence across restarts
  useEffect(() => {
    import("@tauri-apps/api/window").then(async ({ getCurrentWindow, LogicalSize }) => {
      try {
        const appWindow = getCurrentWindow();
        const savedMaximized = localStorage.getItem("lcm_window_maximized");
        if (savedMaximized === "true") {
          await appWindow.maximize();
        } else {
          const saved = localStorage.getItem("lcm_window_size");
          if (saved) {
            const { width, height } = JSON.parse(saved);
            if (width >= 960 && height >= 650) {
              await appWindow.setSize(new LogicalSize(width, height));
            }
          }
        }
      } catch {}
    });

    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const handleResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(async () => {
        try {
          const { getCurrentWindow } = await import("@tauri-apps/api/window");
          const appWindow = getCurrentWindow();
          const isMax = await appWindow.isMaximized();
          localStorage.setItem("lcm_window_maximized", isMax ? "true" : "false");
          if (!isMax) {
            localStorage.setItem(
              "lcm_window_size",
              JSON.stringify({ width: window.innerWidth, height: window.innerHeight }),
            );
          }
        } catch {
          localStorage.setItem(
            "lcm_window_size",
            JSON.stringify({ width: window.innerWidth, height: window.innerHeight }),
          );
        }
      }, 300);
    };

    window.addEventListener("resize", handleResize);
    return () => {
      window.removeEventListener("resize", handleResize);
      clearTimeout(resizeTimer);
    };
  }, []);

  // Poll environment periodically with a non-overlapping loop (waits for previous check to finish)
  useEffect(() => {
    if (!settings) return;
    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const scheduleNext = () => {
      if (cancelled) return;
      timerId = setTimeout(async () => {
        if (cancelled) return;
        await checkEnvironment(settings.nas_target_path);
        scheduleNext();
      }, 4000);
    };

    scheduleNext();

    return () => {
      cancelled = true;
      if (timerId !== null) {
        clearTimeout(timerId);
      }
    };
  }, [settings, checkEnvironment]);

  const handleToggleTheme = () => {
    const nextMode: ThemeMode = themeMode === "dark" ? "light" : "dark";
    applyAndSyncTheme(themePreset, nextMode);
    if (settings) {
      const updated: AppSettings = {
        ...settings,
        theme_preset: themePreset,
        theme_mode: nextMode,
        dark_mode: nextMode === "dark",
      };
      setSettings(updated);
      api.updateSettings(updated).catch((err: unknown) => {
        console.error("Failed to persist theme setting:", err);
        toast.error(formatIpcError(err, "Failed to save theme preference"));
      });
    }
  };

  const handleSettingsSaved = (newSettings: AppSettings) => {
    setSettings(newSettings);
    const nextPreset = normalizeThemePreset(newSettings.theme_preset);
    const nextMode = normalizeThemeMode(newSettings.theme_mode);
    applyAndSyncTheme(nextPreset, nextMode);
    handleRefresh(newSettings);
  };

  return (
    <TooltipProvider>
      <div className="flex min-h-screen flex-col bg-background text-foreground transition-colors">
        <TopBar
          env={env}
          scanRoot={settings?.scan_root ?? ""}
          scanning={scanning}
          presetsStatus={presetsStatus}
          onOpenPresets={() => setIsPresetsOpen(true)}
          onRefresh={handleRefresh}
          onOpenSettings={() => setIsSettingsOpen(true)}
          darkMode={darkMode}
          onToggleTheme={handleToggleTheme}
        />

        <main className="flex-1 px-6 py-6 md:px-8 md:py-8 w-full max-w-[2560px] mx-auto">
          <CatalogGrid
            catalogs={catalogs}
            scanning={scanning}
            lightroomRunning={env?.lightroom_running || false}
            nasReachable={env?.nas_reachable || false}
            scanRoot={settings?.scan_root ?? ""}
            nasTargetPath={settings?.nas_target_path ?? ""}
            onSnapshot={(cat) => setSnapshotCatalog(cat)}
            onRestore={(cat) => {
              setRestoreInitialBackupPath(null);
              setRestoreCatalog(cat);
            }}
            onViewBackups={(cat) => setBackupsCatalog(cat)}
            onCheckout={(cat) => setCheckoutCatalog(cat)}
            onCheckin={(cat) => setCheckinCatalog(cat)}
            onPullCheckin={(cat) => setPullCheckinCatalog(cat)}
            onForceRelease={(cat) => setForceReleaseCatalog(cat)}
            onOpenSettings={() => setIsSettingsOpen(true)}
          />
        </main>

        {/* Snapshot Modal */}
        {snapshotCatalog && (
          <SnapshotModal
            catalog={snapshotCatalog}
            nasReachable={env?.nas_reachable || false}
            nasPath={settings?.nas_target_path ?? ""}
            localFreeSpaceBytes={env?.local_free_space_bytes}
            onRunningChange={setOperationRunning}
            onClose={() => {
              if (!operationRunning) setSnapshotCatalog(null);
            }}
            onSuccess={() => {
              handleRefresh();
            }}
          />
        )}

        {/* Restore Modal */}
        {restoreCatalog && (
          <RestoreModal
            catalog={restoreCatalog}
            initialBackupPath={restoreInitialBackupPath}
            onRunningChange={setOperationRunning}
            onClose={() => {
              if (!operationRunning) {
                setRestoreCatalog(null);
                setRestoreInitialBackupPath(null);
              }
            }}
            onSuccess={() => {
              handleRefresh();
            }}
          />
        )}

        {/* Backups Drawer */}
        {backupsCatalog && (
          <BackupsDrawer
            catalog={backupsCatalog}
            retentionLimit={settings?.retention_count || 3}
            nasReachable={env?.nas_reachable || false}
            onRunningChange={setOperationRunning}
            onClose={() => {
              if (!operationRunning) setBackupsCatalog(null);
            }}
            onRestoreFromBackup={(backupPath) => {
              setRestoreInitialBackupPath(backupPath);
              setRestoreCatalog(backupsCatalog);
            }}
            onDataChanged={() => {
              handleRefresh();
            }}
          />
        )}

        {/* Settings Modal */}
        {isSettingsOpen && settings && (
          <SettingsModal
            settings={settings}
            onPreviewTheme={(preset, mode) => applyAndSyncTheme(preset, mode)}
            onClose={() => {
              // Revert live theme preview if the user closed without saving
              applyAndSyncTheme(
                normalizeThemePreset(settings.theme_preset),
                normalizeThemeMode(settings.theme_mode),
              );
              setIsSettingsOpen(false);
            }}
            onSave={handleSettingsSaved}
          />
        )}

        {/* Checkout Modal */}
        {checkoutCatalog && (
          <CheckoutModal
            catalog={checkoutCatalog}
            presetsStatus={presetsStatus}
            photoshopRunning={env?.photoshop_running || false}
            onRunningChange={setOperationRunning}
            onClose={() => {
              if (!operationRunning) setCheckoutCatalog(null);
            }}
            onSuccess={() => {
              handleRefresh();
            }}
          />
        )}

        {/* Checkin Modal */}
        {checkinCatalog && (
          <CheckinModal
            catalog={checkinCatalog}
            presetsStatus={presetsStatus}
            onRunningChange={setOperationRunning}
            onClose={() => {
              if (!operationRunning) setCheckinCatalog(null);
            }}
            onSuccess={() => {
              handleRefresh();
            }}
          />
        )}

        {/* Global Presets Sync Modal */}
        {isPresetsOpen && (
          <PresetsSyncModal
            status={presetsStatus}
            lightroomRunning={env?.lightroom_running || false}
            photoshopRunning={env?.photoshop_running || false}
            nasReachable={env?.nas_reachable || false}
            onRunningChange={setOperationRunning}
            onStatusChanged={() => {
              refreshPresetsStatus();
            }}
            onClose={() => {
              if (!operationRunning) setIsPresetsOpen(false);
            }}
          />
        )}

        {/* Pull Check-In Modal */}
        {pullCheckinCatalog && (
          <PullCheckinModal
            catalog={pullCheckinCatalog}
            onRunningChange={setOperationRunning}
            onClose={() => {
              if (!operationRunning) setPullCheckinCatalog(null);
            }}
            onSuccess={() => {
              handleRefresh();
            }}
          />
        )}

        {/* Force Release Lease Modal */}
        {forceReleaseCatalog && (
          <ForceReleaseModal
            catalog={forceReleaseCatalog}
            onClose={() => setForceReleaseCatalog(null)}
            onSuccess={() => {
              handleRefresh();
            }}
          />
        )}
      </div>
      <Toaster theme={themeMode} position="bottom-right" />
    </TooltipProvider>
  );
}
export default App;
