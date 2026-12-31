import { open } from "@tauri-apps/plugin-dialog";
import { AlertTriangle, Ban, CloudDownload, Loader2 } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCancellableOperation } from "../../hooks/useCancellableOperation";
import { formatIpcError } from "../../lib/errors";
import { api } from "../../services/ipc";
import type {
  BackupFileMeta,
  CatalogInfo,
  CatalogMediaSummary,
  CheckoutReport,
  PresetsDiffSummary,
  PresetsPullReport,
} from "../../types";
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
import { CheckoutOptionsForm } from "./CheckoutOptionsForm";
import { CheckoutSuccessReport } from "./CheckoutSuccessReport";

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
    setCancelling,
    cancelled,
    progress,
    error,
    operationIdRef,
    run,
    cancel: handleCancelOperation,
  } = op;
  const pullPresetsTouchedRef = useRef(false);

  useEffect(() => {
    if (!catalog) return;
    let stale = false;
    pullPresetsTouchedRef.current = false;
    setIncludeSmartPreviews(catalog.nas_smart_previews_available);
    setPresetsPullReport(null);
    setPresetsWarning(null);
    setLoadingMeta(true);
    api
      .getCatalogBackups(catalog.catalog_dir, catalog.catalog_name)
      .then((list) => {
        if (!stale) {
          const nasOnly = list.filter((b) => b.is_nas);
          setLatestNasBackup(nasOnly[0] ?? null);
        }
      })
      .catch(() => {
        if (!stale) setLatestNasBackup(null);
      })
      .finally(() => {
        if (!stale) setLoadingMeta(false);
      });
    return () => {
      stale = true;
    };
  }, [catalog]);

  useEffect(() => {
    if (!catalog || pullPresetsTouchedRef.current) return;
    setPullPresets(hasNasPresets && !photoshopRunning);
  }, [catalog, hasNasPresets, photoshopRunning]);

  useEffect(() => {
    if (!catalog || !hasPhotoRootsConfigured) {
      setMediaSummary(null);
      setSelectedStageFolders(new Set());
      return;
    }
    let stale = false;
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
      .then((res) => {
        if (!stale) setMediaSummary(res);
      })
      .catch(() => {
        if (!stale) setMediaSummary(null);
      })
      .finally(() => {
        if (!stale) setLoadingMedia(false);
      });
    return () => {
      stale = true;
    };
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
            setCancelling(false);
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
              <CheckoutOptionsForm
                catalog={catalog}
                loadingMeta={loadingMeta}
                latestNasBackup={latestNasBackup}
                note={note}
                includeSmartPreviews={includeSmartPreviews}
                hasPhotoRootsConfigured={hasPhotoRootsConfigured}
                loadingMedia={loadingMedia}
                mediaSummary={mediaSummary}
                stageableNasFolders={stageableNasFolders}
                selectedStageFolders={selectedStageFolders}
                selectedStageBytes={selectedStageBytes}
                ssdRootOverride={ssdRootOverride}
                verifyBlake3={verifyBlake3}
                hasNasPresets={hasNasPresets}
                pullPresets={pullPresets}
                photoshopRunning={photoshopRunning}
                running={running}
                onNoteChange={setNote}
                onIncludeSmartPreviewsChange={setIncludeSmartPreviews}
                onToggleStageFolder={(relPath, checked) => {
                  setSelectedStageFolders((prev) => {
                    const next = new Set(prev);
                    if (checked) next.add(relPath);
                    else next.delete(relPath);
                    return next;
                  });
                }}
                onSelectAllStageFolders={() =>
                  setSelectedStageFolders(new Set(stageableNasFolders.map((f) => f.relative_path)))
                }
                onClearStageFolders={() => setSelectedStageFolders(new Set())}
                onSsdRootOverrideChange={setSsdRootOverride}
                onBrowseSsdOverride={() => void handleBrowseSsdOverride()}
                onVerifyBlake3Change={setVerifyBlake3}
                onPullPresetsChange={(checked) => {
                  pullPresetsTouchedRef.current = true;
                  setPullPresets(checked);
                }}
              />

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
            <CheckoutSuccessReport
              report={report}
              presetsPullReport={presetsPullReport}
              presetsWarning={presetsWarning}
            />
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
