import { AlertTriangle, CheckCircle2 } from "lucide-react";
import type React from "react";
import type { MediaFolderInfo, ReturnMediaReport } from "../../types";
import { formatBytes } from "../../utils/format";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";

interface ReturnMediaTabProps {
  ssdFolders: MediaFolderInfo[];
  totalUnreferencedNasFiles: number;
  returnReport: ReturnMediaReport | null;
}

export const ReturnMediaTab: React.FC<ReturnMediaTabProps> = ({
  ssdFolders,
  totalUnreferencedNasFiles,
  returnReport,
}) => {
  return (
    <div className="space-y-3">
      {ssdFolders.length === 0 ? (
        <Alert variant="info">
          <AlertDescription className="text-xs">
            No SSD-rooted folders found in this catalog. All tracked photos are already mapped to
            the NAS (or another path).
          </AlertDescription>
        </Alert>
      ) : (
        <>
          <p className="text-muted-foreground">
            Copies any new RAWs and updated <code className="font-mono">.xmp</code> sidecars from{" "}
            <strong className="text-foreground">SSD → NAS</strong> and remaps all SSD roots back to
            your NAS photo root. Never deletes files from your SSD or NAS.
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

          {totalUnreferencedNasFiles > 0 && (
            <Alert variant="warning">
              <AlertTriangle className="size-4" strokeWidth={1.75} />
              <AlertDescription className="text-xs">
                <strong>{totalUnreferencedNasFiles}</strong> file(s) inside these NAS folders are no
                longer referenced in this catalog (e.g. deleted on the road). LCM will{" "}
                <strong>never</strong> auto-delete them from your NAS.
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
              {formatBytes(returnReport.bytes_copied)}) to NAS, skipped {returnReport.files_skipped}{" "}
              existing, and remapped{" "}
              <strong>{returnReport.roots_remapped + returnReport.roots_merged}</strong> root(s)
              back to NAS.
            </p>
            {returnReport.unreferenced_nas_folders.length > 0 && (
              <p className="text-warning-foreground">
                Unreferenced NAS files preserved in {returnReport.unreferenced_nas_folders.length}{" "}
                folder(s).
              </p>
            )}
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
};
