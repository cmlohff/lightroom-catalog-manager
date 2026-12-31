import { AlertTriangle, Check, CheckCircle2, Copy } from "lucide-react";
import type React from "react";
import type { SmartPreviewsBundleReport, SnapshotReport } from "../../types";
import { formatBytes } from "../../utils/format";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

interface SnapshotSuccessReportProps {
  report: SnapshotReport;
  spReport: SmartPreviewsBundleReport | null;
  copiedHash: boolean;
  onCopyHash: (hash: string) => void;
}

export const SnapshotSuccessReport: React.FC<SnapshotSuccessReportProps> = ({
  report,
  spReport,
  copiedHash,
  onCopyHash,
}) => {
  return (
    <div className="space-y-3">
      <Alert variant="positive">
        <CheckCircle2 className="size-4" strokeWidth={1.75} />
        <AlertTitle className="text-sm font-semibold">Snapshot Created Successfully</AlertTitle>
        <AlertDescription className="text-xs tabular-nums">
          Completed in {report.duration_seconds.toFixed(1)}s with verified database integrity.
        </AlertDescription>
      </Alert>

      {report.warning && (
        <Alert variant="warning">
          <AlertTriangle className="size-4" strokeWidth={1.75} />
          <AlertDescription className="text-xs">{report.warning}</AlertDescription>
        </Alert>
      )}

      <div className="space-y-2 rounded-[var(--ui-radius-btn)] border border-border/70 bg-muted p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">Compressed Archive</span>
          <span className="font-mono font-semibold text-foreground tabular-nums">
            {formatBytes(report.compressed_bytes)}{" "}
            <span className="text-positive-foreground">
              ({((1 - report.compression_ratio) * 100).toFixed(0)}% smaller)
            </span>
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">BLAKE3 Checksum</span>
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-foreground" title={report.blake3_hash}>
              {report.blake3_hash.slice(0, 16)}...
            </span>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Copy full BLAKE3 checksum"
                  onClick={() => onCopyHash(report.blake3_hash)}
                >
                  {copiedHash ? (
                    <Check className="size-3.5 text-positive-foreground" strokeWidth={1.75} />
                  ) : (
                    <Copy className="size-3.5" strokeWidth={1.75} />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top">Copy full BLAKE3 checksum</TooltipContent>
            </Tooltip>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2">
          <span className="shrink-0 text-muted-foreground">Local Archive</span>
          <span className="truncate font-mono text-foreground/90" title={report.local_backup_path}>
            {report.local_backup_path}
          </span>
        </div>

        {report.nas_backup_path && (
          <div className="flex items-center justify-between gap-2">
            <span className="shrink-0 text-muted-foreground">NAS SMB Copy</span>
            <span
              className="truncate font-mono text-positive-foreground"
              title={report.nas_backup_path}
            >
              {report.nas_backup_path}
            </span>
          </div>
        )}

        {spReport && (
          <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2">
            <span className="shrink-0 text-muted-foreground">Smart Previews Bundle</span>
            <span
              className="truncate font-mono text-info-foreground tabular-nums"
              title={spReport.path}
            >
              {spReport.filename} ({formatBytes(spReport.compressed_bytes)})
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
