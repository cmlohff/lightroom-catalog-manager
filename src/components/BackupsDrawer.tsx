import React, { useEffect, useRef, useState } from "react";
import {
  X,
  History,
  Trash2,
  HardDrive,
  Server,
  AlertCircle,
  ShieldCheck,
  RotateCcw,
  Copy,
  Check,
  CloudUpload,
  Ban,
  Clock,
  CheckCircle2,
} from "lucide-react";
import { BackupFileMeta, CatalogInfo, ProgressEvent, RetentionReport } from "../types";
import { api } from "../services/ipc";
import { formatBytes } from "../utils/format";

interface BackupsDrawerProps {
  catalog: CatalogInfo | null;
  retentionLimit: number;
  nasReachable: boolean;
  onRunningChange?: (running: boolean) => void;
  onClose: () => void;
  onRestoreFromBackup: (backupPath: string) => void;
  onDataChanged: () => void;
}

export const BackupsDrawer: React.FC<BackupsDrawerProps> = ({
  catalog,
  retentionLimit,
  nasReachable,
  onRunningChange,
  onClose,
  onRestoreFromBackup,
  onDataChanged,
}) => {
  const [backups, setBackups] = useState<BackupFileMeta[]>([]);
  const [quarantinedFiles, setQuarantinedFiles] = useState<string[]>([]);
  const [retentionReport, setRetentionReport] = useState<RetentionReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [pushingPath, setPushingPath] = useState<string | null>(null);
  const [pushCancelling, setPushCancelling] = useState(false);
  const [pushProgress, setPushProgress] = useState<ProgressEvent | null>(null);
  const [pushNotice, setPushNotice] = useState<{ kind: "success" | "cancelled"; text: string } | null>(null);
  const pushOpIdRef = useRef<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    description: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleCopyPath = (path: string) => {
    navigator.clipboard.writeText(path);
    setCopiedPath(path);
    setTimeout(() => setCopiedPath(null), 2000);
  };

  const formatRelativeTime = (dateStr: string): string => {
    try {
      const d = new Date(dateStr.replace(" ", "T"));
      const now = new Date();
      const diffMs = now.getTime() - d.getTime();
      if (diffMs < 0) return "Just now";
      const diffSec = Math.floor(diffMs / 1000);
      if (diffSec < 60) return "Just now";
      const diffMin = Math.floor(diffSec / 60);
      if (diffMin < 60) return `${diffMin}m ago`;
      const diffHours = Math.floor(diffMin / 60);
      if (diffHours < 24) return `${diffHours}h ago`;
      const diffDays = Math.floor(diffHours / 24);
      if (diffDays === 1) return "Yesterday";
      if (diffDays < 30) return `${diffDays}d ago`;
      return dateStr.split(" ")[0];
    } catch {
      return dateStr;
    }
  };

  useEffect(() => {
    if (catalog) {
      loadData();
    }
  }, [catalog]);

  const loadData = async () => {
    if (!catalog) return;
    setLoading(true);
    setActionError(null);
    try {
      const [list, qList, ret] = await Promise.all([
        api.getCatalogBackups(catalog.catalog_dir, catalog.catalog_name),
        api.getQuarantinedFiles(catalog.catalog_dir),
        api.evaluateRetention(catalog.catalog_dir, catalog.catalog_name, retentionLimit),
      ]);
      setBackups(list);
      setQuarantinedFiles(qList);
      setRetentionReport(ret);
    } catch (err: any) {
      setActionError(typeof err === "string" ? err : err.message || "Failed to load backups");
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const executePruneExpired = async () => {
    if (!retentionReport || retentionReport.expired_candidates.length === 0) return;
    setDeleting(true);
    setActionError(null);
    try {
      const paths = retentionReport.expired_candidates.map((c) => c.path);
      await api.pruneBackups(paths);
      await loadData();
      onDataChanged();
      setConfirmAction(null);
    } catch (err: any) {
      setActionError(typeof err === "string" ? err : err.message || "Failed to prune expired backups");
      console.error(err);
    } finally {
      setDeleting(false);
    }
  };

  const handlePruneExpired = () => {
    if (!retentionReport || retentionReport.expired_candidates.length === 0) return;
    setConfirmAction({
      title: "Prune Expired Backups?",
      description: `Permanently delete ${retentionReport.expired_candidates.length} expired backup archive(s) to reclaim ${formatBytes(retentionReport.bytes_reclaimable)}? This action cannot be undone.`,
      onConfirm: executePruneExpired,
    });
  };

  const executeDeleteSingle = async (path: string) => {
    setDeleting(true);
    setActionError(null);
    try {
      await api.pruneBackups([path]);
      await loadData();
      onDataChanged();
      setConfirmAction(null);
    } catch (err: any) {
      setActionError(typeof err === "string" ? err : err.message || "Failed to delete backup");
      console.error(err);
    } finally {
      setDeleting(false);
    }
  };

  const handleDeleteSingle = (backup: BackupFileMeta) => {
    setConfirmAction({
      title: "Delete Backup Archive?",
      description: `Permanently delete "${backup.filename}" (${formatBytes(backup.size_bytes)}) from ${backup.is_nas ? "NAS" : "local storage"}?`,
      onConfirm: () => executeDeleteSingle(backup.path),
    });
  };

  const executeDeleteQuarantine = async () => {
    if (quarantinedFiles.length === 0) return;
    setDeleting(true);
    setActionError(null);
    try {
      await api.deleteQuarantine(quarantinedFiles);
      await loadData();
      onDataChanged();
      setConfirmAction(null);
    } catch (err: any) {
      setActionError(typeof err === "string" ? err : err.message || "Failed to delete quarantined files");
      console.error(err);
    } finally {
      setDeleting(false);
    }
  };

  const handleDeleteQuarantine = () => {
    if (quarantinedFiles.length === 0) return;
    setConfirmAction({
      title: "Delete Quarantined Original Files?",
      description: `Permanently delete ${quarantinedFiles.length} quarantined catalog files and directories? Ensure your restored catalog is healthy before removing quarantined files.`,
      onConfirm: executeDeleteQuarantine,
    });
  };

  const handlePushToNas = async (backup: BackupFileMeta) => {
    if (!catalog || pushingPath || !nasReachable) return;
    const opId = crypto.randomUUID();
    pushOpIdRef.current = opId;
    setPushingPath(backup.path);
    setPushCancelling(false);
    setPushProgress(null);
    setPushNotice(null);
    setActionError(null);
    onRunningChange?.(true);

    try {
      const rep = await api.pushBackupToNas(
        {
          operation_id: opId,
          catalog_dir: catalog.catalog_dir,
          catalog_name: catalog.catalog_name,
          local_backup_path: backup.path,
        },
        (ev) => setPushProgress(ev)
      );
      setPushNotice({
        kind: "success",
        text: rep.already_synced
          ? `"${backup.filename}" is already present and BLAKE3-verified on NAS.`
          : `"${backup.filename}" replicated to NAS and BLAKE3-verified (${rep.duration_seconds.toFixed(1)}s).`,
      });
      await loadData();
      onDataChanged();
    } catch (err: any) {
      const msg = typeof err === "string" ? err : err?.message || "Failed to push backup to NAS";
      if (msg === "OPERATION_CANCELLED") {
        setPushNotice({
          kind: "cancelled",
          text: "Cancelled — temporary files cleaned up.",
        });
      } else {
        setActionError(msg);
      }
    } finally {
      pushOpIdRef.current = null;
      setPushingPath(null);
      setPushCancelling(false);
      setPushProgress(null);
      onRunningChange?.(false);
    }
  };

  const handleCancelPush = async () => {
    if (!pushOpIdRef.current || pushCancelling) return;
    setPushCancelling(true);
    try {
      await api.cancelOperation(pushOpIdRef.current);
    } catch (e) {
      console.error("Failed to cancel NAS push:", e);
    }
  };

  if (!catalog) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex justify-end">
      <div className="bg-surface-card border-l border-surface-border w-full max-w-xl h-full shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-surface-border flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 rounded-lg bg-brand-emerald/10 text-brand-emerald border border-brand-emerald/20">
              <History className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-semibold text-base text-ink-primary">Catalog Backup Manager</h2>
              <p className="text-xs text-ink-muted font-mono">{catalog.catalog_name}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={Boolean(pushingPath)}
            className="p-1.5 rounded-lg text-ink-muted hover:text-ink-primary hover:bg-surface-dark transition-colors disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Retention Pruning Card */}
          {retentionReport && (
            <div className="p-4 rounded-xl bg-surface-dark border border-surface-border space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-semibold text-ink-primary">Retention Policy Status</h3>
                  <p className="text-xs text-ink-muted">
                    Configured limit: Keep latest{" "}
                    <strong className="text-ink-primary">{retentionLimit}</strong> local backups
                  </p>
                </div>
                {retentionReport.expired_candidates.length > 0 && (
                  <button
                    onClick={handlePruneExpired}
                    disabled={deleting}
                    className="px-3 py-1.5 rounded-lg bg-brand-alert/15 hover:bg-brand-alert/25 text-brand-alert text-xs font-semibold border border-brand-alert/30 transition-colors flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Prune {retentionReport.expired_candidates.length} Expired (
                    {formatBytes(retentionReport.bytes_reclaimable)})
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Quarantined Files Alert & Cleanup */}
          {quarantinedFiles.length > 0 && (
            <div className="p-4 rounded-xl bg-brand-amber/10 border border-brand-amber/30 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-brand-amber flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4" />
                  {quarantinedFiles.length} Quarantined Files Found
                </span>
                <button
                  onClick={handleDeleteQuarantine}
                  disabled={deleting}
                  className="px-2.5 py-1 rounded bg-brand-amber hover:bg-brand-amber/90 text-black text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  Delete Quarantined Files
                </button>
              </div>
              <ul className="text-xs font-mono text-ink-secondary space-y-1 max-h-24 overflow-y-auto pr-1">
                {quarantinedFiles.map((q) => (
                  <li key={q} className="truncate">
                    {q}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Archives Table */}
          <div className="space-y-3">
            {actionError && (
              <div className="p-3 rounded-lg bg-brand-alert/15 border border-brand-alert/30 text-ink-primary flex items-center space-x-2 text-xs">
                <AlertCircle className="w-4 h-4 text-brand-alert flex-shrink-0" />
                <span>{actionError}</span>
              </div>
            )}

            {pushNotice && (
              <div
                className={`p-3 rounded-lg border flex items-center space-x-2 text-xs ${
                  pushNotice.kind === "success"
                    ? "bg-brand-emerald/10 border-brand-emerald/30 text-brand-emerald"
                    : "bg-surface-dark border-surface-border text-ink-secondary"
                }`}
              >
                {pushNotice.kind === "success" ? (
                  <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                ) : (
                  <Ban className="w-4 h-4 text-ink-muted flex-shrink-0" />
                )}
                <span>{pushNotice.text}</span>
              </div>
            )}

            <h3 className="text-xs font-semibold text-ink-secondary uppercase tracking-wider">
              Discovered Archives ({backups.length})
            </h3>

            {loading ? (
              <div className="p-8 text-center text-xs text-ink-muted">Scanning backups...</div>
            ) : backups.length > 0 ? (
              <div className="space-y-2">
                {backups.map((b) => {
                  const isPushingThis = pushingPath === b.path;
                  const showPushButton = !b.is_nas && !b.on_nas;
                  return (
                    <div
                      key={b.path}
                      className="p-3.5 rounded-xl bg-surface-dark border border-surface-border text-xs hover:border-ink-muted/60 transition-colors space-y-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center space-x-3 truncate">
                          <div className="p-2 rounded-lg bg-surface-card border border-surface-border">
                            {b.is_nas ? (
                              <Server className="w-4 h-4 text-brand-blue" />
                            ) : (
                              <HardDrive className="w-4 h-4 text-brand-emerald" />
                            )}
                          </div>
                          <div className="truncate">
                            <div className="flex items-center gap-1.5">
                              <span
                                className="font-mono font-medium text-ink-primary block truncate"
                                title={b.filename}
                              >
                                {b.filename}
                              </span>
                              {showPushButton && (
                                <span className="flex-shrink-0 text-[10px] px-1.5 py-0.5 rounded bg-brand-amber/15 border border-brand-amber/30 text-brand-amber font-medium">
                                  Local only
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2 text-[11px] text-ink-muted mt-0.5">
                              <span title={b.created_at} className="text-ink-secondary font-medium">
                                {formatRelativeTime(b.created_at)}
                              </span>
                              <span>•</span>
                              <span className="font-mono text-ink-secondary">
                                {formatBytes(b.size_bytes)}
                              </span>
                              <span>•</span>
                              {b.blake3_available ? (
                                <span className="text-brand-emerald flex items-center gap-0.5">
                                  <ShieldCheck className="w-3 h-3" /> BLAKE3 verified
                                </span>
                              ) : (
                                <span
                                  className="text-ink-muted flex items-center gap-0.5"
                                  title="No .blake3 sidecar file found for this archive"
                                >
                                  No checksum
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center space-x-1.5 flex-shrink-0 ml-3">
                          {showPushButton && !isPushingThis && (
                            <button
                              onClick={() => handlePushToNas(b)}
                              disabled={!nasReachable || Boolean(pushingPath) || deleting}
                              className="px-2.5 py-1 rounded-lg bg-brand-blue/15 hover:bg-brand-blue/25 border border-brand-blue/30 text-brand-blue text-[11px] font-semibold flex items-center gap-1 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                              title={
                                !nasReachable
                                  ? "Connect to NAS to push this local backup"
                                  : "Replicate this local backup to NAS with BLAKE3 verification"
                              }
                            >
                              <CloudUpload className="w-3.5 h-3.5" />
                              Push to NAS
                            </button>
                          )}

                          <button
                            onClick={() => handleCopyPath(b.path)}
                            className="p-1.5 rounded-lg text-ink-muted hover:text-ink-primary hover:bg-surface-card transition-colors"
                            title="Copy full archive path"
                          >
                            {copiedPath === b.path ? (
                              <Check className="w-4 h-4 text-brand-emerald" />
                            ) : (
                              <Copy className="w-4 h-4" />
                            )}
                          </button>

                          <button
                            onClick={() => {
                              onClose();
                              onRestoreFromBackup(b.path);
                            }}
                            disabled={Boolean(pushingPath)}
                            className="p-1.5 rounded-lg text-brand-blue hover:bg-brand-blue/10 border border-transparent hover:border-brand-blue/20 transition-colors disabled:opacity-40"
                            title="Restore this backup"
                          >
                            <RotateCcw className="w-4 h-4" />
                          </button>

                          <button
                            onClick={() => handleDeleteSingle(b)}
                            disabled={deleting || Boolean(pushingPath)}
                            className="p-1.5 rounded-lg text-ink-muted hover:text-brand-alert hover:bg-brand-alert/10 transition-colors disabled:opacity-40"
                            title="Delete this archive"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Inline Push-to-NAS Progress */}
                      {isPushingThis && (
                        <div className="pt-2 border-t border-surface-border/60 space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-brand-blue flex items-center gap-1.5 truncate">
                              <Clock className="w-3 h-3 animate-spin flex-shrink-0" />
                              <span className="truncate">
                                {pushCancelling
                                  ? "Cancelling..."
                                  : pushProgress?.message || "Preparing NAS replication..."}
                              </span>
                            </span>
                            <div className="flex items-center gap-2 flex-shrink-0">
                              {pushProgress && pushProgress.total_bytes > 0 && (
                                <span className="font-mono text-ink-muted">
                                  {Math.min(
                                    100,
                                    Math.round(
                                      (pushProgress.bytes_processed / pushProgress.total_bytes) * 100
                                    )
                                  )}
                                  %
                                  {pushProgress.rate_mb_s > 0.05
                                    ? ` • ${pushProgress.rate_mb_s.toFixed(1)} MB/s`
                                    : ""}
                                </span>
                              )}
                              <button
                                onClick={handleCancelPush}
                                disabled={pushCancelling}
                                className="px-2 py-0.5 rounded bg-surface-card hover:bg-brand-alert/20 border border-surface-border text-ink-secondary hover:text-ink-primary text-[10px] font-semibold flex items-center gap-1 disabled:opacity-50"
                              >
                                <Ban className="w-3 h-3 text-brand-alert" />
                                Cancel
                              </button>
                            </div>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-surface-card border border-surface-border overflow-hidden">
                            {pushProgress && pushProgress.total_bytes > 0 ? (
                              <div
                                className="h-full bg-brand-blue transition-all duration-150"
                                style={{
                                  width: `${Math.min(
                                    100,
                                    Math.max(
                                      2,
                                      Math.round(
                                        (pushProgress.bytes_processed / pushProgress.total_bytes) *
                                          100
                                      )
                                    )
                                  )}%`,
                                }}
                              />
                            ) : (
                              <div className="h-full bg-brand-blue/75 animate-pulse w-full" />
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="p-8 text-center rounded-xl bg-surface-dark border border-surface-border text-xs text-ink-muted">
                No backup archives found locally or on NAS.
              </div>
            )}
          </div>
        </div>

        {/* Confirmation Modal */}
        {confirmAction && (
          <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-surface-card border border-surface-border rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl">
              <div className="flex items-start space-x-3 text-brand-alert">
                <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
                <div>
                  <h4 className="font-semibold text-sm text-ink-primary">{confirmAction.title}</h4>
                  <p className="text-xs text-ink-secondary mt-1 leading-relaxed">
                    {confirmAction.description}
                  </p>
                </div>
              </div>
              <div className="flex justify-end space-x-2 pt-2 border-t border-surface-border">
                <button
                  onClick={() => setConfirmAction(null)}
                  disabled={deleting}
                  className="px-3 py-1.5 rounded-lg bg-surface-dark border border-surface-border text-xs text-ink-secondary hover:text-ink-primary transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={confirmAction.onConfirm}
                  disabled={deleting}
                  className="px-3.5 py-1.5 rounded-lg bg-brand-alert hover:bg-brand-alert/90 text-white text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  {deleting ? "Deleting..." : "Confirm & Delete"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="px-6 py-4 bg-surface-dark border-t border-surface-border flex items-center justify-end">
          <button
            onClick={onClose}
            disabled={Boolean(pushingPath)}
            className="px-4 py-2 rounded-lg bg-surface-card hover:bg-surface-border border border-surface-border text-ink-primary text-xs font-semibold transition-colors disabled:opacity-40"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
