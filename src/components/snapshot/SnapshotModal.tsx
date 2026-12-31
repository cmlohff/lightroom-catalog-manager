import { open } from "@tauri-apps/plugin-dialog";
import { AlertTriangle, Archive, Ban, CheckCircle2, Loader2 } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { useCancellableOperation } from "../../hooks/useCancellableOperation";
import { formatIpcError } from "../../lib/errors";
import { api } from "../../services/ipc";
import type { CatalogInfo, SmartPreviewsBundleReport, SnapshotReport } from "../../types";
import { formatBytes } from "../../utils/format";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { Progress } from "../ui/progress";
import { toast } from "../ui/sonner";
import { SnapshotOptionsForm } from "./SnapshotOptionsForm";
import { SnapshotSuccessReport } from "./SnapshotSuccessReport";

interface SnapshotModalProps {
  catalog: CatalogInfo | null;
  nasReachable: boolean;
  nasPath: string;
  localFreeSpaceBytes?: number;
  onRunningChange?: (running: boolean) => void;
  onClose: () => void;
  onSuccess: () => void;
}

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
  const [report, setReport] = useState<SnapshotReport | null>(null);
  const [spReport, setSpReport] = useState<SmartPreviewsBundleReport | null>(null);
  const [copiedHash, setCopiedHash] = useState(false);

  const op = useCancellableOperation({ onRunningChange });
  const {
    running,
    cancelling,
    cancelled,
    progress,
    error,
    setError,
    run,
    cancel: handleCancelOperation,
  } = op;

  const handleCopyHash = (hash: string) => {
    navigator.clipboard
      .writeText(hash)
      .then(() => {
        setCopiedHash(true);
        toast.success("BLAKE3 hash copied");
        setTimeout(() => setCopiedHash(false), 2000);
      })
      .catch(() => {
        toast.error("Failed to copy BLAKE3 hash to clipboard");
      });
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
    setReport(null);
    setSpReport(null);
    const hasCustomTarget = useCustomLocation && customPath.trim().length > 0;

    const succeeded = await run(
      async ({ opId, onProgress }) => {
        if (canBundleSmartPreviews && bundleSmartPreviews) {
          const travelResult = await api.prepareTravelBundle(
            {
              operation_id: opId,
              catalog_dir: catalog.catalog_dir,
              catalog_name: catalog.catalog_name,
              include_smart_previews: true,
              custom_nas_path: hasCustomTarget ? customPath.trim() : undefined,
            },
            onProgress,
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
            onProgress,
          );
          setReport(result);
        }
        return true;
      },
      { fallbackError: "Snapshot failed" },
    );

    if (succeeded) {
      onSuccess();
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
      onOpenChange={(isOpen) => {
        if (!isOpen && !running) onClose();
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
              <SnapshotOptionsForm
                catalog={catalog}
                nasReachable={nasReachable}
                nasPath={nasPath}
                localFreeSpaceBytes={localFreeSpaceBytes}
                replicateToNas={replicateToNas}
                canBundleSmartPreviews={canBundleSmartPreviews}
                bundleSmartPreviews={bundleSmartPreviews}
                useCustomLocation={useCustomLocation}
                customPath={customPath}
                running={running}
                onReplicateToNasChange={setReplicateToNas}
                onBundleSmartPreviewsChange={setBundleSmartPreviews}
                onUseCustomLocationChange={setUseCustomLocation}
                onCustomPathChange={setCustomPath}
                onBrowseCustomPath={handleBrowseCustomPath}
              />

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
            <SnapshotSuccessReport
              report={report}
              spReport={spReport}
              copiedHash={copiedHash}
              onCopyHash={handleCopyHash}
            />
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
