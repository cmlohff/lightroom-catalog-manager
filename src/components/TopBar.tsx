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
  ShieldCheck,
} from "lucide-react";
import { EnvironmentStatus } from "../types";

interface TopBarProps {
  env: EnvironmentStatus | null;
  scanning: boolean;
  onRefresh: () => void;
  onOpenSettings: () => void;
  darkMode: boolean;
  onToggleTheme: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  env,
  scanning,
  onRefresh,
  onOpenSettings,
  darkMode,
  onToggleTheme,
}) => {
  const formatBytes = (bytes?: number) => {
    if (!bytes && bytes !== 0) return "Unknown";
    const gb = bytes / (1024 * 1024 * 1024);
    return `${gb.toFixed(1)} GB`;
  };

  return (
    <header className="h-16 px-6 md:px-8 bg-surface-card border-b border-surface-border sticky top-0 z-20 shadow-md">
      <div className="max-w-[2560px] mx-auto h-full flex items-center justify-between">
        {/* Brand & Title */}
        <div className="flex items-center space-x-3">
          <div className="w-10 h-10 rounded-lg bg-brand-emerald/10 border border-brand-emerald/30 flex items-center justify-center text-brand-emerald flex-shrink-0">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h1 className="font-semibold text-lg tracking-tight text-white dark:text-white flex items-center gap-2">
              Lightroom Catalog Manager
              <span className="text-xs px-2 py-0.5 rounded bg-brand-blue/20 text-brand-blue border border-brand-blue/30 font-mono font-normal">
                v{pkg.version}
              </span>
            </h1>
            <p className="text-xs text-gray-400">Integrity-verified catalog backup & guided recovery</p>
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
                : "bg-brand-emerald/10 text-brand-emerald border-brand-emerald/20"
            }`}
            title={env.lightroom_running ? "Lightroom is running. Snapshot & restore actions are locked." : "Lightroom is closed. Catalogs unlocked."}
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
                ? "bg-brand-emerald/10 text-brand-emerald border-brand-emerald/20"
                : "bg-brand-alert/15 text-brand-alert border-brand-alert/30"
            }`}
            title={`Target path: ${env.nas_resolved_path}`}
          >
            <Server className="w-3.5 h-3.5" />
            <span>
              NAS: {env.nas_reachable ? "Connected" : "Offline"}
            </span>
            {env.nas_free_space_bytes !== undefined && env.nas_reachable && (
              <span className="opacity-70 font-mono">({formatBytes(env.nas_free_space_bytes)} free)</span>
            )}
          </div>
        )}

        {/* Local Disk Space */}
        {env && (
          <div className="hidden md:flex items-center space-x-1.5 px-3 py-1 rounded-full text-xs font-medium bg-surface-dark border border-surface-border text-gray-300">
            <HardDrive className="w-3.5 h-3.5 text-gray-400" />
            <span>Local C:</span>
            <span className="text-brand-blue font-mono">{formatBytes(env.local_free_space_bytes)} free</span>
          </div>
        )}
      </div>

      {/* Action Buttons */}
      <div className="flex items-center space-x-2">
        <button
          onClick={onRefresh}
          disabled={scanning}
          className="p-2 rounded-lg bg-surface-dark hover:bg-surface-border border border-surface-border text-gray-300 transition-colors disabled:opacity-50"
          title="Rescan catalogs & check environment"
        >
          <RefreshCw className={`w-4 h-4 ${scanning ? "animate-spin text-brand-blue" : ""}`} />
        </button>

        <button
          onClick={onOpenSettings}
          className="p-2 rounded-lg bg-surface-dark hover:bg-surface-border border border-surface-border text-gray-300 transition-colors"
          title="Settings & Paths"
        >
          <Settings className="w-4 h-4" />
        </button>

        <button
          onClick={onToggleTheme}
          className="p-2 rounded-lg bg-surface-dark hover:bg-surface-border border border-surface-border text-gray-300 transition-colors"
          title="Toggle Dark / Light Theme"
        >
          {darkMode ? <Sun className="w-4 h-4 text-brand-amber" /> : <Moon className="w-4 h-4 text-brand-blue" />}
        </button>
      </div>
      </div>
    </header>
  );
};
