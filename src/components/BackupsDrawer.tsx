import React, { useEffect, useState } from "react";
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
} from "lucide-react";
import { BackupFileMeta, CatalogInfo, RetentionReport } from "../types";
import { api } from "../services/ipc";

interface BackupsDrawerProps {
  catalog: CatalogInfo | null;
  retentionLimit: number;
  onClose: () => void;
  onRestoreFromBackup: (backupPath: string) => void;
  onDataChanged: () => void;
}

export const BackupsDrawer: React.FC<BackupsDrawerProps> = ({
  catalog,
  retentionLimit,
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

  if (!catalog) return null;

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB", "TB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
  };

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
              <h2 className="font-semibold text-base text-white">Catalog Backup Manager</h2>
              <p className="text-xs text-gray-400 font-mono">{catalog.catalog_name}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-surface-dark transition-colors"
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
                  <h3 className="text-xs font-semibold text-white">Retention Policy Status</h3>
                  <p className="text-xs text-gray-400">
                    Configured limit: Keep latest <strong className="text-white">{retentionLimit}</strong> local backups
                  </p>
                </div>
                {retentionReport.expired_candidates.length > 0 && (
                  <button
                    onClick={handlePruneExpired}
                    disabled={deleting}
                    className="px-3 py-1.5 rounded-lg bg-brand-alert/15 hover:bg-brand-alert/25 text-brand-alert text-xs font-semibold border border-brand-alert/30 transition-colors flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Prune {retentionReport.expired_candidates.length} Expired ({formatBytes(retentionReport.bytes_reclaimable)})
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
              <ul className="text-xs font-mono text-gray-300 space-y-1 max-h-24 overflow-y-auto pr-1">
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
            <div className="p-3 rounded-lg bg-brand-alert/15 border border-brand-alert/30 text-white flex items-center space-x-2 text-xs">
              <AlertCircle className="w-4 h-4 text-brand-alert flex-shrink-0" />
              <span>{actionError}</span>
            </div>
          )}

          <h3 className="text-xs font-semibold text-gray-300 uppercase tracking-wider">
            Discovered Archives ({backups.length})
          </h3>

            {loading ? (
              <div className="p-8 text-center text-xs text-gray-400">Scanning backups...</div>
            ) : backups.length > 0 ? (
              <div className="space-y-2">
                {backups.map((b) => (
                  <div
                    key={b.path}
                    className="p-3.5 rounded-xl bg-surface-dark border border-surface-border flex items-center justify-between text-xs hover:border-gray-500 transition-colors"
                  >
                    <div className="flex items-center space-x-3 truncate">
                      <div className="p-2 rounded-lg bg-surface-card border border-surface-border">
                        {b.is_nas ? (
                          <Server className="w-4 h-4 text-brand-blue" />
                        ) : (
                          <HardDrive className="w-4 h-4 text-brand-emerald" />
                        )}
                      </div>
                      <div className="truncate">
                        <span className="font-mono font-medium text-white block truncate" title={b.filename}>
                          {b.filename}
                        </span>
                        <div className="flex items-center gap-2 text-[11px] text-gray-400 mt-0.5">
                          <span title={b.created_at} className="text-gray-300 font-medium">
                            {formatRelativeTime(b.created_at)}
                          </span>
                          <span>•</span>
                          <span className="font-mono text-gray-300">{formatBytes(b.size_bytes)}</span>
                          <span>•</span>
                          {b.blake3_available ? (
                            <span className="text-brand-emerald flex items-center gap-0.5">
                              <ShieldCheck className="w-3 h-3" /> BLAKE3 verified
                            </span>
                          ) : (
                            <span className="text-gray-500 flex items-center gap-0.5" title="No .blake3 sidecar file found for this archive">
                              No checksum
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center space-x-1.5 flex-shrink-0 ml-3">
                      <button
                        onClick={() => handleCopyPath(b.path)}
                        className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-surface-card transition-colors"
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
                        className="p-1.5 rounded-lg text-brand-blue hover:bg-brand-blue/10 border border-transparent hover:border-brand-blue/20 transition-colors"
                        title="Restore this backup"
                      >
                        <RotateCcw className="w-4 h-4" />
                      </button>

                      <button
                        onClick={() => handleDeleteSingle(b)}
                        disabled={deleting}
                        className="p-1.5 rounded-lg text-gray-400 hover:text-brand-alert hover:bg-brand-alert/10 transition-colors disabled:opacity-40"
                        title="Delete this archive"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-8 text-center rounded-xl bg-surface-dark border border-surface-border text-xs text-gray-400">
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
                  <h4 className="font-semibold text-sm text-white">{confirmAction.title}</h4>
                  <p className="text-xs text-gray-300 mt-1 leading-relaxed">{confirmAction.description}</p>
                </div>
              </div>
              <div className="flex justify-end space-x-2 pt-2 border-t border-surface-border">
                <button
                  onClick={() => setConfirmAction(null)}
                  disabled={deleting}
                  className="px-3 py-1.5 rounded-lg bg-surface-dark border border-surface-border text-xs text-gray-300 hover:text-white transition-colors"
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
            className="px-4 py-2 rounded-lg bg-surface-card hover:bg-surface-border border border-surface-border text-white text-xs font-semibold transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
