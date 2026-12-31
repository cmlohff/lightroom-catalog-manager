import { open } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  ArrowUpFromLine,
  Ban,
  Check,
  CheckCircle2,
  CloudUpload,
  Copy,
  FolderOpen,
  HardDrive,
  Loader2,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { useCancellableOperation } from "../hooks/useCancellableOperation";
import { formatIpcError } from "../lib/errors";
import { api } from "../services/ipc";
import type {
  CatalogInfo,
  CatalogMediaSummary,
  CheckinConflictReport,
  CheckinReport,
  CheckoutLease,
  PresetsDiffSummary,
  PresetsPushReport,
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

interface CheckinModalProps {
  catalog: CatalogInfo | null;
  presetsStatus?: PresetsDiffSummary | null;
  nasPhotoRoot?: string;
  defaultSsdPhotoRoot?: string;
  onRunningChange?: (running: boolean) => void;
  onClose: () => void;
  onSuccess: () => void;
}

export const CheckinModal: React.FC<CheckinModalProps> = ({
  catalog,
  presetsStatus,
  nasPhotoRoot = "",
  defaultSsdPhotoRoot = "",
  onRunningChange,
  onClose,
  onSuccess,
}) => {
  const showPushPresetsOption =
    presetsStatus?.status === "LocalChanges" || presetsStatus?.status === "Diverged";
  const [checkingConflicts, setCheckingConflicts] = useState(true);
  const [conflict, setConflict] = useState<CheckinConflictReport | null>(null);
  const [preflightError, setPreflightError] = useState<string | null>(null);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [pushPresets, setPushPresets] = useState(false);
  const [copiedHash, setCopiedHash] = useState(false);

  const [report, setReport] = useState<CheckinReport | null>(null);
  const [presetsPushReport, setPresetsPushReport] = useState<PresetsPushReport | null>(null);
  const [presetsWarning, setPresetsWarning] = useState<string | null>(null);

  const hasPhotoRootsConfigured = nasPhotoRoot.trim().length > 0;
  const [mediaSummary, setMediaSummary] = useState<CatalogMediaSummary | null>(null);
  const [syncRawsToNas, setSyncRawsToNas] = useState(false);
  const [ssdRootOverride, setSsdRootOverride] = useState(defaultSsdPhotoRoot);
  const [verifyBlake3, setVerifyBlake3] = useState(false);

  const isCancelBlocked = useCallback(
    (p: { phase: string } | null) => p?.phase === "ReleasingLease",
    [],
  );
  const op = useCancellableOperation({ onRunningChange, isCancelBlocked });
  const {
    running,
    cancelling,
    cancelled,
    progress,
    error,
    operationIdRef,
    run,
    cancel: handleCancelOperation,
  } = op;

  const lease: CheckoutLease | null =
    catalog && catalog.checkout_status.state === "CheckedOutHere"
      ? catalog.checkout_status.lease
      : null;

  useEffect(() => {
    if (!catalog) return;
    setCheckingConflicts(true);
    setPreflightError(null);
    setConfirmOverwrite(false);
    setPushPresets(false);
    setPresetsPushReport(null);
    setPresetsWarning(null);
    setSsdRootOverride(defaultSsdPhotoRoot);
    setSyncRawsToNas(false);
    api
      .checkCheckinConflicts(catalog.catalog_name)
      .then((res) => setConflict(res))
      .catch((err: unknown) => {
        setPreflightError(formatIpcError(err, "Failed to verify NAS lease status"));
      })
      .finally(() => setCheckingConflicts(false));

    if (hasPhotoRootsConfigured) {
      api
        .inspectCatalogMedia({
          catalog_dir: catalog.catalog_dir,
          catalog_name: catalog.catalog_name,
          is_nas_only: false,
          ssd_photo_root_override: defaultSsdPhotoRoot.trim() || undefined,
        })
        .then((res) => {
          setMediaSummary(res);
          setSyncRawsToNas(res.has_ssd_folders);
        })
        .catch(() => setMediaSummary(null));
    } else {
      setMediaSummary(null);
    }
  }, [catalog, hasPhotoRootsConfigured, defaultSsdPhotoRoot]);

  const handleBrowseSsdOverride = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: "Select Travel SSD Photo Root",
        defaultPath: ssdRootOverride.trim() || undefined,
      });
      if (typeof selected === "string" && selected.trim().length > 0 && catalog) {
        setSsdRootOverride(selected);
        const res = await api.inspectCatalogMedia({
          catalog_dir: catalog.catalog_dir,
          catalog_name: catalog.catalog_name,
          is_nas_only: false,
          ssd_photo_root_override: selected,
        });
        setMediaSummary(res);
        setSyncRawsToNas(res.has_ssd_folders);
      }
    } catch {
      // cancelled
    }
  };

  if (!catalog) return null;

  const handleCopyHash = (hash: string) => {
    navigator.clipboard.writeText(hash);
    setCopiedHash(true);
    toast.success("BLAKE3 hash copied");
    setTimeout(() => setCopiedHash(false), 2000);
  };

  const handleCheckin = async () => {
    setReport(null);

    const succeeded = await run(
      async ({ opId, onProgress }) => {
        const res = await api.checkinCatalog(
          {
            operation_id: opId,
            catalog_dir: catalog.catalog_dir,
            catalog_name: catalog.catalog_name,
            force_overwrite: Boolean(conflict?.has_conflict && confirmOverwrite),
            sync_raws_to_nas: Boolean(syncRawsToNas && mediaSummary?.has_ssd_folders),
            ssd_photo_root_override: ssdRootOverride.trim() || undefined,
            verify_blake3: verifyBlake3,
          },
          onProgress,
        );
        setReport(res);
        if (pushPresets && showPushPresetsOption) {
          try {
            const presetsOpId = crypto.randomUUID();
            operationIdRef.current = presetsOpId;
            const pRes = await api.pushGlobalPresets(presetsOpId, onProgress);
            setPresetsPushReport(pRes);
          } catch (pErr: unknown) {
            const pMsg = formatIpcError(pErr, "Failed to push global presets");
            setPresetsWarning(`Catalog checked in, but global presets push failed: ${pMsg}`);
          }
        }
        return true;
      },
      { fallbackError: "Check-in failed" },
    );

    if (succeeded) {
      onSuccess();
    }
  };

  const canSubmit =
    !running &&
    !checkingConflicts &&
    !preflightError &&
    (!conflict?.has_conflict || confirmOverwrite);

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
              <CloudUpload className="size-5" strokeWidth={1.75} />
            </div>
            <div className="min-w-0">
              <DialogTitle className="text-[15px] font-semibold">
                Check In Catalog to NAS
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
                Creates a verified snapshot, replicates it to the NAS with BLAKE3 verification,
                records your check-in manifest, and releases the checkout lease.
              </p>

              {lease && (
                <div className="space-y-1.5 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Checked Out By</span>
                    <span className="font-semibold text-foreground">
                      {lease.checked_out_by_name}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Checked Out At</span>
                    <span className="font-mono text-foreground/90 tabular-nums">
                      {new Date(lease.checked_out_at).toLocaleString()}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Base Backup</span>
                    <span className="truncate font-mono text-foreground/90">
                      {lease.base_backup_filename}
                    </span>
                  </div>
                  {lease.note && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">Trip Note</span>
                      <span className="font-medium text-info-foreground">{lease.note}</span>
                    </div>
                  )}
                </div>
              )}

              {checkingConflicts ? (
                <div className="flex items-center gap-2 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3 text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
                  <span>Running pre-flight NAS divergence check...</span>
                </div>
              ) : preflightError ? (
                <Alert variant="destructive">
                  <AlertTriangle className="size-4" strokeWidth={1.75} />
                  <AlertDescription className="font-mono text-xs">
                    {preflightError}
                  </AlertDescription>
                </Alert>
              ) : conflict?.has_conflict ? (
                <Alert variant="destructive" className="block space-y-3">
                  <div className="flex items-start gap-2.5">
                    <ShieldAlert className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
                    <div className="space-y-1">
                      <AlertTitle className="text-xs font-semibold">
                        Conflict Detected: Newer NAS Backup(s) Found
                      </AlertTitle>
                      <AlertDescription className="space-y-1.5 text-xs">
                        <p>
                          One or more backups appeared on the NAS after your checkout base (
                          <code className="font-mono">{conflict.base_backup_filename}</code>):
                        </p>
                        <ul className="list-inside list-disc space-y-0.5 font-mono text-[11px]">
                          {conflict.newer_nas_backups.map((b) => (
                            <li key={b}>{b}</li>
                          ))}
                        </ul>
                      </AlertDescription>
                    </div>
                  </div>

                  <div className="flex items-start gap-2 border-t border-alert-foreground/20 pt-2.5">
                    <Checkbox
                      id="confirmOverwrite"
                      checked={confirmOverwrite}
                      disabled={running}
                      onCheckedChange={(checked) => setConfirmOverwrite(checked === true)}
                      className="mt-0.5"
                    />
                    <Label
                      htmlFor="confirmOverwrite"
                      className="cursor-pointer text-xs font-normal leading-relaxed text-alert-foreground"
                    >
                      I understand another backup was created on the NAS and want to check in my
                      local catalog as the newest version anyway.
                    </Label>
                  </div>
                </Alert>
              ) : (
                <Alert variant="positive">
                  <CheckCircle2 className="size-4" strokeWidth={1.75} />
                  <AlertDescription className="text-xs">
                    No divergence conflicts detected on NAS. Ready to check in cleanly.
                  </AlertDescription>
                </Alert>
              )}

              {mediaSummary?.has_ssd_folders && (
                <div className="space-y-2 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3">
                  <div className="flex items-start gap-2.5">
                    <Checkbox
                      id="syncRawsToNasCheckin"
                      checked={syncRawsToNas}
                      disabled={running}
                      onCheckedChange={(c) => setSyncRawsToNas(c === true)}
                      className="mt-0.5"
                    />
                    <div className="flex-1 space-y-1">
                      <Label
                        htmlFor="syncRawsToNasCheckin"
                        className="cursor-pointer text-xs font-semibold text-foreground"
                      >
                        <HardDrive
                          className="size-3.5 text-positive-foreground"
                          strokeWidth={1.75}
                        />
                        Sync Travel SSD RAWs to NAS &amp; Remap Paths before Check-In
                      </Label>
                      <p className="text-[11px] text-muted-foreground">
                        {mediaSummary.total_files_to_return_to_nas > 0 ? (
                          <>
                            <ArrowUpFromLine className="mr-1 inline size-3" strokeWidth={1.75} />
                            <strong>{mediaSummary.total_files_to_return_to_nas}</strong> new/updated
                            file(s) ({formatBytes(mediaSummary.total_bytes_to_return_to_nas)}) will
                            be copied <strong className="text-foreground">SSD → NAS</strong> and
                            remapped before snapshotting.
                          </>
                        ) : (
                          "All SSD-rooted RAWs are already on the NAS; catalog paths will be remapped back to NAS before snapshotting."
                        )}
                      </p>
                      {mediaSummary.total_unreferenced_nas_files > 0 && (
                        <p className="text-[11px] text-warning-foreground">
                          Note: {mediaSummary.total_unreferenced_nas_files} unreferenced file(s)
                          remain on the NAS (never auto-deleted).
                        </p>
                      )}
                    </div>
                  </div>

                  {syncRawsToNas && (
                    <div className="space-y-2 border-t border-border/60 pt-2 pl-6">
                      <div className="flex items-center gap-1.5">
                        <Input
                          type="text"
                          value={ssdRootOverride}
                          disabled={running}
                          onChange={(e) => setSsdRootOverride(e.target.value)}
                          placeholder="Travel SSD Photo Root (e.g. D:\Photos)"
                          className="h-7 flex-1 bg-card font-mono text-[11px]"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          disabled={running}
                          onClick={() => void handleBrowseSsdOverride()}
                        >
                          <FolderOpen className="size-3" strokeWidth={1.75} />
                          Browse
                        </Button>
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <Checkbox
                          id="checkinVerifyBlake3"
                          checked={verifyBlake3}
                          disabled={running}
                          onCheckedChange={(c) => setVerifyBlake3(c === true)}
                        />
                        <Label
                          htmlFor="checkinVerifyBlake3"
                          className="cursor-pointer text-[11px] font-normal text-muted-foreground"
                        >
                          <ShieldCheck
                            className="size-3 text-positive-foreground"
                            strokeWidth={1.75}
                          />
                          Verify copied RAWs with BLAKE3 read-back
                        </Label>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {showPushPresetsOption && (
                <div className="flex items-start gap-3 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3">
                  <Checkbox
                    id="pushGlobalPresetsCheckin"
                    checked={pushPresets}
                    disabled={running}
                    onCheckedChange={(checked) => setPushPresets(checked === true)}
                    className="mt-0.5"
                  />
                  <div className="space-y-0.5">
                    <Label
                      htmlFor="pushGlobalPresetsCheckin"
                      className="cursor-pointer text-xs font-semibold text-foreground"
                    >
                      Also push local Global Presets &amp; Profiles to NAS
                    </Label>
                    <p className="text-[11px] text-muted-foreground">
                      Local preset changes detected ({presetsStatus?.status}). Pushes an
                      integrity-verified snapshot right after catalog check-in completes.
                    </p>
                  </div>
                </div>
              )}

              {running && (
                <div className="space-y-2 border-t border-border pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                      <Loader2 className="size-4 shrink-0 animate-spin" strokeWidth={1.75} />
                      <span className="truncate">
                        {cancelling
                          ? "Cancelling and cleaning up temporary files..."
                          : progress?.message || "Checking in catalog..."}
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
                </div>
              )}
            </>
          )}

          {report && (
            <div className="space-y-3">
              <Alert variant="positive">
                <CheckCircle2 className="size-4" strokeWidth={1.75} />
                <AlertTitle className="text-sm font-semibold">Check-In Complete</AlertTitle>
                <AlertDescription className="text-xs">
                  Catalog uploaded to NAS, BLAKE3 verified, and lease released. Your Desktop will
                  now prompt to Pull Latest.
                </AlertDescription>
              </Alert>

              {report.media_return_report && (
                <Alert variant="info">
                  <HardDrive className="size-4" strokeWidth={1.75} />
                  <AlertTitle className="text-xs font-semibold">
                    Travel RAWs Synced &amp; Remapped to NAS
                  </AlertTitle>
                  <AlertDescription className="space-y-1 text-xs">
                    <p>
                      Copied <strong>{report.media_return_report.files_copied}</strong> file(s) (
                      {formatBytes(report.media_return_report.bytes_copied)}) to NAS, skipped{" "}
                      {report.media_return_report.files_skipped} existing, and remapped{" "}
                      <strong>
                        {report.media_return_report.roots_remapped +
                          report.media_return_report.roots_merged}
                      </strong>{" "}
                      root(s) back to NAS.
                    </p>
                    {report.media_return_report.unreferenced_nas_folders.length > 0 && (
                      <p className="text-warning-foreground">
                        Unreferenced NAS files preserved (not deleted) in{" "}
                        {report.media_return_report.unreferenced_nas_folders.length} folder(s).
                      </p>
                    )}
                  </AlertDescription>
                </Alert>
              )}

              {presetsWarning && (
                <Alert variant="warning">
                  <AlertTriangle className="size-4" strokeWidth={1.75} />
                  <AlertDescription className="text-xs">{presetsWarning}</AlertDescription>
                </Alert>
              )}

              <div className="space-y-1.5 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Check-In Archive</span>
                  <span className="truncate font-mono text-foreground">
                    {report.last_checkin.checkin_backup_filename}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">BLAKE3 Checksum</span>
                  <div className="flex items-center gap-1">
                    <span
                      className="font-mono text-positive-foreground"
                      title={report.last_checkin.checkin_backup_blake3}
                    >
                      {report.last_checkin.checkin_backup_blake3.slice(0, 20)}...
                    </span>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label="Copy BLAKE3 checksum"
                          onClick={() => handleCopyHash(report.last_checkin.checkin_backup_blake3)}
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
                      <TooltipContent side="top">Copy BLAKE3 checksum</TooltipContent>
                    </Tooltip>
                  </div>
                </div>
                {presetsPushReport && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Global Presets</span>
                    <span className="font-mono text-positive-foreground tabular-nums">
                      {presetsPushReport.file_count} file(s) pushed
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
                Check-in was cancelled cleanly. Your checkout lease remains active on the NAS.
              </AlertDescription>
            </Alert>
          )}

          {error && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" strokeWidth={1.75} />
              <AlertTitle className="text-sm font-semibold">Check-In Aborted</AlertTitle>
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
              disabled={cancelling || progress?.phase === "ReleasingLease"}
            >
              <Ban className="size-4 text-destructive" strokeWidth={1.75} />
              {progress?.phase === "ReleasingLease"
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
              <Button
                variant={conflict?.has_conflict ? "destructive" : "default"}
                className="h-9"
                onClick={handleCheckin}
                disabled={!canSubmit}
              >
                <CloudUpload className="size-4" strokeWidth={1.75} />
                {conflict?.has_conflict ? "Override & Check In" : "Check In Now"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
