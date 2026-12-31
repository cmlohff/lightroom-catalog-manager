import { useCallback, useEffect, useRef, useState } from "react";
import { BackupsDrawer } from "./components/BackupsDrawer";
import { CatalogGrid } from "./components/CatalogGrid";
import { CheckinModal } from "./components/checkout/CheckinModal";
import { CheckoutModal } from "./components/checkout/CheckoutModal";
import { ForceReleaseModal } from "./components/ForceReleaseModal";
import { TravelMediaModal } from "./components/media/TravelMediaModal";
import { PullCheckinModal } from "./components/PullCheckinModal";
import { PresetsSyncModal } from "./components/presets/PresetsSyncModal";
import { RestoreModal } from "./components/RestoreModal";
import { SettingsModal } from "./components/settings/SettingsModal";
import { SnapshotModal } from "./components/snapshot/SnapshotModal";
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

type ActiveDialog =
  | null
  | { type: "snapshot"; catalog: CatalogInfo }
  | { type: "restore"; catalog: CatalogInfo; initialBackupPath: string | null }
  | { type: "backups"; catalog: CatalogInfo }
  | { type: "checkout"; catalog: CatalogInfo }
  | { type: "checkin"; catalog: CatalogInfo }
  | { type: "pullCheckin"; catalog: CatalogInfo }
  | { type: "forceRelease"; catalog: CatalogInfo }
  | { type: "travelMedia"; catalog: CatalogInfo }
  | { type: "settings" }
  | { type: "presets" };

