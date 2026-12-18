import React, { useState } from "react";
import { AlertTriangle, CheckCircle2, Clock, Download, X } from "lucide-react";
import { CatalogInfo, ProgressEvent, PullCheckinReport } from "../types";
import { api } from "../services/ipc";

interface PullCheckinModalProps {
  catalog: CatalogInfo | null;
  onRunningChange?: (running: boolean) => void;
  onClose: () => void;
  onSuccess: () => void;
}

export const PullCheckinModal: React.FC<PullCheckinModalProps> = ({
  catalog,
  onRunningChange,
  onClose,
  onSuccess,
}) => {
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ProgressEvent | null>(null);
  const [report, setReport] = useState<PullCheckinReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!catalog) return null;

  const checkin =
    catalog.checkout_status.state === "CheckinPendingPull"
      ? catalog.checkout_status.checkin
      : null;

  const handlePull = async () => {
    setRunning(true);
    onRunningChange?.(true);
    setError(null);
    setReport(null);

    try {
      const res = await api.pullCheckin(
        {
          catalog_dir: catalog.catalog_dir,
          catalog_name: catalog.catalog_name,
        },
        (ev) => setProgress(ev)
      );
      setReport(res);
      onSuccess();
    } catch (err: any) {
      setError(typeof err === "string" ? err : err.message || "Pull failed");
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
      : progress?.phase === "Promoting"
      ? 85
      : progress?.phase === "CheckingIntegrity"
      ? 65
      : 25;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-surface-card border border-surface-border rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col">
        <div className="px-6 py-4 border-b border-surface-border flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 rounded-lg bg-brand-emerald/10 text-brand-emerald border border-brand-emerald/30">
              <Download className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-semibold text-base text-ink-primary">Pull Latest Check-In</h2>
              <p className="text-xs text-ink-muted font-mono">{catalog.catalog_name}</p>
            </div>
          </div>
          {!running && (
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-ink-muted hover:text-ink-primary hover:bg-surface-dark transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        <div className="p-6 space-y-4 text-xs">
          {!report && !error && (
            <>
              <p className="text-sm text-ink-secondary">
                Restores the latest checked-in catalog from the NAS into your local folder while
                quarantining your previous local files and preserving preview caches in place.
              </p>

              {checkin && (
                <div className="p-3.5 rounded-lg bg-surface-dark border border-surface-border space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-ink-muted">Checked In By:</span>
                    <span className="text-ink-primary font-semibold">{checkin.checked_in_by_name}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-ink-muted">Checked In At:</span>
                    <span className="font-mono text-ink-secondary">
                      {new Date(checkin.checked_in_at).toLocaleString()}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-ink-muted">Archive:</span>
                    <span className="font-mono text-brand-emerald">
                      {checkin.checkin_backup_filename}
                    </span>
                  </div>
                </div>
              )}

              {running && (
                <div className="space-y-2 pt-2">
                  <div className="flex justify-between text-ink-secondary">
                    <span className="font-medium text-brand-blue flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 animate-spin" />
                      {progress?.message || "Pulling check-in from NAS..."}
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-surface-dark border border-surface-border overflow-hidden">
                    <div
                      className="h-full bg-brand-emerald transition-all duration-300"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>
              )}
            </>
          )}

          {report && (
            <div className="p-4 rounded-xl bg-brand-emerald/10 border border-brand-emerald/30 text-ink-primary flex items-start space-x-3">
              <CheckCircle2 className="w-6 h-6 text-brand-emerald flex-shrink-0 mt-0.5" />
              <div>
                <h3 className="font-semibold text-sm">Catalog Updated to Latest Check-In</h3>
                <p className="text-xs text-ink-secondary mt-0.5">
                  BLAKE3 &amp; SQLite integrity verified. Previous local database files were safely
                  quarantined.
                </p>
              </div>
            </div>
          )}

          {error && (
            <div className="p-4 rounded-xl bg-brand-alert/15 border border-brand-alert/30 text-ink-primary space-y-2">
              <div className="flex items-center space-x-2 text-brand-alert">
                <AlertTriangle className="w-5 h-5 flex-shrink-0" />
                <h3 className="font-semibold text-sm">Pull Failed</h3>
              </div>
              <p className="text-xs text-ink-secondary font-mono whitespace-pre-wrap">{error}</p>
            </div>
          )}
        </div>

        <div className="px-6 py-4 bg-surface-dark border-t border-surface-border flex items-center justify-end space-x-3">
          {report || error ? (
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-surface-card hover:bg-surface-border border border-surface-border text-ink-primary text-xs font-semibold transition-colors"
            >
              Done
            </button>
          ) : (
            <>
              <button
                onClick={onClose}
                disabled={running}
                className="px-4 py-2 rounded-lg bg-surface-card hover:bg-surface-border border border-surface-border text-ink-secondary hover:text-ink-primary text-xs font-medium transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handlePull}
                disabled={running}
                className="px-5 py-2 rounded-lg bg-brand-emerald hover:bg-brand-emerald/90 text-black text-xs font-semibold transition-colors shadow-sm disabled:opacity-50 flex items-center gap-1.5"
              >
                {running ? (
                  <Clock className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                {running ? "Pulling..." : "Pull Latest Now"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
