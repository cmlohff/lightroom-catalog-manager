import { AlertTriangle, Check, CheckCircle2, Copy, HardDrive } from "lucide-react";
import type React from "react";
import type { CheckinReport, PresetsPushReport } from "../../types";
import { formatBytes } from "../../utils/format";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

interface CheckinSuccessReportProps {
  report: CheckinReport;
  presetsPushReport: PresetsPushReport | null;
  presetsWarning: string | null;
  copiedHash: boolean;
  onCopyHash: (hash: string) => void;
}

export const CheckinSuccessReport: React.FC<CheckinSuccessReportProps> = ({
  report,
  presetsPushReport,
  presetsWarning,
  copiedHash,
  onCopyHash,
}) => {
  return (
    <div className="space-y-3">
      <Alert variant="positive">
        <CheckCircle2 className="size-4" strokeWidth={1.75} />
        <AlertTitle className="text-sm font-semibold">Check-In Complete</AlertTitle>
        <AlertDescription className="text-xs">
          Catalog uploaded to NAS, BLAKE3 verified, and lease released. Your Desktop will now prompt
          to Pull Latest.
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
                  onClick={() => onCopyHash(report.last_checkin.checkin_backup_blake3)}
                >
                  {copiedHash ? (
                    <Check className="size-3.5 text-positive-foreground" strokeWidth={1.75} />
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
  );
};
