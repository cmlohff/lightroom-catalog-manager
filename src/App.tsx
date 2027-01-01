import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackupsDrawer } from "./components/backups/BackupsDrawer";
import type { CatalogActions } from "./components/catalog/CatalogCardActions";
import { CatalogGrid } from "./components/catalog/CatalogGrid";
import { CheckinModal } from "./components/checkout/CheckinModal";
import { CheckoutModal } from "./components/checkout/CheckoutModal";
import { ForceReleaseModal } from "./components/checkout/ForceReleaseModal";
import { PullCheckinModal } from "./components/checkout/PullCheckinModal";
import { TravelMediaModal } from "./components/media/TravelMediaModal";
import { PresetsSyncModal } from "./components/presets/PresetsSyncModal";
import { RestoreModal } from "./components/RestoreModal";
import { SettingsModal } from "./components/settings/SettingsModal";
import { SnapshotModal } from "./components/snapshot/SnapshotModal";
import { TopBar } from "./components/TopBar";
import { UpdateModal } from "./components/UpdateModal";
import { Toaster, toast } from "./components/ui/sonner";
import { TooltipProvider } from "./components/ui/tooltip";
import { useAppUpdater } from "./hooks/useAppUpdater";
import { useEnvironmentPolling } from "./hooks/useEnvironmentPolling";
import { useWindowGeometry } from "./hooks/useWindowGeometry";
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
  | { type: "presets" }
  | { type: "update" };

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

  useWindowGeometry();
  useEnvironmentPolling(settings, checkEnvironment);
  const updater = useAppUpdater({
    enabled: settings !== null,
    checkOnStartup: settings?.check_for_updates_on_startup ?? true,
    operationRunning,
  });

  useEffect(() => {
    let active = true;
    const unlisteners: Array<() => void> = [];

    void listen("tray-check-for-updates", async () => {
      const found = await updater.checkForUpdates(true);
      if (!active) return;
      if (found) {
        setActiveDialog({ type: "update" });
      } else {
        toast.info("You are running the latest version.");
      }
    })
      .then((unlisten) => {
        if (active) unlisteners.push(unlisten);
        else unlisten();
      })
      .catch(() => {});

    void listen("tray-quit-blocked", () => {
      if (active) {
        toast.warning(
          "An operation is currently running. Wait for it to finish or cancel it before quitting.",
        );
      }
    })
      .then((unlisten) => {
        if (active) unlisteners.push(unlisten);
        else unlisten();
      })
      .catch(() => {});

    return () => {
      active = false;
      for (const unlisten of unlisteners) unlisten();
    };
  }, [updater.checkForUpdates]);

  const catalogActions = useMemo<CatalogActions>(
    () => ({
      onSnapshot: (catalog) => setActiveDialog({ type: "snapshot", catalog }),
      onRestore: (catalog) =>
        setActiveDialog({ type: "restore", catalog, initialBackupPath: null }),
      onViewBackups: (catalog) => setActiveDialog({ type: "backups", catalog }),
      onCheckout: (catalog) => setActiveDialog({ type: "checkout", catalog }),
      onCheckin: (catalog) => setActiveDialog({ type: "checkin", catalog }),
      onPullCheckin: (catalog) => setActiveDialog({ type: "pullCheckin", catalog }),
      onForceRelease: (catalog) => setActiveDialog({ type: "forceRelease", catalog }),
      onTravelMedia: (catalog) => setActiveDialog({ type: "travelMedia", catalog }),
    }),
    [],
  );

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
          availableUpdateVersion={updater.availableUpdate?.version ?? null}
          onOpenUpdate={() => setActiveDialog({ type: "update" })}
        />

        <main className="mx-auto w-full max-w-[2560px] flex-1 px-6 py-6 md:px-8 md:py-8">
          <CatalogGrid
            catalogs={catalogs}
            scanning={scanning}
            lightroomRunning={env?.lightroom_running || false}
            nasReachable={env?.nas_reachable || false}
            scanRoot={settings?.scan_root ?? ""}
            nasTargetPath={settings?.nas_target_path ?? ""}
            actions={catalogActions}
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
            updater={updater}
            onOpenUpdate={() => setActiveDialog({ type: "update" })}
            onPreviewTheme={(preset, mode) => applyAndSyncTheme(preset, mode)}
            onRunningChange={setOperationRunning}
            onClose={closeDialogIfIdle}
            onSave={handleSettingsSaved}
          />
        )}

        {activeDialog?.type === "update" && (
          <UpdateModal
            updater={updater}
            operationRunning={operationRunning}
            onRunningChange={setOperationRunning}
            onClose={closeDialogIfIdle}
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
