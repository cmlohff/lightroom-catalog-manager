import React, { useEffect, useRef, useState } from "react";
import {
  RotateCcw,
  Ban,
  CheckCircle2,
  Clock,
  ShieldCheck,
  X,
  AlertTriangle,
  HardDrive,
  Server,
} from "lucide-react";
import { BackupFileMeta, CatalogInfo, ProgressEvent, RestoreReport } from "../types";
import { api } from "../services/ipc";

interface RestoreModalProps {
  catalog: CatalogInfo | null;
  initialBackupPath?: string | null;
  onRunningChange?: (running: boolean) => void;
  onClose: () => void;
  onSuccess: () => void;
}

export const RestoreModal: React.FC<RestoreModalProps> = ({
  catalog,
  initialBackupPath,
  onRunningChange,
  onClose,
  onSuccess,
}) => {
  const [backups, setBackups] = useState<BackupFileMeta[]>([]);
  const [loadingBackups, setLoadingBackups] = useState(true);
  const [selectedBackup, setSelectedBackup] = useState<string>("");
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [progress, setProgress] = useState<ProgressEvent | null>(null);
  const [report, setReport] = useState<RestoreReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const operationIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (catalog) {
      loadBackups();
    }
  }, [catalog, initialBackupPath]);

  const loadBackups = async () => {
    if (!catalog) return;
    setLoadingBackups(true);
    try {
      const list = await api.getCatalogBackups(catalog.catalog_dir, catalog.catalog_name);
      setBackups(list);
      if (initialBackupPath && list.some((b) => b.path === initialBackupPath)) {
        setSelectedBackup(initialBackupPath);
      } else if (list.length > 0) {
        setSelectedBackup(list[0].path);
      } else {
        setSelectedBackup("");
      }
    } catch (err: any) {
      setError(err?.toString() || "Failed to load backups");
    } finally {
      setLoadingBackups(false);
    }
  };

  if (!catalog) return null;

  const handleStartRestore = async () => {
    if (!selectedBackup) return;
    const opId = crypto.randomUUID();
    operationIdRef.current = opId;
    setRunning(true);
    setCancelling(false);
    setCancelled(false);
    setProgress(null);
    onRunningChange?.(true);
    setError(null);
    setReport(null);

    try {
      const result = await api.restoreSnapshot(
        {
          operation_id: opId,
          backup_file_path: selectedBackup,
          catalog_dir: catalog.catalog_dir,
          catalog_name: catalog.catalog_name,
        },
        (ev) => {
          setProgress(ev);
        }
      );
      setReport(result);
      onSuccess();
    } catch (err: any) {
      const msg = typeof err === "string" ? err : err?.message || "Restoration failed";
      if (msg === "OPERATION_CANCELLED") {
        setCancelled(true);
      } else {
        setError(msg);
      }
    } finally {
      operationIdRef.current = null;
      setRunning(false);
      setCancelling(false);
      onRunningChange?.(false);
    }
  };

  const handleCancelOperation = async () => {
    if (!operationIdRef.current || cancelling || progress?.phase === "Promoting") return;
    setCancelling(true);
    try {
      await api.cancelOperation(operationIdRef.current);
    } catch (e) {
      console.error("Failed to cancel restore:", e);
    }
  };

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB", "TB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-surface-card border border-surface-border rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-surface-border flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 rounded-lg bg-brand-blue/10 text-brand-blue border border-brand-blue/30">
              <RotateCcw className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-semibold text-base text-white">Guided Catalog Restoration</h2>
              <p className="text-xs text-gray-400 font-mono">{catalog.catalog_name}</p>
            </div>
          </div>
          {!running && (
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-surface-dark transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-6 space-y-5">
          {!report && !error && !cancelled && (
            <>
              {/* Surgical Quarantine Safety Notice */}
              <div className="p-4 rounded-xl bg-brand-blue/10 border border-brand-blue/20 text-xs space-y-2">
                <span className="font-semibold text-white flex items-center gap-1.5 text-sm">
                  <ShieldCheck className="w-4 h-4 text-brand-emerald" /> Zero-Loss Surgical Quarantine
                </span>
                <p className="text-gray-300">
                  Restoring will rename your current database files in place to{" "}
                  <code className="text-brand-blue font-mono">*.quarantined_&lt;timestamp&gt;</code>. Your existing{" "}
                  <strong className="text-white">Previews.lrdata</strong> folder will remain untouched and completely preserved.
                </p>
              </div>

              {/* Backup Selector */}
              <div className="space-y-2">
                <label className="text-xs font-semibold text-gray-300 block">
                  Select Backup Archive to Restore:
                </label>

                {loadingBackups ? (
                  <div className="p-4 text-center text-xs text-gray-400">Loading historical archives...</div>
                ) : backups.length > 0 ? (
                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    {backups.map((b) => (
                      <div
                        key={b.path}
                        onClick={() => !running && setSelectedBackup(b.path)}
                        className={`p-3 rounded-lg border text-xs cursor-pointer flex items-center justify-between transition-all ${
                          selectedBackup === b.path
                            ? "bg-surface-dark border-brand-blue ring-1 ring-brand-blue text-white"
                            : "bg-surface-dark/50 border-surface-border hover:border-gray-500 text-gray-300"
                        }`}
                      >
                        <div className="flex items-center space-x-2.5 truncate">
                          {b.is_nas ? (
                            <Server className="w-4 h-4 text-brand-blue flex-shrink-0" />
                          ) : (
                            <HardDrive className="w-4 h-4 text-brand-emerald flex-shrink-0" />
                          )}
                          <div className="truncate">
                            <span className="font-mono font-medium block truncate">{b.filename}</span>
                            <span className="text-[11px] text-gray-400">{b.created_at}</span>
                          </div>
                        </div>

                        <div className="text-right font-mono flex-shrink-0 ml-3">
                          <span>{formatBytes(b.size_bytes)}</span>
                          <span className="block text-[10px] text-gray-400">
                            {b.is_nas ? "NAS SMB" : "Local"}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-4 rounded-lg bg-surface-dark border border-surface-border text-center text-xs text-gray-400">
                    No backup archives found for this catalog.
                  </div>
                )}
              </div>

              {/* Progress Stepper & Bar */}
              {running && (
                <div className="space-y-3 pt-2">
                  <div className="flex justify-between items-center text-xs text-gray-300 gap-2">
                    <span className="font-medium text-brand-blue flex items-center gap-1.5 truncate">
                      <Clock className="w-3.5 h-3.5 animate-spin flex-shrink-0" />
                      <span className="truncate">
                        {cancelling
                          ? "Cancelling and cleaning up staging files..."
                          : progress?.message || "Restoring catalog..."}
                      </span>
                    </span>
                    <div className="flex items-center gap-2 font-mono text-[11px] text-gray-400 flex-shrink-0">
                      {progress && progress.total_bytes > 0 && (
                        <span>
                          {Math.min(
                            100,
                            Math.round((progress.bytes_processed / progress.total_bytes) * 100)
                          )}
                          % ({formatBytes(progress.bytes_processed)} /{" "}
                          {formatBytes(progress.total_bytes)})
                        </span>
                      )}
                      {progress && progress.rate_mb_s > 0.05 && (
                        <span className="text-brand-blue">{progress.rate_mb_s.toFixed(1)} MB/s</span>
                      )}
                    </div>
                  </div>

                  <div className="w-full h-2 rounded-full bg-surface-dark border border-surface-border overflow-hidden">
                    {progress && progress.total_bytes > 0 ? (
                      <div
                        className="h-full bg-brand-blue transition-all duration-150 ease-out"
                        style={{
                          width: `${Math.min(100, Math.max(2, Math.round((progress.bytes_processed / progress.total_bytes) * 100)))}%`,
                        }}
                      />
                    ) : (
                      <div className="h-full bg-brand-blue animate-pulse w-full" />
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          {/* Success Report */}
          {report && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-brand-emerald/10 border border-brand-emerald/30 text-white flex items-start space-x-3">
                <CheckCircle2 className="w-6 h-6 text-brand-emerald flex-shrink-0 mt-0.5" />
                <div>
                  <h3 className="font-semibold text-sm">Catalog Restored Successfully</h3>
                  <div className="text-xs text-gray-300 mt-1 space-y-0.5">
                    {report.lrcat_verified && (
                      <p className="flex items-center gap-1.5 text-brand-emerald">
                        <span>✓</span> SQLite catalog database verified (.lrcat)
                      </p>
                    )}
                    {report.data_store_verified && (
                      <p className="flex items-center gap-1.5 text-brand-emerald">
                        <span>✓</span> RocksDB AI mask store verified ({report.data_file_count} files)
                      </p>
                    )}
                    {report.blake3_verified && (
                      <p className="flex items-center gap-1.5 text-brand-emerald">
                        <span>✓</span> Archive BLAKE3 checksum verified
                      </p>
                    )}
                    <p className="text-gray-400 pt-0.5">All preview caches preserved in place.</p>
                  </div>
                </div>
              </div>

              {report.warning && (
                <div className="p-3 rounded-lg bg-brand-amber/10 border border-brand-amber/30 text-brand-amber text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  <span>{report.warning}</span>
                </div>
              )}

              <div className="p-4 rounded-xl bg-surface-dark border border-surface-border space-y-2 text-xs">
                <div>
                  <span className="text-gray-400 block mb-1">Restored Database Files:</span>
                  <ul className="space-y-1 font-mono text-brand-emerald">
                    {report.restored_files.map((f) => (
                      <li key={f} className="truncate">
                        ✓ {f}
                      </li>
                    ))}
                  </ul>
                </div>

                {report.quarantined_files.length > 0 && (
                  <div className="pt-2 border-t border-surface-border/60">
                    <span className="text-gray-400 block mb-1">Quarantined Original Files:</span>
                    <ul className="space-y-1 font-mono text-brand-amber">
                      {report.quarantined_files.map((f) => (
                        <li key={f} className="truncate">
                          ! {f}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Cancelled Neutral Banner */}
          {cancelled && (
            <div className="p-4 rounded-xl bg-surface-dark border border-surface-border text-gray-200 flex items-start space-x-3">
              <Ban className="w-5 h-5 text-gray-400 flex-shrink-0 mt-0.5" />
              <div>
                <h3 className="font-semibold text-sm text-white">
                  Cancelled — temporary files cleaned up
                </h3>
                <p className="text-xs text-gray-400 mt-0.5">
                  Restoration was cancelled before modifying your live catalog files.
                </p>
              </div>
            </div>
          )}

          {/* Error Message */}
          {error && (
            <div className="p-4 rounded-xl bg-brand-alert/15 border border-brand-alert/30 text-white space-y-2">
              <div className="flex items-center space-x-2 text-brand-alert">
                <AlertTriangle className="w-5 h-5 flex-shrink-0" />
                <h3 className="font-semibold text-sm">Restoration Failed</h3>
              </div>
              <p className="text-xs text-gray-300 font-mono whitespace-pre-wrap">{error}</p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-surface-dark border-t border-surface-border flex items-center justify-end space-x-3">
          {report || error || cancelled ? (
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-surface-card hover:bg-surface-border border border-surface-border text-white text-xs font-semibold transition-colors"
            >
              Done
            </button>
          ) : running ? (
            <button
              onClick={handleCancelOperation}
              disabled={cancelling || progress?.phase === "Promoting"}
              title={
                progress?.phase === "Promoting"
                  ? "Finalizing live catalog swap — cannot cancel safely"
                  : "Cancel restoration and clean up staging files"
              }
              className="px-4 py-2 rounded-lg bg-surface-card hover:bg-brand-alert/20 border border-surface-border hover:border-brand-alert/40 text-gray-200 hover:text-white text-xs font-semibold transition-colors disabled:opacity-40 flex items-center gap-1.5"
            >
              <Ban className="w-3.5 h-3.5 text-brand-alert" />
              {progress?.phase === "Promoting"
                ? "Finalizing..."
                : cancelling
                ? "Cancelling..."
                : "Cancel"}
            </button>
          ) : (
            <>
              <button
                onClick={onClose}
                className="px-4 py-2 rounded-lg bg-surface-card hover:bg-surface-border border border-surface-border text-gray-300 text-xs font-medium transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleStartRestore}
                disabled={!selectedBackup}
                className="px-5 py-2 rounded-lg bg-brand-blue hover:bg-brand-blue/90 text-white text-xs font-semibold transition-colors shadow-sm disabled:opacity-50 flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Restore Selected Backup
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
