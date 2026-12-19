import React from "react";
import pkg from "../../package.json";
import {
  HardDrive,
  RefreshCw,
  Server,
  Settings,
  Sun,
  Moon,
  AlertTriangle,
  Layers,
  ShieldCheck,
} from "lucide-react";
import { EnvironmentStatus, PresetsDiffSummary } from "../types";
import { formatBytes, getLocalDriveLabel } from "../utils/format";

interface TopBarProps {
  env: EnvironmentStatus | null;
  scanRoot?: string;
  scanning: boolean;
  presetsStatus?: PresetsDiffSummary | null;
  onOpenPresets?: () => void;
  onRefresh: () => void;
  onOpenSettings: () => void;
  darkMode: boolean;
  onToggleTheme: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  env,
  scanRoot,
  scanning,
  presetsStatus,
  onOpenPresets,
  onRefresh,
  onOpenSettings,
  darkMode,
  onToggleTheme,
}) => {
  const formatFreeSpace = (bytes?: number) => {
    if (bytes === undefined || bytes === null) return "Unknown";
    return formatBytes(bytes, 1);
  };

  const localDriveLabel = getLocalDriveLabel(scanRoot);

  const presetsPill = (() => {
    if (!onOpenPresets) return null;
    const status = presetsStatus?.status;
    if (status === "Synced") {
      return {
        label: "Presets: Synced",
        classes: "bg-brand-emerald/10 text-brand-emerald border-brand-emerald/25 hover:bg-brand-emerald/15",
        title: "Global presets & profiles are in sync with NAS. Click to manage.",
      };
    }
    if (status === "UpdateAvailable") {
      const count =
        (presetsStatus?.new_on_nas.length ?? 0) +
        (presetsStatus?.modified_on_nas.length ?? 0) +
        (presetsStatus?.deleted_on_nas.length ?? 0);
      return {
        label: count > 0 ? `Presets: Update (${count})` : "Presets: Update",
        classes: "bg-brand-blue/15 text-brand-blue border-brand-blue/30 hover:bg-brand-blue/25",
        title: "Newer global presets are available on the NAS. Click to review and pull.",
      };
    }
    if (status === "LocalChanges") {
      return {
        label: "Presets: Local Changes",
        classes: "bg-brand-amber/15 text-brand-amber border-brand-amber/30 hover:bg-brand-amber/25",
        title: "Local presets have changes not yet pushed to NAS. Click to review and push.",
      };
    }
    if (status === "Diverged") {
      const hasConflicts = (presetsStatus?.conflicts.length ?? 0) > 0;
      return {
        label: hasConflicts ? "Presets: Conflicts" : "Presets: Diverged",
        classes: "bg-brand-alert/15 text-brand-alert border-brand-alert/30 hover:bg-brand-alert/25",
        title: "Local and NAS presets both changed. Click to review and merge safely.",
      };
    }
    if (status === "NasNotInitialized") {
      return {
        label: "Presets: Setup",
        classes: "bg-surface-dark text-ink-secondary border-surface-border hover:bg-surface-elevated",
        title: "Global presets not yet initialized on NAS. Click to push initial archive.",
      };
    }
    return {
      label: status === "Offline" ? "Presets: Offline" : "Presets",
      classes: "bg-surface-dark text-ink-muted border-surface-border hover:text-ink-primary",
      title: "Open Global Presets & Profiles sync modal.",
    };
  })();

  return (
    <header className="h-16 px-6 md:px-8 bg-surface-card border-b border-surface-border sticky top-0 z-20 shadow-sm">
      <div className="max-w-[2560px] mx-auto h-full flex items-center justify-between">
        {/* Brand & Title */}
        <div className="flex items-center space-x-3">
          <div className="w-10 h-10 rounded-lg bg-brand-emerald/10 border border-brand-emerald/30 flex items-center justify-center text-brand-emerald flex-shrink-0">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h1 className="font-semibold text-lg tracking-tight text-ink-primary flex items-center gap-2">
              Lightroom Catalog Manager
              <span className="text-xs px-2 py-0.5 rounded bg-brand-blue/15 text-brand-blue border border-brand-blue/30 font-mono font-normal">
                v{pkg.version}
              </span>
            </h1>
            <p className="text-xs text-ink-muted">Integrity-verified catalog backup &amp; guided recovery</p>
          </div>
        </div>

        {/* Global Environment Status Badges */}
        <div className="flex items-center space-x-3">
          {/* Lightroom Status Badge */}
          {env && (
            <div
              className={`flex items-center space-x-1.5 px-3 py-1 rounded-full text-xs font-medium border ${
                env.lightroom_running
                  ? "bg-brand-amber/15 text-brand-amber border-brand-amber/30 animate-pulse"
                  : "bg-brand-emerald/10 text-brand-emerald border-brand-emerald/25"
              }`}
              title={
                env.lightroom_running
                  ? "Lightroom is running. Snapshot & restore actions are locked."
                  : "Lightroom is closed. Catalogs unlocked."
              }
            >
              {env.lightroom_running ? (
                <>
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>Lightroom Running (Locked)</span>
                </>
              ) : (
                <>
                  <span className="w-2 h-2 rounded-full bg-brand-emerald" />
                  <span>Lightroom Closed</span>
                </>
              )}
            </div>
          )}

          {/* NAS Target Reachability Badge */}
          {env && (
            <div
              className={`flex items-center space-x-1.5 px-3 py-1 rounded-full text-xs font-medium border ${
                env.nas_reachable
                  ? "bg-brand-emerald/10 text-brand-emerald border-brand-emerald/25"
                  : "bg-brand-alert/15 text-brand-alert border-brand-alert/30"
              }`}
              title={
                env.nas_resolved_path
                  ? `NAS backup target: ${env.nas_resolved_path}`
                  : "NAS backup target not configured"
              }
            >
              <Server className="w-3.5 h-3.5" />
              <span>NAS: {env.nas_reachable ? "Connected" : "Offline"}</span>
              {env.nas_free_space_bytes !== undefined && env.nas_reachable && (
                <span className="opacity-80 font-mono">
                  ({formatFreeSpace(env.nas_free_space_bytes)} free)
                </span>
              )}
            </div>
          )}

          {/* Global Presets Sync Pill */}
          {presetsPill && (
            <button
              type="button"
              onClick={onOpenPresets}
              className={`flex items-center space-x-1.5 px-3 py-1 rounded-full text-xs font-medium border transition-colors whitespace-nowrap ${presetsPill.classes}`}
              title={presetsPill.title}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>{presetsPill.label}</span>
            </button>
          )}

          {/* Local Disk Space */}
          {env && (
            <div className="hidden md:flex items-center space-x-1.5 px-3 py-1 rounded-full text-xs font-medium bg-surface-dark border border-surface-border text-ink-secondary">
              <HardDrive className="w-3.5 h-3.5 text-ink-muted" />
              <span>{localDriveLabel}</span>
              <span className="text-brand-blue font-mono">
                {formatFreeSpace(env.local_free_space_bytes)} free
              </span>
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="flex items-center space-x-2">
          <button
            onClick={onRefresh}
            disabled={scanning}
            className="p-2 rounded-lg bg-surface-dark hover:bg-surface-border border border-surface-border text-ink-secondary hover:text-ink-primary transition-colors disabled:opacity-50"
            title="Rescan catalogs & check environment"
          >
            <RefreshCw className={`w-4 h-4 ${scanning ? "animate-spin text-brand-blue" : ""}`} />
          </button>

          <button
            onClick={onOpenSettings}
            className="p-2 rounded-lg bg-surface-dark hover:bg-surface-border border border-surface-border text-ink-secondary hover:text-ink-primary transition-colors"
            title="Settings & Paths"
          >
            <Settings className="w-4 h-4" />
          </button>

          <button
            onClick={onToggleTheme}
            className="p-2 rounded-lg bg-surface-dark hover:bg-surface-border border border-surface-border text-ink-secondary hover:text-ink-primary transition-colors"
            title="Toggle Dark / Light Theme"
          >
            {darkMode ? (
              <Sun className="w-4 h-4 text-brand-amber" />
            ) : (
              <Moon className="w-4 h-4 text-brand-blue" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
};
