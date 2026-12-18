import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  CloudUpload,
  ShieldAlert,
  X,
} from "lucide-react";
import {
  CatalogInfo,
  CheckinConflictReport,
  CheckinReport,
  CheckoutLease,
  ProgressEvent,
} from "../types";
import { api } from "../services/ipc";

interface CheckinModalProps {
  catalog: CatalogInfo | null;
  onRunningChange?: (running: boolean) => void;
  onClose: () => void;
  onSuccess: () => void;
}

export const CheckinModal: React.FC<CheckinModalProps> = ({
  catalog,
  onRunningChange,
  onClose,
  onSuccess,
}) => {
  const [checkingConflicts, setCheckingConflicts] = useState(true);
  const [conflict, setConflict] = useState<CheckinConflictReport | null>(null);
  const [preflightError, setPreflightError] = useState<string | null>(null);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);

  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [progress, setProgress] = useState<ProgressEvent | null>(null);
  const [report, setReport] = useState<CheckinReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const operationIdRef = useRef<string | null>(null);

  const lease: CheckoutLease | null =
    catalog && catalog.checkout_status.state === "CheckedOutHere"
      ? catalog.checkout_status.lease
      : null;

  useEffect(() => {
    if (!catalog) return;
    setCheckingConflicts(true);
    setPreflightError(null);
    setConfirmOverwrite(false);
    api
      .checkCheckinConflicts(catalog.catalog_name)
      .then((res) => setConflict(res))
      .catch((err: any) => {
        setPreflightError(
          typeof err === "string" ? err : err.message || "Failed to verify NAS lease status"
        );
      })
      .finally(() => setCheckingConflicts(false));
  }, [catalog]);

  if (!catalog) return null;

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB", "TB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
  };

  const handleCheckin = async () => {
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
      const res = await api.checkinCatalog(
        {
          operation_id: opId,
          catalog_dir: catalog.catalog_dir,
          catalog_name: catalog.catalog_name,
          force_overwrite: Boolean(conflict?.has_conflict && confirmOverwrite),
        },
        (ev) => setProgress(ev)
      );
      setReport(res);
      onSuccess();
    } catch (err: any) {
      const msg = typeof err === "string" ? err : err?.message || "Check-in failed";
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
    if (!operationIdRef.current || cancelling || progress?.phase === "ReleasingLease") return;
    setCancelling(true);
    try {
      await api.cancelOperation(operationIdRef.current);
    } catch (e) {
      console.error("Failed to cancel check-in:", e);
    }
  };

  const canSubmit =
    !running &&
    !checkingConflicts &&
    !preflightError &&
    (!conflict?.has_conflict || confirmOverwrite);

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-surface-card border border-surface-border rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-surface-border flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 rounded-lg bg-brand-emerald/10 text-brand-emerald border border-brand-emerald/30">
              <CloudUpload className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-semibold text-base text-white">Check In Catalog to NAS</h2>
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
          {!report && !error && !cancelled && (
            <>
              <p className="text-sm text-gray-300">
                Creates a verified snapshot, replicates it to the NAS with BLAKE3 verification, records
                your check-in manifest for your Desktop, and releases the checkout lease.
              </p>

              {/* Current Lease Details */}
              {lease && (
                <div className="p-3.5 rounded-lg bg-surface-dark border border-surface-border space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-gray-400">Checked Out By:</span>
                    <span className="text-white font-semibold">{lease.checked_out_by_name}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-400">Checked Out At:</span>
                    <span className="font-mono text-gray-300">
                      {new Date(lease.checked_out_at).toLocaleString()}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-400">Base Backup:</span>
                    <span className="font-mono text-gray-300">{lease.base_backup_filename}</span>
                  </div>
                  {lease.note && (
                    <div className="flex justify-between">
                      <span className="text-gray-400">Trip Note:</span>
                      <span className="text-brand-blue font-medium">{lease.note}</span>
                    </div>
                  )}
                </div>
              )}

              {/* Pre-flight Divergence Check */}
              {checkingConflicts ? (
                <div className="p-3 rounded-lg bg-surface-dark border border-surface-border flex items-center gap-2 text-gray-300">
                  <Clock className="w-4 h-4 animate-spin text-brand-blue" />
                  <span>Running pre-flight NAS divergence check...</span>
                </div>
              ) : preflightError ? (
                <div className="p-3.5 rounded-lg bg-brand-alert/15 border border-brand-alert/30 text-brand-alert flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  <span>{preflightError}</span>
                </div>
              ) : conflict?.has_conflict ? (
                <div className="p-4 rounded-xl bg-brand-alert/15 border border-brand-alert/40 space-y-3">
                  <div className="flex items-start gap-2.5 text-brand-alert">
                    <ShieldAlert className="w-5 h-5 flex-shrink-0 mt-0.5" />
                    <div>
                      <h3 className="font-semibold text-sm text-white">
                        Conflict Detected: Newer NAS Backup(s) Found
                      </h3>
                      <p className="text-xs text-gray-200 mt-1">
                        One or more backups appeared on the NAS after your checkout base (
                        <code className="font-mono">{conflict.base_backup_filename}</code>):
                      </p>
                      <ul className="mt-1.5 list-disc list-inside font-mono text-[11px] text-brand-amber space-y-0.5">
                        {conflict.newer_nas_backups.map((b) => (
                          <li key={b}>{b}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <label className="flex items-start gap-2 pt-2 border-t border-brand-alert/30 cursor-pointer text-white">
                    <input
                      type="checkbox"
                      checked={confirmOverwrite}
                      disabled={running}
                      onChange={(e) => setConfirmOverwrite(e.target.checked)}
                      className="mt-0.5 rounded border-brand-alert text-brand-alert focus:ring-0"
                    />
                    <span className="text-xs">
                      I understand another backup was created on the NAS and want to check in my local
                      catalog as the newest version anyway.
                    </span>
                  </label>
                </div>
              ) : (
                <div className="p-3 rounded-lg bg-brand-emerald/10 border border-brand-emerald/30 text-brand-emerald flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                  <span>No divergence conflicts detected on NAS. Ready to check in cleanly.</span>
                </div>
              )}

              {/* Progress */}
              {running && (
                <div className="space-y-2 pt-2">
                  <div className="flex justify-between items-center text-gray-300 gap-2">
                    <span className="font-medium text-brand-blue flex items-center gap-1.5 truncate">
                      <Clock className="w-3.5 h-3.5 animate-spin flex-shrink-0" />
                      <span className="truncate">
                        {cancelling
                          ? "Cancelling and cleaning up temporary files..."
                          : progress?.message || "Checking in catalog..."}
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
              )}
            </>
          )}

          {/* Success */}
          {report && (
            <div className="space-y-3">
              <div className="p-4 rounded-xl bg-brand-emerald/10 border border-brand-emerald/30 text-white flex items-start space-x-3">
                <CheckCircle2 className="w-6 h-6 text-brand-emerald flex-shrink-0 mt-0.5" />
                <div>
                  <h3 className="font-semibold text-sm">Check-In Complete</h3>
                  <p className="text-xs text-gray-300 mt-0.5">
                    Catalog uploaded to NAS, BLAKE3 verified, and lease released. Your Desktop will now
                    prompt to Pull Latest.
                  </p>
                </div>
              </div>

              <div className="p-3.5 rounded-lg bg-surface-dark border border-surface-border space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-gray-400">Check-In Archive:</span>
                  <span className="font-mono text-white">
                    {report.last_checkin.checkin_backup_filename}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">BLAKE3 Checksum:</span>
                  <span className="font-mono text-brand-emerald">
                    {report.last_checkin.checkin_backup_blake3.slice(0, 20)}...
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Cancelled */}
          {cancelled && (
            <div className="p-4 rounded-xl bg-surface-dark border border-surface-border text-gray-200 flex items-start space-x-3">
              <Ban className="w-5 h-5 text-gray-400 flex-shrink-0 mt-0.5" />
              <div>
                <h3 className="font-semibold text-sm text-white">
                  Cancelled — temporary files cleaned up
                </h3>
                <p className="text-xs text-gray-400 mt-0.5">
                  Check-in was cancelled cleanly. Your checkout lease remains active on the NAS.
                </p>
              </div>
            </div>
          )}

          {/* Error */}
          {error && (
            <div className="p-4 rounded-xl bg-brand-alert/15 border border-brand-alert/30 text-white space-y-2">
              <div className="flex items-center space-x-2 text-brand-alert">
                <AlertTriangle className="w-5 h-5 flex-shrink-0" />
                <h3 className="font-semibold text-sm">Check-In Aborted</h3>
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
              disabled={cancelling || progress?.phase === "ReleasingLease"}
              className="px-4 py-2 rounded-lg bg-surface-card hover:bg-brand-alert/20 border border-surface-border hover:border-brand-alert/40 text-gray-200 hover:text-white text-xs font-semibold transition-colors disabled:opacity-40 flex items-center gap-1.5"
            >
              <Ban className="w-3.5 h-3.5 text-brand-alert" />
              {progress?.phase === "ReleasingLease"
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
                onClick={handleCheckin}
                disabled={!canSubmit}
                className={`px-5 py-2 rounded-lg text-xs font-semibold transition-colors shadow-sm disabled:opacity-50 flex items-center gap-1.5 ${
                  conflict?.has_conflict
                    ? "bg-brand-alert hover:bg-brand-alert/90 text-white"
                    : "bg-brand-emerald hover:bg-brand-emerald/90 text-black"
                }`}
              >
                <CloudUpload className="w-3.5 h-3.5" />
                {conflict?.has_conflict ? "Override & Check In" : "Check In Now"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
