import { open } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  Archive,
  Ban,
  Check,
  CheckCircle2,
  Copy,
  FolderOpen,
  HelpCircle,
  Layers,
  Loader2,
} from "lucide-react";
import type React from "react";
import { useRef, useState } from "react";
import { formatIpcError } from "../lib/errors";
import { api } from "../services/ipc";
import type {
  CatalogInfo,
  ProgressEvent,
  SmartPreviewsBundleReport,
  SnapshotReport,
} from "../types";
import { formatBytes } from "../utils/format";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Progress } from "./ui/progress";
import { toast } from "./ui/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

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
    toast.success("BLAKE3 hash copied");
    setTimeout(() => setCopiedHash(false), 2000);
  };

  const handleBrowseCustomPath = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: "Select Alternative Backup Destination",
        defaultPath: customPath.trim() || undefined,
      });
      if (typeof selected === "string" && selected.trim().length > 0) {
        setCustomPath(selected);
      }
    } catch (err: unknown) {
      setError(formatIpcError(err, "Failed to open folder picker"));
    }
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
          },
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
          },
        );
        setReport(result);
      }
      onSuccess();
    } catch (err: unknown) {
      const msg = formatIpcError(err, "Snapshot failed");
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
            <div className="flex size-9 shrink-0 items-center justify-center rounded-[var(--ui-radius-btn)] border border-border bg-positive text-positive-foreground">
              <Archive className="size-5" strokeWidth={1.75} />
            </div>
            <div className="min-w-0">
              <DialogTitle className="text-[15px] font-semibold">
                Create Verified Snapshot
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
              <p className="text-sm text-muted-foreground">
                Runs a read-only SQLite integrity check, compacts database pages, and streams a
                compressed Zstandard archive with a BLAKE3 verification sidecar.
              </p>

              {localFreeSpaceBytes !== undefined &&
                localFreeSpaceBytes < 20 * 1024 * 1024 * 1024 && (
                  <Alert variant="warning">
                    <AlertTriangle className="size-4" strokeWidth={1.75} />
                    <AlertTitle className="text-xs font-semibold">
                      Low Disk Space Warning
                    </AlertTitle>
                    <AlertDescription className="text-xs tabular-nums">
                      Local drive has only{" "}
                      <strong className="font-mono">{formatBytes(localFreeSpaceBytes)}</strong> free
                      space remaining. Ensure sufficient capacity before proceeding.
                    </AlertDescription>
                  </Alert>
                )}

              <div className="space-y-2 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="flex cursor-help items-center gap-1 text-muted-foreground">
                        Database Core
                        <HelpCircle className="size-3.5" strokeWidth={1.75} />
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side="top" className="max-w-xs">
                      Adobe Lightroom Classic database containing edits, ratings, collections, and
                      metadata. Always protected and backed up.
                    </TooltipContent>
                  </Tooltip>
                  <span className="font-mono font-medium text-foreground tabular-nums">
                    {formatBytes(catalog.lrcat_size_bytes + catalog.lrcat_data_size_bytes)}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="flex cursor-help items-center gap-1 text-muted-foreground">
                        Preview Caches
                        <HelpCircle className="size-3.5" strokeWidth={1.75} />
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side="top" className="max-w-xs">
                      Disposable thumbnail preview cache generated by Lightroom. Excluded from
                      backups and regenerated on demand.
                    </TooltipContent>
                  </Tooltip>
                  <span className="font-mono font-medium text-positive-foreground tabular-nums">
                    {formatBytes(catalog.preview_size_bytes)} (Excluded)
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2">
                  <span className="text-muted-foreground">Local Destination</span>
                  <span
                    className="max-w-[300px] truncate font-mono text-foreground/85"
                    title={`${catalog.catalog_dir}\\Backups\\`}
                  >
                    {catalog.catalog_dir}\Backups\
                  </span>
                </div>
              </div>

              {nasReachable ? (
                <div className="space-y-2.5">
                  <div className="flex items-start gap-3 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3">
                    <Checkbox
                      id="replicateToNas"
                      checked={replicateToNas}
                      disabled={running}
                      onCheckedChange={(checked) => setReplicateToNas(checked === true)}
                      className="mt-0.5"
                    />
                    <div className="space-y-0.5">
                      <Label
                        htmlFor="replicateToNas"
                        className="cursor-pointer text-xs font-semibold text-foreground"
                      >
                        Replicate to NAS Target
                      </Label>
                      <p className="font-mono text-[11px] text-muted-foreground break-all">
                        {nasPath}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Copies archive over SMB/UNC share with atomic staging and BLAKE3 read-back
                        verification.
                      </p>
                    </div>
                  </div>

                  {canBundleSmartPreviews && (
                    <div className="flex items-start gap-3 rounded-[var(--ui-radius-btn)] border border-info-foreground/20 bg-info p-3 text-info-foreground">
                      <Checkbox
                        id="bundleSmartPreviews"
                        checked={bundleSmartPreviews}
                        disabled={running}
                        onCheckedChange={(checked) => setBundleSmartPreviews(checked === true)}
                        className="mt-0.5"
                      />
                      <div className="space-y-0.5">
                        <Label
                          htmlFor="bundleSmartPreviews"
                          className="cursor-pointer text-xs font-semibold text-info-foreground"
                        >
                          <Layers className="size-3.5" strokeWidth={1.75} />
                          Also update Smart Previews travel bundle on NAS
                          <span className="font-mono text-[11px] font-normal tabular-nums opacity-85">
                            ({formatBytes(catalog.smart_previews_size_bytes)})
                          </span>
                        </Label>
                        <p className="text-[11px] opacity-90">
                          Packages <code className="font-mono">Smart Previews.lrdata</code>{" "}
                          separately (Zstd level 1) for laptop checkouts without bloating catalog
                          snapshots.
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <Alert variant="warning" className="block space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
                    <div className="space-y-0.5">
                      <AlertTitle className="text-xs font-semibold">
                        Default backup destination is offline
                      </AlertTitle>
                      <AlertDescription className="text-xs">
                        {nasPath ? (
                          <>
                            Target <code className="font-mono">{nasPath}</code> is unreachable or
                            disconnected.
                          </>
                        ) : (
                          <>No NAS backup target is configured in Settings.</>
                        )}
                      </AlertDescription>
                    </div>
                  </div>

                  <div className="space-y-2 border-t border-warning-foreground/20 pt-2">
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id="useCustomLocation"
                        checked={useCustomLocation}
                        disabled={running}
                        onCheckedChange={(checked) => setUseCustomLocation(checked === true)}
                      />
                      <Label
                        htmlFor="useCustomLocation"
                        className="cursor-pointer text-xs font-medium text-warning-foreground"
                      >
                        Specify an alternative destination directory
                      </Label>
                    </div>

                    {useCustomLocation && (
                      <div className="flex items-center gap-2">
                        <Input
                          type="text"
                          value={customPath}
                          disabled={running}
                          onChange={(e) => setCustomPath(e.target.value)}
                          placeholder="e.g. D:\Backups or \\server\backup_share"
                          className="h-8 flex-1 bg-card font-mono text-xs text-foreground"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 shrink-0 text-xs"
                          disabled={running}
                          onClick={handleBrowseCustomPath}
                        >
                          <FolderOpen className="size-4" strokeWidth={1.75} />
                          Browse...
                        </Button>
                      </div>
                    )}
                  </div>
                </Alert>
              )}

              {running && (
                <div className="space-y-3 border-t border-border pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                      <Loader2 className="size-4 shrink-0 animate-spin" strokeWidth={1.75} />
                      <span className="truncate">
                        {cancelling
                          ? "Cancelling and cleaning up temporary files..."
                          : progress?.message || "Preparing snapshot..."}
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
                        <span className="text-positive-foreground">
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

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    {[
                      { idx: 1, label: "1. SQLite Integrity Check" },
                      { idx: 2, label: "2. Page Compaction" },
                      { idx: 3, label: "3. Zstd Streaming" },
                      { idx: 4, label: "4. Local & NAS Commit" },
                    ].map((step) => (
                      <div
                        key={step.idx}
                        className={`flex items-center gap-1.5 ${
                          currentPhaseIdx >= step.idx ? "text-foreground" : "text-muted-foreground"
                        }`}
                      >
                        <CheckCircle2
                          className={`size-3.5 shrink-0 ${
                            currentPhaseIdx >= step.idx ? "text-positive-foreground" : "opacity-40"
                          }`}
                          strokeWidth={1.75}
                        />
                        <span>{step.label}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {report && (
            <div className="space-y-3">
              <Alert variant="positive">
                <CheckCircle2 className="size-4" strokeWidth={1.75} />
                <AlertTitle className="text-sm font-semibold">
                  Snapshot Created Successfully
                </AlertTitle>
                <AlertDescription className="text-xs tabular-nums">
                  Completed in {report.duration_seconds.toFixed(1)}s with verified database
                  integrity.
                </AlertDescription>
              </Alert>

              {report.warning && (
                <Alert variant="warning">
                  <AlertTriangle className="size-4" strokeWidth={1.75} />
                  <AlertDescription className="text-xs">{report.warning}</AlertDescription>
                </Alert>
              )}

              <div className="space-y-2 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Compressed Archive</span>
                  <span className="font-mono font-semibold text-foreground tabular-nums">
                    {formatBytes(report.compressed_bytes)}{" "}
                    <span className="text-positive-foreground">
                      ({((1 - report.compression_ratio) * 100).toFixed(0)}% smaller)
                    </span>
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">BLAKE3 Checksum</span>
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-foreground" title={report.blake3_hash}>
                      {report.blake3_hash.slice(0, 16)}...
                    </span>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label="Copy full BLAKE3 checksum"
                          onClick={() => handleCopyHash(report.blake3_hash)}
                        >
                          {copiedHash ? (
                            <Check
                              className="size-3.5 text-positive-foreground"
                              strokeWidth={1.75}
                            />
                          ) : (
                            <Copy className="size-3.5" strokeWidth={1.75} />
                          )}
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top">Copy full BLAKE3 checksum</TooltipContent>
                    </Tooltip>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2">
                  <span className="shrink-0 text-muted-foreground">Local Archive</span>
                  <span
                    className="truncate font-mono text-foreground/90"
                    title={report.local_backup_path}
                  >
                    {report.local_backup_path}
                  </span>
                </div>

                {report.nas_backup_path && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="shrink-0 text-muted-foreground">NAS SMB Copy</span>
                    <span
                      className="truncate font-mono text-positive-foreground"
                      title={report.nas_backup_path}
                    >
                      {report.nas_backup_path}
                    </span>
                  </div>
                )}

                {spReport && (
                  <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2">
                    <span className="shrink-0 text-muted-foreground">Smart Previews Bundle</span>
                    <span
                      className="truncate font-mono text-info-foreground tabular-nums"
                      title={spReport.path}
                    >
                      {spReport.filename} ({formatBytes(spReport.compressed_bytes)})
                    </span>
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
                The snapshot was stopped safely. Your live Lightroom catalog and existing backups
                were not modified.
              </AlertDescription>
            </Alert>
          )}

          {error && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" strokeWidth={1.75} />
              <AlertTitle className="text-sm font-semibold">Snapshot Aborted</AlertTitle>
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
              disabled={cancelling}
            >
              <Ban className="size-4 text-destructive" strokeWidth={1.75} />
              {cancelling ? "Cancelling..." : "Cancel"}
            </Button>
          ) : (
            <>
              <Button variant="outline" className="h-9" onClick={onClose}>
                Cancel
              </Button>
              <Button
                className="h-9"
                onClick={handleStartSnapshot}
                disabled={useCustomLocation && !customPath.trim()}
              >
                <Archive className="size-4" strokeWidth={1.75} />
                Start Snapshot
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
