import { open } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  ArrowDownToLine,
  Ban,
  CheckCircle2,
  CloudDownload,
  FolderOpen,
  HardDrive,
  Layers,
  Loader2,
  Server,
  ShieldCheck,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useCancellableOperation } from "../hooks/useCancellableOperation";
import { formatIpcError } from "../lib/errors";
import { api } from "../services/ipc";
import type {
  BackupFileMeta,
  CatalogInfo,
  CatalogMediaSummary,
  CheckoutReport,
  PresetsDiffSummary,
  PresetsPullReport,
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

interface CheckoutModalProps {
  catalog: CatalogInfo | null;
  presetsStatus?: PresetsDiffSummary | null;
  photoshopRunning?: boolean;
  nasPhotoRoot?: string;
  defaultSsdPhotoRoot?: string;
  onRunningChange?: (running: boolean) => void;
  onClose: () => void;
  onSuccess: () => void;
}

export const CheckoutModal: React.FC<CheckoutModalProps> = ({
  catalog,
  presetsStatus,
  photoshopRunning = false,
  nasPhotoRoot = "",
  defaultSsdPhotoRoot = "",
  onRunningChange,
  onClose,
  onSuccess,
}) => {
  const hasNasPresets = Boolean(
    presetsStatus &&
      presetsStatus.status !== "Offline" &&
      presetsStatus.status !== "NasNotInitialized",
  );
  const [note, setNote] = useState("");
  const [includeSmartPreviews, setIncludeSmartPreviews] = useState(
    Boolean(catalog?.nas_smart_previews_available),
  );
  const [pullPresets, setPullPresets] = useState(hasNasPresets && !photoshopRunning);
  const [latestNasBackup, setLatestNasBackup] = useState<BackupFileMeta | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [report, setReport] = useState<CheckoutReport | null>(null);
  const [presetsPullReport, setPresetsPullReport] = useState<PresetsPullReport | null>(null);
  const [presetsWarning, setPresetsWarning] = useState<string | null>(null);

  const hasPhotoRootsConfigured = nasPhotoRoot.trim().length > 0;
  const [mediaSummary, setMediaSummary] = useState<CatalogMediaSummary | null>(null);
  const [loadingMedia, setLoadingMedia] = useState(false);
  const [selectedStageFolders, setSelectedStageFolders] = useState<Set<string>>(new Set());
  const [ssdRootOverride, setSsdRootOverride] = useState(defaultSsdPhotoRoot);
  const [verifyBlake3, setVerifyBlake3] = useState(false);

  const isCancelBlocked = useCallback(
    (p: { phase: string } | null) => p?.phase === "Promoting",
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

  useEffect(() => {
    if (!catalog) return;
    setIncludeSmartPreviews(catalog.nas_smart_previews_available);
    setPresetsPullReport(null);
    setPresetsWarning(null);
    setLoadingMeta(true);
    api
      .getCatalogBackups(catalog.catalog_dir, catalog.catalog_name)
      .then((list) => {
        const nasOnly = list.filter((b) => b.is_nas);
        setLatestNasBackup(nasOnly[0] ?? null);
      })
      .catch(() => {
        setLatestNasBackup(null);
      })
      .finally(() => setLoadingMeta(false));
  }, [catalog]);

  useEffect(() => {
    if (!catalog) return;
    setPullPresets(hasNasPresets && !photoshopRunning);
  }, [catalog, hasNasPresets, photoshopRunning]);

  useEffect(() => {
    if (!catalog || !hasPhotoRootsConfigured) {
      setMediaSummary(null);
      setSelectedStageFolders(new Set());
      return;
    }
    setSsdRootOverride(defaultSsdPhotoRoot);
    setSelectedStageFolders(new Set());
    setLoadingMedia(true);
    api
      .inspectCatalogMedia({
        catalog_dir: catalog.catalog_dir,
        catalog_name: catalog.catalog_name,
        is_nas_only: catalog.is_nas_only,
        ssd_photo_root_override: defaultSsdPhotoRoot.trim() || undefined,
      })
      .then((res) => setMediaSummary(res))
      .catch(() => setMediaSummary(null))
      .finally(() => setLoadingMedia(false));
  }, [catalog, hasPhotoRootsConfigured, defaultSsdPhotoRoot]);

  const stageableNasFolders = useMemo(
    () => (mediaSummary?.folders ?? []).filter((f) => f.root_location === "Nas"),
    [mediaSummary],
  );

  const selectedStageBytes = useMemo(() => {
    let total = 0;
    for (const f of stageableNasFolders) {
      if (selectedStageFolders.has(f.relative_path)) {
        total += f.missing_at_dest_bytes;
      }
    }
    return total;
  }, [stageableNasFolders, selectedStageFolders]);

  const handleBrowseSsdOverride = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: "Select Travel SSD Photo Root",
        defaultPath: ssdRootOverride.trim() || undefined,
      });
      if (typeof selected === "string" && selected.trim().length > 0) {
        setSsdRootOverride(selected);
      }
    } catch {
      // cancelled
    }
  };

  if (!catalog) return null;

  const handleCheckout = async () => {
    setReport(null);

    const succeeded = await run(
      async ({ opId, onProgress }) => {
        const res = await api.checkoutCatalog(
          {
            operation_id: opId,
            catalog_name: catalog.catalog_name,
            local_catalog_dir: catalog.catalog_dir,
            include_smart_previews: includeSmartPreviews && catalog.nas_smart_previews_available,
            note: note.trim() || undefined,
            stage_folders: Array.from(selectedStageFolders),
            ssd_photo_root_override:
              selectedStageFolders.size > 0 && ssdRootOverride.trim()
                ? ssdRootOverride.trim()
                : undefined,
            verify_blake3: verifyBlake3,
          },
          onProgress,
        );
        setReport(res);
        if (pullPresets && hasNasPresets && !photoshopRunning) {
          try {
            const presetsOpId = crypto.randomUUID();
            operationIdRef.current = presetsOpId;
            const pRes = await api.pullGlobalPresets(presetsOpId, false, onProgress);
            setPresetsPullReport(pRes);
          } catch (pErr: unknown) {
            const pMsg = formatIpcError(pErr, "Failed to pull global presets");
            setPresetsWarning(`Catalog checked out, but global presets pull failed: ${pMsg}`);
          }
        }
        return true;
      },
      { fallbackError: "Checkout failed" },
    );

    if (succeeded) {
      onSuccess();
    }
  };

  const determinate = Boolean(progress && progress.total_bytes > 0);
  const progressPct =
    determinate && progress
      ? Math.min(100, Math.round((progress.bytes_processed / progress.total_bytes) * 100))
      : progress?.phase === "Complete"
        ? 100
        : progress?.phase === "ExtractingSmartPreviews"
          ? 80
          : progress?.phase === "Promoting"
            ? 70
            : progress?.phase === "CheckingIntegrity"
              ? 55
              : progress?.phase === "Extracting"
                ? 35
                : 15;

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
              <CloudDownload className="size-5" strokeWidth={1.75} />
            </div>
            <div className="min-w-0">
              <DialogTitle className="text-[15px] font-semibold">
                Check Out Catalog to This PC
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
                Acquires an exclusive NAS checkout lease for this PC and restores the latest
                verified NAS backup locally so you can edit safely offline.
              </p>

              <div className="space-y-2 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <Server className="size-3.5 text-info-foreground" strokeWidth={1.75} />
                    Source NAS Backup
                  </span>
                  {loadingMeta ? (
                    <span className="font-mono text-muted-foreground">Loading...</span>
                  ) : latestNasBackup ? (
                    <span className="font-mono text-foreground tabular-nums">
                      {latestNasBackup.created_at} ({formatBytes(latestNasBackup.size_bytes)})
                    </span>
                  ) : (
                    <span className="font-mono text-warning-foreground">No NAS backup found</span>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2">
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <FolderOpen className="size-3.5 text-positive-foreground" strokeWidth={1.75} />
                    Local Destination
                  </span>
                  <span
                    className="max-w-[280px] truncate font-mono text-foreground/90"
                    title={catalog.catalog_dir}
                  >
                    {catalog.catalog_dir}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="checkoutNote" className="text-xs font-semibold text-foreground">
                  Trip / Checkout Note{" "}
                  <span className="font-normal text-muted-foreground">(Optional)</span>
                </Label>
                <Input
                  id="checkoutNote"
                  type="text"
                  value={note}
                  disabled={running}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. AirVenture 2026"
                  className="h-8 bg-card text-xs"
                />
              </div>

              <div className="flex items-start gap-3 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3">
                <Checkbox
                  id="includeSmartPreviewsCheckout"
                  checked={includeSmartPreviews && catalog.nas_smart_previews_available}
                  disabled={running || !catalog.nas_smart_previews_available}
                  onCheckedChange={(checked) => setIncludeSmartPreviews(checked === true)}
                  className="mt-0.5"
                />
                <div className="space-y-0.5">
                  <Label
                    htmlFor="includeSmartPreviewsCheckout"
                    className={`text-xs font-semibold ${
                      catalog.nas_smart_previews_available
                        ? "cursor-pointer text-foreground"
                        : "text-muted-foreground"
                    }`}
                  >
                    <Layers className="size-3.5 text-info-foreground" strokeWidth={1.75} />
                    Include Smart Previews travel bundle
                    {catalog.nas_smart_previews_available && (
                      <span className="font-mono text-[11px] font-normal text-positive-foreground tabular-nums">
                        ({formatBytes(catalog.nas_smart_previews_size_bytes)})
                      </span>
                    )}
                  </Label>
                  <p className="text-[11px] text-muted-foreground">
                    {catalog.nas_smart_previews_available
                      ? "Downloads and verifies the Smart Previews archive so you can develop photos without raw originals."
                      : "No Smart Previews bundle is currently stored on the NAS for this catalog."}
                  </p>
                </div>
              </div>

              {hasPhotoRootsConfigured && (
                <div className="space-y-2.5 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <HardDrive className="size-3.5 text-positive-foreground" strokeWidth={1.75} />
                      Stage RAW Photos to Travel SSD{" "}
                      <span className="font-normal text-muted-foreground">(Optional)</span>
                    </span>
                    {stageableNasFolders.length > 0 && (
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          disabled={running}
                          onClick={() =>
                            setSelectedStageFolders(
                              new Set(stageableNasFolders.map((f) => f.relative_path)),
                            )
                          }
                        >
                          All
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          disabled={running}
                          onClick={() => setSelectedStageFolders(new Set())}
                        >
                          None
                        </Button>
                      </div>
                    )}
                  </div>

                  {loadingMedia ? (
                    <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                      <span>Checking catalog RAW folders...</span>
                    </div>
                  ) : stageableNasFolders.length > 0 ? (
                    <>
                      <div className="max-h-36 space-y-1 overflow-y-auto rounded-[var(--ui-radius-btn)] border border-border/60 bg-card/60 p-1.5">
                        {stageableNasFolders.map((folder, idx) => {
                          const checked = selectedStageFolders.has(folder.relative_path);
                          const cbId = `checkout-stage-folder-${idx}`;
                          return (
                            <div
                              key={folder.relative_path}
                              className="flex items-center justify-between gap-2 rounded px-2 py-1 hover:bg-muted"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <Checkbox
                                  id={cbId}
                                  checked={checked}
                                  disabled={running}
                                  onCheckedChange={(c) => {
                                    setSelectedStageFolders((prev) => {
                                      const next = new Set(prev);
                                      if (c === true) next.add(folder.relative_path);
                                      else next.delete(folder.relative_path);
                                      return next;
                                    });
                                  }}
                                />
                                <Label
                                  htmlFor={cbId}
                                  className="cursor-pointer truncate font-mono text-[11px] font-normal text-foreground"
                                  title={folder.relative_path}
                                >
                                  {folder.relative_path}
                                </Label>
                              </div>
                              <span className="shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums">
                                {folder.file_count} · {formatBytes(folder.total_bytes)}
                              </span>
                            </div>
                          );
                        })}
                      </div>

                      {selectedStageFolders.size > 0 && (
                        <div className="space-y-2 pt-1">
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
                          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                            <div className="flex items-center gap-1.5">
                              <Checkbox
                                id="checkoutVerifyBlake3"
                                checked={verifyBlake3}
                                disabled={running}
                                onCheckedChange={(c) => setVerifyBlake3(c === true)}
                              />
                              <Label
                                htmlFor="checkoutVerifyBlake3"
                                className="cursor-pointer text-[11px] font-normal text-muted-foreground"
                              >
                                <ShieldCheck
                                  className="size-3 text-positive-foreground"
                                  strokeWidth={1.75}
                                />
                                Verify with BLAKE3 read-back
                              </Label>
                            </div>
                            <span className="font-mono text-foreground tabular-nums">
                              <ArrowDownToLine className="mr-1 inline size-3" strokeWidth={1.75} />
                              {selectedStageFolders.size} folder(s) (
                              {formatBytes(selectedStageBytes)})
                            </span>
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <p className="text-[11px] text-muted-foreground">
                      {mediaSummary?.warning ??
                        "No NAS-rooted RAW folders detected. You can stage RAWs anytime after checkout using the Travel RAWs button."}
                    </p>
                  )}
                </div>
              )}

              {hasNasPresets && (
                <div className="flex items-start gap-3 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3">
                  <Checkbox
                    id="pullGlobalPresetsCheckout"
                    checked={pullPresets && !photoshopRunning}
                    disabled={running || photoshopRunning}
                    onCheckedChange={(checked) => setPullPresets(checked === true)}
                    className="mt-0.5"
                  />
                  <div className="space-y-0.5">
                    <Label
                      htmlFor="pullGlobalPresetsCheckout"
                      className={`text-xs font-semibold ${
                        photoshopRunning
                          ? "text-muted-foreground"
                          : "cursor-pointer text-foreground"
                      }`}
                    >
                      Also pull latest Global Presets &amp; Profiles
                    </Label>
                    <p className="text-[11px] text-muted-foreground">
                      {photoshopRunning
                        ? "Close Photoshop before pulling global presets (Camera Raw shares preset files)."
                        : "Runs Safe Merge after checkout and saves a local rollback snapshot first."}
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
                          ? "Cancelling and releasing NAS lease..."
                          : progress?.message || "Starting checkout..."}
                      </span>
                    </span>
                    <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] text-muted-foreground tabular-nums">
                      {determinate && progress && (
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
                  <Progress
                    value={Math.max(2, progressPct)}
                    className={`h-2 ${determinate ? "" : "animate-pulse"}`}
                  />
                </div>
              )}
            </>
          )}

          {report && (
            <div className="space-y-3">
              <Alert variant="info">
                <CheckCircle2 className="size-4" strokeWidth={1.75} />
                <AlertTitle className="text-sm font-semibold">
                  Catalog Checked Out to This PC
                </AlertTitle>
                <AlertDescription className="text-xs">
                  Exclusive NAS lease acquired and catalog verified at{" "}
                  <code className="font-mono break-all">{report.local_catalog_dir}</code>.
                </AlertDescription>
              </Alert>

              {report.warning && (
                <Alert variant="warning">
                  <AlertTriangle className="size-4" strokeWidth={1.75} />
                  <AlertDescription className="text-xs">{report.warning}</AlertDescription>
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
                  <span className="text-muted-foreground">Base Backup</span>
                  <span className="truncate font-mono text-foreground">
                    {report.lease.base_backup_filename}
                  </span>
                </div>
                {report.media_stage_report && (
                  <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-1.5">
                    <span className="text-muted-foreground">Travel RAWs Staged</span>
                    <span className="font-mono text-positive-foreground tabular-nums">
                      {report.media_stage_report.files_copied} copied (
                      {formatBytes(report.media_stage_report.bytes_copied)}) ·{" "}
                      {report.media_stage_report.roots_remapped} root(s) remapped
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Smart Previews</span>
                  <span className="font-mono text-positive-foreground">
                    {report.smart_previews_extracted ? "Extracted & Verified" : "Not Included"}
                  </span>
                </div>
                {presetsPullReport && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Global Presets</span>
                    <span className="font-mono text-positive-foreground tabular-nums">
                      {presetsPullReport.applied_count} updated
                      {presetsPullReport.conflict_files.length > 0
                        ? `, ${presetsPullReport.conflict_files.length} conflict copy(s)`
                        : ""}
                    </span>
                  </div>
                )}
                {report.lease.note && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Trip Note</span>
                    <span className="text-foreground">{report.lease.note}</span>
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
                Checkout was cancelled and the NAS checkout lease was automatically rolled back.
              </AlertDescription>
            </Alert>
          )}

          {error && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" strokeWidth={1.75} />
              <AlertTitle className="text-sm font-semibold">Checkout Failed</AlertTitle>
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
              <Button
                className="h-9"
                onClick={handleCheckout}
                disabled={loadingMeta || !latestNasBackup}
              >
                <CloudDownload className="size-4" strokeWidth={1.75} />
                Check Out Now
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
