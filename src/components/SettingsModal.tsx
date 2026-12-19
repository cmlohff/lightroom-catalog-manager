import React, { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  X,
  Settings,
  Folder,
  Server,
  Sliders,
  Save,
  RotateCcw,
  Monitor,
  Layers,
  FileText,
  FolderOpen,
  ChevronDown,
  ChevronRight,
  RefreshCw,
} from "lucide-react";
import { AppSettings } from "../types";
import { api } from "../services/ipc";

interface SettingsModalProps {
  settings: AppSettings;
  onClose: () => void;
  onSave: (newSettings: AppSettings) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings: initialSettings,
  onClose,
  onSave,
}) => {
  const [settings, setSettings] = useState<AppSettings>(initialSettings);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showLogs, setShowLogs] = useState(false);
  const [recentLogs, setRecentLogs] = useState<string[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  const handleBrowseFolder = async (
    field: "scan_root" | "nas_target_path",
    title: string
  ) => {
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
    } catch (err: any) {
      setError(typeof err === "string" ? err : err?.message || "Failed to open folder picker");
    }
  };

  const handleOpenLogsFolder = async () => {
    try {
      await api.openLogsFolder();
    } catch (err: any) {
      setError(typeof err === "string" ? err : err?.message || "Failed to open logs folder");
    }
  };

  const loadRecentLogs = async () => {
    setLoadingLogs(true);
    try {
      const lines = await api.getRecentLogs(120);
      setRecentLogs(lines);
    } catch (err: any) {
      setError(typeof err === "string" ? err : err?.message || "Failed to read logs");
    } finally {
      setLoadingLogs(false);
    }
  };

  const handleToggleLogs = () => {
    const next = !showLogs;
    setShowLogs(next);
    if (next) {
      loadRecentLogs();
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.updateSettings(settings);
      onSave(settings);
      onClose();
    } catch (err: any) {
      setError(typeof err === "string" ? err : err.message || "Failed to save settings");
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefaults = () => {
    setSettings({
      scan_root: "",
      nas_target_path: "",
      retention_count: 3,
      zstd_compression_level: 3,
      auto_prune_after_snapshot: true,
      dark_mode: initialSettings.dark_mode,
      theme_preset: initialSettings.theme_preset,
      theme_mode: initialSettings.theme_mode,
      machine_id: initialSettings.machine_id,
      machine_name: initialSettings.machine_name,
      sync_presets_include_modules: false,
      backup_machine_preferences: true,
      presets_retention_count: 5,
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-surface-card border border-surface-border rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-surface-border flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 rounded-lg bg-surface-dark border border-surface-border text-ink-secondary">
              <Settings className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-semibold text-base text-ink-primary">Application Settings</h2>
              <p className="text-xs text-ink-muted">Configure directories, targets, and retention policies</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-ink-muted hover:text-ink-primary hover:bg-surface-dark transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 text-xs max-h-[75vh] overflow-y-auto">
          {error && (
            <div className="p-3 rounded-lg bg-brand-alert/15 border border-brand-alert/30 text-brand-alert">
              {error}
            </div>
          )}

          {/* Machine Identity */}
          <div className="space-y-1.5">
            <label className="font-semibold text-ink-secondary flex items-center gap-1.5">
              <Monitor className="w-3.5 h-3.5 text-brand-blue" />
              Machine Name (Multi-PC Check-Out Identity)
            </label>
            <input
              type="text"
              value={settings.machine_name}
              onChange={(e) => setSettings({ ...settings, machine_name: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-surface-dark border border-surface-border text-ink-primary placeholder-ink-muted focus:outline-none focus:border-brand-blue"
              placeholder="e.g. Studio-Desktop or Travel-Laptop"
            />
            <p className="text-[11px] text-ink-muted font-mono">
              Machine ID: {settings.machine_id}
            </p>
          </div>

          {/* Local Scan Root */}
          <div className="space-y-1.5">
            <label className="font-semibold text-ink-secondary flex items-center gap-1.5">
              <Folder className="w-3.5 h-3.5 text-brand-blue" />
              Default Catalog Directory (Local Scan Root)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={settings.scan_root}
                onChange={(e) => setSettings({ ...settings, scan_root: e.target.value })}
                className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-surface-dark border border-surface-border text-ink-primary placeholder-ink-muted font-mono focus:outline-none focus:border-brand-blue"
                placeholder="e.g. C:\Users\You\Pictures\Lightroom"
              />
              <button
                type="button"
                onClick={() => handleBrowseFolder("scan_root", "Select Lightroom Catalog Folder")}
                className="px-3 py-2 rounded-lg bg-surface-dark hover:bg-surface-border border border-surface-border text-ink-secondary hover:text-ink-primary font-medium flex items-center gap-1.5 flex-shrink-0 transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Browse...
              </button>
            </div>
            <p className="text-[11px] text-ink-muted">
              The root folder scanned for active catalog folders containing{" "}
              <code className="text-ink-secondary font-mono">*.lrcat</code>.
            </p>
          </div>

          {/* NAS Target Path */}
          <div className="space-y-1.5">
            <label className="font-semibold text-ink-secondary flex items-center gap-1.5">
              <Server className="w-3.5 h-3.5 text-brand-emerald" />
              NAS Backup Target Path (SMB Mapped Drive or UNC Share)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={settings.nas_target_path}
                onChange={(e) => setSettings({ ...settings, nas_target_path: e.target.value })}
                className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-surface-dark border border-surface-border text-ink-primary placeholder-ink-muted font-mono focus:outline-none focus:border-brand-blue"
                placeholder="e.g. \\server\share\lightroom-backups"
              />
              <button
                type="button"
                onClick={() => handleBrowseFolder("nas_target_path", "Select NAS Backup Target Folder")}
                className="px-3 py-2 rounded-lg bg-surface-dark hover:bg-surface-border border border-surface-border text-ink-secondary hover:text-ink-primary font-medium flex items-center gap-1.5 flex-shrink-0 transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Browse...
              </button>
            </div>
            <p className="text-[11px] text-ink-muted">
              Supports mapped drive letters or direct UNC paths (
              <code className="text-ink-secondary font-mono">\\server\share\...</code>).
            </p>
          </div>

          {/* Retention Count Limit */}
          <div className="space-y-1.5">
            <label className="font-semibold text-ink-secondary flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <Sliders className="w-3.5 h-3.5 text-brand-amber" />
                Retention Policy: Keep Latest Copies per Catalog
              </span>
              <span className="font-mono text-ink-primary font-bold">
                {settings.retention_count} backups
              </span>
            </label>
            <input
              type="range"
              min="1"
              max="10"
              value={settings.retention_count}
              onChange={(e) =>
                setSettings({ ...settings, retention_count: parseInt(e.target.value) || 3 })
              }
              className="w-full accent-brand-emerald cursor-pointer"
            />
            <div className="flex justify-between text-[11px] text-ink-muted">
              <span>1 backup</span>
              <span>3 (Default)</span>
              <span>10 backups</span>
            </div>
          </div>

          {/* Zstandard Compression Level */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="font-semibold text-ink-secondary">
                Zstandard Multi-threaded Compression
              </label>
              <span className="font-mono text-brand-blue font-bold px-2 py-0.5 rounded bg-brand-blue/10 border border-brand-blue/30 text-[11px]">
                Level {settings.zstd_compression_level}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setSettings({ ...settings, zstd_compression_level: 1 })}
                className={`py-1.5 px-2 rounded-lg border text-center transition-all ${
                  settings.zstd_compression_level === 1
                    ? "bg-brand-blue/15 border-brand-blue text-ink-primary shadow-sm"
                    : "bg-surface-dark border-surface-border text-ink-muted hover:text-ink-primary"
                }`}
              >
                <div className="font-semibold text-[11px]">Fastest</div>
                <div className="text-[10px] text-ink-muted font-mono">Level 1</div>
              </button>
              <button
                type="button"
                onClick={() => setSettings({ ...settings, zstd_compression_level: 3 })}
                className={`py-1.5 px-2 rounded-lg border text-center transition-all ${
                  settings.zstd_compression_level === 3
                    ? "bg-brand-blue/15 border-brand-blue text-ink-primary shadow-sm"
                    : "bg-surface-dark border-surface-border text-ink-muted hover:text-ink-primary"
                }`}
              >
                <div className="font-semibold text-[11px]">Balanced</div>
                <div className="text-[10px] text-ink-muted font-mono">Level 3 (Default)</div>
              </button>
              <button
                type="button"
                onClick={() => setSettings({ ...settings, zstd_compression_level: 9 })}
                className={`py-1.5 px-2 rounded-lg border text-center transition-all ${
                  settings.zstd_compression_level === 9
                    ? "bg-brand-blue/15 border-brand-blue text-ink-primary shadow-sm"
                    : "bg-surface-dark border-surface-border text-ink-muted hover:text-ink-primary"
                }`}
              >
                <div className="font-semibold text-[11px]">Maximum</div>
                <div className="text-[10px] text-ink-muted font-mono">Level 9</div>
              </button>
            </div>

            <input
              type="range"
              min="1"
              max="9"
              value={settings.zstd_compression_level}
              onChange={(e) =>
                setSettings({ ...settings, zstd_compression_level: parseInt(e.target.value) || 3 })
              }
              className="w-full accent-brand-blue cursor-pointer mt-1"
            />
            <p className="text-[11px] text-ink-muted">
              Compression runs across all available CPU cores using native Zstandard multithreading (
              <code className="text-ink-secondary font-mono">zstdmt</code>).
            </p>
          </div>

          {/* Auto-Prune Checkbox */}
          <div className="p-3 rounded-lg bg-surface-dark border border-surface-border flex items-start space-x-3">
            <input
              type="checkbox"
              id="autoPrune"
              checked={settings.auto_prune_after_snapshot}
              onChange={(e) =>
                setSettings({ ...settings, auto_prune_after_snapshot: e.target.checked })
              }
              className="mt-0.5 rounded border-surface-border text-brand-emerald focus:ring-0"
            />
            <div>
              <label htmlFor="autoPrune" className="font-semibold text-ink-primary block cursor-pointer">
                Automatically prune expired backups after each snapshot
              </label>
              <p className="text-[11px] text-ink-muted">
                When enabled, local and NAS backups exceeding your retention limit (
                {settings.retention_count}) will be automatically cleaned up.
              </p>
            </div>
          </div>

          {/* Global Presets & Settings */}
          <div className="p-3.5 rounded-lg bg-surface-dark border border-surface-border space-y-3">
            <div className="flex items-center gap-1.5 text-ink-primary font-semibold">
              <Layers className="w-3.5 h-3.5 text-brand-blue" />
              <span>Global Presets &amp; Settings</span>
            </div>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.backup_machine_preferences}
                onChange={(e) =>
                  setSettings({ ...settings, backup_machine_preferences: e.target.checked })
                }
                className="mt-0.5 rounded border-surface-border text-brand-emerald focus:ring-0"
              />
              <div>
                <span className="font-medium text-ink-primary block">
                  Back up per-machine Lightroom preferences
                </span>
                <span className="text-[11px] text-ink-muted">
                  Saves <code className="font-mono text-ink-secondary">Lightroom\Preferences\</code>{" "}
                  per PC on NAS for disaster recovery only (never synced across machines).
                </span>
              </div>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.sync_presets_include_modules}
                onChange={(e) =>
                  setSettings({ ...settings, sync_presets_include_modules: e.target.checked })
                }
                className="mt-0.5 rounded border-surface-border text-brand-blue focus:ring-0"
              />
              <div>
                <span className="font-medium text-ink-primary block">
                  Include third-party plugins (<code className="font-mono">Lightroom\Modules\</code>)
                </span>
                <span className="text-[11px] text-ink-muted">
                  Opt-in sync for Lightroom plugins. Keep off if plugins are machine-specific or
                  licensed per computer.
                </span>
              </div>
            </label>

            <div className="space-y-1 pt-1 border-t border-surface-border/60">
              <div className="flex items-center justify-between">
                <label htmlFor="presetsRetention" className="font-medium text-ink-secondary">
                  Preset Archive Retention (NAS &amp; Local Rollbacks)
                </label>
                <span className="font-mono text-ink-primary font-bold">
                  {settings.presets_retention_count} copies
                </span>
              </div>
              <input
                id="presetsRetention"
                type="range"
                min="1"
                max="15"
                value={settings.presets_retention_count}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    presets_retention_count: parseInt(e.target.value, 10) || 5,
                  })
                }
                className="w-full accent-brand-blue cursor-pointer"
              />
            </div>
          </div>

          {/* Diagnostics & Rotating Logs */}
          <div className="p-3 rounded-lg bg-surface-dark border border-surface-border space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-ink-primary font-semibold">
                <FileText className="w-3.5 h-3.5 text-brand-blue" />
                <span>Diagnostics &amp; Rotating Logs</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleToggleLogs}
                  className="px-2.5 py-1 rounded-lg bg-surface-card hover:bg-surface-border border border-surface-border text-ink-secondary hover:text-ink-primary text-[11px] font-medium flex items-center gap-1 transition-colors"
                >
                  {showLogs ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                  Recent Logs
                </button>
                <button
                  type="button"
                  onClick={handleOpenLogsFolder}
                  className="px-2.5 py-1 rounded-lg bg-brand-blue/15 hover:bg-brand-blue/25 border border-brand-blue/30 text-brand-blue text-[11px] font-semibold flex items-center gap-1 transition-colors"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Open Logs Folder
                </button>
              </div>
            </div>
            <p className="text-[11px] text-ink-muted">
              Daily rotating logs are stored in{" "}
              <code className="font-mono text-ink-secondary">%APPDATA%\LightroomCatalogManager\logs</code>{" "}
              (last 14 days retained).
            </p>

            {showLogs && (
              <div className="space-y-1.5 pt-1 border-t border-surface-border/60">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase tracking-wider text-ink-muted">
                    Latest Entries ({recentLogs.length})
                  </span>
                  <button
                    type="button"
                    onClick={loadRecentLogs}
                    disabled={loadingLogs}
                    className="text-[11px] text-ink-muted hover:text-ink-primary flex items-center gap-1"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingLogs ? "animate-spin" : ""}`} />
                    Refresh
                  </button>
                </div>
                <pre className="p-2.5 rounded-lg bg-surface-card border border-surface-border text-[10px] font-mono text-ink-secondary max-h-40 overflow-y-auto whitespace-pre-wrap break-all">
                  {loadingLogs
                    ? "Loading logs..."
                    : recentLogs.length > 0
                    ? recentLogs.join("\n")
                    : "No log entries yet."}
                </pre>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-surface-dark border-t border-surface-border flex items-center justify-between">
          <button
            onClick={handleResetDefaults}
            className="text-ink-muted hover:text-ink-primary text-xs flex items-center gap-1 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset to Defaults
          </button>

          <div className="flex items-center space-x-3">
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-surface-card hover:bg-surface-border border border-surface-border text-ink-secondary hover:text-ink-primary text-xs font-medium transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              disabled={saving}
              className="px-5 py-2 rounded-lg bg-brand-emerald hover:bg-brand-emerald/90 text-black text-xs font-semibold transition-colors shadow-sm flex items-center gap-1.5 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? "Saving..." : "Save Settings"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
