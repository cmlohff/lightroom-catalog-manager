import React, { useEffect, useRef, useState } from "react";
import {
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
  Loader2,
  CheckCircle2,
} from "lucide-react";
import { BackupFileMeta, CatalogInfo, ProgressEvent, RetentionReport } from "../types";
import { api } from "../services/ipc";
import { formatBytes } from "../utils/format";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "./ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Progress } from "./ui/progress";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { toast } from "./ui/sonner";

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
  const [activeTab, setActiveTab] = useState<"backups" | "quarantine">("backups");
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
    toast.success("Backup path copied");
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
      setActiveTab("backups");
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
    const count = retentionReport.expired_candidates.length;
    setDeleting(true);
    setActionError(null);
    try {
      const paths = retentionReport.expired_candidates.map((c) => c.path);
      await api.pruneBackups(paths);
      toast.success(`Pruned ${count} expired backup${count === 1 ? "" : "s"}`);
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

  const executeDeleteSingle = async (path: string, filename: string) => {
    setDeleting(true);
    setActionError(null);
    try {
      await api.pruneBackups([path]);
      toast.success(`Deleted ${filename}`);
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
      onConfirm: () => executeDeleteSingle(backup.path, backup.filename),
    });
  };

  const executeDeleteQuarantine = async () => {
    if (quarantinedFiles.length === 0) return;
    const count = quarantinedFiles.length;
    setDeleting(true);
    setActionError(null);
    try {
      await api.deleteQuarantine(quarantinedFiles);
      toast.success(`Deleted ${count} quarantined item${count === 1 ? "" : "s"}`);
      await loadData();
      onDataChanged();
      setConfirmAction(null);
    } catch (err: any) {
      setActionError(
        typeof err === "string" ? err : err.message || "Failed to delete quarantined files"
      );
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
    } catch (err: any) {
      const msg = typeof err === "string" ? err : err?.message || "Failed to push backup to NAS";
      if (msg === "OPERATION_CANCELLED") {
        setPushNotice({
          kind: "cancelled",
          text: "Cancelled — temporary files cleaned up.",
        });
        toast.info("NAS push cancelled");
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
          {/* Header */}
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

          {/* Tabs + Body */}
          <Tabs
            value={activeTab}
            onValueChange={(v) => setActiveTab(v as "backups" | "quarantine")}
            className="flex min-h-0 flex-1 flex-col gap-0"
          >
            <div className="border-b border-border bg-muted/50 px-5 pt-2">
              <TabsList variant="line" className="h-9 gap-4">
                <TabsTrigger value="backups" className="px-1 text-xs">
                  Backups
                  <Badge variant="secondary" className="ml-1 px-1.5 py-0 font-mono text-[10px] tabular-nums">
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
                {/* Retention Policy Status */}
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

                {/* Quarantine Shortcut Banner */}
                {quarantinedFiles.length > 0 && (
                  <Alert variant="warning" className="flex items-center justify-between gap-3 py-2.5">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="size-4 shrink-0" strokeWidth={1.75} />
                      <span className="text-xs font-medium tabular-nums">
                        {quarantinedFiles.length} quarantined item
                        {quarantinedFiles.length === 1 ? "" : "s"} found
                      </span>
                    </div>
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => setActiveTab("quarantine")}
                    >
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
                      {backups.map((b) => {
                        const isPushingThis = pushingPath === b.path;
                        const showPushButton = !b.is_nas && !b.on_nas;
                        const pct =
                          pushProgress && pushProgress.total_bytes > 0
                            ? Math.min(
                                100,
                                Math.round(
                                  (pushProgress.bytes_processed / pushProgress.total_bytes) * 100
                                )
                              )
                            : null;

                        return (
                          <div
                            key={b.path}
                            className="space-y-2.5 rounded-[var(--ui-radius-btn)] border border-border/80 bg-muted/60 p-3 text-xs transition-colors hover:border-foreground/20"
                          >
                            <div className="flex items-start justify-between gap-2.5">
                              <div className="flex min-w-0 items-start gap-2.5">
                                <div className="flex size-8 shrink-0 items-center justify-center rounded-[var(--ui-radius-btn)] border border-border bg-card text-foreground">
                                  {b.is_nas ? (
                                    <Server className="size-4" strokeWidth={1.75} />
                                  ) : (
                                    <HardDrive className="size-4" strokeWidth={1.75} />
                                  )}
                                </div>
                                <div className="min-w-0 space-y-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span
                                      className="truncate font-mono text-[12px] font-medium text-foreground"
                                      title={b.filename}
                                    >
                                      {b.filename}
                                    </span>
                                    <Badge
                                      variant={b.is_nas ? "info" : "secondary"}
                                      className="px-1.5 py-0 text-[10px]"
                                    >
                                      {b.is_nas ? "NAS" : "Local"}
                                    </Badge>
                                    {showPushButton && (
                                      <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
                                        Local only
                                      </Badge>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted-foreground tabular-nums">
                                    <span
                                      title={b.created_at}
                                      className="font-mono text-foreground/80"
                                    >
                                      {formatRelativeTime(b.created_at)}
                                    </span>
                                    <span className="font-mono text-foreground/90">
                                      {formatBytes(b.size_bytes)}
                                    </span>
                                    {b.blake3_available ? (
                                      <span className="inline-flex items-center gap-1 text-positive-foreground">
                                        <ShieldCheck className="size-3.5" strokeWidth={1.75} />
                                        BLAKE3 verified
                                      </span>
                                    ) : (
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <span className="inline-flex cursor-help items-center gap-1 text-muted-foreground">
                                            No checksum
                                          </span>
                                        </TooltipTrigger>
                                        <TooltipContent side="top">
                                          No .blake3 sidecar file found for this archive
                                        </TooltipContent>
                                      </Tooltip>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <div className="flex shrink-0 items-center gap-1">
                                {showPushButton && !isPushingThis && (
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <Button
                                        variant="outline"
                                        size="xs"
                                        className="h-7 gap-1 px-2 text-[11px]"
                                        onClick={() => handlePushToNas(b)}
                                        disabled={!nasReachable || isBusy || deleting}
                                      >
                                        <CloudUpload className="size-3.5" strokeWidth={1.75} />
                                        Push to NAS
                                      </Button>
                                    </TooltipTrigger>
                                    <TooltipContent side="top">
                                      {!nasReachable
                                        ? "Connect to NAS to push this local backup"
                                        : "Replicate this local backup to NAS with BLAKE3 verification"}
                                    </TooltipContent>
                                  </Tooltip>
                                )}

                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Button
                                      variant="ghost"
                                      size="icon-xs"
                                      className="size-7 text-muted-foreground hover:text-foreground"
                                      aria-label="Copy full archive path"
                                      onClick={() => handleCopyPath(b.path)}
                                    >
                                      {copiedPath === b.path ? (
                                        <Check
                                          className="size-3.5 text-positive-foreground"
                                          strokeWidth={1.75}
                                        />
                                      ) : (
                                        <Copy className="size-3.5" strokeWidth={1.75} />
                                      )}
                                    </Button>
                                  </TooltipTrigger>
                                  <TooltipContent side="top">Copy full archive path</TooltipContent>
                                </Tooltip>

                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Button
                                      variant="ghost"
                                      size="icon-xs"
                                      className="size-7 text-info-foreground hover:bg-info"
                                      aria-label="Restore this backup"
                                      disabled={isBusy}
                                      onClick={() => {
                                        onClose();
                                        onRestoreFromBackup(b.path);
                                      }}
                                    >
                                      <RotateCcw className="size-3.5" strokeWidth={1.75} />
                                    </Button>
                                  </TooltipTrigger>
                                  <TooltipContent side="top">Restore this backup</TooltipContent>
                                </Tooltip>

                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Button
                                      variant="ghost"
                                      size="icon-xs"
                                      className="size-7 text-muted-foreground hover:bg-alert hover:text-alert-foreground"
                                      aria-label="Delete this archive"
                                      disabled={deleting || isBusy}
                                      onClick={() => handleDeleteSingle(b)}
                                    >
                                      <Trash2 className="size-3.5" strokeWidth={1.75} />
                                    </Button>
                                  </TooltipTrigger>
                                  <TooltipContent side="top">Delete this archive</TooltipContent>
                                </Tooltip>
                              </div>
                            </div>

                            {/* Inline Push-to-NAS Progress */}
                            {isPushingThis && (
                              <div className="space-y-1.5 border-t border-border/60 pt-2">
                                <div className="flex items-center justify-between gap-2 text-[11px]">
                                  <span className="flex min-w-0 items-center gap-1.5 text-foreground">
                                    <Loader2
                                      className="size-3.5 shrink-0 animate-spin"
                                      strokeWidth={1.75}
                                    />
                                    <span className="truncate">
                                      {pushCancelling
                                        ? "Cancelling..."
                                        : pushProgress?.message || "Preparing NAS replication..."}
                                    </span>
                                  </span>
                                  <div className="flex shrink-0 items-center gap-2">
                                    {pct !== null && (
                                      <span className="font-mono text-muted-foreground tabular-nums">
                                        {pct}%
                                        {pushProgress && pushProgress.rate_mb_s > 0.05
                                          ? ` • ${pushProgress.rate_mb_s.toFixed(1)} MB/s`
                                          : ""}
                                      </span>
                                    )}
                                    <Button
                                      variant="outline"
                                      size="xs"
                                      onClick={handleCancelPush}
                                      disabled={pushCancelling}
                                    >
                                      <Ban className="size-3" strokeWidth={1.75} />
                                      Cancel
                                    </Button>
                                  </div>
                                </div>
                                {pct !== null ? (
                                  <Progress value={Math.max(2, pct)} className="h-1.5" />
                                ) : (
                                  <Progress value={100} className="h-1.5 animate-pulse" />
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-8 text-center text-xs text-muted-foreground">
                      No backup archives found locally or on NAS.
                    </div>
                  )}
                </div>
              </TabsContent>

              <TabsContent value="quarantine" className="mt-0 space-y-4">
                {quarantinedFiles.length > 0 ? (
                  <>
                    <Alert variant="warning">
                      <AlertCircle className="size-4" strokeWidth={1.75} />
                      <AlertTitle className="text-xs font-semibold">
                        {quarantinedFiles.length} Quarantined Item
                        {quarantinedFiles.length === 1 ? "" : "s"} Found
                      </AlertTitle>
                      <AlertDescription className="text-xs">
                        Verify your restored catalog opens cleanly in Lightroom Classic before
                        deleting these safety copies.
                      </AlertDescription>
                    </Alert>

                    <div className="ui-scroll max-h-72 space-y-1 overflow-y-auto rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3">
                      {quarantinedFiles.map((q) => (
                        <div
                          key={q}
                          className="truncate font-mono text-[11px] text-foreground/90"
                          title={q}
                        >
                          {q}
                        </div>
                      ))}
                    </div>

                    <div className="flex justify-end">
                      <Button
                        variant="destructive"
                        size="sm"
                        className="h-8 text-xs"
                        onClick={handleDeleteQuarantine}
                        disabled={deleting || isBusy}
                      >
                        <Trash2 className="size-4" strokeWidth={1.75} />
                        Delete Quarantined Files
                      </Button>
                    </div>
                  </>
                ) : (
                  <div className="rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-8 text-center text-xs text-muted-foreground">
                    No quarantined files exist for this catalog.
                  </div>
                )}
              </TabsContent>
            </div>
          </Tabs>

          {/* Footer */}
          <SheetFooter className="flex-row items-center justify-end border-t border-border bg-muted/40 px-5 py-3">
            <Button
              variant="outline"
              className="h-9"
              onClick={onClose}
              disabled={isBusy}
            >
              Close
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Confirmation Dialog */}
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
