import React, { useRef, useState } from "react";
import {
  Archive,
  Ban,
  CheckCircle2,
  Clock,
  X,
  AlertTriangle,
  Copy,
  Check,
  HelpCircle,
  Layers,
} from "lucide-react";
import {
  CatalogInfo,
  ProgressEvent,
  SmartPreviewsBundleReport,
  SnapshotReport,
} from "../types";
import { api } from "../services/ipc";

interface SnapshotModalProps {
  catalog: CatalogInfo | null;
  nasReachable: boolean;
  nasPath: string;
  localFreeSpaceBytes?: number;
  onRunningChange?: (running: boolean) => void;
  onClose: () => void;
  onSuccess: () => void;
}

export const SnapshotModal: React.FC<SnapshotModalProps> = ({
  catalog,
  nasReachable,
  nasPath,
  localFreeSpaceBytes,
  onRunningChange,
  onClose,
  onSuccess,
}) => {
  const [replicateToNas, setReplicateToNas] = useState(nasReachable);
  const [bundleSmartPreviews, setBundleSmartPreviews] = useState(false);
  const [customPath, setCustomPath] = useState("");
  const [useCustomLocation, setUseCustomLocation] = useState(false);
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [progress, setProgress] = useState<ProgressEvent | null>(null);
  const [report, setReport] = useState<SnapshotReport | null>(null);
  const [spReport, setSpReport] = useState<SmartPreviewsBundleReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedHash, setCopiedHash] = useState(false);
  const operationIdRef = useRef<string | null>(null);

  const handleCopyHash = (hash: string) => {
    navigator.clipboard.writeText(hash);
    setCopiedHash(true);
    setTimeout(() => setCopiedHash(false), 2000);
  };

  if (!catalog) return null;

  const canBundleSmartPreviews =
    catalog.smart_previews_size_bytes > 0 && nasReachable && replicateToNas;

  const handleStartSnapshot = async () => {
    const opId = crypto.randomUUID();
    operationIdRef.current = opId;
    setRunning(true);
    setCancelling(false);
    setCancelled(false);
    setProgress(null);
    onRunningChange?.(true);
    setError(null);
    setReport(null);
    setSpReport(null);

    try {
      const hasCustomTarget = useCustomLocation && customPath.trim().length > 0;
      if (canBundleSmartPreviews && bundleSmartPreviews) {
        const travelResult = await api.prepareTravelBundle(
          {
            operation_id: opId,
            catalog_dir: catalog.catalog_dir,
            catalog_name: catalog.catalog_name,
            include_smart_previews: true,
            custom_nas_path: hasCustomTarget ? customPath.trim() : undefined,
          },
          (ev) => {
            setProgress(ev);
          }
        );
        setReport({
          ...travelResult.snapshot,
          warning: travelResult.warning ?? travelResult.snapshot.warning,
        });
        setSpReport(travelResult.smart_previews ?? null);
      } else {
        const result = await api.createSnapshot(
          {
            operation_id: opId,
            catalog_dir: catalog.catalog_dir,
            catalog_name: catalog.catalog_name,
            replicate_to_nas: (nasReachable && replicateToNas) || hasCustomTarget,
            custom_nas_path: hasCustomTarget ? customPath.trim() : undefined,
          },
          (ev) => {
            setProgress(ev);
          }
        );
        setReport(result);
      }
      onSuccess();
    } catch (err: any) {
      const msg = typeof err === "string" ? err : err?.message || "Snapshot failed";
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
    if (!operationIdRef.current || cancelling) return;
    setCancelling(true);
    try {
      await api.cancelOperation(operationIdRef.current);
    } catch (e) {
      console.error("Failed to cancel snapshot:", e);
    }
  };

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB", "TB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
  };

  const getPhaseIndex = (phase?: string) => {
    switch (phase) {
      case "CheckingIntegrity":
        return 1;
      case "Compacting":
        return 2;
      case "Compressing":
        return 3;
      case "LocalComplete":
      case "ReplicatingToNAS":
      case "VerifyingNAS":
      case "BundlingSmartPreviews":
      case "VerifyingSmartPreviews":
        return 4;
      case "Complete":
        return 5;
      default:
        return 0;
    }
  };

  const currentPhaseIdx = getPhaseIndex(progress?.phase);

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-surface-card border border-surface-border rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-surface-border flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 rounded-lg bg-brand-emerald/10 text-brand-emerald border border-brand-emerald/30">
              <Archive className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-semibold text-base text-white">Create Verified Snapshot</h2>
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
              {/* Pre-flight Info */}
              <div className="space-y-3">
                <p className="text-sm text-gray-300">
                  This snapshot runs a read-only SQLite integrity check, compacts database pages, and streams a
                  compressed Zstandard archive with a BLAKE3 verification sidecar.
                </p>

                {/* Low Disk Space Pre-flight Warning */}
                {localFreeSpaceBytes !== undefined && localFreeSpaceBytes < 20 * 1024 * 1024 * 1024 && (
                  <div className="p-3 rounded-lg bg-brand-amber/10 border border-brand-amber/30 flex items-start space-x-2.5 text-xs text-brand-amber">
                    <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold text-white block">Low Disk Space Warning</span>
                      <span className="text-gray-300">
                        Local drive has only <strong className="text-brand-amber font-mono">{formatBytes(localFreeSpaceBytes)}</strong> free space remaining. Ensure sufficient capacity before proceeding.
                      </span>
                    </div>
                  </div>
                )}

                <div className="p-3 rounded-lg bg-surface-dark border border-surface-border space-y-2 text-xs">
                  <div className="flex justify-between text-gray-300">
                    <span
                      className="text-gray-400 flex items-center gap-1 cursor-help"
                      title="Adobe Lightroom Classic database containing photo edits, ratings, collections, and metadata. Always protected and backed up."
                    >
                      Database Core:
                      <HelpCircle className="w-3 h-3 text-gray-500 hover:text-gray-300" />
                    </span>
                    <span className="font-mono text-white">
                      {formatBytes(catalog.lrcat_size_bytes + catalog.lrcat_data_size_bytes)}
                    </span>
                  </div>
                  <div className="flex justify-between text-gray-300">
                    <span
                      className="text-gray-400 flex items-center gap-1 cursor-help"
                      title="Disposable thumbnail preview cache generated by Lightroom. Excluded from backups to save gigabytes of space; automatically regenerated by Lightroom on demand."
                    >
                      Preview Caches:
                      <HelpCircle className="w-3 h-3 text-gray-500 hover:text-gray-300" />
                    </span>
                    <span className="font-mono text-brand-emerald">
                      {formatBytes(catalog.preview_size_bytes)} (Excluded)
                    </span>
                  </div>
                  <div className="flex justify-between text-gray-300">
                    <span className="text-gray-400">Destination:</span>
                    <span className="font-mono text-gray-300 truncate max-w-xs">
                      {catalog.catalog_dir}\Backups\
                    </span>
                  </div>
                </div>

                {/* NAS Replication & Fallback Prompt */}
                {nasReachable ? (
                  <div className="space-y-2.5">
                    <div className="p-3 rounded-lg bg-surface-dark border border-surface-border flex items-start space-x-3">
                      <input
                        type="checkbox"
                        id="replicateToNas"
                        checked={replicateToNas}
                        disabled={running}
                        onChange={(e) => setReplicateToNas(e.target.checked)}
                        className="mt-0.5 rounded border-surface-border text-brand-emerald focus:ring-0"
                      />
                      <div className="text-xs">
                        <label htmlFor="replicateToNas" className="font-semibold text-white block cursor-pointer">
                          Replicate to NAS Target ({nasPath})
                        </label>
                        <span className="text-gray-400">
                          Copies completed archive over SMB/UNC share with atomic temporary staging and BLAKE3 verification.
                        </span>
                      </div>
                    </div>

                    {canBundleSmartPreviews && (
                      <div className="p-3 rounded-lg bg-brand-blue/10 border border-brand-blue/30 flex items-start space-x-3">
                        <input
                          type="checkbox"
                          id="bundleSmartPreviews"
                          checked={bundleSmartPreviews}
                          disabled={running}
                          onChange={(e) => setBundleSmartPreviews(e.target.checked)}
                          className="mt-0.5 rounded border-surface-border text-brand-blue focus:ring-0"
                        />
                        <div className="text-xs">
                          <label
                            htmlFor="bundleSmartPreviews"
                            className="font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                          >
                            <Layers className="w-3.5 h-3.5 text-brand-blue" />
                            Also update Smart Previews travel bundle on NAS
                            <span className="font-mono text-[11px] text-brand-blue">
                              ({formatBytes(catalog.smart_previews_size_bytes)})
                            </span>
                          </label>
                          <span className="text-gray-300">
                            Packages <code className="font-mono">Smart Previews.lrdata</code> separately (Zstd level 1) for laptop checkouts without bloating regular catalog snapshots.
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="p-3.5 rounded-lg bg-brand-amber/10 border border-brand-amber/30 space-y-2.5">
                    <div className="flex items-start space-x-2.5 text-brand-amber">
                      <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                      <div className="text-xs">
                        <span className="font-semibold block text-white">Default backup destination is offline</span>
                        <p className="text-gray-300 mt-0.5">
                          The target (<code className="font-mono text-brand-amber">{nasPath}</code>) is unreachable or disconnected.
                        </p>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-brand-amber/20 space-y-2">
                      <label className="flex items-center space-x-2 text-xs text-white cursor-pointer">
                        <input
                          type="checkbox"
                          checked={useCustomLocation}
                          disabled={running}
                          onChange={(e) => setUseCustomLocation(e.target.checked)}
                          className="rounded border-surface-border text-brand-amber focus:ring-0"
                        />
                        <span>Specify an alternative destination directory (external drive or network share):</span>
                      </label>

                      {useCustomLocation && (
                        <input
                          type="text"
                          value={customPath}
                          disabled={running}
                          onChange={(e) => setCustomPath(e.target.value)}
                          placeholder="e.g. D:\Backups or \\server\backup_share"
                          className="w-full bg-surface-dark border border-surface-border rounded px-3 py-1.5 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-brand-amber font-mono"
                        />
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Progress Stepper & Bar */}
              {running && (
                <div className="space-y-4 pt-2">
                  <div className="space-y-2">
                    <div className="flex justify-between items-center text-xs text-gray-300 gap-2">
                      <span className="font-medium text-brand-blue flex items-center gap-1.5 truncate">
                        <Clock className="w-3.5 h-3.5 animate-spin flex-shrink-0" />
                        <span className="truncate">
                          {cancelling
                            ? "Cancelling and cleaning up temporary files..."
                            : progress?.message || "Preparing snapshot..."}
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
                          <span className="text-brand-emerald">
                            {progress.rate_mb_s.toFixed(1)} MB/s
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="w-full h-2 rounded-full bg-surface-dark border border-surface-border overflow-hidden">
                      {progress && progress.total_bytes > 0 ? (
                        <div
                          className="h-full bg-brand-emerald transition-all duration-150 ease-out"
                          style={{
                            width: `${Math.min(
                              100,
                              Math.max(
                                2,
                                Math.round((progress.bytes_processed / progress.total_bytes) * 100)
                              )
                            )}%`,
                          }}
                        />
                      ) : (
                        <div className="h-full bg-brand-emerald/75 animate-pulse w-full" />
                      )}
                    </div>
                  </div>

                  {/* Phases Checklist */}
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className={`flex items-center gap-2 ${currentPhaseIdx >= 1 ? "text-white" : "text-gray-500"}`}>
                      <CheckCircle2 className={`w-3.5 h-3.5 ${currentPhaseIdx >= 1 ? "text-brand-emerald" : "text-gray-600"}`} />
                      <span>1. SQLite Integrity Check</span>
                    </div>
                    <div className={`flex items-center gap-2 ${currentPhaseIdx >= 2 ? "text-white" : "text-gray-500"}`}>
                      <CheckCircle2 className={`w-3.5 h-3.5 ${currentPhaseIdx >= 2 ? "text-brand-emerald" : "text-gray-600"}`} />
                      <span>2. Page Compaction</span>
                    </div>
                    <div className={`flex items-center gap-2 ${currentPhaseIdx >= 3 ? "text-white" : "text-gray-500"}`}>
                      <CheckCircle2 className={`w-3.5 h-3.5 ${currentPhaseIdx >= 3 ? "text-brand-emerald" : "text-gray-600"}`} />
                      <span>3. Zstd Streaming</span>
                    </div>
                    <div className={`flex items-center gap-2 ${currentPhaseIdx >= 4 ? "text-white" : "text-gray-500"}`}>
                      <CheckCircle2 className={`w-3.5 h-3.5 ${currentPhaseIdx >= 4 ? "text-brand-emerald" : "text-gray-600"}`} />
                      <span>4. Local & NAS Commit</span>
                    </div>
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
                  <h3 className="font-semibold text-sm">Snapshot Created Successfully</h3>
                  <p className="text-xs text-gray-300 mt-0.5">
                    Completed in {report.duration_seconds.toFixed(1)}s with verified database integrity.
                  </p>
                </div>
              </div>

              {report.warning && (
                <div className="p-3 rounded-lg bg-brand-amber/10 border border-brand-amber/30 text-brand-amber text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                  <span>{report.warning}</span>
                </div>
              )}

              <div className="p-4 rounded-xl bg-surface-dark border border-surface-border space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-gray-400">Compressed Archive:</span>
                  <span className="font-mono text-white font-semibold">
                    {formatBytes(report.compressed_bytes)} (
                    <span className="text-brand-emerald">
                      {((1 - report.compression_ratio) * 100).toFixed(0)}% smaller
                    </span>
                    )
                  </span>
                </div>

                <div className="flex justify-between items-center">
                  <span className="text-gray-400">BLAKE3 Checksum:</span>
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-gray-300" title={report.blake3_hash}>
                      {report.blake3_hash.slice(0, 16)}...
                    </span>
                    <button
                      onClick={() => handleCopyHash(report.blake3_hash)}
                      className="p-1 rounded text-gray-400 hover:text-white hover:bg-surface-card transition-colors"
                      title="Copy full BLAKE3 checksum"
                    >
                      {copiedHash ? (
                        <Check className="w-3.5 h-3.5 text-brand-emerald" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="flex justify-between pt-2 border-t border-surface-border/60">
                  <span className="text-gray-400">Local Archive:</span>
                  <span className="font-mono text-gray-300 truncate max-w-xs" title={report.local_backup_path}>
                    {report.local_backup_path}
                  </span>
                </div>

                {report.nas_backup_path && (
                  <div className="flex justify-between">
                    <span className="text-gray-400">NAS SMB Copy:</span>
                    <span className="font-mono text-brand-emerald truncate max-w-xs" title={report.nas_backup_path}>
                      {report.nas_backup_path}
                    </span>
                  </div>
                )}

                {spReport && (
                  <div className="flex justify-between pt-2 border-t border-surface-border/60">
                    <span className="text-gray-400">Smart Previews Bundle:</span>
                    <span className="font-mono text-brand-blue truncate max-w-xs" title={spReport.path}>
                      {spReport.filename} ({formatBytes(spReport.compressed_bytes)})
                    </span>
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
                  The snapshot was stopped safely. Your live Lightroom catalog and existing backups
                  were not modified.
                </p>
              </div>
            </div>
          )}

          {/* Error Message */}
          {error && (
            <div className="p-4 rounded-xl bg-brand-alert/15 border border-brand-alert/30 text-white space-y-2">
              <div className="flex items-center space-x-2 text-brand-alert">
                <AlertTriangle className="w-5 h-5 flex-shrink-0" />
                <h3 className="font-semibold text-sm">Snapshot Aborted</h3>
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
              disabled={cancelling}
              className="px-4 py-2 rounded-lg bg-surface-card hover:bg-brand-alert/20 border border-surface-border hover:border-brand-alert/40 text-gray-200 hover:text-white text-xs font-semibold transition-colors disabled:opacity-50 flex items-center gap-1.5"
            >
              <Ban className="w-3.5 h-3.5 text-brand-alert" />
              {cancelling ? "Cancelling..." : "Cancel"}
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
                onClick={handleStartSnapshot}
                disabled={useCustomLocation && !customPath.trim()}
                className="px-5 py-2 rounded-lg bg-brand-emerald hover:bg-brand-emerald/90 text-black text-xs font-semibold transition-colors shadow-sm disabled:opacity-50 flex items-center gap-1.5"
              >
                <Archive className="w-3.5 h-3.5" />
                Start Snapshot
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
