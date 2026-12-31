import { AlertTriangle, CheckCircle2 } from "lucide-react";
import type React from "react";
import type { MediaFolderInfo, StageMediaReport } from "../../types";
import { formatBytes } from "../../utils/format";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Label } from "../ui/label";

interface StageMediaTabProps {
  nasFolders: MediaFolderInfo[];
  selectedFolders: Set<string>;
  selectedStats: { totalFiles: number; filesToCopy: number; bytesToCopy: number };
  ssdFreeBytes: number | null;
  hasInsufficientSsdSpace: boolean;
  skipRemap: boolean;
  running: boolean;
  stageReport: StageMediaReport | null;
  onToggleFolder: (relPath: string, checked: boolean) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onSkipRemapChange: (checked: boolean) => void;
}

export const StageMediaTab: React.FC<StageMediaTabProps> = ({
  nasFolders,
  selectedFolders,
  selectedStats,
  ssdFreeBytes,
  hasInsufficientSsdSpace,
  skipRemap,
  running,
  stageReport,
  onToggleFolder,
  onSelectAll,
  onClearSelection,
  onSkipRemapChange,
}) => {
  return (
    <div className="space-y-3">
      {nasFolders.length === 0 ? (
        <Alert variant="info">
          <AlertDescription className="text-xs">
            No NAS-rooted folders found in this catalog. If your photos are currently on your Travel
            SSD, switch to the <strong>Return to NAS</strong> tab.
          </AlertDescription>
        </Alert>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">
              Select shoot folders to copy <strong className="text-foreground">NAS → SSD</strong>{" "}
              and remap in <code className="font-mono">.lrcat</code>:
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={running}
                onClick={onSelectAll}
              >
                Select All
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={running}
                onClick={onClearSelection}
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
                      onCheckedChange={(c) => onToggleFolder(folder.relative_path, c === true)}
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
                <strong className="text-foreground">{selectedFolders.size} folder(s)</strong> (
                {selectedStats.filesToCopy} file(s) to copy)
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
                Not enough free space on Travel SSD (need {formatBytes(selectedStats.bytesToCopy)},
                available {formatBytes(ssdFreeBytes ?? 0)}).
              </AlertDescription>
            </Alert>
          )}

          <div className="flex items-start gap-2.5 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3">
            <Checkbox
              id="travelSkipRemap"
              checked={skipRemap}
              disabled={running}
              onCheckedChange={(c) => onSkipRemapChange(c === true)}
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
                Ideal for pre-staging an external SSD on a wired Desktop before checking out on a
                WiFi Laptop—your Laptop will skip already-copied files and remap instantly.
              </p>
            </div>
          </div>
        </>
      )}

      {stageReport && (
        <Alert variant="positive">
          <CheckCircle2 className="size-4" strokeWidth={1.75} />
          <AlertTitle className="text-xs font-semibold">Travel RAW Staging Complete</AlertTitle>
          <AlertDescription className="text-xs">
            Copied <strong>{stageReport.files_copied}</strong> file(s) (
            {formatBytes(stageReport.bytes_copied)}), skipped {stageReport.files_skipped} already on
            SSD
            {stageReport.roots_remapped > 0 ? (
              <>
                , and remapped <strong>{stageReport.roots_remapped}</strong> catalog root(s) to SSD.
              </>
            ) : (
              <> (this PC&apos;s catalog was left mapped to NAS).</>
            )}
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
};
