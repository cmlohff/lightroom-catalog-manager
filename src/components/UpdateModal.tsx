import { AlertTriangle, ArrowUpCircle, Download, Loader2, RefreshCw } from "lucide-react";
import type React from "react";
import { useEffect } from "react";
import type { AppUpdaterState } from "../hooks/useAppUpdater";
import { formatBytes } from "../lib/format";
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
import { Progress } from "./ui/progress";

interface UpdateModalProps {
  updater: AppUpdaterState;
  operationRunning: boolean;
  onRunningChange?: (running: boolean) => void;
  onClose: () => void;
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  updater,
  operationRunning,
  onRunningChange,
  onClose,
}) => {
  const { status, availableUpdate, progress, error, checkForUpdates, downloadAndInstall } = updater;
  const isBusy = status === "downloading" || status === "installing";

  useEffect(() => {
    onRunningChange?.(isBusy);
    return () => {
      onRunningChange?.(false);
    };
  }, [isBusy, onRunningChange]);

  const canInstall = Boolean(availableUpdate) && !isBusy && !operationRunning;

  return (
    <Dialog
      open={true}
      onOpenChange={(open) => {
        if (!open && !isBusy) onClose();
      }}
    >
      <DialogContent
        showCloseButton={!isBusy}
        onInteractOutside={(e) => {
          if (isBusy) e.preventDefault();
        }}
        onEscapeKeyDown={(e) => {
          if (isBusy) e.preventDefault();
        }}
        className="max-w-lg gap-0 overflow-hidden border-border bg-card p-0 text-card-foreground sm:max-w-lg"
      >
        <DialogHeader className="border-b border-border px-6 py-4 pr-12">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-[var(--ui-radius-btn)] border border-border bg-muted text-info-foreground">
              <ArrowUpCircle className="size-5" strokeWidth={1.75} />
            </div>
            <div>
              <DialogTitle className="text-[15px] font-semibold">Application Update</DialogTitle>
              <DialogDescription className="text-xs">
                Verified release update from GitHub Releases
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-4 px-6 py-5 text-xs">
          {error && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" strokeWidth={1.75} />
              <AlertDescription className="font-mono text-xs">{error}</AlertDescription>
            </Alert>
          )}

          {operationRunning && !isBusy && (
            <Alert>
              <AlertTriangle className="size-4" strokeWidth={1.75} />
              <AlertDescription className="text-xs">
                A catalog operation is currently running. Wait for it to finish before installing
                and restarting.
              </AlertDescription>
            </Alert>
          )}

          {availableUpdate ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--ui-radius-btn)] border border-border bg-muted/60 px-3.5 py-2.5">
                <div className="flex items-center gap-2">
                  <Badge variant="secondary" className="font-mono text-[11px] tabular-nums">
                    v{availableUpdate.currentVersion}
                  </Badge>
                  <span className="text-muted-foreground">→</span>
                  <Badge variant="info" className="font-mono text-[11px] tabular-nums">
                    v{availableUpdate.version}
                  </Badge>
                </div>
                {availableUpdate.date && (
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {availableUpdate.date.slice(0, 10)}
                  </span>
                )}
              </div>

              {availableUpdate.body && (
                <div className="space-y-1.5">
                  <p className="font-medium text-foreground">Release Notes</p>
                  <pre className="ui-scroll max-h-44 overflow-y-auto whitespace-pre-wrap rounded-[var(--ui-radius-btn)] border border-border bg-muted/40 p-3 font-sans text-xs leading-relaxed text-foreground/90">
                    {availableUpdate.body}
                  </pre>
                </div>
              )}

              {isBusy && (
                <div className="space-y-2 rounded-[var(--ui-radius-btn)] border border-border bg-muted/50 p-3">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="flex items-center gap-1.5 font-medium text-foreground">
                      <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                      {status === "installing"
                        ? "Installing update & restarting..."
                        : "Downloading verified update..."}
                    </span>
                    {progress && (
                      <span className="font-mono text-muted-foreground tabular-nums">
                        {progress.totalBytes
                          ? `${formatBytes(progress.downloadedBytes, 1)} / ${formatBytes(progress.totalBytes, 1)}`
                          : formatBytes(progress.downloadedBytes, 1)}
                      </span>
                    )}
                  </div>
                  <Progress value={progress?.percent ?? 0} className="h-2" />
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-[var(--ui-radius-btn)] border border-border bg-muted/40 p-4 text-center text-muted-foreground">
              {status === "checking"
                ? "Checking GitHub Releases for updates..."
                : "You are running the latest available version."}
            </div>
          )}
        </div>

        <DialogFooter className="flex-row items-center justify-between border-t border-border bg-muted/40 px-6 py-3.5 sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 text-xs text-muted-foreground hover:text-foreground"
            disabled={isBusy || status === "checking"}
            onClick={() => void checkForUpdates(true)}
          >
            <RefreshCw
              className={`size-3.5 ${status === "checking" ? "animate-spin" : ""}`}
              strokeWidth={1.75}
            />
            Check Again
          </Button>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-9"
              disabled={isBusy}
              onClick={onClose}
            >
              Later
            </Button>
            {availableUpdate && (
              <Button
                type="button"
                className="h-9"
                disabled={!canInstall}
                onClick={() => void downloadAndInstall()}
              >
                <Download className="size-4" strokeWidth={1.75} />
                {isBusy ? "Updating..." : "Download & Restart"}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
