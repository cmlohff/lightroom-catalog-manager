import { AlertCircle, Ban, CheckCircle2, History, Loader2, Trash2 } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { useCancellableOperation } from "../hooks/useCancellableOperation";
import { formatIpcError } from "../lib/errors";
import { api } from "../services/ipc";
import type { BackupFileMeta, CatalogInfo, RetentionReport } from "../types";
import { formatBytes } from "../utils/format";
import { BackupArchiveRow } from "./backups/BackupArchiveRow";
import { QuarantineTab } from "./backups/QuarantineTab";
import { Alert, AlertDescription } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "./ui/sheet";
import { toast } from "./ui/sonner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";

interface BackupsDrawerProps {
  catalog: CatalogInfo | null;
  retentionLimit: number;
  nasReachable: boolean;
  onRunningChange?: (running: boolean) => void;
  onClose: () => void;
  onRestoreFromBackup: (backupPath: string) => void;
  onDataChanged: () => void;
}

function formatRelativeTime(dateStr: string): string {
  try {
    const normalized = dateStr.replace(" ", "T");
    const d = new Date(normalized);
    if (Number.isNaN(d.getTime())) return dateStr.split(" ")[0];
    const diffMs = Date.now() - d.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 1) return "Just now";
    if (diffMins < 60) return `${diffMins}m ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 30) return `${diffDays}d ago`;
    return dateStr.split(" ")[0];
  } catch {
    return dateStr;
  }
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
  const [activeTab, setActiveTab] = useState<"backups" | "quarantine">("backups");
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [pushingPath, setPushingPath] = useState<string | null>(null);
  const [pushNotice, setPushNotice] = useState<{
    kind: "success" | "cancelled";
    text: string;
  } | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    description: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const pushOp = useCancellableOperation({ onRunningChange });
  const { setError: setActionError, error: actionError } = pushOp;

  const handleCopyPath = (path: string) => {
    navigator.clipboard
      .writeText(path)
      .then(() => {
        setCopiedPath(path);
        toast.success("Archive path copied");
        setTimeout(() => setCopiedPath(null), 2000);
      })
      .catch(() => {
        toast.error("Failed to copy archive path to clipboard");
      });
  };

  const loadData = useCallback(async () => {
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
    } catch (err: unknown) {
      setActionError(formatIpcError(err, "Failed to load backups"));
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [catalog, retentionLimit, setActionError]);

  useEffect(() => {
    if (catalog) {
      setActiveTab("backups");
      void loadData();
    }
  }, [catalog, loadData]);

  const executePruneExpired = async () => {
    if (!retentionReport || retentionReport.expired_candidates.length === 0) return;
    const count = retentionReport.expired_candidates.length;
    setDeleting(true);
    onRunningChange?.(true);
    setActionError(null);
    try {
      const pathsToPrune = retentionReport.expired_candidates.map((c) => c.path);
      await api.pruneBackups(pathsToPrune);
      toast.success(`Pruned ${count} expired backup${count === 1 ? "" : "s"}`);
      await loadData();
      onDataChanged();
      setConfirmAction(null);
    } catch (err: unknown) {
      setActionError(formatIpcError(err, "Failed to prune expired backups"));
      console.error(err);
    } finally {
      setDeleting(false);
      onRunningChange?.(false);
    }
  };

  const handlePruneExpired = () => {
    if (!retentionReport || retentionReport.expired_candidates.length === 0) return;
    const count = retentionReport.expired_candidates.length;
    setConfirmAction({
      title: `Prune ${count} Expired Backups?`,
      description: `This will permanently delete ${count} expired backup archives and their sidecar checksums, reclaiming ${formatBytes(retentionReport.bytes_reclaimable)}. Your latest ${retentionLimit} local backups will be preserved.`,
      onConfirm: executePruneExpired,
    });
  };

  const executeDeleteSingle = async (backup: BackupFileMeta) => {
    setDeleting(true);
    onRunningChange?.(true);
    setActionError(null);
    try {
      await api.pruneBackups([backup.path]);
      toast.success("Backup archive deleted");
      await loadData();
      onDataChanged();
      setConfirmAction(null);
    } catch (err: unknown) {
      setActionError(formatIpcError(err, "Failed to delete backup"));
      console.error(err);
    } finally {
      setDeleting(false);
      onRunningChange?.(false);
    }
  };

  const handleDeleteSingle = (backup: BackupFileMeta) => {
    setConfirmAction({
      title: `Delete Backup "${backup.filename}"?`,
      description: `Are you sure you want to permanently remove this backup archive (${formatBytes(backup.size_bytes)}) from ${backup.is_nas ? "NAS" : "local storage"}?`,
      onConfirm: () => executeDeleteSingle(backup),
    });
  };

  const executeDeleteQuarantine = async () => {
    if (quarantinedFiles.length === 0) return;
    const count = quarantinedFiles.length;
    setDeleting(true);
    onRunningChange?.(true);
    setActionError(null);
    try {
      await api.deleteQuarantine(quarantinedFiles);
      toast.success(`Deleted ${count} quarantined item${count === 1 ? "" : "s"}`);
      await loadData();
      onDataChanged();
      setConfirmAction(null);
    } catch (err: unknown) {
      setActionError(formatIpcError(err, "Failed to delete quarantined files"));
      console.error(err);
    } finally {
      setDeleting(false);
      onRunningChange?.(false);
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
    setPushingPath(backup.path);
    setPushNotice(null);

    const rep = await pushOp.run(
      ({ opId, onProgress }) =>
        api.pushBackupToNas(
          {
            operation_id: opId,
            catalog_dir: catalog.catalog_dir,
            catalog_name: catalog.catalog_name,
            local_backup_path: backup.path,
          },
          onProgress,
        ),
      {
        fallbackError: "Failed to push backup to NAS",
        onCancelled: () => {
          setPushNotice({
            kind: "cancelled",
            text: "Cancelled — temporary files cleaned up.",
          });
          toast.info("NAS push cancelled");
        },
      },
    );

    setPushingPath(null);
    if (rep) {
      const text = rep.already_synced
        ? `"${backup.filename}" is already present and BLAKE3-verified on NAS.`
        : `"${backup.filename}" replicated to NAS and BLAKE3-verified (${rep.duration_seconds.toFixed(1)}s).`;
      setPushNotice({ kind: "success", text });
      if (rep.already_synced) {
        toast.info("Archive already synced on NAS");
      } else {
        toast.success("Backup replicated to NAS");
      }
      await loadData();
      onDataChanged();
    }
  };

  if (!catalog) return null;

  const isBusy = Boolean(pushingPath);

  return (
    <>
      <Sheet
        open={Boolean(catalog)}
        onOpenChange={(open) => {
          if (!open && !isBusy && !confirmAction) {
            onClose();
          }
        }}
      >
        <SheetContent
          side="right"
          showCloseButton={!isBusy}
          onInteractOutside={(e) => {
            if (isBusy || confirmAction) e.preventDefault();
          }}
          onEscapeKeyDown={(e) => {
            if (isBusy || confirmAction) e.preventDefault();
          }}
          className="w-full gap-0 border-l border-border bg-card p-0 text-card-foreground sm:max-w-xl"
        >
          <SheetHeader className="border-b border-border px-5 py-4 pr-12">
            <div className="flex items-center gap-2.5">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-[var(--ui-radius-btn)] border border-border bg-positive text-positive-foreground">
                <History className="size-5" strokeWidth={1.75} />
              </div>
              <div className="min-w-0">
                <SheetTitle className="text-[15px] font-semibold text-foreground">
                  Catalog Backup Manager
                </SheetTitle>
                <SheetDescription className="truncate font-mono text-xs text-muted-foreground">
                  {catalog.catalog_name}
                </SheetDescription>
              </div>
            </div>
          </SheetHeader>

          <Tabs
            value={activeTab}
            onValueChange={(v) => setActiveTab(v as "backups" | "quarantine")}
            className="flex min-h-0 flex-1 flex-col gap-0"
          >
            <div className="border-b border-border bg-muted/50 px-5 pt-2">
              <TabsList variant="line" className="h-9 gap-4">
                <TabsTrigger value="backups" className="px-1 text-xs">
                  Backups
                  <Badge
                    variant="secondary"
                    className="ml-1 px-1.5 py-0 font-mono text-[10px] tabular-nums"
                  >
                    {backups.length}
                  </Badge>
                </TabsTrigger>
                <TabsTrigger value="quarantine" className="px-1 text-xs">
                  Quarantine
                  <Badge
                    variant={quarantinedFiles.length > 0 ? "warning" : "secondary"}
                    className="ml-1 px-1.5 py-0 font-mono text-[10px] tabular-nums"
                  >
                    {quarantinedFiles.length}
                  </Badge>
                </TabsTrigger>
              </TabsList>
            </div>

            <div className="ui-scroll flex-1 overflow-y-auto px-5 py-4">
              {actionError && (
                <Alert variant="destructive" className="mb-4">
                  <AlertCircle className="size-4" strokeWidth={1.75} />
                  <AlertDescription className="text-xs">{actionError}</AlertDescription>
                </Alert>
              )}

              <TabsContent value="backups" className="mt-0 space-y-4">
                {retentionReport && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3.5">
                    <div className="space-y-0.5">
                      <h3 className="text-xs font-semibold text-foreground">
                        Retention Policy Status
                      </h3>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        Keep latest{" "}
                        <strong className="font-mono font-semibold text-foreground">
                          {retentionLimit}
                        </strong>{" "}
                        local backups
                      </p>
                    </div>
                    {retentionReport.expired_candidates.length > 0 && (
                      <Button
                        variant="destructive"
                        size="sm"
                        className="h-8 text-xs tabular-nums"
                        onClick={handlePruneExpired}
                        disabled={deleting || isBusy}
                      >
                        <Trash2 className="size-4" strokeWidth={1.75} />
                        Prune {retentionReport.expired_candidates.length} Expired (
                        {formatBytes(retentionReport.bytes_reclaimable)})
                      </Button>
                    )}
                  </div>
                )}

                {quarantinedFiles.length > 0 && (
                  <Alert
                    variant="warning"
                    className="flex items-center justify-between gap-3 py-2.5"
                  >
                    <div className="flex items-center gap-2">
                      <AlertCircle className="size-4 shrink-0" strokeWidth={1.75} />
                      <span className="text-xs font-medium tabular-nums">
                        {quarantinedFiles.length} quarantined item
                        {quarantinedFiles.length === 1 ? "" : "s"} found
                      </span>
                    </div>
                    <Button variant="outline" size="xs" onClick={() => setActiveTab("quarantine")}>
                      Review
                    </Button>
                  </Alert>
                )}

                {pushNotice && (
                  <Alert variant={pushNotice.kind === "success" ? "positive" : "muted"}>
                    {pushNotice.kind === "success" ? (
                      <CheckCircle2 className="size-4" strokeWidth={1.75} />
                    ) : (
                      <Ban className="size-4" strokeWidth={1.75} />
                    )}
                    <AlertDescription className="text-xs">{pushNotice.text}</AlertDescription>
                  </Alert>
                )}

                <div className="space-y-2.5">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground tabular-nums">
                    Discovered Archives ({backups.length})
                  </h3>

                  {loading ? (
                    <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
                      <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
                      Scanning backups...
                    </div>
                  ) : backups.length > 0 ? (
                    <div className="space-y-2">
                      {backups.map((b) => (
                        <BackupArchiveRow
                          key={b.path}
                          backup={b}
                          relativeTime={formatRelativeTime(b.created_at)}
                          isCopied={copiedPath === b.path}
                          isPushingThis={pushingPath === b.path}
                          isBusy={isBusy}
                          deleting={deleting}
                          nasReachable={nasReachable}
                          pushCancelling={pushOp.cancelling}
                          pushProgress={pushOp.progress}
                          onPushToNas={handlePushToNas}
                          onCancelPush={pushOp.cancel}
                          onCopyPath={handleCopyPath}
                          onRestore={(path) => {
                            onClose();
                            onRestoreFromBackup(path);
                          }}
                          onDelete={handleDeleteSingle}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-8 text-center text-xs text-muted-foreground">
                      No backup archives found locally or on NAS.
                    </div>
                  )}
                </div>
              </TabsContent>

              <TabsContent value="quarantine" className="mt-0">
                <QuarantineTab
                  quarantinedFiles={quarantinedFiles}
                  disabled={deleting || isBusy}
                  onDeleteQuarantine={handleDeleteQuarantine}
                />
              </TabsContent>
            </div>
          </Tabs>

          <SheetFooter className="flex-row items-center justify-end border-t border-border bg-muted/40 px-5 py-3">
            <Button variant="outline" className="h-9" onClick={onClose} disabled={isBusy}>
              Close
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Dialog
        open={Boolean(confirmAction)}
        onOpenChange={(open) => {
          if (!open && !deleting) setConfirmAction(null);
        }}
      >
        <DialogContent
          showCloseButton={!deleting}
          onInteractOutside={(e) => {
            if (deleting) e.preventDefault();
          }}
          onEscapeKeyDown={(e) => {
            if (deleting) e.preventDefault();
          }}
          className="max-w-md border-border bg-card text-card-foreground"
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <AlertCircle className="size-5 text-destructive" strokeWidth={1.75} />
              {confirmAction?.title}
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              {confirmAction?.description}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              className="h-9"
              onClick={() => setConfirmAction(null)}
              disabled={deleting}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              className="h-9"
              onClick={() => confirmAction?.onConfirm()}
              disabled={deleting}
            >
              {deleting ? "Deleting..." : "Confirm & Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
