import { open } from "@tauri-apps/plugin-dialog";
import { AlertTriangle, Ban, CloudUpload } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { useCancellableOperation } from "../../hooks/useCancellableOperation";
import { formatIpcError } from "../../lib/errors";
import { api } from "../../services/ipc";
import type {
  CatalogInfo,
  CatalogMediaSummary,
  CheckinConflictReport,
  CheckinReport,
  CheckoutLease,
  PresetsDiffSummary,
  PresetsPushReport,
} from "../../types";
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
import { OperationProgress } from "../ui/operation-progress";
import { toast } from "../ui/sonner";
import { CheckinConflictPanel } from "./CheckinConflictPanel";
import { CheckinOptionsForm } from "./CheckinOptionsForm";
import { CheckinSuccessReport } from "./CheckinSuccessReport";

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
    setCancelling,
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
    let stale = false;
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
      .then((res) => {
        if (!stale) setConflict(res);
      })
      .catch((err: unknown) => {
        if (!stale) setPreflightError(formatIpcError(err, "Failed to verify NAS lease status"));
      })
      .finally(() => {
        if (!stale) setCheckingConflicts(false);
      });

    if (hasPhotoRootsConfigured) {
      api
        .inspectCatalogMedia({
          catalog_dir: catalog.catalog_dir,
          catalog_name: catalog.catalog_name,
          is_nas_only: false,
          ssd_photo_root_override: defaultSsdPhotoRoot.trim() || undefined,
        })
        .then((res) => {
          if (!stale) {
            setMediaSummary(res);
            setSyncRawsToNas(res.has_ssd_folders);
          }
        })
        .catch(() => {
          if (!stale) setMediaSummary(null);
        });
    } else {
      setMediaSummary(null);
    }

    return () => {
      stale = true;
    };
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
            setCancelling(false);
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

              <CheckinConflictPanel
                checkingConflicts={checkingConflicts}
                preflightError={preflightError}
                conflict={conflict}
                confirmOverwrite={confirmOverwrite}
                running={running}
                onConfirmOverwriteChange={setConfirmOverwrite}
              />

              <CheckinOptionsForm
                lease={lease}
                mediaSummary={mediaSummary}
                syncRawsToNas={syncRawsToNas}
                ssdRootOverride={ssdRootOverride}
                verifyBlake3={verifyBlake3}
                showPushPresetsOption={showPushPresetsOption}
                pushPresets={pushPresets}
                presetsStatus={presetsStatus ?? null}
                running={running}
                onSyncRawsToNasChange={setSyncRawsToNas}
                onSsdRootOverrideChange={setSsdRootOverride}
                onBrowseSsdOverride={() => void handleBrowseSsdOverride()}
                onVerifyBlake3Change={setVerifyBlake3}
                onPushPresetsChange={setPushPresets}
              />

              {running && (
                <OperationProgress
                  progress={progress}
                  progressPct={progressPct !== null ? Math.max(2, progressPct) : 100}
                  determinate={progressPct !== null}
                  cancelling={cancelling}
                  defaultMessage="Checking in catalog..."
                  cancellingMessage="Cancelling and cleaning up temporary files..."
                />
              )}
            </>
          )}

          {report && (
            <CheckinSuccessReport
              report={report}
              presetsPushReport={presetsPushReport}
              presetsWarning={presetsWarning}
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
