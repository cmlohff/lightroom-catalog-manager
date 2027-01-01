import {
  ArrowDownToLine,
  FolderOpen,
  HardDrive,
  Layers,
  Loader2,
  Server,
  ShieldCheck,
} from "lucide-react";
import type React from "react";
import type {
  BackupFileMeta,
  CatalogInfo,
  CatalogMediaSummary,
  MediaFolderInfo,
} from "../../types";
import { formatBytes } from "../../utils/format";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

export interface CheckoutMediaOptions {
  hasPhotoRootsConfigured: boolean;
  loadingMedia: boolean;
  mediaSummary: CatalogMediaSummary | null;
  stageableNasFolders: MediaFolderInfo[];
  selectedStageFolders: Set<string>;
  selectedStageBytes: number;
  ssdRootOverride: string;
  verifyBlake3: boolean;
}

export interface CheckoutPresetsOptions {
  hasNasPresets: boolean;
  pullPresets: boolean;
  photoshopRunning: boolean;
}

export interface CheckoutFormActions {
  onNoteChange: (value: string) => void;
  onIncludeSmartPreviewsChange: (checked: boolean) => void;
  onToggleStageFolder: (relPath: string, checked: boolean) => void;
  onSelectAllStageFolders: () => void;
  onClearStageFolders: () => void;
  onSsdRootOverrideChange: (value: string) => void;
  onBrowseSsdOverride: () => void;
  onVerifyBlake3Change: (checked: boolean) => void;
  onPullPresetsChange: (checked: boolean) => void;
}

interface CheckoutOptionsFormProps {
  catalog: CatalogInfo;
  loadingMeta: boolean;
  latestNasBackup: BackupFileMeta | null;
  note: string;
  includeSmartPreviews: boolean;
  running: boolean;
  media: CheckoutMediaOptions;
  presets: CheckoutPresetsOptions;
  actions: CheckoutFormActions;
}

export const CheckoutOptionsForm: React.FC<CheckoutOptionsFormProps> = ({
  catalog,
  loadingMeta,
  latestNasBackup,
  note,
  includeSmartPreviews,
  running,
  media,
  presets,
  actions,
}) => {
  const {
    hasPhotoRootsConfigured,
    loadingMedia,
    mediaSummary,
    stageableNasFolders,
    selectedStageFolders,
    selectedStageBytes,
    ssdRootOverride,
    verifyBlake3,
  } = media;
  const { hasNasPresets, pullPresets, photoshopRunning } = presets;
  const {
    onNoteChange,
    onIncludeSmartPreviewsChange,
    onToggleStageFolder,
    onSelectAllStageFolders,
    onClearStageFolders,
    onSsdRootOverrideChange,
    onBrowseSsdOverride,
    onVerifyBlake3Change,
    onPullPresetsChange,
  } = actions;
  return (
    <>
      <p className="text-sm text-muted-foreground">
        Acquires an exclusive NAS checkout lease for this PC and restores the latest verified NAS
        backup locally so you can edit safely offline.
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
          Trip / Checkout Note <span className="font-normal text-muted-foreground">(Optional)</span>
        </Label>
        <Input
          id="checkoutNote"
          type="text"
          value={note}
          disabled={running}
          onChange={(e) => onNoteChange(e.target.value)}
          placeholder="e.g. AirVenture 2026"
          className="h-8 bg-card text-xs"
        />
      </div>

      <div className="flex items-start gap-3 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3">
        <Checkbox
          id="includeSmartPreviewsCheckout"
          checked={includeSmartPreviews && catalog.nas_smart_previews_available}
          disabled={running || !catalog.nas_smart_previews_available}
          onCheckedChange={(checked) => onIncludeSmartPreviewsChange(checked === true)}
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
                  onClick={onSelectAllStageFolders}
                >
                  All
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={running}
                  onClick={onClearStageFolders}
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
                          onCheckedChange={(c) =>
                            onToggleStageFolder(folder.relative_path, c === true)
                          }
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
                      onChange={(e) => onSsdRootOverrideChange(e.target.value)}
                      placeholder="Travel SSD Photo Root (e.g. D:\Photos)"
                      className="h-7 flex-1 bg-card font-mono text-[11px]"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={running}
                      onClick={onBrowseSsdOverride}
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
                        onCheckedChange={(c) => onVerifyBlake3Change(c === true)}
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
                      {selectedStageFolders.size} folder(s) ({formatBytes(selectedStageBytes)})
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
            onCheckedChange={(checked) => onPullPresetsChange(checked === true)}
            className="mt-0.5"
          />
          <div className="space-y-0.5">
            <Label
              htmlFor="pullGlobalPresetsCheckout"
              className={`text-xs font-semibold ${
                photoshopRunning ? "text-muted-foreground" : "cursor-pointer text-foreground"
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
    </>
  );
};
