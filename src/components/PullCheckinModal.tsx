import { AlertTriangle, CheckCircle2, Download, Loader2 } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { useCancellableOperation } from "../hooks/useCancellableOperation";
import { api } from "../services/ipc";
import type { CatalogInfo, PullCheckinReport } from "../types";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Progress } from "./ui/progress";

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
  const [report, setReport] = useState<PullCheckinReport | null>(null);
  const { running, cancelling, cancelled, progress, error, run, cancel } = useCancellableOperation({
    onRunningChange,
    isCancelBlocked: (ev) => ev?.phase === "Promoting",
  });

  if (!catalog) return null;

  const checkin =
    catalog.checkout_status.state === "CheckinPendingPull" ? catalog.checkout_status.checkin : null;

  const handlePull = async () => {
    setReport(null);
    const res = await run(
      ({ opId, onProgress }) =>
        api.pullCheckin(
          {
            operation_id: opId,
            catalog_dir: catalog.catalog_dir,
            catalog_name: catalog.catalog_name,
          },
          onProgress,
        ),
      { fallbackError: "Pull failed" },
    );
    if (res) {
      setReport(res);
      onSuccess();
    }
  };

  const determinate = Boolean(progress && progress.total_bytes > 0);
  const progressPct =
    determinate && progress
      ? Math.min(100, Math.round((progress.bytes_processed / progress.total_bytes) * 100))
      : progress?.phase === "Complete"
        ? 100
        : progress?.phase === "Promoting"
          ? 85
          : progress?.phase === "CheckingIntegrity"
            ? 65
            : 25;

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
        className="max-w-lg gap-0 overflow-hidden border-border bg-card p-0 text-card-foreground sm:max-w-lg"
      >
        <DialogHeader className="border-b border-border px-6 py-4 pr-12">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-[var(--ui-radius-btn)] border border-border bg-positive text-positive-foreground">
              <Download className="size-5" strokeWidth={1.75} />
            </div>
            <div className="min-w-0">
              <DialogTitle className="text-[15px] font-semibold">Pull Latest Check-In</DialogTitle>
              <DialogDescription className="truncate font-mono text-xs">
                {catalog.catalog_name}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-4 px-6 py-5 text-xs">
          {!report && !error && (
            <>
              <p className="text-sm text-muted-foreground">
                Restores the latest checked-in catalog from the NAS into your local folder while
                quarantining previous local files and preserving preview caches in place.
              </p>

              {checkin && (
                <div className="space-y-1.5 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Checked In By</span>
                    <span className="font-semibold text-foreground">
                      {checkin.checked_in_by_name}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Checked In At</span>
                    <span className="font-mono text-foreground/90 tabular-nums">
                      {new Date(checkin.checked_in_at).toLocaleString()}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Archive</span>
                    <span className="truncate font-mono text-positive-foreground">
                      {checkin.checkin_backup_filename}
                    </span>
                  </div>
                </div>
              )}

              {running && (
                <div className="space-y-2 border-t border-border pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                      <Loader2 className="size-4 shrink-0 animate-spin" strokeWidth={1.75} />
                      <span className="truncate">
                        {progress?.message || "Pulling check-in from NAS..."}
                      </span>
                    </span>
                    {determinate && (
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                        {progressPct}%
                      </span>
                    )}
                  </div>
                  <Progress
                    value={progressPct}
                    className={`h-2 ${determinate ? "" : "animate-pulse"}`}
                  />
                </div>
              )}
            </>
          )}

          {report && (
            <Alert variant="positive">
              <CheckCircle2 className="size-4" strokeWidth={1.75} />
              <AlertTitle className="text-sm font-semibold">
                Catalog Updated to Latest Check-In
              </AlertTitle>
              <AlertDescription className="text-xs">
                BLAKE3 &amp; SQLite integrity verified. Previous local database files were safely
                quarantined.
              </AlertDescription>
            </Alert>
          )}

          {error && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" strokeWidth={1.75} />
              <AlertTitle className="text-sm font-semibold">Pull Failed</AlertTitle>
              <AlertDescription className="font-mono text-xs whitespace-pre-wrap">
                {error}
              </AlertDescription>
            </Alert>
          )}

          {cancelled && (
            <Alert variant="warning">
              <AlertTriangle className="size-4" strokeWidth={1.75} />
              <AlertTitle className="text-sm font-semibold">Pull Cancelled</AlertTitle>
              <AlertDescription className="text-xs">
                The pull operation was aborted cleanly. Your local catalog remains unchanged.
              </AlertDescription>
            </Alert>
          )}
        </div>

        <DialogFooter className="border-t border-border bg-muted/40 px-6 py-3.5">
          {report || error || cancelled ? (
            <Button variant="outline" className="h-9" onClick={onClose}>
              Done
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                className="h-9"
                onClick={running ? () => void cancel() : onClose}
                disabled={cancelling || (running && progress?.phase === "Promoting")}
              >
                {running ? (cancelling ? "Cancelling..." : "Cancel Pull") : "Cancel"}
              </Button>
              <Button className="h-9" onClick={handlePull} disabled={running}>
                {running ? (
                  <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
                ) : (
                  <Download className="size-4" strokeWidth={1.75} />
                )}
                {running ? "Pulling..." : "Pull Latest Now"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
