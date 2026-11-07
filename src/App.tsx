import { useEffect, useState } from "react";
import { TopBar } from "./components/TopBar";
import { CatalogGrid } from "./components/CatalogGrid";
import { SnapshotModal } from "./components/SnapshotModal";
import { RestoreModal } from "./components/RestoreModal";
import { BackupsDrawer } from "./components/BackupsDrawer";
import { SettingsModal } from "./components/SettingsModal";
import { AppSettings, CatalogInfo, EnvironmentStatus } from "./types";
import { api } from "./services/ipc";

export function App() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [env, setEnv] = useState<EnvironmentStatus | null>(null);
  const [catalogs, setCatalogs] = useState<CatalogInfo[]>([]);
  const [scanning, setScanning] = useState(false);
  const [darkMode, setDarkMode] = useState(true);

  // Active Modals & Drawers
  const [snapshotCatalog, setSnapshotCatalog] = useState<CatalogInfo | null>(null);
  const [restoreCatalog, setRestoreCatalog] = useState<CatalogInfo | null>(null);
  const [backupsCatalog, setBackupsCatalog] = useState<CatalogInfo | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  // Load initial settings and environment
  useEffect(() => {
    initApp();
  }, []);

  const initApp = async () => {
    try {
      const appSettings = await api.getSettings();
      setSettings(appSettings);
      setDarkMode(appSettings.dark_mode);
      if (appSettings.dark_mode) {
        document.documentElement.classList.add("dark");
      } else {
        document.documentElement.classList.remove("dark");
      }

      await checkEnvironment(appSettings.nas_target_path);
      await scanCatalogs(appSettings.scan_root);
    } catch (err) {
      console.error("Initialization error:", err);
    }
  };

  // Keyboard shortcuts (Esc to close drawers/modals, Ctrl+R / F5 to refresh)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSnapshotCatalog(null);
        setRestoreCatalog(null);
        setBackupsCatalog(null);
        setIsSettingsOpen(false);
      } else if ((e.ctrlKey && e.key.toLowerCase() === "r") || e.key === "F5") {
        e.preventDefault();
        handleRefresh();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [settings]);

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

    let resizeTimer: any;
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
              JSON.stringify({ width: window.innerWidth, height: window.innerHeight })
            );
          }
        } catch {
          localStorage.setItem(
            "lcm_window_size",
            JSON.stringify({ width: window.innerWidth, height: window.innerHeight })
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

  // Poll environment periodically (e.g. detect when Lightroom opens or closes)
  useEffect(() => {
    const interval = setInterval(() => {
      if (settings) {
        checkEnvironment(settings.nas_target_path);
      }
    }, 4000);
    return () => clearInterval(interval);
  }, [settings]);

  const checkEnvironment = async (nasPath?: string) => {
    try {
      const status = await api.checkEnvironment(nasPath);
      setEnv(status);
    } catch (err) {
      console.error("Environment check error:", err);
    }
  };

  const scanCatalogs = async (root?: string) => {
    setScanning(true);
    try {
      const list = await api.scanCatalogs(root);
      setCatalogs(list);
    } catch (err) {
      console.error("Catalog scan error:", err);
    } finally {
      setScanning(false);
    }
  };

  const handleRefresh = async () => {
    if (settings) {
      await checkEnvironment(settings.nas_target_path);
      await scanCatalogs(settings.scan_root);
    }
  };

  const handleToggleTheme = () => {
    const newMode = !darkMode;
    setDarkMode(newMode);
    if (newMode) {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
    if (settings) {
      const updated = { ...settings, dark_mode: newMode };
      setSettings(updated);
      api.updateSettings(updated);
    }
  };

  const handleSettingsSaved = (newSettings: AppSettings) => {
    setSettings(newSettings);
    handleRefresh();
  };

  return (
    <div className={`min-h-screen flex flex-col ${darkMode ? "dark bg-surface-dark" : "bg-surface-light"}`}>
      <TopBar
        env={env}
        scanning={scanning}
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
          scanRoot={settings?.scan_root || "C:\\Lightroom Catalogs"}
          onSnapshot={(cat) => setSnapshotCatalog(cat)}
          onRestore={(cat) => setRestoreCatalog(cat)}
          onViewBackups={(cat) => setBackupsCatalog(cat)}
          onOpenSettings={() => setIsSettingsOpen(true)}
        />
      </main>

      {/* Snapshot Modal */}
      {snapshotCatalog && (
        <SnapshotModal
          catalog={snapshotCatalog}
          nasReachable={env?.nas_reachable || false}
          nasPath={settings?.nas_target_path || "Z:\\Photos\\_lightroom-catalog-backups"}
          localFreeSpaceBytes={env?.local_free_space_bytes}
          onClose={() => setSnapshotCatalog(null)}
          onSuccess={() => {
            handleRefresh();
          }}
        />
      )}

      {/* Restore Modal */}
      {restoreCatalog && (
        <RestoreModal
          catalog={restoreCatalog}
          onClose={() => setRestoreCatalog(null)}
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
          onClose={() => setBackupsCatalog(null)}
          onRestoreFromBackup={(_backupPath) => {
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
          onClose={() => setIsSettingsOpen(false)}
          onSave={handleSettingsSaved}
        />
      )}
    </div>
  );
}
export default App;
