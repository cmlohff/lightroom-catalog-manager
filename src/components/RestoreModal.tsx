import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  HardDrive,
  Loader2,
  RotateCcw,
  Server,
  ShieldCheck,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatIpcError } from "../lib/errors";
import { api } from "../services/ipc";
import type { BackupFileMeta, CatalogInfo, ProgressEvent, RestoreReport } from "../types";
import { formatBytes } from "../utils/format";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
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
import { Label } from "./ui/label";
import { Progress } from "./ui/progress";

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

  const loadBackups = useCallback(async () => {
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
    } catch (err: unknown) {
      setError(formatIpcError(err, "Failed to load backups"));
    } finally {
      setLoadingBackups(false);
    }
  }, [catalog, initialBackupPath]);

  useEffect(() => {
    if (catalog) {
      void loadBackups();
    }
  }, [catalog, loadBackups]);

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
        },
      );
      setReport(result);
      onSuccess();
    } catch (err: unknown) {
      const msg = formatIpcError(err, "Restoration failed");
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

  const progressPct =
    progress && progress.total_bytes > 0
      ? Math.min(100, Math.round((progress.bytes_processed / progress.total_bytes) * 100))
      : null;

  return (
    <Dialog
      open={Boolean(catalog)}
      onOpenChange={(open) => {
        if (!open && !running) onClose();
      }}
    >
      <DialogContent
        showCloseButton={!running}
        onInteractOutside={(e) => {
          if (running) e.preventDefault();
        }}
        onEscapeKeyDown={(e) => {
          if (running) e.preventDefault();
        }}
        className="max-w-xl gap-0 overflow-hidden border-border bg-card p-0 text-card-foreground sm:max-w-xl"
      >
        <DialogHeader className="border-b border-border px-6 py-4 pr-12">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-[var(--ui-radius-btn)] border border-border bg-info text-info-foreground">
              <RotateCcw className="size-5" strokeWidth={1.75} />
            </div>
            <div className="min-w-0">
              <DialogTitle className="text-[15px] font-semibold">
                Guided Catalog Restoration
              </DialogTitle>
              <DialogDescription className="truncate font-mono text-xs">
                {catalog.catalog_name}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="ui-scroll max-h-[72vh] space-y-4 overflow-y-auto px-6 py-5 text-xs">
          {!report && !error && !cancelled && (
            <>
              <Alert variant="info">
                <ShieldCheck className="size-4" strokeWidth={1.75} />
                <AlertTitle className="text-xs font-semibold">
                  Zero-Loss Surgical Quarantine
                </AlertTitle>
                <AlertDescription className="text-xs">
                  Restoring renames your current database files in place to{" "}
                  <code className="font-mono">*.quarantined_&lt;timestamp&gt;</code>. Your existing{" "}
                  <strong className="font-semibold">Previews.lrdata</strong> folder stays untouched.
                </AlertDescription>
              </Alert>

              <div className="space-y-2">
                <Label className="text-xs font-semibold text-foreground">
                  Select Backup Archive to Restore
                </Label>

                {loadingBackups ? (
                  <div className="flex items-center justify-center gap-2 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-6 text-muted-foreground">
                    <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
                    Loading historical archives...
                  </div>
                ) : backups.length > 0 ? (
                  <div className="ui-scroll max-h-52 space-y-1.5 overflow-y-auto pr-1">
                    {backups.map((b) => {
                      const selected = selectedBackup === b.path;
                      return (
                        <button
                          key={b.path}
                          type="button"
                          disabled={running}
                          onClick={() => setSelectedBackup(b.path)}
                          className={`flex w-full items-center justify-between gap-3 rounded-[var(--ui-radius-btn)] border p-3 text-left text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                            selected
                              ? "border-accent bg-muted text-foreground ring-1 ring-accent"
                              : "border-border/70 bg-muted/40 text-muted-foreground hover:border-foreground/25 hover:text-foreground"
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            {b.is_nas ? (
                              <Server
                                className="size-4 shrink-0 text-info-foreground"
                                strokeWidth={1.75}
                              />
                            ) : (
                              <HardDrive
                                className="size-4 shrink-0 text-positive-foreground"
                                strokeWidth={1.75}
                              />
                            )}
                            <div className="min-w-0">
                              <span className="block truncate font-mono font-medium text-foreground">
                                {b.filename}
                              </span>
                              <span className="font-mono text-[11px] text-muted-foreground">
                                {b.created_at}
                              </span>
                            </div>
                          </div>

                          <div className="flex shrink-0 flex-col items-end gap-0.5 tabular-nums">
                            <span className="font-mono font-medium text-foreground">
                              {formatBytes(b.size_bytes)}
                            </span>
                            <Badge
                              variant={b.is_nas ? "info" : "secondary"}
                              className="px-1.5 py-0 text-[10px]"
                            >
                              {b.is_nas ? "NAS" : "Local"}
                            </Badge>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-6 text-center text-muted-foreground">
                    No backup archives found for this catalog.
                  </div>
                )}
              </div>

              {running && (
                <div className="space-y-2 border-t border-border pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                      <Loader2 className="size-4 shrink-0 animate-spin" strokeWidth={1.75} />
                      <span className="truncate">
                        {cancelling
                          ? "Cancelling and cleaning up staging files..."
                          : progress?.message || "Restoring catalog..."}
                      </span>
                    </span>
                    <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] text-muted-foreground tabular-nums">
                      {progressPct !== null && progress && (
                        <span>
                          {progressPct}% ({formatBytes(progress.bytes_processed)} /{" "}
                          {formatBytes(progress.total_bytes)})
                        </span>
                      )}
                      {progress && progress.rate_mb_s > 0.05 && (
                        <span className="text-info-foreground">
                          {progress.rate_mb_s.toFixed(1)} MB/s
                        </span>
                      )}
                    </div>
                  </div>
                  {progressPct !== null ? (
                    <Progress value={Math.max(2, progressPct)} className="h-2" />
                  ) : (
                    <Progress value={100} className="h-2 animate-pulse" />
                  )}
                </div>
              )}
            </>
          )}

          {report && (
            <div className="space-y-3">
              <Alert variant="positive">
                <CheckCircle2 className="size-4" strokeWidth={1.75} />
                <AlertTitle className="text-sm font-semibold">
                  Catalog Restored Successfully
                </AlertTitle>
                <AlertDescription className="space-y-0.5 text-xs">
                  {report.lrcat_verified && <p>✓ SQLite catalog database verified (.lrcat)</p>}
                  {report.data_store_verified && (
                    <p className="tabular-nums">
                      ✓ RocksDB AI mask store verified ({report.data_file_count} files)
                    </p>
                  )}
                  {report.blake3_verified && <p>✓ Archive BLAKE3 checksum verified</p>}
                  <p className="opacity-85">All preview caches preserved in place.</p>
                </AlertDescription>
              </Alert>

              {report.warning && (
                <Alert variant="warning">
                  <AlertTriangle className="size-4" strokeWidth={1.75} />
                  <AlertDescription className="text-xs">{report.warning}</AlertDescription>
                </Alert>
              )}

              <div className="space-y-2 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3.5">
                <div>
                  <span className="mb-1 block text-muted-foreground">Restored Database Files</span>
                  <ul className="space-y-0.5 font-mono text-[11px] text-positive-foreground">
                    {report.restored_files.map((f) => (
                      <li key={f} className="truncate" title={f}>
                        ✓ {f}
                      </li>
                    ))}
                  </ul>
                </div>

                {report.quarantined_files.length > 0 && (
                  <div className="border-t border-border/60 pt-2">
                    <span className="mb-1 block text-muted-foreground">
                      Quarantined Original Files
                    </span>
                    <ul className="space-y-0.5 font-mono text-[11px] text-warning-foreground">
                      {report.quarantined_files.map((f) => (
                        <li key={f} className="truncate" title={f}>
                          ! {f}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          )}

          {cancelled && (
            <Alert variant="muted">
              <Ban className="size-4" strokeWidth={1.75} />
              <AlertTitle className="text-sm font-semibold text-foreground">
                Cancelled — temporary files cleaned up
              </AlertTitle>
              <AlertDescription className="text-xs">
                Restoration was cancelled before modifying your live catalog files.
              </AlertDescription>
            </Alert>
          )}

          {error && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" strokeWidth={1.75} />
              <AlertTitle className="text-sm font-semibold">Restoration Failed</AlertTitle>
              <AlertDescription className="font-mono text-xs whitespace-pre-wrap">
                {error}
              </AlertDescription>
            </Alert>
          )}
        </div>

        <DialogFooter className="border-t border-border bg-muted/40 px-6 py-3.5">
          {report || error || cancelled ? (
            <Button variant="outline" className="h-9" onClick={onClose}>
              Done
            </Button>
          ) : running ? (
            <Button
              variant="outline"
              className="h-9"
              onClick={handleCancelOperation}
              disabled={cancelling || progress?.phase === "Promoting"}
              title={
                progress?.phase === "Promoting"
                  ? "Finalizing live catalog swap — cannot cancel safely"
                  : "Cancel restoration and clean up staging files"
              }
            >
              <Ban className="size-4 text-destructive" strokeWidth={1.75} />
              {progress?.phase === "Promoting"
                ? "Finalizing..."
                : cancelling
                  ? "Cancelling..."
                  : "Cancel"}
            </Button>
          ) : (
            <>
              <Button variant="outline" className="h-9" onClick={onClose}>
                Cancel
              </Button>
              <Button className="h-9" onClick={handleStartRestore} disabled={!selectedBackup}>
                <RotateCcw className="size-4" strokeWidth={1.75} />
                Restore Selected Backup
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
