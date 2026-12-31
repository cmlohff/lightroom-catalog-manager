import { open } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Ban,
  CheckCircle2,
  FolderOpen,
  HardDrive,
  Loader2,
  RefreshCw,
  Server,
  ShieldCheck,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useCancellableOperation } from "../hooks/useCancellableOperation";
import { formatIpcError } from "../lib/errors";
import { api } from "../services/ipc";
import type {
  CatalogInfo,
  CatalogMediaSummary,
  ReturnMediaReport,
  StageMediaReport,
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
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Progress } from "./ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";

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
        // Default to Return tab if catalog only has SSD folders (e.g. new road catalog)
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

  const selectAllNas = () => {
    setSelectedFolders(new Set(nasFolders.map((f) => f.relative_path)));
  };

  const clearSelection = () => {
    setSelectedFolders(new Set());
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
          {/* Travel SSD Root Override */}
          <div className="space-y-1.5 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="travelSsdOverride" className="text-xs font-semibold text-foreground">
                Travel SSD Photo Root
              </Label>
              <div className="flex items-center gap-2">
                {summary?.ssd_free_bytes != null && (
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    Free: {formatBytes(summary.ssd_free_bytes)}
                  </span>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={running || loading}
                  onClick={() => void loadSummary(ssdRootOverride)}
                >
                  <RefreshCw
                    className={`size-3 ${loading ? "animate-spin" : ""}`}
                    strokeWidth={1.75}
                  />
                  Refresh
                </Button>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Input
                id="travelSsdOverride"
                type="text"
                value={ssdRootOverride}
                disabled={running}
                onChange={(e) => setSsdRootOverride(e.target.value)}
                onBlur={() => void loadSummary(ssdRootOverride)}
                placeholder="e.g. D:\Photos"
                className="h-8 flex-1 bg-card font-mono text-xs"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 shrink-0 text-xs"
                disabled={running}
                onClick={() => void handleBrowseSsd()}
              >
                <FolderOpen className="size-3.5" strokeWidth={1.75} />
                Browse...
              </Button>
            </div>
            {summary && (
              <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-muted-foreground">
                <span className="flex items-center gap-1 font-mono">
                  <Server className="size-3 text-info-foreground" strokeWidth={1.75} />
                  NAS: {summary.nas_photo_root || "Not configured"}{" "}
                  <Badge
                    variant={summary.nas_root_reachable ? "positive" : "warning"}
                    className="ml-1 px-1.5 py-0 text-[10px]"
                  >
                    {summary.nas_root_reachable ? "Online" : "Offline"}
                  </Badge>
                </span>
              </div>
            )}
          </div>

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

              <TabsContent value="stage" className="space-y-3">
                {nasFolders.length === 0 ? (
                  <Alert variant="info">
                    <AlertDescription className="text-xs">
                      No NAS-rooted folders found in this catalog. If your photos are currently on
                      your Travel SSD, switch to the <strong>Return to NAS</strong> tab.
                    </AlertDescription>
                  </Alert>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">
                        Select shoot folders to copy{" "}
                        <strong className="text-foreground">NAS → SSD</strong> and remap in{" "}
                        <code className="font-mono">.lrcat</code>:
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          disabled={running}
                          onClick={selectAllNas}
                        >
                          Select All
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          disabled={running}
                          onClick={clearSelection}
                        >
                          None
                        </Button>
                      </div>
                    </div>

                    <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted/40 p-2">
                      {nasFolders.map((folder, idx) => {
                        const checked = selectedFolders.has(folder.relative_path);
                        const cbId = `travel-stage-folder-${idx}`;
                        return (
                          <div
                            key={folder.relative_path}
                            className="flex items-center justify-between gap-3 rounded-[var(--ui-radius-btn)] border border-transparent px-2.5 py-2 hover:border-border/70 hover:bg-muted"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <Checkbox
                                id={cbId}
                                checked={checked}
                                disabled={running}
                                onCheckedChange={(c) =>
                                  toggleFolder(folder.relative_path, c === true)
                                }
                              />
                              <Label
                                htmlFor={cbId}
                                className="min-w-0 flex-1 cursor-pointer flex-col items-start gap-0.5 font-normal"
                              >
                                <span
                                  className="block max-w-full truncate font-mono text-xs font-medium text-foreground"
                                  title={folder.relative_path}
                                >
                                  {folder.relative_path || "(Photo Root)"}
                                </span>
                                <span className="block text-[11px] text-muted-foreground tabular-nums">
                                  {folder.file_count} file(s) · {formatBytes(folder.total_bytes)}
                                  {folder.already_at_dest_count > 0 && (
                                    <span className="ml-1.5 text-positive-foreground">
                                      ({folder.already_at_dest_count} already on SSD)
                                    </span>
                                  )}
                                </span>
                              </Label>
                            </div>
                            <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                              {folder.missing_at_dest_bytes > 0
                                ? `+${formatBytes(folder.missing_at_dest_bytes)}`
                                : "Synced"}
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    {selectedFolders.size > 0 && (
                      <div className="flex items-center justify-between rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted px-3 py-2 text-[11px]">
                        <span className="text-muted-foreground">
                          Selected:{" "}
                          <strong className="text-foreground">
                            {selectedFolders.size} folder(s)
                          </strong>{" "}
                          ({selectedStats.filesToCopy} file(s) to copy)
                        </span>
                        <span className="font-mono font-semibold text-foreground tabular-nums">
                          {formatBytes(selectedStats.bytesToCopy)}
                        </span>
                      </div>
                    )}

                    {hasInsufficientSsdSpace && (
                      <Alert variant="destructive">
                        <AlertTriangle className="size-4" strokeWidth={1.75} />
                        <AlertDescription className="text-xs">
                          Not enough free space on Travel SSD (need{" "}
                          {formatBytes(selectedStats.bytesToCopy)}, available{" "}
                          {formatBytes(summary?.ssd_free_bytes ?? 0)}).
                        </AlertDescription>
                      </Alert>
                    )}

                    <div className="flex items-start gap-2.5 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3">
                      <Checkbox
                        id="travelSkipRemap"
                        checked={skipRemap}
                        disabled={running}
                        onCheckedChange={(c) => setSkipRemap(c === true)}
                        className="mt-0.5"
                      />
                      <div className="space-y-0.5">
                        <Label
                          htmlFor="travelSkipRemap"
                          className="cursor-pointer text-xs font-semibold text-foreground"
                        >
                          Copy RAWs only (keep this PC&apos;s catalog mapped to NAS)
                        </Label>
                        <p className="text-[11px] text-muted-foreground">
                          Ideal for pre-staging an external SSD on a wired Desktop before checking
                          out on a WiFi Laptop—your Laptop will skip already-copied files and remap
                          instantly.
                        </p>
                      </div>
                    </div>
                  </>
                )}

                {stageReport && (
                  <Alert variant="positive">
                    <CheckCircle2 className="size-4" strokeWidth={1.75} />
                    <AlertTitle className="text-xs font-semibold">
                      Travel RAW Staging Complete
                    </AlertTitle>
                    <AlertDescription className="text-xs">
                      Copied <strong>{stageReport.files_copied}</strong> file(s) (
                      {formatBytes(stageReport.bytes_copied)}), skipped {stageReport.files_skipped}{" "}
                      already on SSD
                      {stageReport.roots_remapped > 0 ? (
                        <>
                          , and remapped <strong>{stageReport.roots_remapped}</strong> catalog
                          root(s) to SSD.
                        </>
                      ) : (
                        <> (this PC&apos;s catalog was left mapped to NAS).</>
                      )}
                    </AlertDescription>
                  </Alert>
                )}
              </TabsContent>

              <TabsContent value="return" className="space-y-3">
                {ssdFolders.length === 0 ? (
                  <Alert variant="info">
                    <AlertDescription className="text-xs">
                      No SSD-rooted folders found in this catalog. All tracked photos are already
                      mapped to the NAS (or another path).
                    </AlertDescription>
                  </Alert>
                ) : (
                  <>
                    <p className="text-muted-foreground">
                      Copies any new RAWs and updated <code className="font-mono">.xmp</code>{" "}
                      sidecars from <strong className="text-foreground">SSD → NAS</strong> and
                      remaps all SSD roots back to your NAS photo root. Never deletes files from
                      your SSD or NAS.
                    </p>

                    <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted/40 p-2">
                      {ssdFolders.map((folder) => (
                        <div
                          key={folder.relative_path}
                          className="flex items-center justify-between gap-3 rounded-[var(--ui-radius-btn)] px-2.5 py-2"
                        >
                          <div className="min-w-0">
                            <p
                              className="truncate font-mono text-xs font-medium text-foreground"
                              title={folder.relative_path}
                            >
                              {folder.relative_path || "(Photo Root)"}
                            </p>
                            <p className="text-[11px] text-muted-foreground tabular-nums">
                              {folder.file_count} tracked file(s) ·{" "}
                              {folder.missing_at_dest_count > 0 ? (
                                <span className="text-info-foreground">
                                  {folder.missing_at_dest_count} new/updated to copy (
                                  {formatBytes(folder.missing_at_dest_bytes)})
                                </span>
                              ) : (
                                <span className="text-positive-foreground">
                                  All files present on NAS (remap only)
                                </span>
                              )}
                              {folder.unreferenced_nas_count > 0 && (
                                <span className="ml-1.5 text-warning-foreground">
                                  · {folder.unreferenced_nas_count} unreferenced on NAS
                                </span>
                              )}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>

                    {summary && summary.total_unreferenced_nas_files > 0 && (
                      <Alert variant="warning">
                        <AlertTriangle className="size-4" strokeWidth={1.75} />
                        <AlertDescription className="text-xs">
                          <strong>{summary.total_unreferenced_nas_files}</strong> file(s) inside
                          these NAS folders are no longer referenced in this catalog (e.g. deleted
                          on the road). LCM will <strong>never</strong> auto-delete them from your
                          NAS.
                        </AlertDescription>
                      </Alert>
                    )}
                  </>
                )}

                {returnReport && (
                  <Alert variant="positive">
                    <CheckCircle2 className="size-4" strokeWidth={1.75} />
                    <AlertTitle className="text-xs font-semibold">
                      Return Sync &amp; Remap Complete
                    </AlertTitle>
                    <AlertDescription className="space-y-1 text-xs">
                      <p>
                        Copied <strong>{returnReport.files_copied}</strong> file(s) (
                        {formatBytes(returnReport.bytes_copied)}) to NAS, skipped{" "}
                        {returnReport.files_skipped} existing, and remapped{" "}
                        <strong>{returnReport.roots_remapped + returnReport.roots_merged}</strong>{" "}
                        root(s) back to NAS.
                      </p>
                      {returnReport.unreferenced_nas_folders.length > 0 && (
                        <p className="text-warning-foreground">
                          Unreferenced NAS files preserved in{" "}
                          {returnReport.unreferenced_nas_folders.length} folder(s).
                        </p>
                      )}
                    </AlertDescription>
                  </Alert>
                )}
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
            <div className="space-y-2 border-t border-border pt-3">
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                  <Loader2 className="size-4 shrink-0 animate-spin" strokeWidth={1.75} />
                  <span className="truncate">
                    {cancelling
                      ? "Cancelling transfer and cleaning temp files..."
                      : progress?.message || "Working..."}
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
              <Progress
                value={progressPct !== null ? Math.max(2, progressPct) : 100}
                className={`h-2 ${progressPct === null ? "animate-pulse" : ""}`}
              />
            </div>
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
