import {
  AlertTriangle,
  Ban,
  CloudDownload,
  CloudUpload,
  History,
  Layers,
  RefreshCw,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { useCancellableOperation } from "../../hooks/useCancellableOperation";
import { formatIpcError } from "../../lib/errors";
import { api } from "../../services/ipc";
import type {
  BackupEntry,
  PresetsDiffSummary,
  PresetsPullReport,
  PresetsPushReport,
} from "../../types";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { toast } from "../ui/sonner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import { PresetsRollbacksTab } from "./PresetsRollbacksTab";
import { PresetsSyncTab } from "./PresetsSyncTab";

interface PresetsSyncModalProps {
  status: PresetsDiffSummary | null;
  lightroomRunning: boolean;
  photoshopRunning: boolean;
  nasReachable: boolean;
  onRunningChange?: (running: boolean) => void;
  onStatusChanged: () => void;
  onClose: () => void;
}

type TabKey = "sync" | "rollbacks";

export const PresetsSyncModal: React.FC<PresetsSyncModalProps> = ({
  status,
  lightroomRunning,
  photoshopRunning,
  nasReachable,
  onRunningChange,
  onStatusChanged,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<TabKey>("sync");
  const [mirrorDeletions, setMirrorDeletions] = useState(false);
  const [showDiffDetails, setShowDiffDetails] = useState(false);
  const [pushReport, setPushReport] = useState<PresetsPushReport | null>(null);
  const [pullReport, setPullReport] = useState<PresetsPullReport | null>(null);
  const [rollbacks, setRollbacks] = useState<BackupEntry[]>([]);
  const [loadingRollbacks, setLoadingRollbacks] = useState(false);
  const [confirmRestorePath, setConfirmRestorePath] = useState<string | null>(null);
  const [restoreMessage, setRestoreMessage] = useState<string | null>(null);

  const isCancelBlocked = useCallback((p: { phase: string } | null) => p?.phase === "Applying", []);
  const op = useCancellableOperation({ onRunningChange, isCancelBlocked });

  const blockedApps: string[] = [];
  if (lightroomRunning) blockedApps.push("Lightroom Classic");
  if (photoshopRunning) blockedApps.push("Photoshop");
  const editingAppRunning = blockedApps.length > 0;
  const blockedAppLabel = blockedApps.join(" and ");

  const {
    setError,
    resetFeedback,
    setRunning,
    run,
    cancel,
    running,
    cancelling,
    cancelled,
    progress,
    progressPct,
    error,
    operationIdRef,
  } = op;

  const loadRollbacks = useCallback(async () => {
    setLoadingRollbacks(true);
    setError(null);
    try {
      const list = await api.listPresetsRollbacks();
      setRollbacks(list);
    } catch (err: unknown) {
      setError(formatIpcError(err, "Failed to load local rollbacks"));
    } finally {
      setLoadingRollbacks(false);
    }
  }, [setError]);

  useEffect(() => {
    if (activeTab === "rollbacks") {
      void loadRollbacks();
    }
  }, [activeTab, loadRollbacks]);

  const clearReports = () => {
    resetFeedback();
    setPushReport(null);
    setPullReport(null);
    setRestoreMessage(null);
  };

  const handlePush = async () => {
    clearReports();
    const res = await run(({ opId, onProgress }) => api.pushGlobalPresets(opId, onProgress), {
      fallbackError: "Presets push failed",
    });
    if (res) {
      setPushReport(res);
      toast.success(`Pushed ${res.file_count} preset file(s) to NAS`);
      onStatusChanged();
    }
  };

  const handlePull = async () => {
    if (editingAppRunning) return;
    clearReports();
    const res = await run(
      ({ opId, onProgress }) => api.pullGlobalPresets(opId, mirrorDeletions, onProgress),
      { fallbackError: "Presets pull failed" },
    );
    if (res) {
      setPullReport(res);
      toast.success(`Applied ${res.applied_count} preset update(s)`);
      onStatusChanged();
    }
  };

  const handleRestoreRollback = async (entry: BackupEntry) => {
    if (editingAppRunning) return;
    clearReports();
    setRunning(true);
    onRunningChange?.(true);
    try {
      const msg = await api.restorePresetsRollback(entry.path);
      setRestoreMessage(msg);
      setConfirmRestorePath(null);
      toast.success("Presets rollback restored");
      onStatusChanged();
    } catch (err: unknown) {
      setError(formatIpcError(err, "Rollback restore failed"));
    } finally {
      setRunning(false);
      onRunningChange?.(false);
    }
  };

  const statusMeta = (() => {
    const s = status?.status ?? (nasReachable ? "NasNotInitialized" : "Offline");
    switch (s) {
      case "Synced":
        return { label: "Synced", variant: "positive" as const };
      case "UpdateAvailable":
        return { label: "Update Available", variant: "info" as const };
      case "LocalChanges":
        return { label: "Local Changes", variant: "warning" as const };
      case "Diverged":
        return {
          label: status && status.conflicts.length > 0 ? "Conflicts Detected" : "Diverged",
          variant: "negative" as const,
        };
      case "NasNotInitialized":
        return { label: "NAS Not Initialized", variant: "secondary" as const };
      default:
        return { label: "Offline", variant: "secondary" as const };
    }
  })();

  const canPull =
    !running &&
    !editingAppRunning &&
    nasReachable &&
    status?.status !== "Offline" &&
    status?.status !== "NasNotInitialized";
  const canPush = !running && nasReachable && status?.status !== "Offline";

  return (
    <Dialog
      open={true}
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
        className="max-w-2xl gap-0 overflow-hidden border-border bg-card p-0 text-card-foreground sm:max-w-2xl"
      >
        <DialogHeader className="border-b border-border px-6 py-4 pr-12">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-[var(--ui-radius-btn)] border border-border bg-info text-info-foreground">
              <Layers className="size-5" strokeWidth={1.75} />
            </div>
            <div className="min-w-0">
              <DialogTitle className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">
                Global Presets &amp; Profiles Sync
                <Badge variant={statusMeta.variant} className="px-2 py-0.5 text-[11px]">
                  {statusMeta.label}
                </Badge>
              </DialogTitle>
              <DialogDescription className="text-xs">
                3-way sync for Camera Raw &amp; Lightroom Classic presets, profiles, and templates
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as TabKey)}
          className="flex min-h-0 flex-1 flex-col gap-0"
        >
          <div className="flex items-center justify-between border-b border-border bg-muted/50 px-6 pt-2">
            <TabsList variant="line" className="h-9 gap-4">
              <TabsTrigger value="sync" className="px-1 text-xs">
                Sync
              </TabsTrigger>
              <TabsTrigger value="rollbacks" className="px-1 text-xs">
                <History className="size-3.5" strokeWidth={1.75} />
                Local Rollbacks
              </TabsTrigger>
            </TabsList>

            <Button
              type="button"
              variant="outline"
              size="xs"
              className="mb-1.5 h-7 gap-1 px-2 text-[11px]"
              disabled={running}
              onClick={() => {
                onStatusChanged();
                if (activeTab === "rollbacks") void loadRollbacks();
              }}
            >
              <RefreshCw className="size-3" strokeWidth={1.75} />
              Refresh
            </Button>
          </div>

          <div className="ui-scroll max-h-[65vh] space-y-4 overflow-y-auto px-6 py-5 text-xs">
            {editingAppRunning && (
              <Alert variant="warning">
                <AlertTriangle className="size-4" strokeWidth={1.75} />
                <AlertTitle className="text-xs font-semibold">
                  {blockedAppLabel} is currently running
                </AlertTitle>
                <AlertDescription className="text-xs">
                  Close Lightroom Classic and Photoshop before pulling presets or restoring a local
                  rollback, because Photoshop&apos;s Camera Raw shares{" "}
                  <code className="font-mono">%APPDATA%\Adobe\CameraRaw\Settings</code>.
                </AlertDescription>
              </Alert>
            )}

            {error && (
              <Alert variant="destructive">
                <AlertTriangle className="size-4" strokeWidth={1.75} />
                <AlertTitle className="text-xs font-semibold">Operation Failed</AlertTitle>
                <AlertDescription className="whitespace-pre-wrap font-mono text-[11px]">
                  {error}
                </AlertDescription>
              </Alert>
            )}

            {cancelled && (
              <Alert variant="muted">
                <Ban className="size-4" strokeWidth={1.75} />
                <AlertDescription className="text-xs">
                  Operation cancelled — temporary files were cleaned up automatically.
                </AlertDescription>
              </Alert>
            )}

            <TabsContent value="sync" className="mt-0">
              <PresetsSyncTab
                status={status}
                showDiffDetails={showDiffDetails}
                mirrorDeletions={mirrorDeletions}
                running={running}
                cancelling={cancelling}
                progress={progress}
                progressPct={progressPct}
                pushReport={pushReport}
                pullReport={pullReport}
                onToggleDiffDetails={() => setShowDiffDetails((prev) => !prev)}
                onMirrorDeletionsChange={setMirrorDeletions}
              />
            </TabsContent>

            <TabsContent value="rollbacks" className="mt-0">
              <PresetsRollbacksTab
                rollbacks={rollbacks}
                loadingRollbacks={loadingRollbacks}
                confirmRestorePath={confirmRestorePath}
                restoreMessage={restoreMessage}
                running={running}
                editingAppRunning={editingAppRunning}
                onConfirmPathChange={setConfirmRestorePath}
                onRestoreRollback={handleRestoreRollback}
              />
            </TabsContent>
          </div>
        </Tabs>

        <DialogFooter className="flex-row items-center justify-between border-t border-border bg-muted/40 px-6 py-3.5 sm:justify-between">
          {running && operationIdRef.current ? (
            <Button
              type="button"
              variant="outline"
              className="h-9"
              onClick={cancel}
              disabled={cancelling || progress?.phase === "Applying"}
            >
              <Ban className="size-4 text-destructive" strokeWidth={1.75} />
              {progress?.phase === "Applying"
                ? "Finalizing..."
                : cancelling
                  ? "Cancelling..."
                  : "Cancel"}
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              className="h-9"
              disabled={running}
              onClick={onClose}
            >
              Close
            </Button>
          )}

          {activeTab === "sync" && (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-9"
                disabled={!canPull}
                onClick={handlePull}
              >
                <CloudDownload className="size-4" strokeWidth={1.75} />
                Pull &amp; Merge from NAS
              </Button>
              <Button type="button" className="h-9" disabled={!canPush} onClick={handlePush}>
                <CloudUpload className="size-4" strokeWidth={1.75} />
                Push Local to NAS
              </Button>
            </div>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
