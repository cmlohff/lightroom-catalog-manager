import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  CloudDownload,
  CloudUpload,
  History,
  Layers,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  BackupEntry,
  PresetsDiffSummary,
  PresetsPullReport,
  PresetsPushReport,
  ProgressEvent,
} from "../types";
import { api } from "../services/ipc";
import { formatBytes } from "../utils/format";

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

  const loadRollbacks = async () => {
    setLoadingRollbacks(true);
    setError(null);
    try {
      const list = await api.listPresetsRollbacks();
      setRollbacks(list);
    } catch (err: any) {
      setError(typeof err === "string" ? err : err?.message || "Failed to load local rollbacks");
    } finally {
      setLoadingRollbacks(false);
    }
  };

  useEffect(() => {
    if (activeTab === "rollbacks") {
      loadRollbacks();
    }
  }, [activeTab]);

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
      onStatusChanged();
    } catch (err: any) {
      const msg = typeof err === "string" ? err : err?.message || "Presets push failed";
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
      onStatusChanged();
    } catch (err: any) {
      const msg = typeof err === "string" ? err : err?.message || "Presets pull failed";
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
      onStatusChanged();
    } catch (err: any) {
      setError(typeof err === "string" ? err : err?.message || "Rollback restore failed");
    } finally {
      setRunning(false);
      onRunningChange?.(false);
    }
  };

  const statusMeta = (() => {
    const s = status?.status ?? (nasReachable ? "NasNotInitialized" : "Offline");
    switch (s) {
      case "Synced":
        return {
          label: "Synced",
          classes: "bg-brand-emerald/10 text-brand-emerald border-brand-emerald/30",
        };
      case "UpdateAvailable":
        return {
          label: "Update Available",
          classes: "bg-brand-blue/15 text-brand-blue border-brand-blue/30",
        };
      case "LocalChanges":
        return {
          label: "Local Changes",
          classes: "bg-brand-amber/15 text-brand-amber border-brand-amber/30",
        };
      case "Diverged":
        return {
          label: status && status.conflicts.length > 0 ? "Conflicts Detected" : "Diverged",
          classes: "bg-brand-alert/15 text-brand-alert border-brand-alert/30",
        };
      case "NasNotInitialized":
        return {
          label: "NAS Not Initialized",
          classes: "bg-surface-dark text-ink-secondary border-surface-border",
        };
      default:
        return {
          label: "Offline",
          classes: "bg-surface-dark text-ink-muted border-surface-border",
        };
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
    newNasCount + modNasCount + delNasCount + newLocalCount + modLocalCount + delLocalCount + conflictCount;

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
      : 0;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-surface-card border border-surface-border rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-surface-border flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 rounded-lg bg-brand-blue/10 text-brand-blue border border-brand-blue/30">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-semibold text-base text-ink-primary flex items-center gap-2">
                Global Presets &amp; Profiles Sync
                <span className={`text-[11px] px-2 py-0.5 rounded-full border font-medium ${statusMeta.classes}`}>
                  {statusMeta.label}
                </span>
              </h2>
              <p className="text-xs text-ink-muted">
                3-way sync for Camera Raw &amp; Lightroom Classic presets, profiles, and templates
              </p>
            </div>
          </div>
          {!running && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close presets sync modal"
              className="p-1.5 rounded-lg text-ink-muted hover:text-ink-primary hover:bg-surface-dark transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Tabs */}
        <div className="px-6 pt-3 bg-surface-dark border-b border-surface-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab("sync")}
              className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors ${
                activeTab === "sync"
                  ? "border-brand-blue text-ink-primary"
                  : "border-transparent text-ink-muted hover:text-ink-primary"
              }`}
            >
              Sync
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("rollbacks")}
              className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors flex items-center gap-1.5 ${
                activeTab === "rollbacks"
                  ? "border-brand-blue text-ink-primary"
                  : "border-transparent text-ink-muted hover:text-ink-primary"
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Local Rollbacks
            </button>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={() => {
              onStatusChanged();
              if (activeTab === "rollbacks") loadRollbacks();
            }}
            className="mb-1.5 px-2 py-1 rounded-md text-[11px] text-ink-secondary hover:text-ink-primary hover:bg-surface-card border border-surface-border flex items-center gap-1 disabled:opacity-50 transition-colors"
          >
            <RefreshCw className="w-3 h-3" />
            Refresh
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-4 text-xs max-h-[70vh] overflow-y-auto">
          {/* Running Adobe App Warning */}
          {editingAppRunning && (
            <div className="p-3.5 rounded-xl bg-brand-amber/15 border border-brand-amber/35 text-ink-primary flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-brand-amber flex-shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-brand-amber">
                  {blockedAppLabel} is currently running
                </p>
                <p className="text-[11px] text-ink-secondary mt-0.5">
                  Close Lightroom Classic and Photoshop before pulling presets or restoring a local
                  rollback, because Photoshop&apos;s Camera Raw shares{" "}
                  <code className="font-mono text-ink-primary">%APPDATA%\Adobe\CameraRaw\Settings</code>.
                </p>
              </div>
            </div>
          )}

          {/* Error Banner */}
          {error && (
            <div className="p-3.5 rounded-xl bg-brand-alert/15 border border-brand-alert/35 text-ink-primary space-y-1">
              <div className="flex items-center gap-2 text-brand-alert font-semibold">
                <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                <span>Operation Failed</span>
              </div>
              <p className="text-[11px] text-ink-secondary font-mono whitespace-pre-wrap">{error}</p>
            </div>
          )}

          {/* Cancelled Banner */}
          {cancelled && (
            <div className="p-3.5 rounded-xl bg-surface-dark border border-surface-border text-ink-secondary flex items-center gap-2.5">
              <Ban className="w-4 h-4 text-ink-muted flex-shrink-0" />
              <span>Operation cancelled — temporary files were cleaned up automatically.</span>
            </div>
          )}

          {activeTab === "sync" && (
            <>
              {/* Last NAS Update Metadata */}
              <div className="p-3.5 rounded-xl bg-surface-dark border border-surface-border space-y-1.5">
                <div className="flex justify-between items-center">
                  <span className="text-ink-muted">Last NAS Update By:</span>
                  <span className="font-semibold text-ink-primary">
                    {status?.nas_updated_by || "Not initialized yet"}
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-ink-muted">Last NAS Timestamp:</span>
                  <span className="font-mono text-ink-secondary">
                    {formatRelativeOrLocal(status?.nas_updated_at)}
                  </span>
                </div>
              </div>

              {/* Compact Diff Summary & Collapsible File List */}
              {status && (
                <div className="rounded-xl bg-surface-dark border border-surface-border overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowDiffDetails((prev) => !prev)}
                    className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-surface-elevated transition-colors"
                  >
                    <div className="flex items-center gap-2 flex-wrap">
                      {showDiffDetails ? (
                        <ChevronDown className="w-4 h-4 text-ink-muted" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-ink-muted" />
                      )}
                      <span className="font-semibold text-ink-primary">Changes Summary</span>
                      {totalDiffCount === 0 ? (
                        <span className="text-[11px] text-brand-emerald font-mono">No differences</span>
                      ) : (
                        <div className="flex items-center gap-1.5 flex-wrap font-mono text-[11px]">
                          {newNasCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-brand-blue/15 text-brand-blue border border-brand-blue/25">
                              +{newNasCount} new on NAS
                            </span>
                          )}
                          {modNasCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-brand-blue/15 text-brand-blue border border-brand-blue/25">
                              ~{modNasCount} modified on NAS
                            </span>
                          )}
                          {delNasCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-brand-amber/15 text-brand-amber border border-brand-amber/25">
                              -{delNasCount} deleted on NAS
                            </span>
                          )}
                          {newLocalCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-brand-amber/15 text-brand-amber border border-brand-amber/25">
                              +{newLocalCount} new locally
                            </span>
                          )}
                          {modLocalCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-brand-amber/15 text-brand-amber border border-brand-amber/25">
                              ~{modLocalCount} modified locally
                            </span>
                          )}
                          {delLocalCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-surface-card text-ink-secondary border border-surface-border">
                              -{delLocalCount} deleted locally
                            </span>
                          )}
                          {conflictCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-brand-alert/15 text-brand-alert border border-brand-alert/30">
                              {conflictCount} {conflictCount === 1 ? "conflict" : "conflicts"}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                    <span className="text-[11px] text-ink-muted flex-shrink-0 ml-2">
                      {showDiffDetails ? "Hide" : "Details"}
                    </span>
                  </button>

                  {showDiffDetails && totalDiffCount > 0 && (
                    <div className="px-4 pb-3 pt-2 border-t border-surface-border space-y-2.5 max-h-48 overflow-y-auto">
                      {[
                        { title: "New on NAS", items: status.new_on_nas, color: "text-brand-blue" },
                        { title: "Modified on NAS", items: status.modified_on_nas, color: "text-brand-blue" },
                        { title: "Deleted on NAS", items: status.deleted_on_nas, color: "text-brand-amber" },
                        { title: "New Locally", items: status.new_locally, color: "text-brand-amber" },
                        { title: "Modified Locally", items: status.modified_locally, color: "text-brand-amber" },
                        { title: "Deleted Locally", items: status.deleted_locally, color: "text-ink-secondary" },
                        { title: "Conflicts (Modified on Both Sides)", items: status.conflicts, color: "text-brand-alert" },
                      ]
                        .filter((g) => g.items.length > 0)
                        .map((group) => (
                          <div key={group.title} className="space-y-1">
                            <div className={`text-[11px] font-semibold ${group.color}`}>
                              {group.title} ({group.items.length})
                            </div>
                            <ul className="space-y-0.5 font-mono text-[11px] text-ink-secondary">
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

              {/* Safe Merge / Mirror Deletions Toggle */}
              <div className="p-3 rounded-xl bg-surface-dark border border-surface-border flex items-start gap-2.5">
                <input
                  type="checkbox"
                  id="mirrorNasDeletions"
                  checked={mirrorDeletions}
                  disabled={running}
                  onChange={(e) => setMirrorDeletions(e.target.checked)}
                  className="mt-0.5 rounded border-surface-border text-brand-amber focus:ring-0"
                />
                <div>
                  <label
                    htmlFor="mirrorNasDeletions"
                    className="font-semibold text-ink-primary cursor-pointer block"
                  >
                    Mirror NAS deletions
                  </label>
                  <p className="text-[11px] text-ink-muted">
                    Off by default (Safe Merge): local presets removed on NAS are kept. Turn on to
                    also delete local presets that were removed on the NAS since your last sync.
                  </p>
                </div>
              </div>

              {/* Progress Bar */}
              {running && (
                <div className="space-y-2 pt-1">
                  <div className="flex justify-between items-center text-ink-secondary gap-2">
                    <span className="font-medium text-brand-blue flex items-center gap-1.5 truncate">
                      <Clock className="w-3.5 h-3.5 animate-spin flex-shrink-0" />
                      <span className="truncate">
                        {cancelling
                          ? "Cancelling and cleaning up..."
                          : progress?.message || "Syncing global presets..."}
                      </span>
                    </span>
                    <div className="flex items-center gap-2 font-mono text-[11px] text-ink-muted flex-shrink-0">
                      {progress && progress.total_bytes > 0 && (
                        <span>
                          {progressPct}% ({formatBytes(progress.bytes_processed)} /{" "}
                          {formatBytes(progress.total_bytes)})
                        </span>
                      )}
                      {progress && progress.rate_mb_s > 0.05 && (
                        <span className="text-brand-blue">
                          {progress.rate_mb_s.toFixed(1)} MB/s
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="w-full h-2 rounded-full bg-surface-dark border border-surface-border overflow-hidden">
                    {progress && progress.total_bytes > 0 ? (
                      <div
                        className="h-full bg-brand-blue transition-all duration-150 ease-out"
                        style={{ width: `${Math.max(2, progressPct)}%` }}
                      />
                    ) : (
                      <div className="h-full bg-brand-blue/75 animate-pulse w-full" />
                    )}
                  </div>
                </div>
              )}

              {/* Push Report */}
              {pushReport && (
                <div className="p-4 rounded-xl bg-brand-emerald/10 border border-brand-emerald/30 space-y-1.5">
                  <div className="flex items-center gap-2 text-brand-emerald font-semibold">
                    <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                    <span>Pushed Global Presets to NAS</span>
                  </div>
                  <p className="text-[11px] text-ink-secondary">
                    Archived <span className="font-mono text-ink-primary">{pushReport.file_count}</span>{" "}
                    file(s) ({formatBytes(pushReport.compressed_bytes)}) as{" "}
                    <code className="font-mono text-ink-primary">{pushReport.archive_filename}</code>.
                    {pushReport.machine_prefs_backed_up && " Per-machine preferences backed up."}
                    {pushReport.pruned_archives.length > 0 &&
                      ` Pruned ${pushReport.pruned_archives.length} older archive(s).`}
                  </p>
                </div>
              )}

              {/* Pull Report (including conflict file list) */}
              {pullReport && (
                <div className="space-y-2.5">
                  <div className="p-4 rounded-xl bg-brand-blue/10 border border-brand-blue/30 space-y-1">
                    <div className="flex items-center gap-2 text-brand-blue font-semibold">
                      <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                      <span>Pull &amp; 3-Way Merge Complete</span>
                    </div>
                    <p className="text-[11px] text-ink-secondary">
                      Applied <span className="font-mono text-ink-primary">{pullReport.applied_count}</span>{" "}
                      file(s), removed{" "}
                      <span className="font-mono text-ink-primary">{pullReport.deleted_count}</span>{" "}
                      file(s), saved{" "}
                      <span className="font-mono text-ink-primary">
                        {pullReport.conflict_files.length}
                      </span>{" "}
                      conflict copy(s). A local pre-pull rollback snapshot was saved automatically.
                    </p>
                  </div>

                  {pullReport.conflict_files.length > 0 && (
                    <div className="p-3.5 rounded-xl bg-brand-amber/10 border border-brand-amber/35 space-y-1.5">
                      <div className="flex items-center gap-2 text-brand-amber font-semibold">
                        <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                        <span>
                          Conflict Copies Saved for Review ({pullReport.conflict_files.length})
                        </span>
                      </div>
                      <p className="text-[11px] text-ink-secondary">
                        Your local versions were kept intact. Incoming NAS versions were saved
                        alongside them so you can review them in Lightroom Classic:
                      </p>
                      <ul className="list-disc list-inside font-mono text-[11px] text-ink-primary space-y-0.5">
                        {pullReport.conflict_files.map((cf) => (
                          <li key={cf} className="break-all">
                            {cf}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {activeTab === "rollbacks" && (
            <div className="space-y-3">
              {restoreMessage && (
                <div className="p-3.5 rounded-xl bg-brand-emerald/10 border border-brand-emerald/30 text-brand-emerald flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                  <span className="text-ink-primary">{restoreMessage}</span>
                </div>
              )}

              <p className="text-[11px] text-ink-muted">
                Automatic pre-pull snapshots stored in{" "}
                <code className="font-mono text-ink-secondary">
                  %APPDATA%\LightroomCatalogManager\presets_backups
                </code>
                . Restoring reverts allowlisted preset folders to the selected snapshot (leaving{" "}
                <code className="font-mono text-ink-secondary">Lightroom\Preferences</code> untouched).
              </p>

              {loadingRollbacks ? (
                <div className="p-6 text-center text-ink-muted flex items-center justify-center gap-2">
                  <Clock className="w-4 h-4 animate-spin text-brand-blue" />
                  <span>Loading local rollback snapshots...</span>
                </div>
              ) : rollbacks.length === 0 ? (
                <div className="p-6 rounded-xl bg-surface-dark border border-surface-border text-center text-ink-muted">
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
                        className="p-3.5 rounded-xl bg-surface-dark border border-surface-border space-y-2"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="font-mono text-ink-primary font-medium truncate">
                              {entry.filename}
                            </div>
                            <div className="flex items-center gap-3 text-[11px] text-ink-muted mt-0.5">
                              <span>{entry.created_at}</span>
                              <span className="font-mono">{formatBytes(entry.size_bytes)}</span>
                              {entry.blake3_available ? (
                                <span className="text-brand-emerald flex items-center gap-1">
                                  <ShieldCheck className="w-3 h-3" />
                                  BLAKE3 verified
                                </span>
                              ) : (
                                <span className="text-brand-amber">No checksum</span>
                              )}
                            </div>
                          </div>

                          {!isConfirming && (
                            <button
                              type="button"
                              disabled={running || editingAppRunning || !entry.blake3_available}
                              onClick={() => setConfirmRestorePath(entry.path)}
                              className="px-3 py-1.5 rounded-lg bg-surface-card hover:bg-surface-border border border-surface-border text-ink-primary font-semibold flex items-center gap-1.5 flex-shrink-0 disabled:opacity-40 transition-colors"
                            >
                              <RotateCcw className="w-3.5 h-3.5 text-brand-amber" />
                              Restore
                            </button>
                          )}
                        </div>

                        {isConfirming && (
                          <div className="pt-2 border-t border-surface-border flex items-center justify-between gap-2">
                            <span className="text-[11px] text-brand-amber">
                              Revert local presets to this snapshot?
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={running}
                                onClick={() => setConfirmRestorePath(null)}
                                className="px-2.5 py-1 rounded-md bg-surface-card border border-surface-border text-ink-secondary hover:text-ink-primary"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                disabled={running || editingAppRunning}
                                onClick={() => handleRestoreRollback(entry)}
                                className="px-2.5 py-1 rounded-md bg-brand-amber text-black font-semibold hover:bg-brand-amber/90 disabled:opacity-50"
                              >
                                Confirm Restore
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-surface-dark border-t border-surface-border flex items-center justify-between gap-3">
          {running && operationIdRef.current ? (
            <button
              type="button"
              onClick={handleCancelOperation}
              disabled={cancelling || progress?.phase === "Applying"}
              className="px-4 py-2 rounded-lg bg-surface-card hover:bg-brand-alert/20 border border-surface-border hover:border-brand-alert/40 text-ink-secondary hover:text-ink-primary text-xs font-semibold transition-colors disabled:opacity-40 flex items-center gap-1.5"
            >
              <Ban className="w-3.5 h-3.5 text-brand-alert" />
              {progress?.phase === "Applying"
                ? "Finalizing..."
                : cancelling
                ? "Cancelling..."
                : "Cancel"}
            </button>
          ) : (
            <button
              type="button"
              disabled={running}
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-surface-card hover:bg-surface-border border border-surface-border text-ink-secondary hover:text-ink-primary text-xs font-medium transition-colors disabled:opacity-50"
            >
              Close
            </button>
          )}

          {activeTab === "sync" && (
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={!canPull}
                onClick={handlePull}
                className="px-4 py-2 rounded-lg bg-brand-blue hover:bg-brand-blue/90 text-white text-xs font-semibold transition-colors shadow-sm disabled:opacity-40 flex items-center gap-1.5"
              >
                <CloudDownload className="w-3.5 h-3.5" />
                Pull &amp; Merge from NAS
              </button>
              <button
                type="button"
                disabled={!canPush}
                onClick={handlePush}
                className="px-4 py-2 rounded-lg bg-brand-emerald hover:bg-brand-emerald/90 text-black text-xs font-semibold transition-colors shadow-sm disabled:opacity-40 flex items-center gap-1.5"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                Push Local to NAS
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
