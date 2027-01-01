import { open } from "@tauri-apps/plugin-dialog";
import { AlertTriangle, RotateCcw, Save, Settings } from "lucide-react";
import type React from "react";
import { useState } from "react";
import type { AppUpdaterState } from "../../hooks/useAppUpdater";
import { formatIpcError } from "../../lib/errors";
import { api } from "../../services/ipc";
import type { AppSettings, ThemeMode, ThemePreset } from "../../types";
import { Alert, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { toast } from "../ui/sonner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import { AppearanceTab } from "./AppearanceTab";
import { BackupTab, PresetsSettingsTab } from "./BackupTab";
import { DiagnosticsTab } from "./DiagnosticsTab";
import { PathsTab, type SettingsFolderField } from "./PathsTab";
import { TrayTab } from "./TrayTab";

interface SettingsModalProps {
  settings: AppSettings;
  updater?: AppUpdaterState;
  onOpenUpdate?: () => void;
  onPreviewTheme?: (preset: ThemePreset, mode: ThemeMode) => void;
  onRunningChange?: (running: boolean) => void;
  onClose: () => void;
  onSave: (newSettings: AppSettings) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings: initialSettings,
  updater,
  onOpenUpdate,
  onPreviewTheme,
  onRunningChange,
  onClose,
  onSave,
}) => {
  const [settings, setSettings] = useState<AppSettings>(initialSettings);
  const [activeTab, setActiveTab] = useState("general");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showLogs, setShowLogs] = useState(false);
  const [recentLogs, setRecentLogs] = useState<string[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  const handleBrowseFolder = async (field: SettingsFolderField, title: string) => {
    try {
      const currentValue = settings[field]?.trim();
      const selected = await open({
        directory: true,
        multiple: false,
        title,
        defaultPath: currentValue || undefined,
      });
      if (typeof selected === "string" && selected.trim().length > 0) {
        setSettings((prev) => ({ ...prev, [field]: selected }));
      }
    } catch (err: unknown) {
      setError(formatIpcError(err, "Failed to open folder picker"));
    }
  };

  const handleOpenLogsFolder = async () => {
    try {
      await api.openLogsFolder();
    } catch (err: unknown) {
      setError(formatIpcError(err, "Failed to open logs folder"));
    }
  };

  const loadRecentLogs = async () => {
    setLoadingLogs(true);
    try {
      const lines = await api.getRecentLogs(120);
      setRecentLogs(lines);
    } catch (err: unknown) {
      setError(formatIpcError(err, "Failed to read logs"));
    } finally {
      setLoadingLogs(false);
    }
  };

  const handleToggleLogs = () => {
    const next = !showLogs;
    setShowLogs(next);
    if (next) {
      void loadRecentLogs();
    }
  };

  const handleThemeSelect = (preset: ThemePreset, mode: ThemeMode) => {
    setSettings((prev) => ({
      ...prev,
      theme_preset: preset,
      theme_mode: mode,
      dark_mode: mode === "dark",
    }));
    onPreviewTheme?.(preset, mode);
  };

  const handleSave = async () => {
    setSaving(true);
    onRunningChange?.(true);
    setError(null);
    try {
      await api.updateSettings(settings);
      toast.success("Settings saved");
      onSave(settings);
      onClose();
    } catch (err: unknown) {
      setError(formatIpcError(err, "Failed to save settings"));
    } finally {
      setSaving(false);
      onRunningChange?.(false);
    }
  };

  const handleResetDefaults = () => {
    const next: AppSettings = {
      scan_root: "",
      nas_target_path: "",
      retention_count: 3,
      zstd_compression_level: 3,
      auto_prune_after_snapshot: true,
      dark_mode: true,
      theme_preset: "darkroom",
      theme_mode: "dark",
      machine_id: initialSettings.machine_id,
      machine_name: initialSettings.machine_name,
      sync_presets_include_modules: false,
      backup_machine_preferences: true,
      presets_retention_count: 5,
      nas_photo_root: "",
      travel_ssd_photo_root: "",
      media_transfer_workers: 4,
      check_for_updates_on_startup: true,
      tray_enabled: false,
      launch_at_login: false,
      notify_on_lightroom_exit: true,
      notify_on_nas_reconnect: true,
    };
    setSettings(next);
    onPreviewTheme?.(next.theme_preset, next.theme_mode);
    toast.info("Defaults restored — save to apply");
  };

  return (
    <Dialog
      open={true}
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent
        showCloseButton={!saving}
        onInteractOutside={(e) => {
          if (saving) e.preventDefault();
        }}
        onEscapeKeyDown={(e) => {
          if (saving) e.preventDefault();
        }}
        className="max-w-xl gap-0 overflow-hidden border-border bg-card p-0 text-card-foreground sm:max-w-xl"
      >
        <DialogHeader className="border-b border-border px-6 py-4 pr-12">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-[var(--ui-radius-btn)] border border-border bg-muted text-foreground">
              <Settings className="size-5" strokeWidth={1.75} />
            </div>
            <div>
              <DialogTitle className="text-[15px] font-semibold">Application Settings</DialogTitle>
              <DialogDescription className="text-xs">
                Directories, retention policies, preset sync, and appearance
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <Tabs value={activeTab} onValueChange={setActiveTab} className="gap-0">
          <div className="border-b border-border bg-muted/50 px-6 pt-2">
            <TabsList variant="line" className="h-9 w-full justify-start gap-4 overflow-x-auto">
              <TabsTrigger value="general" className="px-1 text-xs">
                General &amp; Paths
              </TabsTrigger>
              <TabsTrigger value="backup" className="px-1 text-xs">
                Backup &amp; Retention
              </TabsTrigger>
              <TabsTrigger value="presets" className="px-1 text-xs">
                Global Presets
              </TabsTrigger>
              <TabsTrigger value="tray" className="px-1 text-xs">
                Tray
              </TabsTrigger>
              <TabsTrigger value="appearance" className="px-1 text-xs">
                Appearance &amp; Logs
              </TabsTrigger>
            </TabsList>
          </div>

          <div className="ui-scroll h-[380px] overflow-y-auto px-6 py-5 text-xs">
            {error && (
              <Alert variant="destructive" className="mb-4">
                <AlertTriangle className="size-4" strokeWidth={1.75} />
                <AlertDescription className="font-mono text-xs">{error}</AlertDescription>
              </Alert>
            )}

            <TabsContent value="general" className="mt-0">
              <PathsTab
                settings={settings}
                onChange={setSettings}
                onBrowseFolder={handleBrowseFolder}
              />
            </TabsContent>

            <TabsContent value="backup" className="mt-0">
              <BackupTab settings={settings} onChange={setSettings} />
            </TabsContent>

            <TabsContent value="presets" className="mt-0">
              <PresetsSettingsTab settings={settings} onChange={setSettings} />
            </TabsContent>

            <TabsContent value="tray" className="mt-0">
              <TrayTab settings={settings} onChange={setSettings} />
            </TabsContent>

            <TabsContent value="appearance" className="mt-0 space-y-4">
              <AppearanceTab settings={settings} onSelectTheme={handleThemeSelect} />
              <DiagnosticsTab
                checkForUpdatesOnStartup={settings.check_for_updates_on_startup}
                onCheckForUpdatesOnStartupChange={(enabled) =>
                  setSettings((prev) => ({ ...prev, check_for_updates_on_startup: enabled }))
                }
                updater={updater}
                onOpenUpdate={onOpenUpdate}
                showLogs={showLogs}
                recentLogs={recentLogs}
                loadingLogs={loadingLogs}
                onToggleLogs={handleToggleLogs}
                onRefreshLogs={loadRecentLogs}
                onOpenLogsFolder={handleOpenLogsFolder}
              />
            </TabsContent>
          </div>
        </Tabs>

        <DialogFooter className="flex-row items-center justify-between border-t border-border bg-muted/40 px-6 py-3.5 sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 text-xs text-muted-foreground hover:text-foreground"
            onClick={handleResetDefaults}
          >
            <RotateCcw className="size-4" strokeWidth={1.75} />
            Reset to Defaults
          </Button>

          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" className="h-9" onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" className="h-9" onClick={handleSave} disabled={saving}>
              <Save className="size-4" strokeWidth={1.75} />
              {saving ? "Saving..." : "Save Settings"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
