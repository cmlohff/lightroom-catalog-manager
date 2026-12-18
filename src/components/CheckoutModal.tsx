import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CloudDownload,
  FolderOpen,
  Layers,
  Server,
  X,
} from "lucide-react";
import { BackupFileMeta, CatalogInfo, CheckoutReport, ProgressEvent } from "../types";
import { api } from "../services/ipc";

interface CheckoutModalProps {
  catalog: CatalogInfo | null;
  onRunningChange?: (running: boolean) => void;
  onClose: () => void;
  onSuccess: () => void;
}

export const CheckoutModal: React.FC<CheckoutModalProps> = ({
  catalog,
  onRunningChange,
  onClose,
  onSuccess,
}) => {
  const [note, setNote] = useState("");
  const [includeSmartPreviews, setIncludeSmartPreviews] = useState(
    Boolean(catalog?.nas_smart_previews_available)
  );
  const [latestNasBackup, setLatestNasBackup] = useState<BackupFileMeta | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ProgressEvent | null>(null);
  const [report, setReport] = useState<CheckoutReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!catalog) return;
    setIncludeSmartPreviews(catalog.nas_smart_previews_available);
    setLoadingMeta(true);
    api
      .getCatalogBackups(catalog.catalog_dir, catalog.catalog_name)
      .then((list) => {
        const nasOnly = list.filter((b) => b.is_nas);
        setLatestNasBackup(nasOnly[0] ?? null);
      })
      .catch(() => {
        setLatestNasBackup(null);
      })
      .finally(() => setLoadingMeta(false));
  }, [catalog]);

  if (!catalog) return null;

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB", "TB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
  };

  const handleCheckout = async () => {
    setRunning(true);
    onRunningChange?.(true);
    setError(null);
    setReport(null);

    try {
      const res = await api.checkoutCatalog(
        {
          catalog_name: catalog.catalog_name,
          local_catalog_dir: catalog.catalog_dir,
          include_smart_previews: includeSmartPreviews && catalog.nas_smart_previews_available,
          note: note.trim() || undefined,
        },
        (ev) => setProgress(ev)
      );
      setReport(res);
      onSuccess();
    } catch (err: any) {
      setError(typeof err === "string" ? err : err.message || "Checkout failed");
    } finally {
      setRunning(false);
      onRunningChange?.(false);
    }
  };

  const progressPct =
    progress && progress.total_bytes > 0
      ? Math.min(100, Math.round((progress.bytes_processed / progress.total_bytes) * 100))
      : progress?.phase === "Complete"
      ? 100
      : progress?.phase === "ExtractingSmartPreviews"
      ? 80
      : progress?.phase === "Promoting"
      ? 70
      : progress?.phase === "CheckingIntegrity"
      ? 55
      : progress?.phase === "Extracting"
      ? 35
      : 15;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-surface-card border border-surface-border rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-surface-border flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 rounded-lg bg-brand-blue/10 text-brand-blue border border-brand-blue/30">
              <CloudDownload className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-semibold text-base text-white">Check Out Catalog to This PC</h2>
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
        <div className="p-6 space-y-4 text-xs">
          {!report && !error && (
            <>
              <p className="text-sm text-gray-300">
                Acquires an exclusive NAS checkout lease for this PC and restores the latest verified NAS
                backup locally so you can edit safely offline.
              </p>

              {/* Source & Destination Info */}
              <div className="p-3.5 rounded-lg bg-surface-dark border border-surface-border space-y-2">
                <div className="flex justify-between items-center">
                  <span className="text-gray-400 flex items-center gap-1.5">
                    <Server className="w-3.5 h-3.5 text-brand-blue" />
                    Source NAS Backup:
                  </span>
                  {loadingMeta ? (
                    <span className="text-gray-400 font-mono">Loading...</span>
                  ) : latestNasBackup ? (
                    <span className="font-mono text-white">
                      {latestNasBackup.created_at} ({formatBytes(latestNasBackup.size_bytes)})
                    </span>
                  ) : (
                    <span className="text-brand-amber font-mono">No NAS backup found</span>
                  )}
                </div>

                <div className="flex justify-between items-center">
                  <span className="text-gray-400 flex items-center gap-1.5">
                    <FolderOpen className="w-3.5 h-3.5 text-brand-emerald" />
                    Local Destination:
                  </span>
                  <span
                    className="font-mono text-gray-200 truncate max-w-[280px]"
                    title={catalog.catalog_dir}
                  >
                    {catalog.catalog_dir}
                  </span>
                </div>
              </div>

              {/* Optional Trip Note */}
              <div className="space-y-1.5">
                <label className="font-semibold text-gray-300 block">
                  Trip / Checkout Note <span className="text-gray-500 font-normal">(Optional)</span>
                </label>
                <input
                  type="text"
                  value={note}
                  disabled={running}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. AirVenture 2026"
                  className="w-full px-3 py-2 rounded-lg bg-surface-dark border border-surface-border text-white placeholder-gray-500 focus:outline-none focus:border-brand-blue"
                />
              </div>

              {/* Smart Previews Option */}
              <div className="p-3 rounded-lg bg-surface-dark border border-surface-border flex items-start space-x-3">
                <input
                  type="checkbox"
                  id="includeSmartPreviewsCheckout"
                  checked={includeSmartPreviews && catalog.nas_smart_previews_available}
                  disabled={running || !catalog.nas_smart_previews_available}
                  onChange={(e) => setIncludeSmartPreviews(e.target.checked)}
                  className="mt-0.5 rounded border-surface-border text-brand-blue focus:ring-0 disabled:opacity-40"
                />
                <div className="flex-1">
                  <label
                    htmlFor="includeSmartPreviewsCheckout"
                    className={`font-semibold flex items-center gap-1.5 ${
                      catalog.nas_smart_previews_available
                        ? "text-white cursor-pointer"
                        : "text-gray-500"
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5 text-brand-blue" />
                    Include Smart Previews travel bundle
                    {catalog.nas_smart_previews_available && (
                      <span className="font-mono text-[11px] text-brand-emerald ml-1">
                        ({formatBytes(catalog.nas_smart_previews_size_bytes)})
                      </span>
                    )}
                  </label>
                  <p className="text-[11px] text-gray-400 mt-0.5">
                    {catalog.nas_smart_previews_available
                      ? "Downloads and verifies the Smart Previews archive so you can develop photos without raw originals."
                      : "No Smart Previews bundle is currently stored on the NAS for this catalog."}
                  </p>
                </div>
              </div>

              {/* Progress */}
              {running && (
                <div className="space-y-2 pt-2">
                  <div className="flex justify-between text-gray-300">
                    <span className="font-medium text-brand-blue flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 animate-spin" />
                      {progress?.message || "Starting checkout..."}
                    </span>
                    {progress?.rate_mb_s ? (
                      <span className="font-mono text-gray-400">
                        {progress.rate_mb_s.toFixed(1)} MB/s
                      </span>
                    ) : null}
                  </div>
                  <div className="w-full h-2 rounded-full bg-surface-dark border border-surface-border overflow-hidden">
                    <div
                      className="h-full bg-brand-blue transition-all duration-300"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>
              )}
            </>
          )}

          {/* Success Report */}
          {report && (
            <div className="space-y-3">
              <div className="p-4 rounded-xl bg-brand-blue/10 border border-brand-blue/30 text-white flex items-start space-x-3">
                <CheckCircle2 className="w-6 h-6 text-brand-blue flex-shrink-0 mt-0.5" />
                <div>
                  <h3 className="font-semibold text-sm">Catalog Checked Out to This PC</h3>
                  <p className="text-xs text-gray-300 mt-0.5">
                    Exclusive NAS lease acquired and catalog verified at{" "}
                    <code className="font-mono text-white">{report.local_catalog_dir}</code>.
                  </p>
                </div>
              </div>

              {report.warning && (
                <div className="p-3 rounded-lg bg-brand-amber/10 border border-brand-amber/30 text-brand-amber flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                  <span>{report.warning}</span>
                </div>
              )}

              <div className="p-3.5 rounded-lg bg-surface-dark border border-surface-border space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-gray-400">Base Backup:</span>
                  <span className="font-mono text-gray-200">{report.lease.base_backup_filename}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">Smart Previews:</span>
                  <span className="font-mono text-brand-emerald">
                    {report.smart_previews_extracted ? "Extracted & Verified" : "Not Included"}
                  </span>
                </div>
                {report.lease.note && (
                  <div className="flex justify-between">
                    <span className="text-gray-400">Trip Note:</span>
                    <span className="text-white">{report.lease.note}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Error */}
          {error && (
            <div className="p-4 rounded-xl bg-brand-alert/15 border border-brand-alert/30 text-white space-y-2">
              <div className="flex items-center space-x-2 text-brand-alert">
                <AlertTriangle className="w-5 h-5 flex-shrink-0" />
                <h3 className="font-semibold text-sm">Checkout Failed</h3>
              </div>
              <p className="text-xs text-gray-300 font-mono whitespace-pre-wrap">{error}</p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-surface-dark border-t border-surface-border flex items-center justify-end space-x-3">
          {report || error ? (
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-surface-card hover:bg-surface-border border border-surface-border text-white text-xs font-semibold transition-colors"
            >
              Done
            </button>
          ) : (
            <>
              <button
                onClick={onClose}
                disabled={running}
                className="px-4 py-2 rounded-lg bg-surface-card hover:bg-surface-border border border-surface-border text-gray-300 text-xs font-medium transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleCheckout}
                disabled={running || loadingMeta || !latestNasBackup}
                className="px-5 py-2 rounded-lg bg-brand-blue hover:bg-brand-blue/90 text-white text-xs font-semibold transition-colors shadow-sm disabled:opacity-50 flex items-center gap-1.5"
              >
                {running ? (
                  <Clock className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CloudDownload className="w-3.5 h-3.5" />
                )}
                {running ? "Checking Out..." : "Check Out Now"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
