import { open } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Ban,
  HardDrive,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useCancellableOperation } from "../../hooks/useCancellableOperation";
import { formatIpcError } from "../../lib/errors";
import { api } from "../../services/ipc";
import type {
  CatalogInfo,
  CatalogMediaSummary,
  ReturnMediaReport,
  StageMediaReport,
} from "../../types";
import { Alert, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { Label } from "../ui/label";
import { OperationProgress } from "../ui/operation-progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import { ReturnMediaTab } from "./ReturnMediaTab";
import { StageMediaTab } from "./StageMediaTab";
import { TravelMediaRootBar } from "./TravelMediaRootBar";

interface TravelMediaModalProps {
  catalog: CatalogInfo | null;
  defaultSsdRoot: string;
  onRunningChange?: (running: boolean) => void;
  onClose: () => void;
  onSuccess: () => void;
}

export const TravelMediaModal: React.FC<TravelMediaModalProps> = ({
  catalog,
  defaultSsdRoot,
  onRunningChange,
  onClose,
  onSuccess,
}) => {
  const [ssdRootOverride, setSsdRootOverride] = useState(defaultSsdRoot);
  const [summary, setSummary] = useState<CatalogMediaSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"stage" | "return">("stage");
  const [selectedFolders, setSelectedFolders] = useState<Set<string>>(new Set());
  const [verifyBlake3, setVerifyBlake3] = useState(false);
  const [skipRemap, setSkipRemap] = useState(false);

  const [stageReport, setStageReport] = useState<StageMediaReport | null>(null);
  const [returnReport, setReturnReport] = useState<ReturnMediaReport | null>(null);

  const isCancelBlocked = useCallback(
    (p: { phase: string } | null) => p?.phase === "RemappingCatalog",
    [],
  );
  const op = useCancellableOperation({ onRunningChange, isCancelBlocked });
  const { running, cancelling, cancelled, progress, error, run, cancel } = op;

  const loadSummary = useCallback(
    async (overrideRoot: string) => {
      if (!catalog) return;
      setLoading(true);
      setLoadError(null);
      try {
        const res = await api.inspectCatalogMedia({
          catalog_dir: catalog.catalog_dir,
          catalog_name: catalog.catalog_name,
          is_nas_only: catalog.is_nas_only,
          ssd_photo_root_override: overrideRoot.trim() || undefined,
        });
        setSummary(res);
        if (res.has_ssd_folders && !res.has_nas_folders) {
          setActiveTab("return");
        }
      } catch (err: unknown) {
        setLoadError(formatIpcError(err, "Failed to inspect catalog media folders"));
      } finally {
        setLoading(false);
      }
    },
    [catalog],
  );

  useEffect(() => {
    setSsdRootOverride(defaultSsdRoot);
    setSelectedFolders(new Set());
    setStageReport(null);
    setReturnReport(null);
    void loadSummary(defaultSsdRoot);
  }, [defaultSsdRoot, loadSummary]);

  const nasFolders = useMemo(
    () => (summary?.folders ?? []).filter((f) => f.root_location === "Nas"),
    [summary],
  );
  const ssdFolders = useMemo(
    () => (summary?.folders ?? []).filter((f) => f.root_location === "Ssd"),
    [summary],
  );

  const selectedStats = useMemo(() => {
    let filesToCopy = 0;
    let bytesToCopy = 0;
    let totalFiles = 0;
    for (const f of nasFolders) {
      if (selectedFolders.has(f.relative_path)) {
        totalFiles += f.file_count;
        filesToCopy += f.missing_at_dest_count;
        bytesToCopy += f.missing_at_dest_bytes;
      }
    }
    return { totalFiles, filesToCopy, bytesToCopy };
  }, [nasFolders, selectedFolders]);

  if (!catalog) return null;

  const handleBrowseSsd = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: "Select Travel SSD Photo Root",
        defaultPath: ssdRootOverride.trim() || undefined,
      });
      if (typeof selected === "string" && selected.trim().length > 0) {
        setSsdRootOverride(selected);
        void loadSummary(selected);
      }
    } catch {
      // User cancelled dialog
    }
  };

  const toggleFolder = (relPath: string, checked: boolean) => {
    setSelectedFolders((prev) => {
      const next = new Set(prev);
      if (checked) next.add(relPath);
      else next.delete(relPath);
      return next;
    });
  };

  const handleStage = async () => {
    setStageReport(null);
    const folders = Array.from(selectedFolders);
    const ok = await run(
      async ({ opId, onProgress }) => {
        const rep = await api.stageCatalogMedia(
          {
            operation_id: opId,
            catalog_dir: catalog.catalog_dir,
            catalog_name: catalog.catalog_name,
            selected_folders: folders,
            ssd_photo_root_override: ssdRootOverride.trim() || undefined,
            verify_blake3: verifyBlake3,
            skip_remap: skipRemap,
          },
          onProgress,
        );
        setStageReport(rep);
        return true;
      },
      { fallbackError: "Failed to stage RAWs to Travel SSD" },
    );
    if (ok) {
      onSuccess();
      void loadSummary(ssdRootOverride);
    }
  };

  const handleReturn = async () => {
    setReturnReport(null);
    const ok = await run(
      async ({ opId, onProgress }) => {
        const rep = await api.syncCatalogMediaToNas(
          {
            operation_id: opId,
            catalog_dir: catalog.catalog_dir,
            catalog_name: catalog.catalog_name,
            ssd_photo_root_override: ssdRootOverride.trim() || undefined,
            verify_blake3: verifyBlake3,
          },
          onProgress,
        );
        setReturnReport(rep);
        return true;
      },
      { fallbackError: "Failed to sync RAWs back to NAS" },
    );
    if (ok) {
      onSuccess();
      void loadSummary(ssdRootOverride);
    }
  };

  const progressPct =
    progress && progress.total_bytes > 0
      ? Math.min(100, Math.round((progress.bytes_processed / progress.total_bytes) * 100))
      : null;

  const hasInsufficientSsdSpace =
    summary?.ssd_free_bytes != null && selectedStats.bytesToCopy > summary.ssd_free_bytes;

  const canStage =
    !running &&
    !loading &&
    selectedFolders.size > 0 &&
    Boolean(summary?.nas_root_reachable) &&
    ssdRootOverride.trim().length > 0 &&
    !hasInsufficientSsdSpace;

  const canReturn =
    !running &&
    !loading &&
    ssdFolders.length > 0 &&
    Boolean(summary?.nas_root_reachable) &&
    Boolean(summary?.ssd_root_reachable);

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
        className="max-w-2xl gap-0 overflow-hidden border-border bg-card p-0 text-card-foreground sm:max-w-2xl"
      >
        <DialogHeader className="border-b border-border px-6 py-4 pr-12">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-[var(--ui-radius-btn)] border border-border bg-info text-info-foreground">
              <HardDrive className="size-5" strokeWidth={1.75} />
            </div>
            <div className="min-w-0">
              <DialogTitle className="text-[15px] font-semibold">
                Travel RAWs &amp; Path Remapping
              </DialogTitle>
              <DialogDescription className="truncate font-mono text-xs">
                {catalog.catalog_name}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="ui-scroll max-h-[72vh] space-y-4 overflow-y-auto px-6 py-5 text-xs">
          <TravelMediaRootBar
            ssdRootOverride={ssdRootOverride}
            summary={summary}
            running={running}
            loading={loading}
            onSsdRootChange={setSsdRootOverride}
            onRefresh={() => void loadSummary(ssdRootOverride)}
            onBrowseSsd={() => void handleBrowseSsd()}
          />

          {loadError && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" strokeWidth={1.75} />
              <AlertDescription className="font-mono text-xs">{loadError}</AlertDescription>
            </Alert>
          )}

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-muted-foreground">
              <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
              <span>Inspecting catalog folders and RAW files...</span>
            </div>
          ) : (
            <Tabs
              value={activeTab}
              onValueChange={(v) => setActiveTab(v as "stage" | "return")}
              className="space-y-3"
            >
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="stage" disabled={running} className="gap-1.5 text-xs">
                  <ArrowDownToLine className="size-3.5" strokeWidth={1.75} />
                  Stage to SSD ({nasFolders.length})
                </TabsTrigger>
                <TabsTrigger value="return" disabled={running} className="gap-1.5 text-xs">
                  <ArrowUpFromLine className="size-3.5" strokeWidth={1.75} />
                  Return to NAS ({ssdFolders.length})
                </TabsTrigger>
              </TabsList>

              <TabsContent value="stage">
                <StageMediaTab
                  nasFolders={nasFolders}
                  selectedFolders={selectedFolders}
                  selectedStats={selectedStats}
                  ssdFreeBytes={summary?.ssd_free_bytes ?? null}
                  hasInsufficientSsdSpace={hasInsufficientSsdSpace}
                  skipRemap={skipRemap}
                  running={running}
                  stageReport={stageReport}
                  onToggleFolder={toggleFolder}
                  onSelectAll={() =>
                    setSelectedFolders(new Set(nasFolders.map((f) => f.relative_path)))
                  }
                  onClearSelection={() => setSelectedFolders(new Set())}
                  onSkipRemapChange={setSkipRemap}
                />
              </TabsContent>

              <TabsContent value="return">
                <ReturnMediaTab
                  ssdFolders={ssdFolders}
                  totalUnreferencedNasFiles={summary?.total_unreferenced_nas_files ?? 0}
                  returnReport={returnReport}
                />
              </TabsContent>
            </Tabs>
          )}

          {/* Opt-in BLAKE3 verification */}
          <div className="flex items-start gap-2.5 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3">
            <Checkbox
              id="travelVerifyBlake3"
              checked={verifyBlake3}
              disabled={running}
              onCheckedChange={(c) => setVerifyBlake3(c === true)}
              className="mt-0.5"
            />
            <div className="space-y-0.5">
              <Label
                htmlFor="travelVerifyBlake3"
                className="cursor-pointer text-xs font-semibold text-foreground"
              >
                <ShieldCheck className="size-3.5 text-positive-foreground" strokeWidth={1.75} />
                Verify copied files with BLAKE3 read-back
              </Label>
              <p className="text-[11px] text-muted-foreground">
                Off by default for maximum SMB speed (uses exact byte-count &amp; atomic commit).
                Enable for cryptographic read-back verification over the network.
              </p>
            </div>
          </div>

          {running && (
            <OperationProgress
              progress={progress}
              progressPct={progressPct !== null ? Math.max(2, progressPct) : 100}
              determinate={progressPct !== null}
              cancelling={cancelling}
              defaultMessage="Working..."
              cancellingMessage="Cancelling transfer and cleaning temp files..."
            />
          )}

          {cancelled && (
            <Alert variant="warning">
              <Ban className="size-4" strokeWidth={1.75} />
              <AlertDescription className="text-xs">
                Operation cancelled. Any partial temporary files were cleaned up automatically.
              </AlertDescription>
            </Alert>
          )}

          {error && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" strokeWidth={1.75} />
              <AlertDescription className="font-mono text-xs">{error}</AlertDescription>
            </Alert>
          )}
        </div>

        <DialogFooter className="border-t border-border px-6 py-3.5">
          {running ? (
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={cancelling || isCancelBlocked(progress)}
              onClick={() => void cancel()}
            >
              <Ban className="size-4" strokeWidth={1.75} />
              {cancelling ? "Cancelling..." : "Cancel Transfer"}
            </Button>
          ) : (
            <>
              <Button type="button" variant="outline" size="sm" onClick={onClose}>
                Close
              </Button>
              {activeTab === "stage" ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={!canStage}
                  onClick={() => void handleStage()}
                >
                  <ArrowDownToLine className="size-4" strokeWidth={1.75} />
                  {skipRemap
                    ? `Copy ${selectedFolders.size > 0 ? `${selectedFolders.size} Folder(s)` : "Selected"} Only`
                    : `Stage ${selectedFolders.size > 0 ? `${selectedFolders.size} Folder(s)` : "Selected"} & Remap`}
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  disabled={!canReturn}
                  onClick={() => void handleReturn()}
                >
                  <ArrowUpFromLine className="size-4" strokeWidth={1.75} />
                  Sync to NAS &amp; Remap
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
