import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CloudDownload,
  CloudUpload,
  History,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatIpcError } from "../lib/errors";
import { api } from "../services/ipc";
import type {
  BackupEntry,
  PresetsDiffSummary,
  PresetsPullReport,
  PresetsPushReport,
  ProgressEvent,
} from "../types";
import { formatBytes } from "../utils/format";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Badge } from "./ui/badge";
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
import { Label } from "./ui/label";
import { Progress } from "./ui/progress";
import { toast } from "./ui/sonner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";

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

function formatRelativeOrLocal(iso?: string | null): string {
  if (!iso) return "Never";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  const diffMs = Date.now() - parsed.getTime();
  const diffMins = Math.floor(diffMs / 60_000);
  let rel = "";
  if (diffMs >= 0) {
    if (diffMins < 1) rel = "just now";
    else if (diffMins < 60) rel = `${diffMins}m ago`;
    else if (diffMins < 1440) rel = `${Math.floor(diffMins / 60)}h ago`;
    else rel = `${Math.floor(diffMins / 1440)}d ago`;
  }
  return rel ? `${parsed.toLocaleString()} (${rel})` : parsed.toLocaleString();
}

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
  const [showDiffDetails, setShowDiffDetails] = useState(false);
  const [mirrorDeletions, setMirrorDeletions] = useState(false);

  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [progress, setProgress] = useState<ProgressEvent | null>(null);
  const [pushReport, setPushReport] = useState<PresetsPushReport | null>(null);
  const [pullReport, setPullReport] = useState<PresetsPullReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [rollbacks, setRollbacks] = useState<BackupEntry[]>([]);
  const [loadingRollbacks, setLoadingRollbacks] = useState(false);
  const [confirmRestorePath, setConfirmRestorePath] = useState<string | null>(null);
  const [restoreMessage, setRestoreMessage] = useState<string | null>(null);

  const operationIdRef = useRef<string | null>(null);

  const blockedApps: string[] = [];
  if (lightroomRunning) blockedApps.push("Lightroom Classic");
  if (photoshopRunning) blockedApps.push("Photoshop");
  const editingAppRunning = blockedApps.length > 0;
  const blockedAppLabel = blockedApps.join(" and ");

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
  }, []);

  useEffect(() => {
    if (activeTab === "rollbacks") {
      void loadRollbacks();
    }
  }, [activeTab, loadRollbacks]);

  const clearFeedback = () => {
    setError(null);
    setCancelled(false);
    setPushReport(null);
    setPullReport(null);
    setRestoreMessage(null);
  };

  const handlePush = async () => {
    const opId = crypto.randomUUID();
    operationIdRef.current = opId;
    clearFeedback();
    setRunning(true);
    setCancelling(false);
    setProgress(null);
    onRunningChange?.(true);

    try {
      const res = await api.pushGlobalPresets(opId, (ev) => setProgress(ev));
      setPushReport(res);
      toast.success(`Pushed ${res.file_count} preset file(s) to NAS`);
      onStatusChanged();
    } catch (err: unknown) {
      const msg = formatIpcError(err, "Presets push failed");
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

  const handlePull = async () => {
    if (editingAppRunning) return;
    const opId = crypto.randomUUID();
    operationIdRef.current = opId;
    clearFeedback();
    setRunning(true);
    setCancelling(false);
    setProgress(null);
    onRunningChange?.(true);

    try {
      const res = await api.pullGlobalPresets(opId, mirrorDeletions, (ev) => setProgress(ev));
      setPullReport(res);
      toast.success(`Applied ${res.applied_count} preset update(s)`);
      onStatusChanged();
    } catch (err: unknown) {
      const msg = formatIpcError(err, "Presets pull failed");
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
    if (!operationIdRef.current || cancelling || progress?.phase === "Applying") return;
    setCancelling(true);
    try {
      await api.cancelOperation(operationIdRef.current);
    } catch (e) {
      console.error("Failed to cancel presets operation:", e);
    }
  };

  const handleRestoreRollback = async (entry: BackupEntry) => {
    if (editingAppRunning) return;
    clearFeedback();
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

  const newNasCount = status?.new_on_nas.length ?? 0;
  const modNasCount = status?.modified_on_nas.length ?? 0;
  const delNasCount = status?.deleted_on_nas.length ?? 0;
  const newLocalCount = status?.new_locally.length ?? 0;
  const modLocalCount = status?.modified_locally.length ?? 0;
  const delLocalCount = status?.deleted_locally.length ?? 0;
  const conflictCount = status?.conflicts.length ?? 0;

  const totalDiffCount =
    newNasCount +
    modNasCount +
    delNasCount +
    newLocalCount +
    modLocalCount +
    delLocalCount +
    conflictCount;

  const canPull =
    !running &&
    !editingAppRunning &&
    nasReachable &&
    status?.status !== "Offline" &&
    status?.status !== "NasNotInitialized";

  const canPush = !running && nasReachable && status?.status !== "Offline";

  const progressPct =
    progress && progress.total_bytes > 0
      ? Math.min(100, Math.round((progress.bytes_processed / progress.total_bytes) * 100))
      : progress?.phase === "Complete"
        ? 100
        : null;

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
        {/* Header */}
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

        {/* Tabs */}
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
                if (activeTab === "rollbacks") loadRollbacks();
              }}
            >
              <RefreshCw className="size-3" strokeWidth={1.75} />
              Refresh
            </Button>
          </div>

          <div className="ui-scroll max-h-[65vh] space-y-4 overflow-y-auto px-6 py-5 text-xs">
            {/* Adobe Running Blocker */}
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
                <AlertDescription className="font-mono text-[11px] whitespace-pre-wrap">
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

            <TabsContent value="sync" className="mt-0 space-y-4">
              {/* Metadata Tray */}
              <div className="space-y-1.5 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Last NAS Update By</span>
                  <span className="font-semibold text-foreground">
                    {status?.nas_updated_by || "Not initialized yet"}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Last NAS Timestamp</span>
                  <span className="font-mono text-foreground/90 tabular-nums">
                    {formatRelativeOrLocal(status?.nas_updated_at)}
                  </span>
                </div>
              </div>

              {/* Diff Summary */}
              {status && (
                <div className="overflow-hidden rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted">
                  <button
                    type="button"
                    onClick={() => setShowDiffDetails((prev) => !prev)}
                    className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-card/60"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      {showDiffDetails ? (
                        <ChevronDown className="size-4 text-muted-foreground" strokeWidth={1.75} />
                      ) : (
                        <ChevronRight className="size-4 text-muted-foreground" strokeWidth={1.75} />
                      )}
                      <span className="font-semibold text-foreground">Changes Summary</span>
                      {totalDiffCount === 0 ? (
                        <Badge variant="positive" className="font-mono text-[10px]">
                          No differences
                        </Badge>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1 font-mono text-[10px] tabular-nums">
                          {newNasCount > 0 && (
                            <Badge variant="info" className="px-1.5 py-0 text-[10px]">
                              +{newNasCount} NAS
                            </Badge>
                          )}
                          {modNasCount > 0 && (
                            <Badge variant="info" className="px-1.5 py-0 text-[10px]">
                              ~{modNasCount} NAS
                            </Badge>
                          )}
                          {delNasCount > 0 && (
                            <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
                              -{delNasCount} NAS
                            </Badge>
                          )}
                          {newLocalCount > 0 && (
                            <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
                              +{newLocalCount} local
                            </Badge>
                          )}
                          {modLocalCount > 0 && (
                            <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
                              ~{modLocalCount} local
                            </Badge>
                          )}
                          {delLocalCount > 0 && (
                            <Badge
                              variant="secondary"
                              className="border border-border px-1.5 py-0 text-[10px]"
                            >
                              -{delLocalCount} local
                            </Badge>
                          )}
                          {conflictCount > 0 && (
                            <Badge variant="negative" className="px-1.5 py-0 text-[10px]">
                              {conflictCount} {conflictCount === 1 ? "conflict" : "conflicts"}
                            </Badge>
                          )}
                        </div>
                      )}
                    </div>
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {showDiffDetails ? "Hide" : "Details"}
                    </span>
                  </button>

                  {showDiffDetails && totalDiffCount > 0 && (
                    <div className="ui-scroll max-h-48 space-y-2.5 overflow-y-auto border-t border-border/70 px-3.5 py-3">
                      {[
                        {
                          title: "New on NAS",
                          items: status.new_on_nas,
                          tone: "text-info-foreground",
                        },
                        {
                          title: "Modified on NAS",
                          items: status.modified_on_nas,
                          tone: "text-info-foreground",
                        },
                        {
                          title: "Deleted on NAS",
                          items: status.deleted_on_nas,
                          tone: "text-warning-foreground",
                        },
                        {
                          title: "New Locally",
                          items: status.new_locally,
                          tone: "text-warning-foreground",
                        },
                        {
                          title: "Modified Locally",
                          items: status.modified_locally,
                          tone: "text-warning-foreground",
                        },
                        {
                          title: "Deleted Locally",
                          items: status.deleted_locally,
                          tone: "text-muted-foreground",
                        },
                        {
                          title: "Conflicts (Modified on Both Sides)",
                          items: status.conflicts,
                          tone: "text-alert-foreground",
                        },
                      ]
                        .filter((g) => g.items.length > 0)
                        .map((group) => (
                          <div key={group.title} className="space-y-1">
                            <div className={`text-[11px] font-semibold ${group.tone}`}>
                              {group.title} ({group.items.length})
                            </div>
                            <ul className="space-y-0.5 font-mono text-[11px] text-foreground/85">
                              {group.items.map((f) => (
                                <li key={f} className="truncate" title={f}>
                                  {f}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              )}

              {/* Mirror Deletions Option */}
              <div className="flex items-start gap-3 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3">
                <Checkbox
                  id="mirrorNasDeletions"
                  checked={mirrorDeletions}
                  disabled={running}
                  onCheckedChange={(checked) => setMirrorDeletions(checked === true)}
                  className="mt-0.5"
                />
                <div className="space-y-0.5">
                  <Label
                    htmlFor="mirrorNasDeletions"
                    className="cursor-pointer text-xs font-semibold text-foreground"
                  >
                    Mirror NAS deletions
                  </Label>
                  <p className="text-[11px] text-muted-foreground">
                    Off by default (Safe Merge): local presets removed on NAS are kept. Enable to
                    also delete local presets removed on the NAS since your last sync.
                  </p>
                </div>
              </div>

              {/* Progress */}
              {running && (
                <div className="space-y-2 border-t border-border pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                      <Loader2 className="size-4 shrink-0 animate-spin" strokeWidth={1.75} />
                      <span className="truncate">
                        {cancelling
                          ? "Cancelling and cleaning up..."
                          : progress?.message || "Syncing global presets..."}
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

              {/* Push Report */}
              {pushReport && (
                <Alert variant="positive">
                  <CheckCircle2 className="size-4" strokeWidth={1.75} />
                  <AlertTitle className="text-xs font-semibold">
                    Pushed Global Presets to NAS
                  </AlertTitle>
                  <AlertDescription className="text-[11px] tabular-nums">
                    Archived <span className="font-mono">{pushReport.file_count}</span> file(s) (
                    {formatBytes(pushReport.compressed_bytes)}) as{" "}
                    <code className="font-mono">{pushReport.archive_filename}</code>.
                    {pushReport.machine_prefs_backed_up && " Per-machine preferences backed up."}
                    {pushReport.pruned_archives.length > 0 &&
                      ` Pruned ${pushReport.pruned_archives.length} older archive(s).`}
                  </AlertDescription>
                </Alert>
              )}

              {/* Pull Report + Conflicts */}
              {pullReport && (
                <div className="space-y-2.5">
                  <Alert variant="info">
                    <CheckCircle2 className="size-4" strokeWidth={1.75} />
                    <AlertTitle className="text-xs font-semibold">
                      Pull &amp; 3-Way Merge Complete
                    </AlertTitle>
                    <AlertDescription className="text-[11px] tabular-nums">
                      Applied <span className="font-mono">{pullReport.applied_count}</span> file(s),
                      removed <span className="font-mono">{pullReport.deleted_count}</span> file(s),
                      saved <span className="font-mono">{pullReport.conflict_files.length}</span>{" "}
                      conflict copy(s). A local pre-pull rollback snapshot was saved automatically.
                    </AlertDescription>
                  </Alert>

                  {pullReport.conflict_files.length > 0 && (
                    <Alert variant="warning">
                      <AlertTriangle className="size-4" strokeWidth={1.75} />
                      <AlertTitle className="text-xs font-semibold tabular-nums">
                        Conflict Copies Saved for Review ({pullReport.conflict_files.length})
                      </AlertTitle>
                      <AlertDescription className="space-y-1.5 text-[11px]">
                        <p>
                          Your local versions were kept intact. Incoming NAS versions were saved
                          alongside them for review in Lightroom Classic:
                        </p>
                        <ul className="list-inside list-disc space-y-0.5 font-mono">
                          {pullReport.conflict_files.map((cf) => (
                            <li key={cf} className="break-all">
                              {cf}
                            </li>
                          ))}
                        </ul>
                      </AlertDescription>
                    </Alert>
                  )}
                </div>
              )}
            </TabsContent>

            <TabsContent value="rollbacks" className="mt-0 space-y-3">
              {restoreMessage && (
                <Alert variant="positive">
                  <CheckCircle2 className="size-4" strokeWidth={1.75} />
                  <AlertDescription className="text-xs">{restoreMessage}</AlertDescription>
                </Alert>
              )}

              <p className="text-[11px] text-muted-foreground">
                Automatic pre-pull snapshots stored in{" "}
                <code className="font-mono text-foreground">
                  %APPDATA%\LightroomCatalogManager\presets_backups
                </code>
                . Restoring reverts allowlisted preset folders (leaving{" "}
                <code className="font-mono text-foreground">Lightroom\Preferences</code> untouched).
              </p>

              {loadingRollbacks ? (
                <div className="flex items-center justify-center gap-2 py-8 text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
                  <span>Loading local rollback snapshots...</span>
                </div>
              ) : rollbacks.length === 0 ? (
                <div className="rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-6 text-center text-muted-foreground">
                  No local presets rollback snapshots found yet. One is created automatically before
                  every pull from NAS.
                </div>
              ) : (
                <div className="space-y-2">
                  {rollbacks.map((entry) => {
                    const isConfirming = confirmRestorePath === entry.path;
                    return (
                      <div
                        key={entry.path}
                        className="space-y-2 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3.5"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0 space-y-0.5">
                            <div className="truncate font-mono font-medium text-foreground">
                              {entry.filename}
                            </div>
                            <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-muted-foreground tabular-nums">
                              <span className="font-mono">{entry.created_at}</span>
                              <span className="font-mono">{formatBytes(entry.size_bytes)}</span>
                              {entry.blake3_available ? (
                                <span className="inline-flex items-center gap-1 text-positive-foreground">
                                  <ShieldCheck className="size-3.5" strokeWidth={1.75} />
                                  BLAKE3 verified
                                </span>
                              ) : (
                                <span className="text-warning-foreground">No checksum</span>
                              )}
                            </div>
                          </div>

                          {!isConfirming && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-8 shrink-0 text-xs"
                              disabled={running || editingAppRunning || !entry.blake3_available}
                              onClick={() => setConfirmRestorePath(entry.path)}
                            >
                              <RotateCcw className="size-4" strokeWidth={1.75} />
                              Restore
                            </Button>
                          )}
                        </div>

                        {isConfirming && (
                          <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-2">
                            <span className="text-[11px] text-warning-foreground">
                              Revert local presets to this snapshot?
                            </span>
                            <div className="flex items-center gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                disabled={running}
                                onClick={() => setConfirmRestorePath(null)}
                              >
                                Cancel
                              </Button>
                              <Button
                                type="button"
                                size="xs"
                                disabled={running || editingAppRunning}
                                onClick={() => handleRestoreRollback(entry)}
                              >
                                Confirm Restore
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </TabsContent>
          </div>
        </Tabs>

        {/* Footer */}
        <DialogFooter className="flex-row items-center justify-between border-t border-border bg-muted/40 px-6 py-3.5 sm:justify-between">
          {running && operationIdRef.current ? (
            <Button
              type="button"
              variant="outline"
              className="h-9"
              onClick={handleCancelOperation}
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