export function App() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [env, setEnv] = useState<EnvironmentStatus | null>(null);
  const [catalogs, setCatalogs] = useState<CatalogInfo[]>([]);
  const [scanning, setScanning] = useState(false);
  const [themePreset, setThemePreset] = useState<ThemePreset>(() => readCachedTheme().preset);
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => readCachedTheme().mode);
  const darkMode = themeMode === "dark";

  const [activeDialog, setActiveDialog] = useState<ActiveDialog>(null);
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

  const closeDialogIfIdle = useCallback(() => {
    if (operationRunning) return;
    if (activeDialog?.type === "settings" && settings) {
      applyAndSyncTheme(
        normalizeThemePreset(settings.theme_preset),
        normalizeThemeMode(settings.theme_mode),
      );
    }
    setActiveDialog(null);
  }, [operationRunning, activeDialog, settings, applyAndSyncTheme]);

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

  useEffect(() => {
    void initApp();
  }, [initApp]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeDialogIfIdle();
      } else if ((e.ctrlKey && e.key.toLowerCase() === "r") || e.key === "F5") {
        e.preventDefault();
        void handleRefresh();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleRefresh, closeDialogIfIdle]);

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

  useEffect(() => {
    if (!settings) return;
    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const scheduleNext = () => {
      if (cancelled) return;
      timerId = setTimeout(async () => {
        if (cancelled) return;
        if (!document.hidden) {
          await checkEnvironment(settings.nas_target_path);
        }
        scheduleNext();
      }, 4000);
    };

    const handleVisibilityChange = () => {
      if (!document.hidden && !cancelled) {
        void checkEnvironment(settings.nas_target_path);
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    scheduleNext();

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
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
    void handleRefresh(newSettings);
  };

  return (
    <TooltipProvider>
      <div className="flex min-h-screen flex-col bg-background text-foreground transition-colors">
        <TopBar
          env={env}
          scanRoot={settings?.scan_root ?? ""}
          scanning={scanning}
          presetsStatus={presetsStatus}
          onOpenPresets={() => setActiveDialog({ type: "presets" })}
          onRefresh={handleRefresh}
          onOpenSettings={() => setActiveDialog({ type: "settings" })}
          darkMode={darkMode}
          onToggleTheme={handleToggleTheme}
        />

        <main className="mx-auto w-full max-w-[2560px] flex-1 px-6 py-6 md:px-8 md:py-8">
          <CatalogGrid
            catalogs={catalogs}
            scanning={scanning}
            lightroomRunning={env?.lightroom_running || false}
            nasReachable={env?.nas_reachable || false}
            scanRoot={settings?.scan_root ?? ""}
            nasTargetPath={settings?.nas_target_path ?? ""}
            onSnapshot={(catalog) => setActiveDialog({ type: "snapshot", catalog })}
            onRestore={(catalog) =>
              setActiveDialog({ type: "restore", catalog, initialBackupPath: null })
            }
            onViewBackups={(catalog) => setActiveDialog({ type: "backups", catalog })}
            onCheckout={(catalog) => setActiveDialog({ type: "checkout", catalog })}
            onCheckin={(catalog) => setActiveDialog({ type: "checkin", catalog })}
            onPullCheckin={(catalog) => setActiveDialog({ type: "pullCheckin", catalog })}
            onForceRelease={(catalog) => setActiveDialog({ type: "forceRelease", catalog })}
            onTravelMedia={(catalog) => setActiveDialog({ type: "travelMedia", catalog })}
            hasPhotoRootsConfigured={Boolean(
              settings?.nas_photo_root?.trim() || settings?.travel_ssd_photo_root?.trim(),
            )}
            onOpenSettings={() => setActiveDialog({ type: "settings" })}
          />
        </main>

        {activeDialog?.type === "snapshot" && (
          <SnapshotModal
            catalog={activeDialog.catalog}
            nasReachable={env?.nas_reachable || false}
            nasPath={settings?.nas_target_path ?? ""}
            localFreeSpaceBytes={env?.local_free_space_bytes}
            onRunningChange={setOperationRunning}
            onClose={closeDialogIfIdle}
            onSuccess={() => void handleRefresh()}
          />
        )}

        {activeDialog?.type === "restore" && (
          <RestoreModal
            catalog={activeDialog.catalog}
            initialBackupPath={activeDialog.initialBackupPath}
            onRunningChange={setOperationRunning}
            onClose={closeDialogIfIdle}
            onSuccess={() => void handleRefresh()}
          />
        )}

        {activeDialog?.type === "backups" && (
          <BackupsDrawer
            catalog={activeDialog.catalog}
            retentionLimit={settings?.retention_count || 3}
            nasReachable={env?.nas_reachable || false}
            onRunningChange={setOperationRunning}
            onClose={closeDialogIfIdle}
            onRestoreFromBackup={(backupPath) =>
              setActiveDialog({
                type: "restore",
                catalog: activeDialog.catalog,
                initialBackupPath: backupPath,
              })
            }
            onDataChanged={() => void handleRefresh()}
          />
        )}

        {activeDialog?.type === "settings" && settings && (
          <SettingsModal
            settings={settings}
            onPreviewTheme={(preset, mode) => applyAndSyncTheme(preset, mode)}
            onRunningChange={setOperationRunning}
            onClose={closeDialogIfIdle}
            onSave={handleSettingsSaved}
          />
        )}

        {activeDialog?.type === "checkout" && (
          <CheckoutModal
            catalog={activeDialog.catalog}
            presetsStatus={presetsStatus}
            photoshopRunning={env?.photoshop_running || false}
            nasPhotoRoot={settings?.nas_photo_root ?? ""}
            defaultSsdPhotoRoot={settings?.travel_ssd_photo_root ?? ""}
            onRunningChange={setOperationRunning}
            onClose={closeDialogIfIdle}
            onSuccess={() => void handleRefresh()}
          />
        )}

        {activeDialog?.type === "checkin" && (
          <CheckinModal
            catalog={activeDialog.catalog}
            presetsStatus={presetsStatus}
            nasPhotoRoot={settings?.nas_photo_root ?? ""}
            defaultSsdPhotoRoot={settings?.travel_ssd_photo_root ?? ""}
            onRunningChange={setOperationRunning}
            onClose={closeDialogIfIdle}
            onSuccess={() => void handleRefresh()}
          />
        )}

        {activeDialog?.type === "travelMedia" && (
          <TravelMediaModal
            catalog={activeDialog.catalog}
            defaultSsdRoot={settings?.travel_ssd_photo_root ?? ""}
            onRunningChange={setOperationRunning}
            onClose={closeDialogIfIdle}
            onSuccess={() => void handleRefresh()}
          />
        )}

        {activeDialog?.type === "presets" && (
          <PresetsSyncModal
            status={presetsStatus}
            lightroomRunning={env?.lightroom_running || false}
            photoshopRunning={env?.photoshop_running || false}
            nasReachable={env?.nas_reachable || false}
            onRunningChange={setOperationRunning}
            onStatusChanged={() => void refreshPresetsStatus()}
            onClose={closeDialogIfIdle}
          />
        )}

        {activeDialog?.type === "pullCheckin" && (
          <PullCheckinModal
            catalog={activeDialog.catalog}
            onRunningChange={setOperationRunning}
            onClose={closeDialogIfIdle}
            onSuccess={() => void handleRefresh()}
          />
        )}

        {activeDialog?.type === "forceRelease" && (
          <ForceReleaseModal
            catalog={activeDialog.catalog}
            onRunningChange={setOperationRunning}
            onClose={closeDialogIfIdle}
            onSuccess={() => void handleRefresh()}
          />
        )}
      </div>
      <Toaster theme={themeMode} position="bottom-right" />
    </TooltipProvider>
  );
}
export default App;
