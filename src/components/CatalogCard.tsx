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
  CloudDownload,
  CloudUpload,
  Download,
  Unlock,
  Laptop,
  Layers,
} from "lucide-react";
import { CatalogInfo } from "../types";
import { formatBytes } from "../utils/format";

interface CatalogCardProps {
  catalog: CatalogInfo;
  disabled: boolean;
  nasReachable: boolean;
  nasTargetPath?: string;
  onSnapshot: (catalog: CatalogInfo) => void;
  onRestore: (catalog: CatalogInfo) => void;
  onViewBackups: (catalog: CatalogInfo) => void;
  onCheckout: (catalog: CatalogInfo) => void;
  onCheckin: (catalog: CatalogInfo) => void;
  onPullCheckin: (catalog: CatalogInfo) => void;
  onForceRelease: (catalog: CatalogInfo) => void;
}

export const CatalogCard: React.FC<CatalogCardProps> = ({
  catalog,
  disabled,
  nasReachable,
  nasTargetPath,
  onSnapshot,
  onRestore,
  onViewBackups,
  onCheckout,
  onCheckin,
  onPullCheckin,
  onForceRelease,
}) => {
  const formatShortDate = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.split("T")[0];
    return d.toLocaleDateString();
  };

  const totalDbBytes = catalog.lrcat_size_bytes + catalog.lrcat_data_size_bytes;
  const status = catalog.checkout_status;
  const isCheckedOutHere = status.state === "CheckedOutHere";
  const isCheckedOutElsewhere = status.state === "CheckedOutElsewhere";
  const isCheckinPendingPull = status.state === "CheckinPendingPull";

  const canCheckout =
    !disabled && !catalog.is_locked && nasReachable && catalog.nas_backup_count > 0;

  const nasTooltip = nasTargetPath?.trim()
    ? `NAS backup target (${nasTargetPath.trim()})`
    : "NAS backup target";

  return (
    <div
      className={`bg-surface-card border rounded-xl p-5 shadow-sm hover:border-ink-muted/40 transition-all flex flex-col justify-between ${
        isCheckedOutHere
          ? "border-brand-blue/50"
          : isCheckedOutElsewhere
          ? "border-brand-amber/40"
          : isCheckinPendingPull
          ? "border-brand-emerald/50"
          : "border-surface-border"
      }`}
    >
      {/* Top Section */}
      <div>
        <div className="flex items-start justify-between mb-3 gap-2">
          <div className="flex items-center space-x-2.5 min-w-0 flex-1">
            <div
              className={`p-2 rounded-lg border flex-shrink-0 ${
                catalog.is_nas_only
                  ? "bg-purple-500/10 text-purple-500 dark:text-purple-400 border-purple-500/20"
                  : "bg-brand-blue/10 text-brand-blue border-brand-blue/20"
              }`}
            >
              {catalog.is_nas_only ? (
                <Server className="w-5 h-5" />
              ) : (
                <Database className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="font-semibold text-base text-ink-primary tracking-tight flex items-center gap-2 truncate">
                <span className="truncate">{catalog.catalog_name}</span>
                {catalog.is_locked && (
                  <span className="flex-shrink-0 flex items-center gap-1 text-xs px-2 py-0.5 rounded bg-brand-amber/20 text-brand-amber border border-brand-amber/30">
                    <Lock className="w-3 h-3" /> Locked
                  </span>
                )}
              </h2>
              <p
                className="text-xs text-ink-muted font-mono truncate"
                title={catalog.catalog_dir}
              >
                {catalog.is_nas_only ? `Target: ${catalog.catalog_dir}` : catalog.catalog_dir}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-shrink-0">
            {catalog.is_nas_only && (
              <span className="text-[11px] px-2 py-0.5 rounded bg-purple-500/15 border border-purple-500/30 text-purple-600 dark:text-purple-300 font-medium">
                NAS Only
              </span>
            )}
            {catalog.has_local_presets && (
              <span
                className="text-[11px] px-2 py-0.5 rounded bg-surface-dark border border-surface-border text-ink-secondary flex items-center gap-1"
                title="Contains custom presets in 'Lightroom Settings/' folder"
              >
                <Sliders className="w-3 h-3 text-brand-emerald" /> Presets
              </span>
            )}
          </div>
        </div>

        {/* Checkout Status Banners */}
        {isCheckedOutHere && (
          <div className="mb-3 px-3 py-2 rounded-lg bg-brand-blue/10 border border-brand-blue/35 text-brand-blue text-xs space-y-0.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold flex items-center gap-1.5 text-ink-primary">
                <Laptop className="w-3.5 h-3.5 text-brand-blue flex-shrink-0" />
                Checked Out to This PC
              </span>
              <span className="text-[10px] text-ink-secondary font-mono">
                {formatShortDate(status.lease.checked_out_at)}
              </span>
            </div>
            {status.lease.note && (
              <p className="text-[11px] text-ink-secondary truncate" title={status.lease.note}>
                Note: {status.lease.note}
              </p>
            )}
          </div>
        )}

        {isCheckedOutElsewhere && (
          <div className="mb-3 px-3 py-2 rounded-lg bg-brand-amber/10 border border-brand-amber/30 text-brand-amber text-xs space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium flex items-center gap-1.5 min-w-0">
                <Lock className="w-3.5 h-3.5 flex-shrink-0" />
                <span className="truncate">
                  Checked Out to{" "}
                  <strong className="text-ink-primary">{status.lease.checked_out_by_name}</strong> (
                  {formatShortDate(status.lease.checked_out_at)})
                </span>
              </span>
              <button
                onClick={() => onForceRelease(catalog)}
                className="text-[11px] underline text-ink-secondary hover:text-ink-primary flex items-center gap-0.5 flex-shrink-0"
                title="Emergency lease recovery"
              >
                <Unlock className="w-3 h-3" /> Force Release
              </button>
            </div>
            {status.lease.note && (
              <p className="text-[11px] text-ink-secondary truncate" title={status.lease.note}>
                Trip: {status.lease.note}
              </p>
            )}
          </div>
        )}

        {isCheckinPendingPull && (
          <div className="mb-3 px-3 py-2 rounded-lg bg-brand-emerald/15 border border-brand-emerald/35 text-brand-emerald text-xs flex items-center justify-between gap-2">
            <span className="font-medium truncate">
              New Check-In from{" "}
              <strong className="text-ink-primary">{status.checkin.checked_in_by_name}</strong>
            </span>
            <button
              onClick={() => onPullCheckin(catalog)}
              disabled={disabled || catalog.is_locked || !nasReachable}
              className="px-2.5 py-1 rounded bg-brand-emerald hover:bg-brand-emerald/90 text-black font-semibold text-[11px] flex items-center gap-1 flex-shrink-0 disabled:opacity-40"
            >
              <Download className="w-3 h-3" /> Pull Latest
            </button>
          </div>
        )}

        {/* Pending Deferred NAS Push Notice */}
        {!catalog.is_nas_only && nasReachable && catalog.pending_nas_push_count > 0 && (
          <button
            type="button"
            onClick={() => onViewBackups(catalog)}
            className="w-full mb-3 px-3 py-1.5 rounded-lg bg-brand-blue/10 hover:bg-brand-blue/20 border border-brand-blue/30 text-brand-blue text-xs flex items-center justify-between transition-colors text-left"
          >
            <span className="flex items-center gap-1.5 font-medium">
              <CloudUpload className="w-3.5 h-3.5 flex-shrink-0" />
              {catalog.pending_nas_push_count === 1
                ? "1 local backup pending NAS sync"
                : `${catalog.pending_nas_push_count} local backups pending NAS sync`}
            </span>
            <span className="underline text-[11px] font-semibold">Push</span>
          </button>
        )}

        {/* Quarantine Notice */}
        {catalog.quarantined_files_exist && (
          <div className="mb-3 px-3 py-1.5 rounded-lg bg-brand-amber/10 border border-brand-amber/20 text-brand-amber text-xs flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5" />
              Previous quarantined files exist
            </span>
            <button
              onClick={() => onViewBackups(catalog)}
              className="underline font-medium hover:text-ink-primary"
            >
              Manage
            </button>
          </div>
        )}

        {/* Metrics Grid */}
        {!catalog.is_nas_only ? (
          <div className="grid grid-cols-2 gap-2.5 my-3 text-xs">
            <div
              className="p-2.5 rounded-lg bg-surface-dark/70 border border-surface-border cursor-help"
              title="Total database core size (.lrcat SQLite database and .lrcat-data AI mask store). Backed up and verified."
            >
              <span className="text-ink-muted block mb-0.5">Database Size</span>
              <span className="font-mono font-semibold text-ink-primary">
                {formatBytes(totalDbBytes)}
              </span>
            </div>

            <div
              className="p-2.5 rounded-lg bg-surface-dark/70 border border-surface-border cursor-help"
              title="Disposable .lrdata preview caches. Excluded from backups to save gigabytes of space; automatically regenerated by Lightroom on demand."
            >
              <span className="text-ink-muted block mb-0.5 flex items-center gap-1">
                <EyeOff className="w-3 h-3 text-brand-amber" /> Preview Caches
              </span>
              <span className="font-mono text-ink-secondary flex items-center gap-1">
                {formatBytes(catalog.preview_size_bytes)}
                <span className="text-[10px] text-brand-emerald px-1 rounded bg-brand-emerald/10 border border-brand-emerald/20">
                  Excluded
                </span>
              </span>
            </div>
          </div>
        ) : (
          <div className="my-3 p-2.5 rounded-lg bg-surface-dark/70 border border-surface-border text-xs text-ink-secondary flex items-center justify-between">
            <span className="text-ink-muted">Available on NAS for checkout</span>
            {catalog.nas_smart_previews_available && (
              <span className="text-[11px] text-brand-blue flex items-center gap-1 font-mono">
                <Layers className="w-3 h-3" />
                SP {formatBytes(catalog.nas_smart_previews_size_bytes)}
              </span>
            )}
          </div>
        )}

        {/* Smart Previews Indicator for Local Catalogs */}
        {!catalog.is_nas_only &&
          (catalog.smart_previews_size_bytes > 0 || catalog.nas_smart_previews_available) && (
            <div className="mb-2.5 flex items-center justify-between text-[11px] text-ink-muted px-1">
              <span className="flex items-center gap-1">
                <Layers className="w-3 h-3 text-brand-blue" />
                Smart Previews:
                <strong className="font-mono text-ink-secondary ml-0.5">
                  {catalog.smart_previews_size_bytes > 0
                    ? formatBytes(catalog.smart_previews_size_bytes)
                    : "None locally"}
                </strong>
              </span>
              {catalog.nas_smart_previews_available && (
                <span className="text-brand-blue font-mono">
                  NAS bundle ({formatBytes(catalog.nas_smart_previews_size_bytes)})
                </span>
              )}
            </div>
          )}

        {/* Backup Status Counters */}
        <div className="flex items-center justify-between text-xs text-ink-muted pt-2 border-t border-surface-border/60">
          <div className="flex items-center gap-3">
            {!catalog.is_nas_only && (
              <span className="flex items-center gap-1" title="Local Backups stored in <CatalogDir>/Backups/">
                <HardDrive className="w-3.5 h-3.5 text-ink-muted" />
                <strong className="text-ink-primary font-mono">{catalog.local_backup_count}</strong> local
              </span>
            )}
            <span className="flex items-center gap-1" title={nasTooltip}>
              <Server className="w-3.5 h-3.5 text-ink-muted" />
              <strong className="text-ink-primary font-mono">{catalog.nas_backup_count}</strong> NAS
            </span>
          </div>
          <span className="text-[11px] text-ink-muted">
            {catalog.is_nas_only ? "NAS Backup:" : "Edited:"} {catalog.last_modified.split(" ")[0]}
          </span>
        </div>
      </div>

      {/* Action Buttons */}
      <div className="mt-4 pt-3 border-t border-surface-border flex flex-wrap items-center justify-between gap-2">
        {catalog.is_nas_only ? (
          <>
            <button
              onClick={() => onViewBackups(catalog)}
              className="px-3 py-1.5 rounded-lg bg-surface-dark hover:bg-surface-border border border-surface-border text-ink-secondary hover:text-ink-primary text-xs font-medium flex items-center gap-1.5 transition-colors"
            >
              <History className="w-3.5 h-3.5 text-ink-muted" />
              Backups
            </button>

            <button
              onClick={() => onCheckout(catalog)}
              disabled={!canCheckout || isCheckedOutElsewhere}
              className="px-4 py-1.5 rounded-lg bg-brand-blue hover:bg-brand-blue/90 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-sm disabled:opacity-40 disabled:cursor-not-allowed"
              title={
                isCheckedOutElsewhere
                  ? "Catalog is checked out to another machine"
                  : !nasReachable
                  ? "Connect to NAS to check out"
                  : "Check out this catalog to this PC"
              }
            >
              <CloudDownload className="w-3.5 h-3.5" />
              Check Out to This PC
            </button>
          </>
        ) : isCheckedOutHere ? (
          <>
            <div className="flex items-center space-x-2">
              <button
                onClick={() => onViewBackups(catalog)}
                className="px-2.5 py-1.5 rounded-lg bg-surface-dark hover:bg-surface-border border border-surface-border text-ink-secondary hover:text-ink-primary text-xs font-medium flex items-center gap-1 transition-colors"
              >
                <History className="w-3.5 h-3.5 text-ink-muted" />
                Backups
              </button>
              <button
                onClick={() => onSnapshot(catalog)}
                disabled={disabled || catalog.is_locked}
                className="px-2.5 py-1.5 rounded-lg bg-surface-dark hover:bg-surface-border border border-surface-border text-ink-secondary hover:text-ink-primary text-xs font-medium flex items-center gap-1 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                title="Create a local travel snapshot while checked out"
              >
                <Archive className="w-3.5 h-3.5 text-brand-emerald" />
                Travel Snapshot
              </button>
            </div>

            <button
              onClick={() => onCheckin(catalog)}
              disabled={disabled || catalog.is_locked || !nasReachable}
              className="px-3.5 py-1.5 rounded-lg bg-brand-blue hover:bg-brand-blue/90 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-sm disabled:opacity-40 disabled:cursor-not-allowed"
              title={
                !nasReachable
                  ? "Connect to NAS to check in your changes"
                  : catalog.is_locked
                  ? "Close Lightroom before checking in"
                  : "Upload changes to NAS and release checkout lease"
              }
            >
              <CloudUpload className="w-3.5 h-3.5" />
              Check In
            </button>
          </>
        ) : (
          <>
            <div className="flex items-center space-x-1.5">
              <button
                onClick={() => onViewBackups(catalog)}
                className="px-2.5 py-1.5 rounded-lg bg-surface-dark hover:bg-surface-border border border-surface-border text-ink-secondary hover:text-ink-primary text-xs font-medium flex items-center gap-1 transition-colors"
              >
                <History className="w-3.5 h-3.5 text-ink-muted" />
                Backups
              </button>

              <button
                onClick={() => onRestore(catalog)}
                disabled={disabled || catalog.is_locked || isCheckedOutElsewhere}
                className="px-2.5 py-1.5 rounded-lg bg-surface-dark hover:bg-surface-border border border-surface-border text-ink-secondary hover:text-ink-primary text-xs font-medium flex items-center gap-1 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                title={
                  isCheckedOutElsewhere
                    ? "Disabled while checked out on another machine"
                    : catalog.is_locked
                    ? "Close Lightroom before restoring"
                    : "Restore from backup"
                }
              >
                <RotateCcw className="w-3.5 h-3.5 text-brand-blue" />
                Restore
              </button>

              {status.state === "Available" && (
                <button
                  onClick={() => onCheckout(catalog)}
                  disabled={!canCheckout}
                  className="px-2.5 py-1.5 rounded-lg bg-surface-dark hover:bg-surface-border border border-surface-border text-ink-secondary hover:text-ink-primary text-xs font-medium flex items-center gap-1 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  title={
                    !nasReachable
                      ? "Connect to NAS to check out"
                      : catalog.nas_backup_count === 0
                      ? "Create a NAS snapshot first before checking out"
                      : "Acquire NAS checkout lease for this PC"
                  }
                >
                  <CloudDownload className="w-3.5 h-3.5 text-brand-blue" />
                  Check Out
                </button>
              )}
            </div>

            <button
              onClick={() => onSnapshot(catalog)}
              disabled={disabled || catalog.is_locked || isCheckedOutElsewhere}
              className="px-3.5 py-1.5 rounded-lg bg-brand-emerald hover:bg-brand-emerald/90 text-black text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-sm disabled:opacity-40 disabled:cursor-not-allowed"
              title={
                isCheckedOutElsewhere
                  ? "Disabled while checked out on another machine"
                  : catalog.is_locked
                  ? "Close Lightroom before creating a snapshot"
                  : "Create verified backup snapshot"
              }
            >
              <Archive className="w-3.5 h-3.5" />
              Snapshot
            </button>
          </>
        )}
      </div>
    </div>
  );
};
