import React from "react";
import {
  Archive,
  Database,
  EyeOff,
  History,
  Lock,
  RotateCcw,
  Sliders,
  AlertCircle,
  HardDrive,
  Server,
} from "lucide-react";
import { CatalogInfo } from "../types";

interface CatalogCardProps {
  catalog: CatalogInfo;
  disabled: boolean;
  onSnapshot: (catalog: CatalogInfo) => void;
  onRestore: (catalog: CatalogInfo) => void;
  onViewBackups: (catalog: CatalogInfo) => void;
}

export const CatalogCard: React.FC<CatalogCardProps> = ({
  catalog,
  disabled,
  onSnapshot,
  onRestore,
  onViewBackups,
}) => {
  const formatBytes = (bytes: number) => {
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB", "TB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
  };

  const totalDbBytes = catalog.lrcat_size_bytes + catalog.lrcat_data_size_bytes;

  return (
    <div className="bg-surface-card border border-surface-border rounded-xl p-5 shadow-sm hover:border-gray-500/40 transition-all flex flex-col justify-between">
      {/* Top Section */}
      <div>
        <div className="flex items-start justify-between mb-3">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 rounded-lg bg-brand-blue/10 text-brand-blue border border-brand-blue/20">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-semibold text-base text-white tracking-tight flex items-center gap-2">
                {catalog.catalog_name}
                {catalog.is_locked && (
                  <span className="flex items-center gap-1 text-xs px-2 py-0.5 rounded bg-brand-amber/20 text-brand-amber border border-brand-amber/30">
                    <Lock className="w-3 h-3" /> Locked
                  </span>
                )}
              </h2>
              <p
                className="text-xs text-gray-400 font-mono truncate max-w-xs md:max-w-sm"
                title={catalog.catalog_dir}
              >
                {catalog.catalog_dir}
              </p>
            </div>
          </div>

          {/* Preset Badge */}
          {catalog.has_local_presets && (
            <span
              className="text-[11px] px-2 py-0.5 rounded bg-surface-dark border border-surface-border text-gray-300 flex items-center gap-1"
              title="Contains custom presets in 'Lightroom Settings/' folder"
            >
              <Sliders className="w-3 h-3 text-brand-emerald" /> Presets
            </span>
          )}
        </div>

        {/* Quarantine Notice */}
        {catalog.quarantined_files_exist && (
          <div className="mb-3 px-3 py-1.5 rounded-lg bg-brand-amber/10 border border-brand-amber/20 text-brand-amber text-xs flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5" />
              Previous quarantined files exist
            </span>
            <button
              onClick={() => onViewBackups(catalog)}
              className="underline font-medium hover:text-white"
            >
              Manage
            </button>
          </div>
        )}

        {/* Metrics Grid */}
        <div className="grid grid-cols-2 gap-2.5 my-3 text-xs">
          <div className="p-2.5 rounded-lg bg-surface-dark/70 border border-surface-border">
            <span className="text-gray-400 block mb-0.5">Database Size</span>
            <span className="font-mono font-semibold text-white">
              {formatBytes(totalDbBytes)}
            </span>
          </div>

          <div className="p-2.5 rounded-lg bg-surface-dark/70 border border-surface-border">
            <span className="text-gray-400 block mb-0.5 flex items-center gap-1">
              <EyeOff className="w-3 h-3 text-brand-amber" /> Preview Caches
            </span>
            <span className="font-mono text-gray-300 flex items-center gap-1">
              {formatBytes(catalog.preview_size_bytes)}
              <span className="text-[10px] text-brand-emerald px-1 rounded bg-brand-emerald/10 border border-brand-emerald/20">
                Excluded
              </span>
            </span>
          </div>
        </div>

        {/* Backup Status Counters */}
        <div className="flex items-center justify-between text-xs text-gray-400 pt-2 border-t border-surface-border/60">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1" title="Local Backups stored in <CatalogDir>/Backups/">
              <HardDrive className="w-3.5 h-3.5 text-gray-400" />
              <strong className="text-white font-mono">{catalog.local_backup_count}</strong> local
            </span>
            <span className="flex items-center gap-1" title="NAS Backups stored on TrueNAS SMB share">
              <Server className="w-3.5 h-3.5 text-gray-400" />
              <strong className="text-white font-mono">{catalog.nas_backup_count}</strong> NAS
            </span>
          </div>
          <span className="text-[11px] text-gray-500">
            Edited: {catalog.last_modified.split(" ")[0]}
          </span>
        </div>
      </div>

      {/* Action Buttons */}
      <div className="mt-4 pt-3 border-t border-surface-border flex items-center justify-between gap-2">
        <div className="flex items-center space-x-2">
          <button
            onClick={() => onViewBackups(catalog)}
            className="px-3 py-1.5 rounded-lg bg-surface-dark hover:bg-surface-border border border-surface-border text-gray-200 text-xs font-medium flex items-center gap-1.5 transition-colors"
          >
            <History className="w-3.5 h-3.5 text-gray-400" />
            Backups
          </button>

          <button
            onClick={() => onRestore(catalog)}
            disabled={disabled || catalog.is_locked}
            className="px-3 py-1.5 rounded-lg bg-surface-dark hover:bg-surface-border border border-surface-border text-gray-200 text-xs font-medium flex items-center gap-1.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            title={catalog.is_locked ? "Close Lightroom before restoring" : "Restore from backup"}
          >
            <RotateCcw className="w-3.5 h-3.5 text-brand-blue" />
            Restore
          </button>
        </div>

        <button
          onClick={() => onSnapshot(catalog)}
          disabled={disabled || catalog.is_locked}
          className="px-4 py-1.5 rounded-lg bg-brand-emerald hover:bg-brand-emerald/90 text-black text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-sm disabled:opacity-40 disabled:cursor-not-allowed"
          title={catalog.is_locked ? "Close Lightroom before creating a snapshot" : "Create verified backup snapshot"}
        >
          <Archive className="w-3.5 h-3.5" />
          Snapshot Now
        </button>
      </div>
    </div>
  );
};
